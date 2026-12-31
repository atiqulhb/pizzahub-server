import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import type { Db } from "mongodb";
import { env } from "../config/env.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let authInstance: any = null;

export function createAuth(db: Db) {
  if (authInstance) return authInstance;

  authInstance = betterAuth({
    database: mongodbAdapter(db),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: env.trustedOrigins,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
      maxPasswordLength: 128,
      autoSignIn: true,
    },
    socialProviders: env.hasGoogleOAuth
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
          },
        }
      : {},
    user: {
      modelName: "users",
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "customer",
          input: true,
        },
        isBlocked: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
        },
        businessName: {
          type: "string",
          required: false,
          defaultValue: null,
          input: true,
        },
        subscriptionPlan: {
          type: "string",
          required: false,
          defaultValue: "free",
          input: false,
        },
        subscriptionExpiresAt: {
          type: "date",
          required: false,
          defaultValue: null,
          input: false,
        },
        phone: {
          type: "string",
          required: false,
          defaultValue: null,
          input: true,
        },
        address: {
          type: "string",
          required: false,
          defaultValue: null,
          input: true,
        },
        favorites: {
          type: "string[]",
          required: false,
          defaultValue: [],
          input: false,
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") {
          const password = String(ctx.body?.password || "");
          if (
            password.length < 6 ||
            !/[A-Z]/.test(password) ||
            !/[a-z]/.test(password)
          ) {
            throw new APIError("BAD_REQUEST", {
              message:
                "Password must be at least 6 characters and include both an uppercase and a lowercase letter.",
            });
          }
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            // Security rule: public registration can NEVER create an admin account.
            const requestedRole = String(user.role || "customer").toLowerCase();
            const safeRole = requestedRole === "vendor" ? "vendor" : "customer";
            return {
              data: {
                ...user,
                role: safeRole,
                isBlocked: false,
                subscriptionPlan: "free",
                subscriptionExpiresAt: null,
                favorites: Array.isArray(user.favorites) ? user.favorites : [],
              },
            };
          },
        },
      },
    },
    advanced: {
      useSecureCookies: env.NODE_ENV === "production",
      defaultCookieAttributes: {
        sameSite: env.NODE_ENV === "production" ? "none" : "lax",
        secure: env.NODE_ENV === "production",
        httpOnly: true,
      },
    },
  });

  return authInstance;
}

export function getAuth() {
  if (!authInstance) {
    throw new Error("Auth not initialized. Call createAuth(db) first.");
  }
  return authInstance;
}
