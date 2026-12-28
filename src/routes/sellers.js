const express = require("express");
const { col } = require("../config/db");
const { verifyToken } = require("../middleware/auth");
const { notify } = require("../utils/notify");

const router = express.Router();

// Become a Seller application (existing users)
router.post("/apply", verifyToken, async (req, res, next) => {
  try {
    if (req.user.role === "seller" && req.user.sellerStatus === "approved") {
      return res.status(400).json({ success: false, message: "You are already an approved seller" });
    }
    const { businessName, businessDescription, nidOrDocument, phone, address } = req.body || {};
    if (!String(businessName || "").trim() || !String(businessDescription || "").trim()) {
      return res.status(400).json({ success: false, message: "Business name and description are required" });
    }
    const pending = await col("sellerApplications").findOne({
      userEmail: req.user.email,
      status: "pending",
    });
    if (pending) {
      return res.status(409).json({ success: false, message: "You already have a pending seller application" });
    }
    const doc = {
      userId: req.user.id,
      userEmail: req.user.email,
      userName: req.user.name,
      businessName: String(businessName).trim(),
      businessDescription: String(businessDescription).trim(),
      nidOrDocument: String(nidOrDocument || "").trim(),
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
      createdAt: new Date(),
    };
    const inserted = await col("sellerApplications").insertOne(doc);
    await col("users").updateOne(
      { email: req.user.email },
      {
        $set: {
          businessName: doc.businessName,
          businessDescription: doc.businessDescription,
          ...(phone ? { phone: String(phone).trim() } : {}),
          ...(address ? { address: String(address).trim() } : {}),
          updatedAt: new Date(),
        },
      }
    );
    const admins = await col("users").find({ role: "admin" }).toArray();
    await Promise.all(
      admins.map((a) => notify(a.email, "New seller application", `${req.user.name} applied to become a seller.`, "seller"))
    );
    return res.status(201).json({ success: true, message: "Seller application submitted", data: { ...doc, _id: inserted.insertedId } });
  } catch (err) {
    return next(err);
  }
});

router.get("/application/mine", verifyToken, async (req, res, next) => {
  try {
    const data = await col("sellerApplications").findOne(
      { userEmail: req.user.email },
      { sort: { createdAt: -1 } }
    );
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

// Notifications
router.get("/notifications", verifyToken, async (req, res, next) => {
  try {
    const data = await col("notifications")
      .find({ userEmail: req.user.email })
      .sort({ createdAt: -1 })
      .limit(30)
      .toArray();
    return res.json({ success: true, data, unread: data.filter((n) => !n.isRead).length });
  } catch (err) {
    return next(err);
  }
});

router.patch("/notifications/read", verifyToken, async (req, res, next) => {
  try {
    await col("notifications").updateMany(
      { userEmail: req.user.email, isRead: false },
      { $set: { isRead: true } }
    );
    return res.json({ success: true, message: "Notifications marked as read" });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
