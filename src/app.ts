import express, { type Express } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { toNodeHandler } from "better-auth/node";
import { connectDB } from "./config/db.js";
import { env } from "./config/env.js";
import { createAuth } from "./lib/auth.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import authTokenRoutes from "./routes/authToken.routes.js";
import uploadRoutes from "./routes/upload.routes.js";
import menuRoutes from "./routes/menu.routes.js";
import orderRoutes from "./routes/order.routes.js";
import userRoutes from "./routes/user.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import paymentRoutes, { stripeWebhookHandler } from "./routes/payment.routes.js";

let appPromise: Promise<Express> | null = null;

export async function createApp(): Promise<Express> {
  if (appPromise) return appPromise;

  appPromise = (async () => {
    const db = await connectDB();
    const auth = createAuth(db);

    const app = express();
    app.set("trust proxy", 1);

    app.use(
      helmet({
        crossOriginResourcePolicy: { policy: "cross-origin" },
      })
    );

    app.use(
      cors({
        origin: (origin, callback) => {
          // Allow requests with no origin (curl, mobile apps, Stripe webhooks)
          if (!origin) return callback(null, true);
          if (env.trustedOrigins.includes(origin)) {
            return callback(null, true);
          }
          // Allow Vercel preview URLs matching client origin if configured
          if (origin.endsWith(".vercel.app") && env.NODE_ENV === "production") {
            return callback(null, true);
          }
          callback(new Error(`CORS policy blocked origin: ${origin}`));
        },
        credentials: true,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
      })
    );

    // 1. Stripe webhook MUST receive raw Buffer BEFORE express.json()
    app.post(
      "/api/payments/webhook",
      express.raw({ type: "application/json" }),
      stripeWebhookHandler
    );

    // 2. Better Auth handler MUST be mounted BEFORE express.json() in Express
    const authNodeHandler = toNodeHandler(auth);
    app.all("/api/auth/{*splat}", authNodeHandler);

    // 3. Standard body parsers for all other API routes
    app.use(express.json({ limit: "2mb" }));
    app.use(express.urlencoded({ extended: true, limit: "2mb" }));

    // 4. Rate limiting on general API
    app.use(
      "/api",
      rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 400,
        standardHeaders: true,
        legacyHeaders: false,
        skip: (req) => req.path.startsWith("/payments/webhook"),
        message: {
          success: false,
          message: "Too many requests. Please slow down and try again shortly.",
        },
      })
    );

    // 5. Health check
    app.get("/", (_req, res) => {
      res.json({
        success: true,
        service: "PizzaHub API",
        status: "running",
        timestamp: new Date().toISOString(),
      });
    });

    app.get("/api/health", (_req, res) => {
      res.json({
        success: true,
        status: "ok",
        environment: env.NODE_ENV,
        integrations: {
          googleOAuth: env.hasGoogleOAuth,
          stripe: env.hasStripe,
          imgbb: env.hasImgBB,
          smtp: env.hasSmtp,
        },
        timestamp: new Date().toISOString(),
      });
    });

    // 6. Business API routers
    app.use("/api/token", authTokenRoutes);
    app.use("/api/upload", uploadRoutes);
    app.use("/api/menu-items", menuRoutes);
    app.use("/api/orders", orderRoutes);
    app.use("/api/users", userRoutes);
    app.use("/api/admin", adminRoutes);
    app.use("/api/payments", paymentRoutes);

    // 7. 404 & centralized error handler
    app.use(notFoundHandler);
    app.use(errorHandler);

    return app;
  })();

  return appPromise;
}
