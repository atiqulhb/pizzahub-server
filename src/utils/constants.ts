export type UserRole = "customer" | "vendor" | "admin";
export type SubscriptionPlan = "free" | "premium";
export type MenuItemStatus = "pending" | "approved" | "rejected" | "inactive";
export type OrderStatus = "pending" | "accepted" | "rejected" | "cancelled";
export type TransactionStatus = "paid" | "pending" | "failed" | "cancelled";

export const PIZZA_CATEGORIES = [
  "Classic Pizzas",
  "Vegetarian Pizzas",
  "Meat Lovers",
  "Specialty / Gourmet Pizzas",
  "Sides & Appetizers",
  "Beverages & Desserts",
] as const;

export type PizzaCategory = (typeof PIZZA_CATEGORIES)[number];

export const FREE_ACTIVE_ITEM_LIMIT = 3;

export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ["accepted", "rejected", "cancelled"],
  accepted: [],
  rejected: [],
  cancelled: [],
};

export function isValidObjectIdString(id: string): boolean {
  return /^[a-f\d]{24}$/i.test(id);
}

export function isPremiumActive(
  plan?: string | null,
  expiresAt?: Date | string | null
): boolean {
  if (plan !== "premium") return false;
  if (!expiresAt) return true;
  return new Date(expiresAt).getTime() > Date.now();
}
