import { Router } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { ObjectId } from "mongodb";
import { getAuth } from "../lib/auth.js";
import { getUsersCollection } from "../config/db.js";
import { toAuthenticatedUser, verifyJWT } from "../middleware/auth.js";
import { AppError, asyncHandler } from "../middleware/errorHandler.js";
import { isValidObjectIdString } from "../utils/constants.js";
import { signAccessToken } from "../utils/jwt.js";

const router = Router();

/**
 * Exchanges an active Better Auth session for a signed Express JWT access token.
 * GET /api/token
 */
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const auth = getAuth();
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!session?.user?.id) {
      throw new AppError("No active session found. Please sign in.", 401);
    }

    const userId = String(session.user.id);
    const query = isValidObjectIdString(userId)
      ? { _id: new ObjectId(userId) }
      : ({ email: session.user.email } as { email: string });

    const userDoc = await getUsersCollection().findOne(query);
    if (!userDoc) {
      throw new AppError("User record not found.", 404);
    }

    const user = toAuthenticatedUser(userDoc);
    const token = signAccessToken({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });

    res.json({
      success: true,
      data: {
        token,
        user,
      },
    });
  })
);

/**
 * Returns the authenticated user verified by the JWT middleware.
 * GET /api/token/me
 */
router.get(
  "/me",
  verifyJWT,
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: req.user,
    });
  })
);

export default router;
