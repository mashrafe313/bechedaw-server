const jwt = require("jsonwebtoken");
const { col } = require("../config/db");

// Challenge 3 — JWT verification + role-based authorization.
// BetterAuth owns sign-in on the client; the client bridge mints a signed
// assertion, and this API exchanges it for its own JWT in an HTTPOnly cookie.
// Role and seller status are always read fresh from the users collection,
// never trusted from the request payload.

async function loadUser(email) {
  if (!email) return null;
  return col("users").findOne({ email: String(email).toLowerCase() });
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: String(user._id),
    name: user.name || "",
    email: user.email,
    image: user.image || user.profileImage || "",
    role: user.role || "user",
    sellerStatus: user.sellerStatus || null,
    phone: user.phone || "",
    address: user.address || "",
    businessName: user.businessName || "",
    businessDescription: user.businessDescription || "",
    isBanned: Boolean(user.isBanned),
    wishlist: user.wishlist || [],
  };
}

async function verifyToken(req, res, next) {
  try {
    const token = req.cookies?.token;
    if (!token) {
      return res.status(401).json({ success: false, message: "Unauthorized: please log in" });
    }
    const decoded = jwt.verify(token, process.env.JWT_SECRET || "dev-secret");
    const user = await loadUser(decoded.email);
    if (!user) {
      return res.status(401).json({ success: false, message: "Unauthorized: account not found" });
    }
    if (user.isBanned) {
      return res.status(403).json({ success: false, message: "Your account has been banned" });
    }
    req.user = publicUser(user);
    return next();
  } catch {
    return res.status(401).json({ success: false, message: "Unauthorized: invalid or expired token" });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res
        .status(403)
        .json({ success: false, message: "Forbidden: you do not have access to this resource" });
    }
    return next();
  };
}

function requireApprovedSeller(req, res, next) {
  if (req.user?.role === "admin") return next();
  if (req.user?.role !== "seller" || req.user?.sellerStatus !== "approved") {
    return res.status(403).json({
      success: false,
      message: "Only approved sellers can do this. Your seller account is not approved yet.",
    });
  }
  return next();
}

module.exports = { verifyToken, requireRole, requireApprovedSeller, loadUser, publicUser };
