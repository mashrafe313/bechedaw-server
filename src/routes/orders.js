const express = require("express");
const { col, toId } = require("../config/db");
const { verifyToken, requireRole } = require("../middleware/auth");
const { notify } = require("../utils/notify");

const router = express.Router();

// Create an order. Amount always comes from the database listing,
// never from the frontend.
router.post("/", verifyToken, async (req, res, next) => {
  try {
    const { listingId, shippingAddress } = req.body || {};
    const _id = toId(listingId);
    const listing = _id ? await col("listings").findOne({ _id }) : null;
    if (!listing || !["approved", "active"].includes(listing.status)) {
      return res.status(404).json({ success: false, message: "Listing is not available for purchase" });
    }
    if (listing.sellerEmail === req.user.email) {
      return res.status(400).json({ success: false, message: "You cannot buy your own listing" });
    }
    const existingPaid = await col("orders").findOne({
      listingId: String(listing._id),
      paymentStatus: "paid",
      status: { $nin: ["cancelled", "refunded"] },
    });
    if (existingPaid) {
      return res.status(409).json({ success: false, message: "This item has already been sold" });
    }
    const doc = {
      buyerId: req.user.id,
      buyerEmail: req.user.email,
      buyerName: req.user.name,
      sellerId: listing.sellerId,
      sellerEmail: listing.sellerEmail,
      sellerName: listing.sellerName,
      listingId: String(listing._id),
      listingTitle: listing.title,
      listingImage: listing.images?.[0] || "",
      amount: listing.price,
      status: "pending",
      paymentStatus: "unpaid",
      shippingAddress: String(shippingAddress || req.user.address || "").trim(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const inserted = await col("orders").insertOne(doc);
    await notify(listing.sellerEmail, "New order placed", `Someone ordered "${listing.title}".`, "order");
    return res.status(201).json({ success: true, message: "Order created", data: { ...doc, _id: inserted.insertedId } });
  } catch (err) {
    return next(err);
  }
});

router.get("/mine", verifyToken, async (req, res, next) => {
  try {
    const data = await col("orders").find({ buyerEmail: req.user.email }).sort({ createdAt: -1 }).toArray();
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

router.get("/sales", verifyToken, requireRole("seller", "admin"), async (req, res, next) => {
  try {
    const data = await col("orders").find({ sellerEmail: req.user.email }).sort({ createdAt: -1 }).toArray();
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

router.get("/:id", verifyToken, async (req, res, next) => {
  try {
    const _id = toId(req.params.id);
    const order = _id ? await col("orders").findOne({ _id }) : null;
    if (!order) return res.status(404).json({ success: false, message: "Order not found" });
    const allowed =
      req.user.role === "admin" ||
      order.buyerEmail === req.user.email ||
      order.sellerEmail === req.user.email;
    if (!allowed) return res.status(403).json({ success: false, message: "Forbidden: not your order" });
    const payment = await col("payments").findOne(
      { orderId: String(order._id), status: "paid" },
      { sort: { createdAt: -1 } }
    );
    const review = await col("reviews").findOne({ orderId: String(order._id) });
    return res.json({ success: true, data: order, payment, review });
  } catch (err) {
    return next(err);
  }
});

// Status transitions with role checks:
// seller: confirmed -> shipped; buyer: shipped -> delivered; buyer/seller cancel unpaid/pending.
router.patch("/:id/status", verifyToken, async (req, res, next) => {
  try {
    const _id = toId(req.params.id);
    const order = _id ? await col("orders").findOne({ _id }) : null;
    if (!order) return res.status(404).json({ success: false, message: "Order not found" });
    const { status } = req.body || {};
    const isBuyer = order.buyerEmail === req.user.email;
    const isSeller = order.sellerEmail === req.user.email;
    const isAdmin = req.user.role === "admin";

    const allowed =
      (status === "shipped" && (isSeller || isAdmin) && order.status === "confirmed") ||
      (status === "delivered" && (isBuyer || isSeller || isAdmin) && order.status === "shipped") ||
      (status === "cancelled" && (isBuyer || isSeller || isAdmin) && ["pending", "confirmed"].includes(order.status) && order.paymentStatus !== "paid") ||
      (status === "refunded" && isAdmin);
    if (!allowed) {
      return res.status(400).json({
        success: false,
        message: `Cannot move this order from ${order.status} to ${status}`,
      });
    }
    const updates = { status, updatedAt: new Date() };
    if (status === "refunded") updates.paymentStatus = "refunded";
    await col("orders").updateOne({ _id }, { $set: updates });
    if (status === "delivered") {
      await col("listings").updateOne(
        { _id: toId(order.listingId) },
        { $set: { status: "sold", updatedAt: new Date() } }
      );
    }
    await notify(
      isBuyer ? order.sellerEmail : order.buyerEmail,
      "Order status updated",
      `Order for "${order.listingTitle}" is now ${status}.`,
      "order"
    );
    const data = await col("orders").findOne({ _id });
    return res.json({ success: true, message: `Order marked as ${status}`, data });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
