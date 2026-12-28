const express = require("express");
const { col, toId } = require("../config/db");
const { verifyToken, requireRole, requireApprovedSeller } = require("../middleware/auth");
const { notify } = require("../utils/notify");

const router = express.Router();
const CONDITIONS = ["new", "like-new", "used", "refurbished"];

function listingFields(body, user) {
  return {
    title: String(body.title || "").trim(),
    description: String(body.description || "").trim(),
    images: Array.isArray(body.images) ? body.images.filter(Boolean).slice(0, 6) : [],
    price: Number(body.price),
    category: String(body.category || "").trim(),
    categoryId: String(body.category || "").trim(),
    condition: CONDITIONS.includes(body.condition) ? body.condition : "used",
    location: String(body.location || "").trim(),
    sellerId: user.id,
    sellerEmail: user.email,
    sellerName: user.businessName || user.name || "",
  };
}

function validateListing(data) {
  if (!data.title || data.title.length < 5) return "Title must be at least 5 characters";
  if (!data.description || data.description.length < 20) return "Description must be at least 20 characters";
  if (!data.category) return "Please choose a category";
  if (!data.location) return "Location is required";
  if (!Number.isFinite(data.price) || data.price <= 0) return "Price must be a positive number";
  if (!data.images.length) return "At least one product image is required";
  return null;
}

// Challenge 2 — advanced search, filtering, sorting and pagination,
// all through backend MongoDB queries.
router.get("/", async (req, res, next) => {
  try {
    const {
      search = "",
      category = "",
      condition = "",
      location = "",
      minPrice,
      maxPrice,
      sort = "newest",
      page = 1,
      limit = 9,
      featured,
    } = req.query;

    const filter = { status: { $in: ["approved", "active"] } };
    if (featured === "true") filter.isFeatured = true;
    if (category) filter.category = category;
    if (condition) filter.condition = condition;
    if (location) filter.location = new RegExp(`^${location}$`, "i");
    if (minPrice || maxPrice) {
      filter.price = {};
      if (minPrice) filter.price.$gte = Number(minPrice);
      if (maxPrice) filter.price.$lte = Number(maxPrice);
    }
    if (search) {
      filter.$or = [
        { title: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") },
        { description: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") },
      ];
    }

    const sortMap = {
      newest: { createdAt: -1 },
      "price-low": { price: 1 },
      "price-high": { price: -1 },
      popular: { views: -1 },
    };
    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(24, Math.max(1, Number(limit) || 9));

    const [data, total] = await Promise.all([
      col("listings")
        .find(filter)
        .sort(sortMap[sort] || sortMap.newest)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .toArray(),
      col("listings").countDocuments(filter),
    ]);

    return res.json({
      success: true,
      data,
      pagination: { page: pageNum, limit: limitNum, total, totalPages: Math.ceil(total / limitNum) },
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/mine", verifyToken, requireRole("seller", "admin"), async (req, res, next) => {
  try {
    const data = await col("listings")
      .find({ sellerEmail: req.user.email, status: { $ne: "deleted" } })
      .sort({ createdAt: -1 })
      .toArray();
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const _id = toId(req.params.id);
    if (!_id) return res.status(404).json({ success: false, message: "Listing not found" });
    const listing = await col("listings").findOneAndUpdate(
      { _id, status: { $in: ["approved", "active", "sold"] } },
      { $inc: { views: 1 } },
      { returnDocument: "after" }
    );
    if (!listing) return res.status(404).json({ success: false, message: "Listing not found" });
    const sellerReviews = await col("reviews")
      .find({ sellerEmail: listing.sellerEmail })
      .sort({ createdAt: -1 })
      .limit(10)
      .toArray();
    return res.json({ success: true, data: listing, reviews: sellerReviews });
  } catch (err) {
    return next(err);
  }
});

router.post("/", verifyToken, requireApprovedSeller, async (req, res, next) => {
  try {
    const data = listingFields(req.body || {}, req.user);
    const error = validateListing(data);
    if (error) return res.status(400).json({ success: false, message: error });
    const doc = {
      ...data,
      status: "pending", // admin approval required before it goes public
      isFeatured: false,
      views: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const inserted = await col("listings").insertOne(doc);
    return res.status(201).json({
      success: true,
      message: "Listing submitted for admin approval",
      data: { ...doc, _id: inserted.insertedId },
    });
  } catch (err) {
    return next(err);
  }
});

async function ownListing(req, res) {
  const _id = toId(req.params.id);
  const listing = _id ? await col("listings").findOne({ _id }) : null;
  if (!listing) {
    res.status(404).json({ success: false, message: "Listing not found" });
    return null;
  }
  if (listing.sellerEmail !== req.user.email && req.user.role !== "admin") {
    res.status(403).json({ success: false, message: "Forbidden: not your listing" });
    return null;
  }
  return listing;
}

router.put("/:id", verifyToken, requireApprovedSeller, async (req, res, next) => {
  try {
    const existing = await ownListing(req, res);
    if (!existing) return;
    const data = listingFields({ ...existing, ...(req.body || {}) }, req.user);
    const error = validateListing(data);
    if (error) return res.status(400).json({ success: false, message: error });
    // Editing an approved listing sends it back for moderation, unless sold.
    const status = existing.status === "sold" ? "sold" : "pending";
    await col("listings").updateOne(
      { _id: existing._id },
      { $set: { ...data, status, updatedAt: new Date() } }
    );
    const updated = await col("listings").findOne({ _id: existing._id });
    return res.json({ success: true, message: "Listing updated and sent for review", data: updated });
  } catch (err) {
    return next(err);
  }
});

router.delete("/:id", verifyToken, requireApprovedSeller, async (req, res, next) => {
  try {
    const existing = await ownListing(req, res);
    if (!existing) return;
    // Soft delete so historical orders keep their records intact.
    await col("listings").updateOne(
      { _id: existing._id },
      { $set: { status: "deleted", updatedAt: new Date() } }
    );
    return res.json({ success: true, message: "Listing deleted" });
  } catch (err) {
    return next(err);
  }
});

// Wishlist (save for later)
router.post("/wishlist/toggle", verifyToken, async (req, res, next) => {
  try {
    const listingId = String(req.body?.listingId || "");
    if (!listingId) return res.status(400).json({ success: false, message: "Listing is required" });
    const saved = (req.user.wishlist || []).includes(listingId);
    await col("users").updateOne(
      { email: req.user.email },
      saved ? { $pull: { wishlist: listingId } } : { $addToSet: { wishlist: listingId } }
    );
    return res.json({
      success: true,
      message: saved ? "Removed from wishlist" : "Saved to your wishlist",
      data: { saved: !saved },
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/wishlist/mine", verifyToken, async (req, res, next) => {
  try {
    const ids = (req.user.wishlist || []).map(toId).filter(Boolean);
    const data = await col("listings").find({ _id: { $in: ids } }).toArray();
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
