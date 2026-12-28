const { MongoClient, ObjectId } = require("mongodb");

let client = null;
let db = null;

async function connectDb() {
  if (db) return db;
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is not configured");
  }
  client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  db = client.db(process.env.DB_NAME || "bechedaw");
  // Helpful indexes (idempotent)
  await Promise.allSettled([
    db.collection("users").createIndex({ email: 1 }, { unique: true }),
    db.collection("listings").createIndex({ status: 1, category: 1, price: 1 }),
    db.collection("listings").createIndex({ title: "text", description: "text" }),
    db.collection("orders").createIndex({ buyerEmail: 1, createdAt: -1 }),
    db.collection("orders").createIndex({ sellerEmail: 1, createdAt: -1 }),
    db.collection("payments").createIndex({ transactionId: 1 }, { unique: true }),
    db.collection("reviews").createIndex({ orderId: 1 }, { unique: true }),
  ]);
  return db;
}

function getDb() {
  if (!db) throw new Error("Database not connected yet");
  return db;
}

function col(name) {
  return getDb().collection(name);
}

function toId(id) {
  try {
    return new ObjectId(String(id));
  } catch {
    return null;
  }
}

module.exports = { connectDb, getDb, col, toId, ObjectId };
