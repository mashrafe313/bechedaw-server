const express = require("express");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { col } = require("../config/db");
const { verifyToken, loadUser, publicUser } = require("../middleware/auth");

const router = express.Router();

function setTokenCookie(res, user) {
  const token = jwt.sign(
    { email: user.email, name: user.name || "", role: user.role || "user" },
    process.env.JWT_SECRET || "dev-secret",
    { expiresIn: "7d" }
  );
  res.cookie("token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

// Exchange a BetterAuth session (verified by the Next.js bridge route and
// signed with TOKEN_BRIDGE_SECRET) for this API's JWT HTTPOnly cookie.
router.post("/token", async (req, res, next) => {
  try {
    const { email, name, exp, signature, role, sellerStatus } = req.body || {};
    if (!email) return res.status(400).json({ success: false, message: "Email is required" });

    const bridgeSecret = process.env.TOKEN_BRIDGE_SECRET;
    if (bridgeSecret) {
      const expected = crypto
        .createHmac("sha256", bridgeSecret)
        .update(`${email}|${name || ""}|${exp}`)
        .digest("hex");
      const valid =
        signature &&
        exp > Date.now() &&
        crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signature)));
      if (!valid) {
        return res.status(401).json({ success: false, message: "Invalid session assertion" });
      }
    }

    let user = await loadUser(email);
    if (!user) {
      // First sign-in before BetterAuth profile sync: create the platform profile.
      const doc = {
        name: name || "",
        email: String(email).toLowerCase(),
        role: role === "seller" ? "seller" : "user",
        sellerStatus: role === "seller" ? sellerStatus || "pending" : null,
        isBanned: false,
        wishlist: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const inserted = await col("users").insertOne(doc);
      user = { ...doc, _id: inserted.insertedId };
    }
    if (user.isBanned) {
      return res.status(403).json({ success: false, message: "Your account has been banned" });
    }
    // Keep role defaults for BetterAuth-created users
    if (!user.role) {
      await col("users").updateOne(
        { _id: user._id },
        { $set: { role: "user", isBanned: false, wishlist: user.wishlist || [] } }
      );
      user.role = "user";
    }
    setTokenCookie(res, user);
    return res.json({ success: true, message: "Token issued", data: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

router.post("/logout", (req, res) => {
  res.clearCookie("token", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  });
  res.json({ success: true, message: "Logged out" });
});

router.get("/me", verifyToken, (req, res) => {
  res.json({ success: true, data: req.user });
});

// Profile management (buyer + seller)
router.patch("/profile", verifyToken, async (req, res, next) => {
  try {
    const allowed = ["name", "image", "phone", "address", "businessName", "businessDescription"];
    const updates = {};
    for (const key of allowed) {
      if (req.body?.[key] !== undefined) updates[key] = String(req.body[key]).trim();
    }
    if (updates.name !== undefined && !updates.name) {
      return res.status(400).json({ success: false, message: "Name cannot be empty" });
    }
    updates.updatedAt = new Date();
    await col("users").updateOne({ email: req.user.email }, { $set: updates });
    const user = await loadUser(req.user.email);
    return res.json({ success: true, message: "Profile updated", data: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

// One-time role seeding for the documented test accounts, guarded by SEED_SECRET.
router.post("/seed-roles", async (req, res, next) => {
  try {
    if (!process.env.SEED_SECRET || req.headers["x-seed-secret"] !== process.env.SEED_SECRET) {
      return res.status(403).json({ success: false, message: "Forbidden" });
    }
    const assignments = [
      ["admin@bechedaw.com", { role: "admin", sellerStatus: null }],
      ["seller@bechedaw.com", { role: "seller", sellerStatus: "approved", businessName: "Demo Seller Store" }],
      ["user@bechedaw.com", { role: "user", sellerStatus: null }],
    ];
    const results = {};
    for (const [email, fields] of assignments) {
      const r = await col("users").updateOne(
        { email },
        { $set: { ...fields, isBanned: false, updatedAt: new Date() } }
      );
      results[email] = r.matchedCount ? "updated" : "not registered yet";
    }
    return res.json({ success: true, data: results });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
