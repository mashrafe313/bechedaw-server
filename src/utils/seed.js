const { col } = require("../config/db");

const CATEGORIES = [
  { name: "Electronics", description: "Phones, laptops, cameras and gadgets", image: "https://images.unsplash.com/photo-1498049794561-7780e7231661?w=800&q=80" },
  { name: "Furniture", description: "Sofas, tables, beds and home furniture", image: "https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=800&q=80" },
  { name: "Vehicles", description: "Motorbikes, bicycles and cars", image: "https://images.unsplash.com/photo-1558981403-c5f9899a28bc?w=800&q=80" },
  { name: "Books", description: "Textbooks, novels and study materials", image: "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=800&q=80" },
  { name: "Fashion", description: "Clothing, shoes, watches and accessories", image: "https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=800&q=80" },
  { name: "Home Appliances", description: "Fridges, ACs, washing machines and more", image: "https://images.unsplash.com/photo-1556911220-bff31c812dba?w=800&q=80" },
  { name: "Sports & Fitness", description: "Cycles, gym gear and outdoor equipment", image: "https://images.unsplash.com/photo-1571019613454-1cb2f99b2d8b?w=800&q=80" },
  { name: "Musical Instruments", description: "Guitars, keyboards and studio gear", image: "https://images.unsplash.com/photo-1511379938547-c1f69419868d?w=800&q=80" },
];

const LISTINGS = [
  ["iPhone 12 (128GB) — Battery Health 89%", "Electronics", 38500, "used", "Dhaka", "https://images.unsplash.com/photo-1607936854279-55e8a4c64888?w=900&q=80", true],
  ["Samsung Galaxy S21 FE 5G", "Electronics", 28900, "like-new", "Chattogram", "https://images.unsplash.com/photo-1610945415295-d9bbf067e59c?w=900&q=80", true],
  ["HP EliteBook 840 G7 Core i5 16GB RAM", "Electronics", 42500, "refurbished", "Dhaka", "https://images.unsplash.com/photo-1496181133206-80ce9b88a853?w=900&q=80", true],
  ["Canon EOS M50 Mirrorless Camera with Kit Lens", "Electronics", 54000, "used", "Sylhet", "https://images.unsplash.com/photo-1516035069371-29a1b244cc32?w=900&q=80", false],
  ["Sony WH-1000XM4 Noise Cancelling Headphones", "Electronics", 18500, "like-new", "Dhaka", "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=900&q=80", false],
  ["3-Seater Fabric Sofa — Almost New", "Furniture", 16000, "like-new", "Dhaka", "https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=900&q=80", true],
  ["Solid Wood Dining Table with 6 Chairs", "Furniture", 22000, "used", "Khulna", "https://images.unsplash.com/photo-1577140917170-285929fb55b7?w=900&q=80", false],
  ["Queen Size Bed Frame with Mattress", "Furniture", 14500, "used", "Rajshahi", "https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?w=900&q=80", false],
  ["Yamaha FZS V3 — 2021 Model, 18k km", "Vehicles", 185000, "used", "Dhaka", "https://images.unsplash.com/photo-1558981403-c5f9899a28bc?w=900&q=80", true],
  ["Phoenix 26-inch Mountain Bike", "Vehicles", 9500, "used", "Barishal", "https://images.unsplash.com/photo-1485965120184-e220f721d03e?w=900&q=80", false],
  ["HSC Science Full Book Set (2024 Edition)", "Books", 1800, "used", "Dhaka", "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=900&q=80", false],
  ["Atomic Habits + Deep Work Bundle", "Books", 650, "like-new", "Chattogram", "https://images.unsplash.com/photo-1512820790803-83ca734da794?w=900&q=80", false],
  ["Nike Air Max Sneakers — UK 9", "Fashion", 5200, "like-new", "Dhaka", "https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=900&q=80", true],
  ["Leather Jacket (Men, Size L)", "Fashion", 3400, "used", "Sylhet", "https://images.unsplash.com/photo-1551028719-00167b16eac5?w=900&q=80", false],
  ["Samsung 253L Double Door Refrigerator", "Home Appliances", 32000, "used", "Dhaka", "https://images.unsplash.com/photo-1571175443880-49e1d25b2bc5?w=900&q=80", false],
  ["Walton 1.5 Ton Split AC — Inverter", "Home Appliances", 46000, "refurbished", "Cumilla", "https://hvacseer.com/wp-content/uploads/2022/08/Newly-installed-air-conditioner-hanging-on-the-beige-wall-of-new-apartment.-1024x683.jpg", true],
  ["Adjustable Dumbbell Set 24kg Pair", "Sports & Fitness", 7800, "like-new", "Dhaka", "https://images.unsplash.com/photo-1638536532686-d610adfc8e5c?w=900&q=80", false],
  ["Yamaha F310 Acoustic Guitar", "Musical Instruments", 11500, "used", "Dhaka", "https://images.unsplash.com/photo-1510915361894-db8b60106cb1?w=900&q=80", false],
];

async function seedIfEmpty() {
  const categoryCount = await col("categories").countDocuments();
  if (categoryCount === 0) {
    await col("categories").insertMany(
      CATEGORIES.map((c) => ({ ...c, isActive: true, createdAt: new Date() }))
    );
    console.log("Seeded categories");
  }
  const listingCount = await col("listings").countDocuments();
  if (listingCount === 0) {
    const now = Date.now();
    await col("listings").insertMany(
      LISTINGS.map(([title, category, price, condition, location, image, isFeatured], i) => ({
        title,
        description: `${title} in ${condition.replace("-", " ")} condition. Carefully used, fully functional, and available for pickup in ${location}. Message the seller for more photos or to arrange a viewing before you buy.`,
        images: [image],
        price,
        category,
        categoryId: category,
        condition,
        location,
        sellerId: "demo-seller",
        sellerEmail: "seller@bechedaw.com",
        sellerName: "Demo Seller",
        status: "approved",
        isFeatured,
        views: 40 + i * 17,
        createdAt: new Date(now - i * 36 * 60 * 60 * 1000),
        updatedAt: new Date(now - i * 36 * 60 * 60 * 1000),
      }))
    );
    console.log("Seeded listings");
  }
}

module.exports = { seedIfEmpty, CATEGORIES };
