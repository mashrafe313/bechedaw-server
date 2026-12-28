# Bechedaw.com — Server

Express + MongoDB API for **Bechedaw.com**, a role-based community buy & sell
marketplace for pre-owned goods. The client lives in its own repository.

**Live API:** https://bechedaw-server-kbpx.onrender.com
**Client repository:** https://github.com/mashrafe313/bechedaw-client
**Live site:** https://bechedaw-client-professionals8.vercel.app

## Features

- **Modular Express architecture** — config, middleware, routes and utils.
- **JWT RBAC** — BetterAuth session bridge mints an HTTPOnly JWT cookie;
  role/seller-status middleware protects every route, pending sellers are
  blocked from seller APIs, and ownership checks stop cross-user access.
- **8 MongoDB collections** — users, categories, listings, orders, payments,
  reviews, sellerApplications, notifications.
- **Listings** with admin moderation, featured flags, view counts, advanced
  search/filter/sort/pagination through MongoDB queries.
- **SSLCommerz payments** — unique transaction IDs, server-side validation,
  duplicate-payment prevention, IPN + success/fail/cancel callbacks.
- **Bechedaw Assistant** — Gemini chat endpoint (key stays server-side) that
  recommends only real listings, with a data-driven fallback.
- **Aggregation analytics** — admin/seller/user statistics and monthly
  trends using `$match`, `$group`, `$project` and `$sort` pipelines.
- **Seed catalogue** — categories and starter listings created on first boot.

## Environment Variables

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` / `DB_NAME` | MongoDB Atlas connection (database `bechedaw`) |
| `JWT_SECRET` | Signs API JWT cookies |
| `TOKEN_BRIDGE_SECRET` | Shared secret with the client |
| `CLIENT_URL` | Deployed client origin(s) for CORS and payment redirects |
| `GEMINI_API_KEY` | Google Gemini key for the AI assistant |
| `SSLCOMMERZ_STORE_ID` / `SSLCOMMERZ_STORE_PASSWORD` / `SSLCOMMERZ_SANDBOX` | Payment gateway credentials |
| `SEED_SECRET` | Guards the one-time test-account role seeding endpoint |

## Run Locally

```bash
npm install
cp .env.example .env   # fill in values
npm start              # http://localhost:5000
```

## NPM Packages Used

express, mongodb, jsonwebtoken, cors, cookie-parser, dotenv
