import { Router } from "express";
import { ObjectId, type Filter, type Sort } from "mongodb";
import { z } from "zod";
import {
  getMenuItemsCollection,
  getOrdersCollection,
  getUsersCollection,
} from "../config/db.js";
import {
  optionalJWT,
  requireNotBlocked,
  requireRole,
  verifyJWT,
} from "../middleware/auth.js";
import { AppError, asyncHandler } from "../middleware/errorHandler.js";
import type { MenuItemDoc, UserDoc } from "../types/index.js";
import {
  FREE_ACTIVE_ITEM_LIMIT,
  isPremiumActive,
  isValidObjectIdString,
  PIZZA_CATEGORIES,
} from "../utils/constants.js";

const router = Router();

const createMenuItemSchema = z.object({
  itemName: z.string().trim().min(2, "Item name must be at least 2 characters").max(100),
  category: z.enum(PIZZA_CATEGORIES),
  description: z
    .string()
    .trim()
    .min(10, "Description must be at least 10 characters")
    .max(1500),
  price: z.coerce.number().positive("Price must be greater than 0").max(5000),
  location: z.string().trim().min(2, "Location is required").max(120),
  images: z
    .array(z.string().url("Each image must be a valid URL"))
    .min(1, "At least one item image is required")
    .max(6, "Maximum 6 images allowed"),
});

const updateMenuItemSchema = createMenuItemSchema.partial();

const availabilitySchema = z.object({
  action: z.enum(["activate", "deactivate"]),
});

const reviewSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(4, "Review comment must be at least 4 characters").max(600),
});

interface VendorSummary {
  id: string;
  name: string;
  businessName: string;
  image: string | null;
  isPremium: boolean;
}

async function loadVendorMap(vendorIds: string[]): Promise<Map<string, VendorSummary>> {
  const uniqueIds = Array.from(new Set(vendorIds.filter(isValidObjectIdString)));
  const map = new Map<string, VendorSummary>();
  if (uniqueIds.length === 0) return map;

  const docs = await getUsersCollection()
    .find(
      { _id: { $in: uniqueIds.map((id) => new ObjectId(id)) } },
      {
        projection: {
          name: 1,
          businessName: 1,
          image: 1,
          subscriptionPlan: 1,
          subscriptionExpiresAt: 1,
        },
      }
    )
    .toArray();

  for (const doc of docs as UserDoc[]) {
    const id = doc._id.toString();
    map.set(id, {
      id,
      name: doc.name,
      businessName: doc.businessName || doc.name,
      image: doc.image ?? null,
      isPremium: isPremiumActive(doc.subscriptionPlan, doc.subscriptionExpiresAt),
    });
  }
  return map;
}

function formatMenuItem(
  doc: MenuItemDoc,
  vendorMap: Map<string, VendorSummary>,
  includeReviews = false
) {
  const vendor = vendorMap.get(doc.vendorId) || {
    id: doc.vendorId,
    name: "Local Pizzeria",
    businessName: "Local Pizzeria",
    image: null,
    isPremium: false,
  };

  return {
    id: doc._id.toString(),
    vendorId: doc.vendorId,
    vendor,
    itemName: doc.itemName,
    category: doc.category,
    description: doc.description,
    price: doc.price,
    location: doc.location,
    images: doc.images,
    status: doc.status,
    averageRating: doc.averageRating || 0,
    reviewCount: doc.reviewCount || 0,
    ...(includeReviews
      ? {
          reviews: (doc.reviews || []).map((r) => ({
            id: r._id.toString(),
            userId: r.userId,
            userName: r.userName,
            userImage: r.userImage ?? null,
            rating: r.rating,
            comment: r.comment,
            createdAt: r.createdAt,
          })),
        }
      : {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * Public: Get distinct locations and category counts for filters & home page.
 * GET /api/menu-items/meta
 */
router.get(
  "/meta",
  asyncHandler(async (_req, res) => {
    const col = getMenuItemsCollection();
    const [locations, categoryAgg] = await Promise.all([
      col.distinct("location", { status: "approved" }),
      col
        .aggregate<{ _id: string; count: number }>([
          { $match: { status: "approved" } },
          { $group: { _id: "$category", count: { $sum: 1 } } },
        ])
        .toArray(),
    ]);

    const categoryCounts: Record<string, number> = {};
    for (const cat of PIZZA_CATEGORIES) {
      categoryCounts[cat] = 0;
    }
    for (const row of categoryAgg) {
      categoryCounts[row._id] = row.count;
    }

    res.json({
      success: true,
      data: {
        locations: (locations as string[]).filter(Boolean).sort(),
        categories: PIZZA_CATEGORIES.map((name) => ({
          name,
          count: categoryCounts[name] || 0,
        })),
      },
    });
  })
);

/**
 * Public: Featured items for Home Page (approved & active only, Premium vendors first).
 * GET /api/menu-items/featured?limit=6
 */
router.get(
  "/featured",
  asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 6, 1), 12);
    const docs = await getMenuItemsCollection()
      .find({ status: "approved" })
      .sort({ averageRating: -1, createdAt: -1 })
      .limit(40)
      .toArray();

    const vendorMap = await loadVendorMap(docs.map((d) => d.vendorId));

    // Prioritize Premium vendors first, then highest rating, then newest
    const sorted = docs.sort((a, b) => {
      const aPrem = vendorMap.get(a.vendorId)?.isPremium ? 1 : 0;
      const bPrem = vendorMap.get(b.vendorId)?.isPremium ? 1 : 0;
      if (bPrem !== aPrem) return bPrem - aPrem;
      if ((b.averageRating || 0) !== (a.averageRating || 0)) {
        return (b.averageRating || 0) - (a.averageRating || 0);
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    res.json({
      success: true,
      data: sorted.slice(0, limit).map((d) => formatMenuItem(d, vendorMap)),
    });
  })
);

/**
 * Public: Advanced browse menu with search, category, location, price range, sorting, pagination.
 * GET /api/menu-items?search=&category=&location=&minPrice=&maxPrice=&sort=newest|price_asc|price_desc|rating&page=1&limit=9
 */
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
    const location = typeof req.query.location === "string" ? req.query.location.trim() : "";
    const sortParam = typeof req.query.sort === "string" ? req.query.sort.trim() : "newest";
    const minPrice = req.query.minPrice !== undefined ? Number(req.query.minPrice) : NaN;
    const maxPrice = req.query.maxPrice !== undefined ? Number(req.query.maxPrice) : NaN;
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 9, 1), 48);

    const filter: Filter<MenuItemDoc> = { status: "approved" };

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");
      filter.$or = [
        { itemName: regex },
        { description: regex },
        { location: regex },
        { category: regex },
      ];
    }

    if (category && category !== "all") {
      filter.category = category as MenuItemDoc["category"];
    }

    if (location && location !== "all") {
      const escapedLoc = location.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.location = new RegExp(escapedLoc, "i");
    }

    if (!Number.isNaN(minPrice) || !Number.isNaN(maxPrice)) {
      filter.price = {};
      if (!Number.isNaN(minPrice) && minPrice >= 0) {
        (filter.price as Record<string, number>).$gte = minPrice;
      }
      if (!Number.isNaN(maxPrice) && maxPrice >= 0) {
        (filter.price as Record<string, number>).$lte = maxPrice;
      }
    }

    let sortSpec: Sort = { createdAt: -1 };
    switch (sortParam) {
      case "price_asc":
        sortSpec = { price: 1, createdAt: -1 };
        break;
      case "price_desc":
        sortSpec = { price: -1, createdAt: -1 };
        break;
      case "rating":
        sortSpec = { averageRating: -1, reviewCount: -1, createdAt: -1 };
        break;
      default:
        sortSpec = { createdAt: -1 };
        break;
    }

    const col = getMenuItemsCollection();
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      col.find(filter).sort(sortSpec).skip(skip).limit(limit).toArray(),
      col.countDocuments(filter),
    ]);

    const vendorMap = await loadVendorMap(items.map((d) => d.vendorId));

    res.json({
      success: true,
      data: {
        items: items.map((d) => formatMenuItem(d, vendorMap)),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(Math.ceil(total / limit), 1),
        },
      },
    });
  })
);

/**
 * Vendor: Get only the logged-in vendor's own menu items.
 * GET /api/menu-items/vendor/mine
 */
router.get(
  "/vendor/mine",
  verifyJWT,
  requireNotBlocked,
  requireRole("vendor"),
  asyncHandler(async (req, res) => {
    const vendorId = req.user!.id;
    const items = await getMenuItemsCollection()
      .find({ vendorId })
      .sort({ createdAt: -1 })
      .toArray();

    const vendorMap = await loadVendorMap([vendorId]);

    const activeCount = items.filter((i) => i.status === "approved").length;
    const pendingCount = items.filter((i) => i.status === "pending").length;

    res.json({
      success: true,
      data: {
        items: items.map((d) => formatMenuItem(d, vendorMap)),
        quota: {
          plan: req.user!.subscriptionPlan,
          activeCount,
          pendingCount,
          limit:
            req.user!.subscriptionPlan === "premium"
              ? null
              : FREE_ACTIVE_ITEM_LIMIT,
        },
      },
    });
  })
);

/**
 * Private (or owner/admin): Get menu item details by ID.
 * GET /api/menu-items/:id
 */
router.get(
  "/:id",
  optionalJWT,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidObjectIdString(id)) {
      throw new AppError("Invalid menu item ID.", 400);
    }

    const doc = await getMenuItemsCollection().findOne({
      _id: new ObjectId(id),
    });

    if (!doc) {
      throw new AppError("Menu item not found.", 404);
    }

    const isOwner = req.user?.id === doc.vendorId;
    const isAdmin = req.user?.role === "admin";

    if (doc.status !== "approved" && !isOwner && !isAdmin) {
      throw new AppError("This menu item is not currently available.", 404);
    }

    const vendorMap = await loadVendorMap([doc.vendorId]);
    res.json({
      success: true,
      data: formatMenuItem(doc, vendorMap, true),
    });
  })
);

/**
 * Vendor: Create a new menu item (defaults to status: "pending" until Admin approves).
 * Enforces Free plan cap of max 3 active/pending items.
 * POST /api/menu-items
 */
router.post(
  "/",
  verifyJWT,
  requireNotBlocked,
  requireRole("vendor"),
  asyncHandler(async (req, res) => {
    const parsed = createMenuItemSchema.parse(req.body);
    const vendorId = req.user!.id;
    const isPremium = req.user!.subscriptionPlan === "premium";

    const col = getMenuItemsCollection();
    if (!isPremium) {
      const currentActiveCount = await col.countDocuments({
        vendorId,
        status: { $in: ["approved", "pending"] },
      });
      if (currentActiveCount >= FREE_ACTIVE_ITEM_LIMIT) {
        throw new AppError(
          `Free plan allows up to ${FREE_ACTIVE_ITEM_LIMIT} active or pending menu items. Upgrade to Premium for unlimited items!`,
          403
        );
      }
    }

    const now = new Date();
    const newItem: MenuItemDoc = {
      _id: new ObjectId(),
      vendorId,
      itemName: parsed.itemName,
      category: parsed.category,
      description: parsed.description,
      price: Number(parsed.price.toFixed(2)),
      location: parsed.location,
      images: parsed.images,
      status: "pending",
      reviews: [],
      averageRating: 0,
      reviewCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    await col.insertOne(newItem);
    const vendorMap = await loadVendorMap([vendorId]);

    res.status(201).json({
      success: true,
      message: "Menu item submitted! It is pending admin approval.",
      data: formatMenuItem(newItem, vendorMap),
    });
  })
);

/**
 * Vendor: Update their own menu item.
 * PATCH /api/menu-items/:id
 */
router.patch(
  "/:id",
  verifyJWT,
  requireNotBlocked,
  requireRole("vendor"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidObjectIdString(id)) {
      throw new AppError("Invalid menu item ID.", 400);
    }

    const parsed = updateMenuItemSchema.parse(req.body);
    const col = getMenuItemsCollection();
    const existing = await col.findOne({ _id: new ObjectId(id) });

    if (!existing) {
      throw new AppError("Menu item not found.", 404);
    }
    if (existing.vendorId !== req.user!.id) {
      throw new AppError("You can only update your own menu items.", 403);
    }

    const updates: Partial<MenuItemDoc> = {
      updatedAt: new Date(),
    };
    if (parsed.itemName !== undefined) updates.itemName = parsed.itemName;
    if (parsed.category !== undefined) updates.category = parsed.category;
    if (parsed.description !== undefined) updates.description = parsed.description;
    if (parsed.price !== undefined) updates.price = Number(parsed.price.toFixed(2));
    if (parsed.location !== undefined) updates.location = parsed.location;
    if (parsed.images !== undefined) updates.images = parsed.images;

    await col.updateOne({ _id: existing._id }, { $set: updates });
    const updated = await col.findOne({ _id: existing._id });
    const vendorMap = await loadVendorMap([req.user!.id]);

    res.json({
      success: true,
      message: "Menu item updated successfully.",
      data: formatMenuItem(updated!, vendorMap),
    });
  })
);

/**
 * Vendor: Toggle availability (approved <-> inactive) on their own item.
 * Respects Free plan max 3 active items cap. Rejected items cannot be activated.
 * PATCH /api/menu-items/:id/availability
 */
router.patch(
  "/:id/availability",
  verifyJWT,
  requireNotBlocked,
  requireRole("vendor"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidObjectIdString(id)) {
      throw new AppError("Invalid menu item ID.", 400);
    }

    const { action } = availabilitySchema.parse(req.body);
    const col = getMenuItemsCollection();
    const existing = await col.findOne({ _id: new ObjectId(id) });

    if (!existing) {
      throw new AppError("Menu item not found.", 404);
    }
    if (existing.vendorId !== req.user!.id) {
      throw new AppError("You can only modify your own menu items.", 403);
    }

    if (existing.status === "rejected") {
      throw new AppError(
        "Rejected items cannot be activated. Please edit and contact admin.",
        400
      );
    }
    if (existing.status === "pending") {
      throw new AppError(
        "Pending items must be approved by an admin before changing availability.",
        400
      );
    }

    if (action === "activate" && req.user!.subscriptionPlan !== "premium") {
      const activeCount = await col.countDocuments({
        vendorId: req.user!.id,
        status: "approved",
        _id: { $ne: existing._id },
      });
      if (activeCount >= FREE_ACTIVE_ITEM_LIMIT) {
        throw new AppError(
          `Free plan allows up to ${FREE_ACTIVE_ITEM_LIMIT} active menu items. Upgrade to Premium to activate more.`,
          403
        );
      }
    }

    const nextStatus = action === "activate" ? "approved" : "inactive";
    await col.updateOne(
      { _id: existing._id },
      { $set: { status: nextStatus, updatedAt: new Date() } }
    );

    const updated = await col.findOne({ _id: existing._id });
    const vendorMap = await loadVendorMap([req.user!.id]);

    res.json({
      success: true,
      message:
        nextStatus === "approved"
          ? "Menu item is now active and visible to customers."
          : "Menu item paused and hidden from customers.",
      data: formatMenuItem(updated!, vendorMap),
    });
  })
);

/**
 * Vendor: Delete their own menu item.
 * DELETE /api/menu-items/:id
 */
router.delete(
  "/:id",
  verifyJWT,
  requireNotBlocked,
  requireRole("vendor"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidObjectIdString(id)) {
      throw new AppError("Invalid menu item ID.", 400);
    }

    const col = getMenuItemsCollection();
    const existing = await col.findOne({ _id: new ObjectId(id) });

    if (!existing) {
      throw new AppError("Menu item not found.", 404);
    }
    if (existing.vendorId !== req.user!.id) {
      throw new AppError("You can only delete your own menu items.", 403);
    }

    await col.deleteOne({ _id: existing._id });

    // Cancel any pending orders tied to the deleted item
    await getOrdersCollection().updateMany(
      { itemId: id, status: "pending" },
      {
        $set: { status: "cancelled", updatedAt: new Date() },
        $push: {
          statusHistory: {
            status: "cancelled",
            note: "Menu item was removed by the restaurant.",
            timestamp: new Date(),
          },
        },
      }
    );

    res.json({
      success: true,
      message: "Menu item deleted successfully.",
    });
  })
);

/**
 * Customer: Submit a review and rating for an approved menu item (embedded on menuItems).
 * POST /api/menu-items/:id/reviews
 */
router.post(
  "/:id/reviews",
  verifyJWT,
  requireNotBlocked,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidObjectIdString(id)) {
      throw new AppError("Invalid menu item ID.", 400);
    }

    const parsed = reviewSchema.parse(req.body);
    const col = getMenuItemsCollection();
    const item = await col.findOne({ _id: new ObjectId(id) });

    if (!item || item.status !== "approved") {
      throw new AppError("Approved menu item not found.", 404);
    }

    const existingReviews = Array.isArray(item.reviews) ? item.reviews : [];
    const alreadyReviewed = existingReviews.some((r) => r.userId === req.user!.id);
    if (alreadyReviewed) {
      throw new AppError("You have already reviewed this menu item.", 409);
    }

    const newReview = {
      _id: new ObjectId(),
      userId: req.user!.id,
      userName: req.user!.name,
      userImage: req.user!.image,
      rating: parsed.rating,
      comment: parsed.comment,
      createdAt: new Date(),
    };

    const nextReviews = [newReview, ...existingReviews];
    const sum = nextReviews.reduce((acc, r) => acc + r.rating, 0);
    const averageRating = Number((sum / nextReviews.length).toFixed(1));

    await col.updateOne(
      { _id: item._id },
      {
        $set: {
          reviews: nextReviews,
          averageRating,
          reviewCount: nextReviews.length,
          updatedAt: new Date(),
        },
      }
    );

    res.status(201).json({
      success: true,
      message: "Thank you for your review!",
      data: {
        review: {
          id: newReview._id.toString(),
          userId: newReview.userId,
          userName: newReview.userName,
          userImage: newReview.userImage,
          rating: newReview.rating,
          comment: newReview.comment,
          createdAt: newReview.createdAt,
        },
        averageRating,
        reviewCount: nextReviews.length,
      },
    });
  })
);

export default router;
