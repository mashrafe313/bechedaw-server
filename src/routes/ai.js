const express = require("express");
const { col } = require("../config/db");

const router = express.Router();

// Challenge 1 — Bechedaw Assistant (mandatory AI integration).
// Gemini is called from the backend only; the API key never reaches the
// browser. Recommendations always come from real platform listings — the
// assistant is instructed never to invent products, prices or availability.
// If no Gemini key is configured, a data-driven fallback answers from the
// same live listings so the feature never breaks.

const CATEGORY_HINTS = [
  ["Electronics", ["phone", "iphone", "samsung", "laptop", "camera", "headphone", "computer", "mobile", "gadget"]],
  ["Furniture", ["sofa", "table", "chair", "bed", "furniture", "wardrobe", "desk"]],
  ["Vehicles", ["bike", "motorbike", "motorcycle", "car", "bicycle", "cycle", "scooter"]],
  ["Books", ["book", "novel", "textbook", "hsc", "ssc", "study"]],
  ["Fashion", ["shoe", "sneaker", "jacket", "dress", "watch", "shirt", "fashion", "clothing"]],
  ["Home Appliances", ["fridge", "refrigerator", "ac", "air conditioner", "washing", "oven", "appliance"]],
  ["Sports & Fitness", ["dumbbell", "gym", "fitness", "sports", "treadmill"]],
  ["Musical Instruments", ["guitar", "keyboard", "piano", "instrument", "music"]],
];
const LOCATIONS = ["Dhaka", "Chattogram", "Sylhet", "Khulna", "Rajshahi", "Barishal", "Cumilla", "Rangpur", "Mymensingh"];

function parseIntent(message) {
  const text = message.toLowerCase();
  const budgetMatch = text.match(/(?:under|below|within|max|budget(?: of)?)\s*(?:tk|bdt|৳)?\s*([\d,]+)/i);
  const category = CATEGORY_HINTS.find(([, words]) => words.some((w) => text.includes(w)))?.[0] || "";
  const location = LOCATIONS.find((l) => text.includes(l.toLowerCase())) || "";
  const condition = text.includes("like new") || text.includes("like-new")
    ? "like-new"
    : text.includes("refurbished")
      ? "refurbished"
      : text.includes("brand new") || text.includes(" new ")
        ? "new"
        : text.includes("used")
          ? "used"
          : "";
  return {
    budget: budgetMatch ? Number(budgetMatch[1].replace(/,/g, "")) : null,
    category,
    location,
    condition,
  };
}

async function findListings(message, intent) {
  const filter = { status: { $in: ["approved", "active"] } };
  if (intent.category) filter.category = intent.category;
  if (intent.location) filter.location = intent.location;
  if (intent.condition) filter.condition = intent.condition;
  if (intent.budget) filter.price = { $lte: intent.budget };

  let listings = await col("listings").find(filter).sort({ views: -1 }).limit(6).toArray();
  if (!listings.length) {
    // Relax filters step by step rather than inventing results.
    const relaxed = { status: { $in: ["approved", "active"] } };
    if (intent.category) relaxed.category = intent.category;
    if (intent.budget) relaxed.price = { $lte: intent.budget };
    listings = await col("listings").find(relaxed).sort({ views: -1 }).limit(6).toArray();
  }
  if (!listings.length) {
    const words = message.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
    if (words.length) {
      listings = await col("listings")
        .find({
          status: { $in: ["approved", "active"] },
          $or: words.map((w) => ({ title: new RegExp(w, "i") })),
        })
        .limit(6)
        .toArray();
    }
  }
  return listings;
}

function fallbackReply(message, listings, intent) {
  const text = message.toLowerCase();
  if (/\b(hi|hello|hey)\b/.test(text) && text.length < 30) {
    return "Hello! I'm the Bechedaw Assistant. Tell me what you're looking for — for example, \"a used iPhone under 40,000 BDT in Dhaka\" — and I'll find real listings for you.";
  }
  if (text.includes("sell") || text.includes("become a seller")) {
    return "To sell on Bechedaw: register and choose \"I want to Sell\", or use Become a Seller from your dashboard. An admin reviews your application, and once approved you can create listings. Each listing is also moderated before it appears publicly.";
  }
  if (text.includes("pay") || text.includes("payment") || text.includes("sslcommerz") || text.includes("stripe")) {
    return "Payments are handled securely through SSLCommerz. Click Buy Now on a listing, confirm your shipping address, and you'll be redirected to the gateway. After successful payment your order is confirmed and the seller ships your item.";
  }
  if (text.includes("review") || text.includes("rating")) {
    return "After your order is delivered, you can leave a 1–5 star review for the seller from My Orders. Reviews build each seller's trust score, and each delivered order can be reviewed once.";
  }
  if (text.includes("condition")) {
    return "Listing conditions on Bechedaw: New (unused), Like-new (barely used), Used (normal signs of use), and Refurbished (restored to working order). Always check the photos and description before buying.";
  }
  if (!listings.length) {
    return "I couldn't find a matching listing right now. Try widening your budget, removing the location, or browsing a category like Electronics or Furniture — new items are approved every day.";
  }
  const parts = [];
  if (intent.category) parts.push(intent.category);
  if (intent.budget) parts.push(`under ৳${intent.budget.toLocaleString()}`);
  if (intent.location) parts.push(`in ${intent.location}`);
  const summary = listings
    .slice(0, 3)
    .map((l) => `• ${l.title} — ৳${Number(l.price).toLocaleString()} (${l.condition}, ${l.location})`)
    .join("\n");
  return `Here are real listings${parts.length ? ` for ${parts.join(" ")}` : ""}:\n${summary}\nTap a card below to see full details, seller reviews, and the Buy Now option.`;
}

async function geminiReply(message, listings) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const catalogue = listings.length
    ? listings
        .map(
          (l) =>
            `- ${l.title} | ৳${l.price} | ${l.category} | condition: ${l.condition} | ${l.location} | seller: ${l.sellerName || "verified seller"}`
        )
        .join("\n")
    : "(no matching listings found)";
  const prompt = `You are Bechedaw Assistant, the friendly AI shopping assistant for Bechedaw.com, a Bangladeshi community marketplace for pre-owned goods. Prices are in BDT (৳).

Rules:
- Recommend ONLY from the real listings below. Never invent listings, prices, sellers or availability.
- If nothing matches, say so and suggest adjusting budget/category/location.
- You can explain conditions (new, like-new, used, refurbished), how selling works (register as seller, admin approval, moderated listings), payments (SSLCommerz secure checkout), and reviews (after delivery, 1-5 stars).
- Keep answers short, warm and helpful. Mention prices with ৳.

Matching live listings:
${catalogue}

User message: ${message}`;

  const models = [
    process.env.GEMINI_MODEL,
    "gemini-2.5-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
    "gemini-2.0-flash",
    "gemini-2.5-flash",
    "gemini-1.5-flash",
  ].filter(Boolean);
  let res = null;
  let lastStatus = 0;
  for (const model of [...new Set(models)]) {
    res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
      {
        method: "POST",
        signal: AbortSignal.timeout(25000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.6, maxOutputTokens: 500 },
        }),
      }
    );
    if (res.ok) break;
    lastStatus = res.status;
    console.error(`Gemini model ${model} failed (${res.status})`);
  }
  if (!res || !res.ok) throw new Error(`Gemini request failed (${lastStatus})`);
  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || null;
}

router.post("/chat", async (req, res, next) => {
  try {
    const message = String(req.body?.message || "").trim();
    if (!message) return res.status(400).json({ success: false, message: "Message is required" });
    if (message.length > 1000) {
      return res.status(400).json({ success: false, message: "Message is too long" });
    }
    const intent = parseIntent(message);
    const listings = await findListings(message, intent);
    let reply = null;
    let source = "bechedaw-data";
    try {
      reply = await geminiReply(message, listings);
      if (reply) source = "gemini";
    } catch (err) {
      console.error('Gemini fallback:', err.message);
      reply = null; // graceful fallback below
    }
    if (!reply) reply = fallbackReply(message, listings, intent);
    return res.json({ success: true, data: { reply, listings, source } });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
