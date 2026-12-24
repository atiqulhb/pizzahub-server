import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import {
  getMenuItemsCollection,
  getOrdersCollection,
  getTransactionsCollection,
  getUsersCollection,
} from "../config/db.js";
import {
  requireNotBlocked,
  requireRole,
  toAuthenticatedUser,
  verifyJWT,
} from "../middleware/auth.js";
import { AppError, asyncHandler } from "../middleware/errorHandler.js";
import {
  FREE_ACTIVE_ITEM_LIMIT,
  isPremiumActive,
  isValidObjectIdString,
} from "../utils/constants.js";

const router = Router();

// Strictly whitelist editable profile fields so users can NEVER modify role, isBlocked, or subscription.
const updateProfileSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80).optional(),
  image: z
    .string()
    .trim()
    .refine(
      (v) => v === "" || /^https?:\/\/.+/i.test(v),
      "Profile image must be a valid URL"
    )
    .optional()
    .nullable(),
  businessName: z.string().trim().max(100).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  address: z.string().trim().max(250).optional().nullable(),
});

/**
 * Get current authenticated user profile.
 * GET /api/users/me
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

/**
 * Update current user profile (strictly forbids changing role, isBlocked, subscriptionPlan).
 * PATCH /api/users/me
 */
router.patch(
  "/me",
  verifyJWT,
  requireNotBlocked,
  asyncHandler(async (req, res) => {
    const parsed = updateProfileSchema.parse(req.body);

    const updates: Record<string, unknown> = {
      updatedAt: new Date(),
    };

    if (parsed.name !== undefined) updates.name = parsed.name;
    if (parsed.image !== undefined) updates.image = parsed.image || null;
    if (parsed.phone !== undefined) updates.phone = parsed.phone || null;
    if (parsed.address !== undefined) updates.address = parsed.address || null;
    if (parsed.businessName !== undefined && req.user!.role === "vendor") {
      updates.businessName = parsed.businessName || null;
    }

    const col = getUsersCollection();
    const updated = await col.findOneAndUpdate(
      { _id: new ObjectId(req.user!.id) },
      { $set: updates },
      { returnDocument: "after" }
    );

    if (!updated) {
      throw new AppError("User account not found.", 404);
    }

    res.json({
      success: true,
      message: "Profile updated successfully.",
      data: toAuthenticatedUser(updated),
    });
  })
);

/**
 * Customer: Get wishlist / favorite menu items.
 * GET /api/users/favorites
 */
router.get(
  "/favorites",
  verifyJWT,
  requireNotBlocked,
  asyncHandler(async (req, res) => {
    const favoriteIds = (req.user!.favorites || []).filter(isValidObjectIdString);
    if (favoriteIds.length === 0) {
      res.json({ success: true, data: [] });
      return;
    }

    const items = await getMenuItemsCollection()
      .find({
        _id: { $in: favoriteIds.map((id) => new ObjectId(id)) },
        status: "approved",
      })
      .toArray();

    const vendorIds = Array.from(
      new Set(items.map((i) => i.vendorId).filter(isValidObjectIdString))
    );
    const vendors =
      vendorIds.length > 0
        ? await getUsersCollection()
            .find(
              { _id: { $in: vendorIds.map((id) => new ObjectId(id)) } },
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
            .toArray()
        : [];

    const vendorMap = new Map(
      vendors.map((v) => [
        v._id.toString(),
        {
          id: v._id.toString(),
          name: v.name,
          businessName: v.businessName || v.name,
          image: v.image ?? null,
          isPremium: isPremiumActive(v.subscriptionPlan, v.subscriptionExpiresAt),
        },
      ])
    );

    res.json({
      success: true,
      data: items.map((doc) => ({
        id: doc._id.toString(),
        vendorId: doc.vendorId,
        vendor: vendorMap.get(doc.vendorId) || {
          id: doc.vendorId,
          name: "Local Pizzeria",
          businessName: "Local Pizzeria",
          image: null,
          isPremium: false,
        },
        itemName: doc.itemName,
        category: doc.category,
        description: doc.description,
        price: doc.price,
        location: doc.location,
        images: doc.images,
        status: doc.status,
        averageRating: doc.averageRating || 0,
        reviewCount: doc.reviewCount || 0,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
      })),
    });
  })
);

/**
 * Toggle a menu item in the logged-in user's favorites list.
 * POST /api/users/favorites/:itemId
 */
router.post(
  "/favorites/:itemId",
  verifyJWT,
  requireNotBlocked,
  asyncHandler(async (req, res) => {
    const itemId = String(req.params.itemId);
    if (!isValidObjectIdString(itemId)) {
      throw new AppError("Invalid menu item ID.", 400);
    }

    const item = await getMenuItemsCollection().findOne({
      _id: new ObjectId(itemId),
      status: "approved",
    });
    if (!item) {
      throw new AppError("Menu item not found.", 404);
    }

    const currentFavorites = req.user!.favorites || [];
    const exists = currentFavorites.includes(itemId);
    const nextFavorites = exists
      ? currentFavorites.filter((id) => id !== itemId)
      : [...currentFavorites, itemId];

    await getUsersCollection().updateOne(
      { _id: new ObjectId(req.user!.id) },
      { $set: { favorites: nextFavorites, updatedAt: new Date() } }
    );

    res.json({
      success: true,
      message: exists ? "Removed from favorites." : "Added to favorites!",
      data: {
        isFavorite: !exists,
        favorites: nextFavorites,
      },
    });
  })
);

/**
 * Customer Dashboard overview analytics.
 * GET /api/users/dashboard/customer
 */
router.get(
  "/dashboard/customer",
  verifyJWT,
  requireNotBlocked,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    const customerId = req.user!.id;
    const ordersCol = getOrdersCollection();

    const orders = await ordersCol
      .find({ customerId })
      .sort({ createdAt: -1 })
      .toArray();

    const stats = {
      totalOrders: orders.length,
      pendingOrders: orders.filter((o) => o.status === "pending").length,
      acceptedOrders: orders.filter((o) => o.status === "accepted").length,
      rejectedOrders: orders.filter((o) => o.status === "rejected").length,
      cancelledOrders: orders.filter((o) => o.status === "cancelled").length,
      favoritesCount: (req.user!.favorites || []).length,
      totalSpent: Number(
        orders
          .filter((o) => o.status === "accepted")
          .reduce((acc, o) => acc + (o.totalPrice || 0), 0)
          .toFixed(2)
      ),
    };

    const statusChart = [
      { name: "Pending", value: stats.pendingOrders, fill: "#E87A24" },
      { name: "Accepted", value: stats.acceptedOrders, fill: "#16A34A" },
      { name: "Rejected", value: stats.rejectedOrders, fill: "#C83226" },
      { name: "Cancelled", value: stats.cancelledOrders, fill: "#8C7D72" },
    ];

    res.json({
      success: true,
      data: {
        stats,
        statusChart,
        recentOrders: orders.slice(0, 5).map((o) => ({
          id: o._id.toString(),
          itemId: o.itemId,
          totalPrice: o.totalPrice,
          quantity: o.quantity,
          deliveryDate: o.deliveryDate,
          status: o.status,
          createdAt: o.createdAt,
        })),
      },
    });
  })
);

/**
 * Vendor Dashboard overview analytics.
 * GET /api/users/dashboard/vendor
 */
router.get(
  "/dashboard/vendor",
  verifyJWT,
  requireNotBlocked,
  requireRole("vendor"),
  asyncHandler(async (req, res) => {
    const vendorId = req.user!.id;

    const [items, orders, transactions] = await Promise.all([
      getMenuItemsCollection().find({ vendorId }).toArray(),
      getOrdersCollection().find({ vendorId }).sort({ createdAt: -1 }).toArray(),
      getTransactionsCollection()
        .find({ vendorId })
        .sort({ createdAt: -1 })
        .limit(5)
        .toArray(),
    ]);

    const activeItems = items.filter((i) => i.status === "approved").length;
    const pendingItems = items.filter((i) => i.status === "pending").length;
    const pendingOrders = orders.filter((o) => o.status === "pending").length;
    const acceptedOrders = orders.filter((o) => o.status === "accepted").length;
    const rejectedOrders = orders.filter((o) => o.status === "rejected").length;
    const totalRevenue = Number(
      orders
        .filter((o) => o.status === "accepted")
        .reduce((acc, o) => acc + (o.totalPrice || 0), 0)
        .toFixed(2)
    );

    const statusChart = [
      { name: "Pending", count: pendingOrders, fill: "#E87A24" },
      { name: "Accepted", count: acceptedOrders, fill: "#16A34A" },
      { name: "Rejected", count: rejectedOrders, fill: "#C83226" },
      {
        name: "Cancelled",
        count: orders.filter((o) => o.status === "cancelled").length,
        fill: "#8C7D72",
      },
    ];

    const categoryMap = new Map<string, number>();
    for (const item of items) {
      categoryMap.set(item.category, (categoryMap.get(item.category) || 0) + 1);
    }
    const categoryChart = Array.from(categoryMap.entries()).map(([name, count]) => ({
      name: name.replace(" / Gourmet Pizzas", "").replace(" Pizzas", ""),
      count,
    }));

    res.json({
      success: true,
      data: {
        stats: {
          totalMenuItems: items.length,
          activeMenuItems: activeItems,
          pendingMenuItems: pendingItems,
          pendingOrders,
          acceptedOrders,
          rejectedOrders,
          totalRevenue,
          subscriptionPlan: req.user!.subscriptionPlan,
          subscriptionExpiresAt: req.user!.subscriptionExpiresAt,
          freeLimit: FREE_ACTIVE_ITEM_LIMIT,
        },
        statusChart,
        categoryChart,
        recentTransactions: transactions.map((t) => ({
          id: t._id.toString(),
          plan: t.plan,
          amount: t.amount,
          currency: t.currency,
          status: t.status,
          createdAt: t.createdAt,
        })),
      },
    });
  })
);

export default router;
