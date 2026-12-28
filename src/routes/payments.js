const express = require("express");
const crypto = require("crypto");
const { col, toId } = require("../config/db");
const { verifyToken } = require("../middleware/auth");
const { notify } = require("../utils/notify");

const router = express.Router();

function gatewayBase() {
  return process.env.SSLCOMMERZ_SANDBOX === "false"
    ? "https://securepay.sslcommerz.com"
    : "https://sandbox.sslcommerz.com";
}

function clientUrl() {
  return (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim();
}

function serverUrl(req) {
  return process.env.SERVER_URL || `${req.protocol}://${req.get("host")}`;
}

// Start a payment for an order through SSLCommerz (sandbox by default).
// Amount is read from the order in the database, never from the frontend.
router.post("/initiate", verifyToken, async (req, res, next) => {
  try {
    const { orderId, shippingAddress } = req.body || {};
    const _id = toId(orderId);
    const order = _id ? await col("orders").findOne({ _id }) : null;
    if (!order) return res.status(404).json({ success: false, message: "Order not found" });
    if (order.buyerEmail !== req.user.email) {
      return res.status(403).json({ success: false, message: "Forbidden: not your order" });
    }
    if (order.status === "cancelled" || order.paymentStatus === "paid") {
      return res.status(400).json({ success: false, message: "This order cannot be paid" });
    }
    const alreadyPaid = await col("payments").findOne({ orderId: String(order._id), status: "paid" });
    if (alreadyPaid) {
      return res.status(409).json({ success: false, message: "This order has already been paid" });
    }
    if (shippingAddress) {
      await col("orders").updateOne({ _id }, { $set: { shippingAddress: String(shippingAddress).trim() } });
    }

    const transactionId = `BCH-${Date.now()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    await col("payments").insertOne({
      orderId: String(order._id),
      transactionId,
      amount: order.amount,
      method: "SSLCommerz",
      status: "pending",
      buyerEmail: order.buyerEmail,
      sellerEmail: order.sellerEmail,
      createdAt: new Date(),
    });

    const form = new URLSearchParams({
      store_id: process.env.SSLCOMMERZ_STORE_ID || "testbox",
      store_passwd: process.env.SSLCOMMERZ_STORE_PASSWORD || "qwerty",
      total_amount: String(order.amount),
      currency: "BDT",
      tran_id: transactionId,
      success_url: `${serverUrl(req)}/api/payments/success`,
      fail_url: `${serverUrl(req)}/api/payments/fail`,
      cancel_url: `${serverUrl(req)}/api/payments/cancel`,
      ipn_url: `${serverUrl(req)}/api/payments/ipn`,
      product_name: order.listingTitle.slice(0, 80),
      product_category: "Pre-owned goods",
      product_profile: "general",
      cus_name: req.user.name || "Bechedaw Buyer",
      cus_email: req.user.email,
      cus_add1: String(shippingAddress || req.user.address || "Dhaka"),
      cus_city: "Dhaka",
      cus_country: "Bangladesh",
      cus_phone: req.user.phone || "01700000000",
      shipping_method: "Courier",
      ship_name: req.user.name || "Bechedaw Buyer",
      ship_add1: String(shippingAddress || req.user.address || "Dhaka"),
      ship_city: "Dhaka",
      ship_country: "Bangladesh",
      ship_state: "Dhaka",
      ship_postcode: "1000",
      value_a: String(order._id),
    });

    const gatewayRes = await fetch(`${gatewayBase()}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const gateway = await gatewayRes.json().catch(() => ({}));
    if (gateway.status !== "SUCCESS" || !gateway.GatewayPageURL) {
      await col("payments").updateOne(
        { transactionId },
        { $set: { status: "failed", gatewayResponse: gateway } }
      );
      return res.status(502).json({
        success: false,
        message: gateway.failedreason || "Payment gateway could not start the session",
      });
    }
    return res.json({
      success: true,
      message: "Redirecting to secure payment",
      data: { gatewayUrl: gateway.GatewayPageURL, transactionId },
    });
  } catch (err) {
    return next(err);
  }
});

async function verifyWithGateway(valId) {
  if (!valId) return null;
  const params = new URLSearchParams({
    val_id: valId,
    store_id: process.env.SSLCOMMERZ_STORE_ID || "testbox",
    store_passwd: process.env.SSLCOMMERZ_STORE_PASSWORD || "qwerty",
    format: "json",
  });
  const res = await fetch(`${gatewayBase()}/validator/api/validationserverAPI.php?${params}`);
  return res.json().catch(() => null);
}

async function settlePayment(body, outcome) {
  const transactionId = body.tran_id;
  if (!transactionId) return null;
  const payment = await col("payments").findOne({ transactionId });
  if (!payment) return null;
  if (payment.status === "paid") return payment; // duplicate callback guard

  if (outcome === "success") {
    // Server-side verification with the gateway before trusting the callback.
    const validation = await verifyWithGateway(body.val_id);
    const verified =
      validation &&
      ["VALID", "VALIDATED"].includes(validation.status) &&
      Number(validation.amount) === Number(payment.amount) &&
      validation.tran_id === transactionId;
    if (!verified) {
      await col("payments").updateOne(
        { transactionId },
        { $set: { status: "failed", gatewayResponse: { callback: body, validation } } }
      );
      return { ...payment, status: "failed" };
    }
    await col("payments").updateOne(
      { transactionId },
      { $set: { status: "paid", gatewayResponse: validation, paidAt: new Date() } }
    );
    await col("orders").updateOne(
      { _id: toId(payment.orderId) },
      { $set: { paymentStatus: "paid", status: "confirmed", updatedAt: new Date() } }
    );
    const order = await col("orders").findOne({ _id: toId(payment.orderId) });
    if (order) {
      await col("listings").updateOne(
        { _id: toId(order.listingId) },
        { $set: { status: "sold", updatedAt: new Date() } }
      );
      await notify(order.buyerEmail, "Payment successful", `Payment for "${order.listingTitle}" is confirmed.`, "payment");
      await notify(order.sellerEmail, "Order paid", `"${order.listingTitle}" has been paid for. Please ship it.`, "payment");
    }
    return { ...payment, status: "paid" };
  }

  await col("payments").updateOne(
    { transactionId },
    { $set: { status: "failed", gatewayResponse: body } }
  );
  await col("orders").updateOne(
    { _id: toId(payment.orderId), paymentStatus: { $ne: "paid" } },
    { $set: { paymentStatus: "failed", updatedAt: new Date() } }
  );
  return { ...payment, status: "failed" };
}

function callbackHandler(outcome) {
  return async (req, res, next) => {
    try {
      const payment = await settlePayment(req.body || {}, outcome);
      const orderId = payment?.orderId || req.body?.value_a || "";
      const target = orderId
        ? `${clientUrl()}/dashboard/user/orders/${orderId}?payment=${outcome === "success" && payment?.status === "paid" ? "success" : "failed"}`
        : `${clientUrl()}/dashboard/user/orders?payment=failed`;
      return res.redirect(target);
    } catch (err) {
      return next(err);
    }
  };
}

router.post("/success", express.urlencoded({ extended: true }), callbackHandler("success"));
router.post("/fail", express.urlencoded({ extended: true }), callbackHandler("fail"));
router.post("/cancel", express.urlencoded({ extended: true }), callbackHandler("cancel"));
router.post("/ipn", express.urlencoded({ extended: true }), async (req, res, next) => {
  try {
    await settlePayment(req.body || {}, req.body?.status === "VALID" ? "success" : "fail");
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

router.get("/mine", verifyToken, async (req, res, next) => {
  try {
    const filter =
      req.user.role === "admin"
        ? {}
        : { $or: [{ buyerEmail: req.user.email }, { sellerEmail: req.user.email }] };
    const data = await col("payments").find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
