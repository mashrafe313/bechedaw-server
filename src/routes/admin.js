const express = require("express");
const { col, toId } = require("../config/db");
const { verifyToken, requireRole, publicUser } = require("../middleware/auth");
const { notify } = require("../utils/notify");

const router = express.Router();
router.use(verifyToken, requireRole("admin"));

// ---- Users ----
router.get("/users", async (req, res, next) => {
  try {
    const { search = "", role = "" } = req.query;
    const filter = {};
    if (role) filter.role = role;
    if (search) {
      filter.$or = [
        { name: new RegExp(search, "i") },
        { email: new RegExp(search, "i") },
      ];
    }
    const users = await col("users").find(filter).sort({ createdAt: -1 }).limit(200).toArray();
    return res.json({ success: true, data: users.map(publicUser) });
  } catch (err) {
    return next(err);
  }
});

router.get("/users/:email", async (req, res, next) => {
  try {
    const user = await col("users").findOne({ email: req.params.email.toLowerCase() });
    if (!user) return res.status(404).json({ success: false, message: "User not found" });
    const [orders, listings] = await Promise.all([
      col("orders").find({ buyerEmail: user.email }).sort({ createdAt: -1 }).toArray(),
      col("listings").find({ sellerEmail: user.email }).sort({ createdAt: -1 }).toArray(),
    ]);
    return res.json({ success: true, data: publicUser(user), orders, listings });
  } catch (err) {
    return next(err);
  }
});

router.patch("/users/:email/ban", async (req, res, next) => {
  try {
    const email = req.params.email.toLowerCase();
    if (email === req.user.email) {
      return res.status(400).json({ success: false, message: "You cannot ban yourself" });
    }
    const isBanned = Boolean(req.body?.isBanned);
    await col("users").updateOne({ email }, { $set: { isBanned, updatedAt: new Date() } });
    return res.json({ success: true, message: isBanned ? "User banned" : "User unbanned" });
  } catch (err) {
    return next(err);
  }
});

router.patch("/users/:email/promote-seller", async (req, res, next) => {
  try {
    const email = req.params.email.toLowerCase();
    await col("users").updateOne(
      { email },
      { $set: { role: "seller", sellerStatus: "approved", updatedAt: new Date() } }
    );
    await notify(email, "You are now a seller", "An admin promoted your account to approved seller.", "seller");
    return res.json({ success: true, message: "User promoted to approved seller" });
  } catch (err) {
    return next(err);
  }
});

// ---- Sellers & applications ----
router.get("/sellers", async (req, res, next) => {
  try {
    const filter = { role: "seller" };
    if (req.query.sellerStatus) filter.sellerStatus = req.query.sellerStatus;
    const sellers = await col("users").find(filter).sort({ createdAt: -1 }).toArray();
    return res.json({ success: true, data: sellers.map(publicUser) });
  } catch (err) {
    return next(err);
  }
});

router.get("/seller-applications", async (req, res, next) => {
  try {
    const filter = req.query.status ? { status: req.query.status } : {};
    const data = await col("sellerApplications").find(filter).sort({ createdAt: -1 }).toArray();
    // Also surface direct seller registrations waiting for approval
    const pendingRegistrations = await col("users")
      .find({ role: "seller", sellerStatus: "pending" })
      .toArray();
    return res.json({
      success: true,
      data,
      pendingRegistrations: pendingRegistrations.map(publicUser),
    });
  } catch (err) {
    return next(err);
  }
});

router.patch("/seller-applications/:id", async (req, res, next) => {
  try {
    const _id = toId(req.params.id);
    const application = _id ? await col("sellerApplications").findOne({ _id }) : null;
    if (!application) return res.status(404).json({ success: false, message: "Application not found" });
    const { status } = req.body || {};
    if (!["approved", "rejected"].includes(status)) {
      return res.status(400).json({ success: false, message: "Status must be approved or rejected" });
    }
    await col("sellerApplications").updateOne(
      { _id },
      { $set: { status, reviewedBy: req.user.email, reviewedAt: new Date() } }
    );
    if (status === "approved") {
      await col("users").updateOne(
        { email: application.userEmail },
        {
          $set: {
            role: "seller",
            sellerStatus: "approved",
            businessName: application.businessName,
            businessDescription: application.businessDescription,
            updatedAt: new Date(),
          },
        }
      );
    }
    await notify(
      application.userEmail,
      status === "approved" ? "Seller application approved" : "Seller application rejected",
      status === "approved"
        ? "Welcome aboard! You can now create listings."
        : "Your seller application was not approved this time.",
      "seller"
    );
    return res.json({ success: true, message: `Application ${status}` });
  } catch (err) {
    return next(err);
  }
});

// Approve/reject a direct seller registration
router.patch("/sellers/:email/status", async (req, res, next) => {
  try {
    const email = req.params.email.toLowerCase();
    const { sellerStatus } = req.body || {};
    if (!["approved", "rejected", "pending"].includes(sellerStatus)) {
      return res.status(400).json({ success: false, message: "Invalid seller status" });
    }
    await col("users").updateOne(
      { email },
      { $set: { role: "seller", sellerStatus, updatedAt: new Date() } }
    );
    await notify(email, "Seller status updated", `Your seller status is now ${sellerStatus}.`, "seller");
    return res.json({ success: true, message: `Seller ${sellerStatus}` });
  } catch (err) {
    return next(err);
  }
});

// ---- Listings moderation ----
router.get("/listings", async (req, res, next) => {
  try {
    const { search = "", status = "", sort = "newest" } = req.query;
    const filter = { status: { $ne: "deleted" } };
    if (status) filter.status = status;
    if (search) filter.title = new RegExp(search, "i");
    const sortMap = { newest: { createdAt: -1 }, popular: { views: -1 }, "price-high": { price: -1 }, "price-low": { price: 1 } };
    const data = await col("listings").find(filter).sort(sortMap[sort] || sortMap.newest).limit(200).toArray();
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

router.patch("/listings/:id", async (req, res, next) => {
  try {
    const _id = toId(req.params.id);
    const listing = _id ? await col("listings").findOne({ _id }) : null;
    if (!listing) return res.status(404).json({ success: false, message: "Listing not found" });
    const { status, isFeatured } = req.body || {};
    const updates = { updatedAt: new Date() };
    if (status !== undefined) {
      if (!["approved", "active", "rejected", "pending", "sold", "deleted"].includes(status)) {
        return res.status(400).json({ success: false, message: "Invalid listing status" });
      }
      updates.status = status;
    }
    if (isFeatured !== undefined) updates.isFeatured = Boolean(isFeatured);
    await col("listings").updateOne({ _id }, { $set: updates });
    if (status === "approved" || status === "rejected") {
      await notify(
        listing.sellerEmail,
        status === "approved" ? "Listing approved" : "Listing rejected",
        `"${listing.title}" was ${status} by the admin.`,
        "listing"
      );
    }
    const data = await col("listings").findOne({ _id });
    return res.json({ success: true, message: "Listing updated", data });
  } catch (err) {
    return next(err);
  }
});

// ---- Orders, transactions, reviews ----
router.get("/orders", async (req, res, next) => {
  try {
    const { search = "", status = "", paymentStatus = "" } = req.query;
    const filter = {};
    if (status) filter.status = status;
    if (paymentStatus) filter.paymentStatus = paymentStatus;
    if (search) {
      filter.$or = [
        { listingTitle: new RegExp(search, "i") },
        { buyerEmail: new RegExp(search, "i") },
        { sellerEmail: new RegExp(search, "i") },
      ];
      const byId = toId(search);
      if (byId) filter.$or.push({ _id: byId });
    }
    const data = await col("orders").find(filter).sort({ createdAt: -1 }).limit(200).toArray();
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

router.get("/transactions", async (req, res, next) => {
  try {
    const data = await col("payments").find({}).sort({ createdAt: -1 }).limit(200).toArray();
    const revenue = await col("payments")
      .aggregate([
        { $match: { status: "paid" } },
        { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } },
      ])
      .toArray();
    return res.json({ success: true, data, revenue: revenue[0] || { total: 0, count: 0 } });
  } catch (err) {
    return next(err);
  }
});

router.get("/reviews", async (req, res, next) => {
  try {
    const data = await col("reviews").find({}).sort({ createdAt: -1 }).limit(200).toArray();
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

router.delete("/reviews/:id", async (req, res, next) => {
  try {
    const _id = toId(req.params.id);
    if (!_id) return res.status(404).json({ success: false, message: "Review not found" });
    await col("reviews").deleteOne({ _id });
    return res.json({ success: true, message: "Review removed" });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
