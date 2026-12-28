# PizzaHub — Backend API Server

A secure, role-based REST API for **PizzaHub — Pizza Ordering & Delivery Platform**, built with **Express.js**, **TypeScript**, **MongoDB**, **Better Auth**, **JWT**, **Stripe Checkout Webhooks**, and **ImgBB**.

## Links
- **Live Website:** `https://pizzahub-client-dusky.vercel.app/` *(update after deployment)*
- **Live API:** `https://api.pizzahub.atiqulhb.com` *(update after deployment)*
- **Client Repository:** `https://github.com/atiqulhb/pizzahub-client`
- **Server Repository:** `https://github.com/atiqulhb/pizzahub-server`

## Core Features
- **Authentication & Authorization:** Better Auth with MongoDB adapter (email/password + Google OAuth), blocking public creation of `admin` accounts via `databaseHooks`.
- **JWT Security Layer:** Dedicated `/api/token` exchange endpoint issuing signed JWTs (`Authorization: Bearer <token>`) verified by `verifyJWT` middleware on every protected endpoint, re-fetching fresh user role, block status, and subscription plan from MongoDB.
- **Role-Based Access Control:** Strict server-side middleware (`requireRole`, `requireNotBlocked`) separating `customer`, `vendor`, and `admin` permissions plus resource ownership verification.
- **Exact 4 Business Collections:** `users`, `menuItems`, `orders`, and `transactions` (plus Better Auth internal auth collections). Reviews are embedded on `menuItems` and order timeline history is embedded on `orders` to keep the database clean.
- **Free vs Premium Vendor Plans:** Free vendors are capped at **3 active/pending menu items**. Upgrading to Premium via **Stripe Checkout** (verified strictly via **Stripe Webhooks**, never frontend redirects) unlocks unlimited items, a Premium badge, and featured homepage placement.
- **ImgBB Server-Side Upload Proxy:** Menu item images and avatars are uploaded securely through `/api/upload/*` so `IMGBB_API_KEY` is never exposed to browsers.
- **Email Notifications (Optional):** Sends order Accepted/Rejected confirmation emails via Nodemailer when SMTP environment variables are configured; gracefully skips otherwise.
- **Immutable Admin Transactions:** Admin can inspect all platform transactions but has no API to modify or delete payment records.

## Tech Stack (NPM Packages)
- `express`, `cors`, `helmet`, `express-rate-limit`, `dotenv`
- `mongodb` (Official MongoDB Node.js Driver)
- `better-auth` (Auth + MongoDB Adapter + Google OAuth)
- `jsonwebtoken` (JWT signing & verification)
- `stripe` (Checkout Sessions + Webhook verification)
- `multer` (Multipart image handling)
- `zod` (Environment & request body validation)
- `nodemailer` (Optional SMTP order status emails)
- `typescript`, `tsx`

## Challenge Implementations

### 1. Advanced Search, Filtering & Sorting (`GET /api/menu-items`)
Query parameters supported:
- `search` — case-insensitive regex match across `itemName`, `description`, `location`, and `category`
- `category` — exact filter for the 6 PizzaHub categories
- `location` — partial case-insensitive match for area/city
- `minPrice` / `maxPrice` — numeric price range filter
- `sort` — `newest` (default), `price_asc` (low to high), `price_desc` (high to low), `rating` (top rated first)
- `page` & `limit` — paginated responses with `pagination` metadata (`page`, `limit`, `total`, `totalPages`)

Example:
```http
GET /api/menu-items?search=margherita&category=Classic%20Pizzas&sort=price_asc&page=1&limit=9
```

### 2. JWT Verification Middleware Flow (`src/middleware/auth.ts`)
1. User signs in via Better Auth (`/api/auth/*`) using email/password or Google OAuth.
2. Client calls `GET /api/token` (sending session cookie) to receive a signed JWT (`iss: "pizzahub-api"`, `aud: "pizzahub-client"`).
3. Client attaches `Authorization: Bearer <token>` to every protected API request.
4. `verifyJWT` verifies the token signature and expiration (returning `401 Unauthorized` if missing, invalid, or expired).
5. Middleware re-queries `users` in MongoDB by `payload.sub` so role changes, account blocks (`isBlocked`), and Premium upgrades take effect immediately.
6. `requireNotBlocked` rejects blocked users with `403 Forbidden`, and `requireRole(...)` enforces strict endpoint access.

## Environment Variables
Create a `.env` file based on `.env.example` (never commit `.env`):
- `PORT`, `NODE_ENV`, `CLIENT_URL`, `TRUSTED_ORIGINS`
- `MONGODB_URI`, `MONGODB_DB_NAME`
- `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PREMIUM_PRICE_AMOUNT`, `STRIPE_CURRENCY`, `STRIPE_PREMIUM_DURATION_DAYS`
- `IMGBB_API_KEY`
- `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
- Optional SMTP: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`

## Installation & Running Locally
```bash
npm install
cp .env.example .env   # Fill in your MongoDB, Better Auth, Stripe, ImgBB keys
npm run seed           # Seeds Admin + sample vendors, customers, menu items & orders
npm run dev            # Runs Express API at http://localhost:5000
```

For production build:
```bash
npm run build
npm start
```

## Stripe Webhook Local Testing
```bash
stripe listen --forward-to https://api.pizzahub.atiqulhb.com/api/payments/webhook
```
Copy the signing secret (`whsec_...`) into `STRIPE_WEBHOOK_SECRET`.

## Deployment Notes
- Configured for both **Render/Railway** (`npm run build` / `npm start`) and **Vercel** (`vercel.json` + `api/index.ts`).
- Ensure `CLIENT_URL` and `TRUSTED_ORIGINS` include your deployed Next.js URL to avoid CORS errors.
- Configure your Stripe Dashboard webhook endpoint to `https://<your-server-domain>/api/payments/webhook` listening to:
  - `checkout.session.completed`
  - `checkout.session.expired`
  - `checkout.session.async_payment_failed`
  - `customer.subscription.deleted`
