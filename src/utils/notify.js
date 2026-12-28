const { col } = require("../config/db");

async function notify(email, title, message, type = "info") {
  if (!email) return;
  try {
    await col("notifications").insertOne({
      userEmail: String(email).toLowerCase(),
      title,
      message,
      type,
      isRead: false,
      createdAt: new Date(),
    });
  } catch {
    // Notifications must never break the main flow.
  }
}

module.exports = { notify };
