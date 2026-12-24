import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import {
  getMenuItemsCollection,
  getOrdersCollection,
  getUsersCollection,
} from "../config/db.js";
import {
  requireNotBlocked,
  requireRole,
  verifyJWT,
} from "../middleware/auth.js";
import { AppError, asyncHandler } from "../middleware/errorHandler.js";
import type { MenuItemDoc, OrderDoc, UserDoc } from "../types/index.js";
import {
  isPremiumActive,
  isValidObjectIdString,
} from "../utils/constants.js";
import { sendOrderStatusEmail } from "../utils/email.js";

const router = Router();

const createOrderSchema = z.object({
  itemId: z.string().refine(isValidObjectIdString, "Invalid menu item ID"),
  deliveryDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Delivery date must be in YYYY-MM-DD format"),
  deliveryAddress: z
    .string()
    .trim()
    .min(6, "Please enter a complete delivery address")
    .max(300),
  message: z.string().trim().max(500).optional().default(""),
  quantity: z.coerce.number().int().min(1).max(20).optional().default(1),
});

const vendorDecisionSchema = z.object({
  status: z.enum(["accepted", "rejected"]),
  note: z.string().trim().max(300).optional(),
});

async function enrichOrders(orders: OrderDoc[]) {
  if (orders.length === 0) return [];

  const itemIds = Array.from(
    new Set(orders.map((o) => o.itemId).filter(isValidObjectIdString))
  );
  const userIds = Array.from(
    new Set(
      orders
        .flatMap((o) => [o.vendorId, o.customerId])
        .filter(isValidObjectIdString)
    )
  );

  const [itemDocs, userDocs] = await Promise.all([
    itemIds.length > 0
      ? getMenuItemsCollection()
          .find(
            { _id: { $in: itemIds.map((id) => new ObjectId(id)) } },
            { projection: { itemName: 1, images: 1, category: 1, price: 1, location: 1 } }
          )
          .toArray()
      : [],
    userIds.length > 0
      ? getUsersCollection()
          .find(
            { _id: { $in: userIds.map((id) => new ObjectId(id)) } },
            {
              projection: {
                name: 1,
                email: 1,
                image: 1,
                businessName: 1,
                phone: 1,
                subscriptionPlan: 1,
                subscriptionExpiresAt: 1,
              },
            }
          )
          .toArray()
      : [],
  ]);

  const itemMap = new Map<string, Partial<MenuItemDoc>>();
  for (const doc of itemDocs) {
    itemMap.set(doc._id.toString(), doc);
  }

  const userMap = new Map<string, UserDoc>();
  for (const doc of userDocs as UserDoc[]) {
    userMap.set(doc._id.toString(), doc);
  }

  return orders.map((order) => {
    const item = itemMap.get(order.itemId);
    const vendor = userMap.get(order.vendorId);
    const customer = userMap.get(order.customerId);

    return {
      id: order._id.toString(),
      itemId: order.itemId,
      item: item
        ? {
            id: order.itemId,
            itemName: item.itemName || "Menu Item",
            image: item.images?.[0] || null,
            category: item.category || "",
            price: item.price ?? order.unitPrice,
            location: item.location || "",
          }
        : {
            id: order.itemId,
            itemName: "Unavailable Item",
            image: null,
            category: "",
            price: order.unitPrice,
            location: "",
          },
      vendor: vendor
        ? {
            id: order.vendorId,
            name: vendor.name,
            businessName: vendor.businessName || vendor.name,
            email: vendor.email,
            image: vendor.image ?? null,
            isPremium: isPremiumActive(
              vendor.subscriptionPlan,
              vendor.subscriptionExpiresAt
            ),
          }
        : null,
      customer: customer
        ? {
            id: order.customerId,
            name: customer.name,
            email: customer.email,
            image: customer.image ?? null,
            phone: customer.phone ?? null,
          }
        : null,
      quantity: order.quantity,
      unitPrice: order.unitPrice,
      totalPrice: order.totalPrice,
      deliveryDate: order.deliveryDate,
      deliveryAddress: order.deliveryAddress,
      message: order.message,
      status: order.status,
      statusHistory: order.statusHistory || [
        { status: order.status, note: "Order created", timestamp: order.createdAt },
      ],
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };
  });
}

/**
 * Customer: Place a new pizza order (NO Stripe required per assignment spec).
 * POST /api/orders
 */
router.post(
  "/",
  verifyJWT,
  requireNotBlocked,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    const parsed = createOrderSchema.parse(req.body);
    const customerId = req.user!.id;

    // Validate delivery date is today or in the future
    const today = new Date().toISOString().slice(0, 10);
    if (parsed.deliveryDate < today) {
      throw new AppError("Delivery date cannot be in the past.", 400);
    }

    const item = await getMenuItemsCollection().findOne({
      _id: new ObjectId(parsed.itemId),
    });
    if (!item || item.status !== "approved") {
      throw new AppError("This menu item is not available for ordering.", 404);
    }

    // Security check: cannot order own item (if ever vendor/customer overlap)
    if (item.vendorId === customerId) {
      throw new AppError("You cannot place an order for your own menu item.", 403);
    }

    // Prevent duplicate active orders for the same item and delivery date
    const existingDuplicate = await getOrdersCollection().findOne({
      itemId: parsed.itemId,
      customerId,
      deliveryDate: parsed.deliveryDate,
      status: { $in: ["pending", "accepted"] },
    });

    if (existingDuplicate) {
      throw new AppError(
        `You already have an active order for "${item.itemName}" on ${parsed.deliveryDate}.`,
        409
      );
    }

    const now = new Date();
    const orderDoc: OrderDoc = {
      _id: new ObjectId(),
      itemId: parsed.itemId,
      vendorId: item.vendorId,
      customerId,
      quantity: parsed.quantity,
      unitPrice: item.price,
      totalPrice: Number((item.price * parsed.quantity).toFixed(2)),
      deliveryDate: parsed.deliveryDate,
      deliveryAddress: parsed.deliveryAddress,
      message: parsed.message,
      status: "pending",
      statusHistory: [
        {
          status: "pending",
          note: "Order submitted and awaiting restaurant confirmation.",
          timestamp: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    await getOrdersCollection().insertOne(orderDoc);
    const [enriched] = await enrichOrders([orderDoc]);

    res.status(201).json({
      success: true,
      message: "Order placed successfully! Waiting for the restaurant to confirm.",
      data: enriched,
    });
  })
);

/**
 * Customer: Get all orders placed by the logged-in customer.
 * GET /api/orders/customer/mine?status=
 */
router.get(
  "/customer/mine",
  verifyJWT,
  requireNotBlocked,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    const statusFilter =
      typeof req.query.status === "string" &&
      ["pending", "accepted", "rejected", "cancelled"].includes(req.query.status)
        ? req.query.status
        : null;

    const query: Record<string, unknown> = { customerId: req.user!.id };
    if (statusFilter) query.status = statusFilter;

    const orders = await getOrdersCollection()
      .find(query)
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      data: await enrichOrders(orders),
    });
  })
);

/**
 * Vendor: Get incoming customer orders for the logged-in vendor.
 * GET /api/orders/vendor/mine?status=
 */
router.get(
  "/vendor/mine",
  verifyJWT,
  requireNotBlocked,
  requireRole("vendor"),
  asyncHandler(async (req, res) => {
    const statusFilter =
      typeof req.query.status === "string" &&
      ["pending", "accepted", "rejected", "cancelled"].includes(req.query.status)
        ? req.query.status
        : null;

    const query: Record<string, unknown> = { vendorId: req.user!.id };
    if (statusFilter) query.status = statusFilter;

    const orders = await getOrdersCollection()
      .find(query)
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      data: await enrichOrders(orders),
    });
  })
);

/**
 * Private: Get single order details (must be owner customer, owner vendor, or admin).
 * GET /api/orders/:id
 */
router.get(
  "/:id",
  verifyJWT,
  requireNotBlocked,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidObjectIdString(id)) {
      throw new AppError("Invalid order ID.", 400);
    }

    const order = await getOrdersCollection().findOne({ _id: new ObjectId(id) });
    if (!order) {
      throw new AppError("Order not found.", 404);
    }

    const isCustomerOwner = order.customerId === req.user!.id;
    const isVendorOwner = order.vendorId === req.user!.id;
    const isAdmin = req.user!.role === "admin";

    if (!isCustomerOwner && !isVendorOwner && !isAdmin) {
      throw new AppError("Forbidden. You do not have access to this order.", 403);
    }

    const [enriched] = await enrichOrders([order]);
    res.json({
      success: true,
      data: enriched,
    });
  })
);

/**
 * Customer: Cancel their own pending order.
 * PATCH /api/orders/:id/cancel
 */
router.patch(
  "/:id/cancel",
  verifyJWT,
  requireNotBlocked,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidObjectIdString(id)) {
      throw new AppError("Invalid order ID.", 400);
    }

    const col = getOrdersCollection();
    const order = await col.findOne({ _id: new ObjectId(id) });

    if (!order) {
      throw new AppError("Order not found.", 404);
    }
    if (order.customerId !== req.user!.id) {
      throw new AppError("You can only cancel your own orders.", 403);
    }
    if (order.status !== "pending") {
      throw new AppError(
        `Cannot cancel an order that is already ${order.status}.`,
        400
      );
    }

    const now = new Date();
    await col.updateOne(
      { _id: order._id, status: "pending" },
      {
        $set: { status: "cancelled", updatedAt: now },
        $push: {
          statusHistory: {
            status: "cancelled",
            note: "Order cancelled by the customer.",
            timestamp: now,
          },
        },
      }
    );

    const updated = await col.findOne({ _id: order._id });
    const [enriched] = await enrichOrders([updated!]);

    res.json({
      success: true,
      message: "Order cancelled successfully.",
      data: enriched,
    });
  })
);

/**
 * Vendor: Accept or Reject an incoming pending order (once only).
 * PATCH /api/orders/:id/status
 */
router.patch(
  "/:id/status",
  verifyJWT,
  requireNotBlocked,
  requireRole("vendor"),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    if (!isValidObjectIdString(id)) {
      throw new AppError("Invalid order ID.", 400);
    }

    const { status, note } = vendorDecisionSchema.parse(req.body);
    const col = getOrdersCollection();
    const order = await col.findOne({ _id: new ObjectId(id) });

    if (!order) {
      throw new AppError("Order not found.", 404);
    }
    if (order.vendorId !== req.user!.id) {
      throw new AppError("You can only manage orders for your own restaurant.", 403);
    }
    if (order.status !== "pending") {
      throw new AppError(
        `This order has already been ${order.status} and cannot be modified again.`,
        400
      );
    }

    const now = new Date();
    const historyNote =
      note ||
      (status === "accepted"
        ? "Order accepted by restaurant. Preparation will begin soon."
        : "Order was rejected by the restaurant.");

    const result = await col.findOneAndUpdate(
      { _id: order._id, vendorId: req.user!.id, status: "pending" },
      {
        $set: { status, updatedAt: now },
        $push: {
          statusHistory: {
            status,
            note: historyNote,
            timestamp: now,
          },
        },
      },
      { returnDocument: "after" }
    );

    if (!result) {
      throw new AppError("Order could not be updated. It may have already changed.", 409);
    }

    const [enriched] = await enrichOrders([result]);

    // Optional email notification (no-op gracefully if SMTP env vars are missing)
    if (enriched.customer?.email) {
      void sendOrderStatusEmail({
        to: enriched.customer.email,
        customerName: enriched.customer.name,
        itemName: enriched.item.itemName,
        vendorName: enriched.vendor?.businessName || req.user!.name,
        status,
        deliveryDate: enriched.deliveryDate,
        deliveryAddress: enriched.deliveryAddress,
      });
    }

    res.json({
      success: true,
      message: `Order ${status} successfully.`,
      data: enriched,
    });
  })
);

export default router;
