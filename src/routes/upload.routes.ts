import { Router } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { verifyJWT, requireNotBlocked } from "../middleware/auth.js";
import { AppError, asyncHandler } from "../middleware/errorHandler.js";
import { uploadImageToImgBB } from "../utils/imgbb.js";

const router = Router();

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(
        new AppError(
          "Only JPG, PNG, WebP, and GIF image files are allowed.",
          400
        )
      );
      return;
    }
    cb(null, true);
  },
});

const avatarLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: {
    success: false,
    message: "Too many avatar upload attempts. Please wait a few minutes.",
  },
});

/**
 * Protected image upload for menu items and profile updates.
 * POST /api/upload/image
 */
router.post(
  "/image",
  verifyJWT,
  requireNotBlocked,
  upload.single("image"),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw new AppError("Please attach an image file under field 'image'.", 400);
    }

    const uploaded = await uploadImageToImgBB(
      req.file.buffer,
      req.file.originalname
    );

    res.status(201).json({
      success: true,
      message: "Image uploaded successfully.",
      data: uploaded,
    });
  })
);

/**
 * Rate-limited optional profile avatar upload for Sign Up form.
 * POST /api/upload/avatar
 */
router.post(
  "/avatar",
  avatarLimiter,
  upload.single("image"),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw new AppError("Please attach an image file under field 'image'.", 400);
    }

    const uploaded = await uploadImageToImgBB(
      req.file.buffer,
      req.file.originalname
    );

    res.status(201).json({
      success: true,
      message: "Avatar uploaded successfully.",
      data: uploaded,
    });
  })
);

export default router;
