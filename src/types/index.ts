import { ObjectId } from "mongodb";
import type {
  MenuItemStatus,
  OrderStatus,
  PizzaCategory,
  SubscriptionPlan,
  TransactionStatus,
  UserRole,
} from "../utils/constants.js";

export interface UserDoc {
  _id: ObjectId;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
  role: UserRole;
  isBlocked: boolean;
  businessName?: string | null;
  subscriptionPlan: SubscriptionPlan;
  subscriptionExpiresAt?: Date | null;
  phone?: string | null;
  address?: string | null;
  favorites?: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ReviewEntry {
  _id: ObjectId;
  userId: string;
  userName: string;
  userImage?: string | null;
  rating: number;
  comment: string;
  createdAt: Date;
}

export interface MenuItemDoc {
  _id: ObjectId;
  vendorId: string;
  itemName: string;
  category: PizzaCategory;
  description: string;
  price: number;
  location: string;
  images: string[];
  status: MenuItemStatus;
  reviews: ReviewEntry[];
  averageRating: number;
  reviewCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderHistoryEntry {
  status: OrderStatus;
  note: string;
  timestamp: Date;
}

export interface OrderDoc {
  _id: ObjectId;
  itemId: string;
  vendorId: string;
  customerId: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  deliveryDate: string;
  deliveryAddress: string;
  message: string;
  status: OrderStatus;
  statusHistory: OrderHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

export interface TransactionDoc {
  _id: ObjectId;
  vendorId: string;
  plan: SubscriptionPlan;
  amount: number;
  currency: string;
  stripeSessionId: string;
  stripeSubscriptionId?: string | null;
  status: TransactionStatus;
  createdAt: Date;
}

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: UserRole;
  isBlocked: boolean;
  businessName: string | null;
  subscriptionPlan: SubscriptionPlan;
  subscriptionExpiresAt: Date | null;
  phone: string | null;
  address: string | null;
  favorites: string[];
}

export interface JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
  iat?: number;
  exp?: number;
}
