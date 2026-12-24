import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().default(5000),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  CLIENT_URL: z.string().default("http://localhost:3000"),
  TRUSTED_ORIGINS: z.string().default("http://localhost:3000"),

  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  MONGODB_DB_NAME: z.string().default("pizzahub"),

  BETTER_AUTH_SECRET: z
    .string()
    .min(16, "BETTER_AUTH_SECRET must be at least 16 characters"),
  BETTER_AUTH_URL: z.string().default("http://localhost:5000"),
  JWT_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().default("7d"),

  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),

  STRIPE_SECRET_KEY: z.string().optional().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().optional().default(""),
  STRIPE_PREMIUM_PRICE_AMOUNT: z.coerce.number().default(1999),
  STRIPE_CURRENCY: z.string().default("usd"),
  STRIPE_PREMIUM_DURATION_DAYS: z.coerce.number().default(30),

  IMGBB_API_KEY: z.string().optional().default(""),

  ADMIN_NAME: z.string().default("PizzaHub Admin"),
  ADMIN_EMAIL: z.string().email().default("admin@pizzahub.com"),
  ADMIN_PASSWORD: z.string().default("Admin@123Password"),

  SMTP_HOST: z.string().optional().default(""),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional().default(""),
  SMTP_PASS: z.string().optional().default(""),
  SMTP_FROM: z.string().default("PizzaHub <noreply@pizzahub.com>"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("❌ Invalid server environment variables:");
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const rawEnv = parsed.data;

const trustedOrigins = Array.from(
  new Set(
    [
      rawEnv.CLIENT_URL,
      ...rawEnv.TRUSTED_ORIGINS.split(",").map((s) => s.trim()),
    ].filter(Boolean)
  )
);

export const env = {
  ...rawEnv,
  JWT_SECRET: rawEnv.JWT_SECRET && rawEnv.JWT_SECRET.length >= 16
    ? rawEnv.JWT_SECRET
    : rawEnv.BETTER_AUTH_SECRET,
  trustedOrigins,
  hasGoogleOAuth: Boolean(rawEnv.GOOGLE_CLIENT_ID && rawEnv.GOOGLE_CLIENT_SECRET),
  hasStripe: Boolean(rawEnv.STRIPE_SECRET_KEY),
  hasImgBB: Boolean(rawEnv.IMGBB_API_KEY),
  hasSmtp: Boolean(rawEnv.SMTP_HOST && rawEnv.SMTP_USER && rawEnv.SMTP_PASS),
};
