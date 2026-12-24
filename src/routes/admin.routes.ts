import { Router } from "express";
import { ObjectId, type Filter } from "mongodb";
import { z } from "zod";
import {
  getMenuItemsCollection,
  getOrdersCollection,
  getTransactionsCollection,
  getUsersCollection,
} from "../config/db.js";
import {
  requireRole,
  toAuthenticatedUser,
  verifyJWT,
} from "../middleware/auth.js";
import { AppError, asyncHandler } from "../middleware/errorHandler.js";
import type { MenuItemDoc, UserDoc } from "../types/index.js";
import { isPremiumActive, isValidObjectIdString } from "../utils/constants.js";

const router = Router();

// Every admin route requires a valid JWT and role === "admin"
router.use(verifyJWT, requireRole("admin"));

const blockUserSchema = z.object({
  isBlocked: z.boolean(),
});

const itemStatusSchema = z.object({
  status: z.enum(["approved", "rejected", "inactive", "pending"]),
});

/**
 * Admin Dashboard overview stats and chart datasets.
 * GET /api/admin/overview
 */
router.get(
  "/overview",
  asyncHandler(async (_req, res) => {
    const [users, items, orders, transactions] = await Promise.all([
      getUsersCollection()
        .find({}, { projection: { role: 1, isBlocked: 1, subscriptionPlan: 1, subscriptionExpiresAt: 1 } })
        .toArray(),
      getMenuItemsCollection()
        .find({}, { projection: { status: 1, category: 1 } })
        .toArray(),
      getOrdersCollection()
        .find({}, { projection: { status: 1, totalPrice: 1 } })
        .toArray(),
      getTransactionsCollection()
        .find({})
        .sort({ createdAt: -1 })
        .toArray(),
    ]);

    const totalVendors = users.filter((u) => u.role === "vendor").length;
    const totalCustomers = users.filter((u) => u.role === "customer").length;
    const totalAdmins = users.filter((u) => u.role === "admin").length;
    const premiumVendors = users.filter(
      (u) =>
        u.role === "vendor" &&
        isPremiumActive(u.subscriptionPlan, u.subscriptionExpiresAt)
    ).length;

    const pendingItems = items.filter((i) => i.status === "pending").length;
    const approvedItems = items.filter((i) => i.status === "approved").length;
    const rejectedItems = items.filter((i) => i.status === "rejected").length;
    const inactiveItems = items.filter((i) => i.status === "inactive").length;

    const paidTransactions = transactions.filter((t) => t.status === "paid");
    const totalTransactionRevenue = Number(
      paidTransactions.reduce((acc, t) => acc + (t.amount || 0), 0).toFixed(2)
    );

    // Group revenue by month (last 6 months)
    const monthlyMap = new Map<string, number>();
    for (const tx of paidTransactions) {
      const d = new Date(tx.createdAt);
      const key = d.toLocaleString("en-US", { month: "short", year: "2-digit" });
      monthlyMap.set(key, Number(((monthlyMap.get(key) || 0) + tx.amount).toFixed(2)));
    }
    const revenueChart = Array.from(monthlyMap.entries())
      .map(([month, revenue]) => ({ month, revenue }))
      .reverse();

    res.json({
      success: true,
      data: {
        stats: {
          totalUsers: users.length,
          totalVendors,
          totalCustomers,
          totalAdmins,
          premiumVendors,
          blockedUsers: users.filter((u) => u.isBlocked).length,
          totalMenuItems: items.length,
          pendingMenuItems: pendingItems,
          approvedMenuItems: approvedItems,
          totalOrders: orders.length,
          totalTransactions: transactions.length,
          totalTransactionRevenue,
        },
        usersChart: [
          { name: "Customers", value: totalCustomers, fill: "#E87A24" },
          { name: "Vendors", value: totalVendors, fill: "#C83226" },
          { name: "Admins", value: totalAdmins, fill: "#3B2F28" },
        ],
        itemsChart: [
          { name: "Approved", count: approvedItems, fill: "#16A34A" },
          { name: "Pending", count: pendingItems, fill: "#E87A24" },
          { name: "Inactive", count: inactiveItems, fill: "#8C7D72" },
          { name: "Rejected", count: rejectedItems, fill: "#C83226" },
        ],
        revenueChart,
      },
    });
  })
);

/**
 * List/search/filter all registered users.
 * GET /api/admin/users?search=&role=
 */
router.get(
  "/users",
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const role = typeof req.query.role === "string" ? req.query.role.trim() : "";

    const filter: Filter<UserDoc> = {};
    if (role && ["customer", "vendor", "admin"].includes(role)) {
      filter.role = role as UserDoc["role"];
    }
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");
      filter.$or = [{ name: regex }, { email: regex }, { businessName: regex }];
    }

    const docs = await getUsersCollection()
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      data: docs.map((u) => ({
        ...toAuthenticatedUser(u),
        createdAt: u.createdAt,
      })),
    });
  })
);

/**
 * Block or Unblock a user account (optional feature implemented securely).
 * Admin cannot block themselves.
 * PATCH /api/admin/users/:id/block
 */
router.patch(
  "/users/:id/block",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidObjectIdString(id)) {
      throw new AppError("Invalid user ID.", 400);
    }
    if (id === req.user!.id) {
      throw new AppError("You cannot block your own admin account.", 400);
    }

    const { isBlocked } = blockUserSchema.parse(req.body);
    const col = getUsersCollection();
    const target = await col.findOne({ _id: new ObjectId(id) });

    if (!target) {
      throw new AppError("User not found.", 404);
    }
    if (target.role === "admin") {
      throw new AppError("Admin accounts cannot be blocked.", 403);
    }

    const updated = await col.findOneAndUpdate(
      { _id: target._id },
      { $set: { isBlocked, updatedAt: new Date() } },
      { returnDocument: "after" }
    );

    res.json({
      success: true,
      message: isBlocked
        ? `${target.name} has been blocked.`
        : `${target.name} has been unblocked.`,
      data: toAuthenticatedUser(updated!),
    });
  })
);

/**
 * List/search/filter all submitted menu items across all vendors.
 * GET /api/admin/menu-items?search=&status=&category=
 */
router.get(
  "/menu-items",
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const category = typeof req.query.category === "string" ? req.query.category.trim() : "";

    const filter: Filter<MenuItemDoc> = {};
    if (status && ["pending", "approved", "rejected", "inactive"].includes(status)) {
      filter.status = status as MenuItemDoc["status"];
    }
    if (category && category !== "all") {
      filter.category = category as MenuItemDoc["category"];
    }
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");
      filter.$or = [{ itemName: regex }, { location: regex }, { category: regex }];
    }

    const items = await getMenuItemsCollection()
      .find(filter)
      .sort({ createdAt: -1 })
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
                  email: 1,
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
          email: v.email,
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
        vendor: vendorMap.get(doc.vendorId) || null,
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
 * Approve, reject, pause, or reset a menu item status.
 * PATCH /api/admin/menu-items/:id/status
 */
router.patch(
  "/menu-items/:id/status",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidObjectIdString(id)) {
      throw new AppError("Invalid menu item ID.", 400);
    }

    const { status } = itemStatusSchema.parse(req.body);
    const col = getMenuItemsCollection();
    const existing = await col.findOne({ _id: new ObjectId(id) });

    if (!existing) {
      throw new AppError("Menu item not found.", 404);
    }

    await col.updateOne(
      { _id: existing._id },
      { $set: { status, updatedAt: new Date() } }
    );

    const updated = await col.findOne({ _id: existing._id });
    res.json({
      success: true,
      message: `Menu item marked as ${status}.`,
      data: {
        id: updated!._id.toString(),
        status: updated!.status,
      },
    });
  })
);

/**
 * Delete an inappropriate menu item.
 * DELETE /api/admin/menu-items/:id
 */
router.delete(
  "/menu-items/:id",
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidObjectIdString(id)) {
      throw new AppError("Invalid menu item ID.", 400);
    }

    const result = await getMenuItemsCollection().deleteOne({
      _id: new ObjectId(id),
    });
    if (result.deletedCount === 0) {
      throw new AppError("Menu item not found.", 404);
    }

    await getOrdersCollection().updateMany(
      { itemId: id, status: "pending" },
      {
        $set: { status: "cancelled", updatedAt: new Date() },
        $push: {
          statusHistory: {
            status: "cancelled",
            note: "Menu item was removed by platform administration.",
            timestamp: new Date(),
          },
        },
      }
    );

    res.json({
      success: true,
      message: "Menu item removed successfully.",
    });
  })
);

/**
 * Read-only list of all platform payment transactions.
 * Security rule: Admin has NO endpoint to modify or delete payment records.
 * GET /api/admin/transactions
 */
router.get(
  "/transactions",
  asyncHandler(async (_req, res) => {
    const transactions = await getTransactionsCollection()
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    const vendorIds = Array.from(
      new Set(transactions.map((t) => t.vendorId).filter(isValidObjectIdString))
    );
    const vendors =
      vendorIds.length > 0
        ? await getUsersCollection()
            .find(
              { _id: { $in: vendorIds.map((id) => new ObjectId(id)) } },
              { projection: { name: 1, email: 1, businessName: 1 } }
            )
            .toArray()
        : [];

    const vendorMap = new Map(
      vendors.map((v) => [
        v._id.toString(),
        {
          id: v._id.toString(),
          name: v.name,
          email: v.email,
          businessName: v.businessName || v.name,
        },
      ])
    );

    res.json({
      success: true,
      data: transactions.map((tx) => ({
        id: tx._id.toString(),
        vendorId: tx.vendorId,
        vendor: vendorMap.get(tx.vendorId) || {
          id: tx.vendorId,
          name: "Unknown Vendor",
          email: "",
          businessName: "Unknown Restaurant",
        },
        plan: tx.plan,
        amount: tx.amount,
        currency: tx.currency,
        stripeSessionId: tx.stripeSessionId,
        stripeSubscriptionId: tx.stripeSubscriptionId || null,
        status: tx.status,
        createdAt: tx.createdAt,
      })),
    });
  })
);

export default router;
