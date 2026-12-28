const express = require("express");
const { col, toId } = require("../config/db");
const { verifyToken } = require("../middleware/auth");
const { notify } = require("../utils/notify");

const router = express.Router();

router.post("/", verifyToken, async (req, res, next) => {
  try {
    const { orderId, rating, comment } = req.body || {};
    const _id = toId(orderId);
    const order = _id ? await col("orders").findOne({ _id }) : null;
    if (!order) return res.status(404).json({ success: false, message: "Order not found" });
    if (order.buyerEmail !== req.user.email) {
      return res.status(403).json({ success: false, message: "You can only review your own orders" });
    }
    if (order.status !== "delivered") {
      return res.status(400).json({ success: false, message: "Only delivered orders can be reviewed" });
    }
    const score = Number(rating);
    if (!Number.isInteger(score) || score < 1 || score > 5) {
      return res.status(400).json({ success: false, message: "Rating must be between 1 and 5" });
    }
    if (!String(comment || "").trim()) {
      return res.status(400).json({ success: false, message: "Please write a short review" });
    }
    const existing = await col("reviews").findOne({ orderId: String(order._id) });
    if (existing) {
      return res.status(409).json({ success: false, message: "You have already reviewed this order" });
    }
    const doc = {
      orderId: String(order._id),
      listingId: order.listingId,
      listingTitle: order.listingTitle,
      reviewerId: req.user.id,
      reviewerEmail: req.user.email,
      reviewerName: req.user.name,
      reviewerImage: req.user.image || "",
      sellerId: order.sellerId,
      sellerEmail: order.sellerEmail,
      rating: score,
      comment: String(comment).trim(),
      createdAt: new Date(),
    };
    const inserted = await col("reviews").insertOne(doc);
    await notify(order.sellerEmail, "New review received", `You received a ${score}-star review.`, "review");
    return res.status(201).json({ success: true, message: "Review submitted", data: { ...doc, _id: inserted.insertedId } });
  } catch (err) {
    return next(err);
  }
});

router.get("/mine", verifyToken, async (req, res, next) => {
  try {
    const data = await col("reviews").find({ reviewerEmail: req.user.email }).sort({ createdAt: -1 }).toArray();
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

router.get("/seller/:email", async (req, res, next) => {
  try {
    const data = await col("reviews")
      .find({ sellerEmail: req.params.email.toLowerCase() })
      .sort({ createdAt: -1 })
      .toArray();
    const average = data.length
      ? Math.round((data.reduce((sum, r) => sum + r.rating, 0) / data.length) * 10) / 10
      : 0;
    return res.json({ success: true, data, average, total: data.length });
  } catch (err) {
    return next(err);
  }
});

// Latest reviews for the homepage testimonials section
router.get("/", async (req, res, next) => {
  try {
    const data = await col("reviews").find({}).sort({ createdAt: -1 }).limit(6).toArray();
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
