import type { NextFunction, Request, Response } from "express";
import { ObjectId } from "mongodb";
import { getUsersCollection } from "../config/db.js";
import type { AuthenticatedUser, UserDoc } from "../types/index.js";
import {
  isPremiumActive,
  isValidObjectIdString,
  type UserRole,
} from "../utils/constants.js";
import { verifyAccessToken } from "../utils/jwt.js";
import { AppError } from "./errorHandler.js";

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export function toAuthenticatedUser(doc: UserDoc): AuthenticatedUser {
  const effectivePlan = isPremiumActive(
    doc.subscriptionPlan,
    doc.subscriptionExpiresAt
  )
    ? "premium"
    : "free";

  return {
    id: doc._id.toString(),
    name: doc.name,
    email: doc.email,
    image: doc.image ?? null,
    role: (doc.role || "customer") as UserRole,
    isBlocked: Boolean(doc.isBlocked),
    businessName: doc.businessName ?? null,
    subscriptionPlan: effectivePlan,
    subscriptionExpiresAt: doc.subscriptionExpiresAt ?? null,
    phone: doc.phone ?? null,
    address: doc.address ?? null,
    favorites: Array.isArray(doc.favorites) ? doc.favorites : [],
  };
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

/**
 * Strictly verifies the JWT token from Authorization: Bearer <token>.
 * Re-fetches the user from MongoDB so role changes, blocks, and subscription
 * updates take effect immediately and client-supplied identity fields are never trusted.
 */
export async function verifyJWT(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError("Authentication required. Missing Bearer token.", 401);
    }

    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch (err) {
      const msg = (err as Error).name === "TokenExpiredError"
        ? "Session token has expired. Please sign in again."
        : "Invalid authentication token.";
      throw new AppError(msg, 401);
    }

    if (!isValidObjectIdString(payload.sub)) {
      throw new AppError("Invalid token subject.", 401);
    }

    const userDoc = await getUsersCollection().findOne({
      _id: new ObjectId(payload.sub),
    });

    if (!userDoc) {
      throw new AppError("User account not found.", 401);
    }

    req.user = toAuthenticatedUser(userDoc);
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Optional JWT parser for public endpoints that personalize results when signed in.
 * Does not reject unauthenticated or expired requests.
 */
export async function optionalJWT(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) return next();

    const payload = verifyAccessToken(token);
    if (!isValidObjectIdString(payload.sub)) return next();

    const userDoc = await getUsersCollection().findOne({
      _id: new ObjectId(payload.sub),
    });
    if (userDoc) {
      req.user = toAuthenticatedUser(userDoc);
    }
  } catch {
    // Ignore invalid/expired token on optional auth routes
  }
  next();
}

/**
 * Blocks access for users whose accounts were blocked by an Admin.
 */
export function requireNotBlocked(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    return next(new AppError("Authentication required.", 401));
  }
  if (req.user.isBlocked) {
    return next(
      new AppError(
        "Your account has been blocked by an administrator. Contact support for help.",
        403
      )
    );
  }
  next();
}

/**
 * Role-based authorization middleware (must be used after verifyJWT).
 */
export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new AppError("Authentication required.", 401));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          `Forbidden. This action requires role: ${allowedRoles.join(" or ")}.`,
          403
        )
      );
    }
    next();
  };
}
