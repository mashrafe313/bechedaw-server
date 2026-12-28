const express = require("express");
const { col, toId } = require("../config/db");
const { verifyToken, requireRole } = require("../middleware/auth");

const router = express.Router();

router.get("/", async (req, res, next) => {
  try {
    const filter = req.query.all === "true" ? {} : { isActive: { $ne: false } };
    const categories = await col("categories").find(filter).sort({ name: 1 }).toArray();
    // Listing counts per category via aggregation
    const counts = await col("listings")
      .aggregate([
        { $match: { status: { $in: ["approved", "active"] } } },
        { $group: { _id: "$category", count: { $sum: 1 } } },
      ])
      .toArray();
    const countMap = Object.fromEntries(counts.map((c) => [c._id, c.count]));
    return res.json({
      success: true,
      data: categories.map((c) => ({ ...c, listingCount: countMap[c.name] || 0 })),
    });
  } catch (err) {
    return next(err);
  }
});

router.post("/", verifyToken, requireRole("admin"), async (req, res, next) => {
  try {
    const { name, description, image } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ success: false, message: "Category name is required" });
    const exists = await col("categories").findOne({ name: new RegExp(`^${name.trim()}$`, "i") });
    if (exists) return res.status(409).json({ success: false, message: "Category already exists" });
    const doc = {
      name: name.trim(),
      description: String(description || "").trim(),
      image: String(image || "").trim(),
      isActive: true,
      createdAt: new Date(),
    };
    const inserted = await col("categories").insertOne(doc);
    return res.status(201).json({ success: true, message: "Category created", data: { ...doc, _id: inserted.insertedId } });
  } catch (err) {
    return next(err);
  }
});

router.put("/:id", verifyToken, requireRole("admin"), async (req, res, next) => {
  try {
    const _id = toId(req.params.id);
    if (!_id) return res.status(404).json({ success: false, message: "Category not found" });
    const { name, description, image, isActive } = req.body || {};
    const updates = { updatedAt: new Date() };
    if (name !== undefined) updates.name = String(name).trim();
    if (description !== undefined) updates.description = String(description).trim();
    if (image !== undefined) updates.image = String(image).trim();
    if (isActive !== undefined) updates.isActive = Boolean(isActive);
    await col("categories").updateOne({ _id }, { $set: updates });
    const data = await col("categories").findOne({ _id });
    return res.json({ success: true, message: "Category updated", data });
  } catch (err) {
    return next(err);
  }
});

router.delete("/:id", verifyToken, requireRole("admin"), async (req, res, next) => {
  try {
    const _id = toId(req.params.id);
    const category = _id ? await col("categories").findOne({ _id }) : null;
    if (!category) return res.status(404).json({ success: false, message: "Category not found" });
    const attached = await col("listings").countDocuments({
      category: category.name,
      status: { $ne: "deleted" },
    });
    if (attached > 0) {
      return res.status(409).json({
        success: false,
        message: `Cannot delete: ${attached} listing(s) use this category. Deactivate it instead.`,
      });
    }
    await col("categories").deleteOne({ _id });
    return res.json({ success: true, message: "Category deleted" });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
