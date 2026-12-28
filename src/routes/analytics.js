const express = require("express");
const { col } = require("../config/db");
const { verifyToken, requireRole } = require("../middleware/auth");

const router = express.Router();

// Challenge 4 — advanced analytics with MongoDB aggregation pipelines.

function monthlyTrend(collection, match = {}, amountField = null) {
  const group = {
    _id: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" } },
    count: { $sum: 1 },
  };
  if (amountField) group.amount = { $sum: `$${amountField}` };
  return col(collection)
    .aggregate([
      { $match: match },
      { $group: group },
      { $sort: { "_id.year": 1, "_id.month": 1 } },
      {
        $project: {
          _id: 0,
          month: {
            $concat: [
              { $toString: "$_id.year" },
              "-",
              {
                $cond: [
                  { $lt: ["$_id.month", 10] },
                  { $concat: ["0", { $toString: "$_id.month" }] },
                  { $toString: "$_id.month" },
                ],
              },
            ],
          },
          count: 1,
          amount: { $ifNull: ["$amount", 0] },
        },
      },
    ])
    .toArray();
}

router.get("/admin", verifyToken, requireRole("admin"), async (req, res, next) => {
  try {
    const [
      userStats,
      listingStats,
      orderStats,
      revenueStats,
      categoryStats,
      applicationStats,
      monthlyOrders,
      monthlyListings,
      monthlyRevenue,
    ] = await Promise.all([
      col("users")
        .aggregate([
          {
            $group: {
              _id: "$role",
              count: { $sum: 1 },
              pendingSellers: {
                $sum: { $cond: [{ $eq: ["$sellerStatus", "pending"] }, 1, 0] },
              },
            },
          },
        ])
        .toArray(),
      col("listings")
        .aggregate([
          { $match: { status: { $ne: "deleted" } } },
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ])
        .toArray(),
      col("orders")
        .aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }])
        .toArray(),
      col("payments")
        .aggregate([
          { $match: { status: "paid" } },
          { $group: { _id: null, totalRevenue: { $sum: "$amount" }, transactions: { $sum: 1 } } },
        ])
        .toArray(),
      col("listings")
        .aggregate([
          { $match: { status: { $in: ["approved", "active", "sold"] } } },
          { $group: { _id: "$category", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 8 },
          { $project: { _id: 0, category: "$_id", count: 1 } },
        ])
        .toArray(),
      col("sellerApplications")
        .aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }])
        .toArray(),
      monthlyTrend("orders", {}, "amount"),
      monthlyTrend("listings", { status: { $ne: "deleted" } }),
      monthlyTrend("payments", { status: "paid" }, "amount"),
    ]);

    const byKey = (rows) => Object.fromEntries(rows.map((r) => [r._id || "unknown", r.count]));
    const users = byKey(userStats);
    return res.json({
      success: true,
      data: {
        totalUsers: userStats.reduce((s, r) => s + r.count, 0),
        usersByRole: users,
        totalSellers: users.seller || 0,
        pendingSellers: userStats.reduce((s, r) => s + (r.pendingSellers || 0), 0),
        listingsByStatus: byKey(listingStats),
        totalListings: listingStats.reduce((s, r) => s + r.count, 0),
        ordersByStatus: byKey(orderStats),
        totalOrders: orderStats.reduce((s, r) => s + r.count, 0),
        totalRevenue: revenueStats[0]?.totalRevenue || 0,
        transactions: revenueStats[0]?.transactions || 0,
        popularCategories: categoryStats,
        applicationsByStatus: byKey(applicationStats),
        monthlyOrders,
        monthlyListings,
        monthlyRevenue,
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/seller", verifyToken, requireRole("seller", "admin"), async (req, res, next) => {
  try {
    const email = req.user.email;
    const [listingStats, salesStats, revenue, monthlySales, categoryStats] = await Promise.all([
      col("listings")
        .aggregate([
          { $match: { sellerEmail: email, status: { $ne: "deleted" } } },
          { $group: { _id: "$status", count: { $sum: 1 }, views: { $sum: "$views" } } },
        ])
        .toArray(),
      col("orders")
        .aggregate([
          { $match: { sellerEmail: email } },
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ])
        .toArray(),
      col("payments")
        .aggregate([
          { $match: { sellerEmail: email, status: "paid" } },
          { $group: { _id: null, totalRevenue: { $sum: "$amount" }, sales: { $sum: 1 } } },
        ])
        .toArray(),
      monthlyTrend("orders", { sellerEmail: email }, "amount"),
      col("listings")
        .aggregate([
          { $match: { sellerEmail: email, status: { $ne: "deleted" } } },
          { $group: { _id: "$category", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $project: { _id: 0, category: "$_id", count: 1 } },
        ])
        .toArray(),
    ]);
    const recentOrders = await col("orders")
      .find({ sellerEmail: email })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray();
    return res.json({
      success: true,
      data: {
        listingsByStatus: Object.fromEntries(listingStats.map((r) => [r._id, r.count])),
        totalListings: listingStats.reduce((s, r) => s + r.count, 0),
        totalViews: listingStats.reduce((s, r) => s + (r.views || 0), 0),
        ordersByStatus: Object.fromEntries(salesStats.map((r) => [r._id, r.count])),
        totalOrders: salesStats.reduce((s, r) => s + r.count, 0),
        pendingShipments: salesStats.find((r) => r._id === "confirmed")?.count || 0,
        totalRevenue: revenue[0]?.totalRevenue || 0,
        monthlySales,
        categories: categoryStats,
        recentOrders,
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/user", verifyToken, async (req, res, next) => {
  try {
    const email = req.user.email;
    const [orderStats, spent] = await Promise.all([
      col("orders")
        .aggregate([
          { $match: { buyerEmail: email } },
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ])
        .toArray(),
      col("payments")
        .aggregate([
          { $match: { buyerEmail: email, status: "paid" } },
          { $group: { _id: null, totalSpent: { $sum: "$amount" } } },
        ])
        .toArray(),
    ]);
    const [recentOrders, recentReviews] = await Promise.all([
      col("orders").find({ buyerEmail: email }).sort({ createdAt: -1 }).limit(5).toArray(),
      col("reviews").find({ reviewerEmail: email }).sort({ createdAt: -1 }).limit(5).toArray(),
    ]);
    return res.json({
      success: true,
      data: {
        totalOrders: orderStats.reduce((s, r) => s + r.count, 0),
        ordersByStatus: Object.fromEntries(orderStats.map((r) => [r._id, r.count])),
        totalSpent: spent[0]?.totalSpent || 0,
        wishlistCount: (req.user.wishlist || []).length,
        recentOrders,
        recentReviews,
      },
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
