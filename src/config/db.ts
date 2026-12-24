import { MongoClient, Db, Collection } from "mongodb";
import { env } from "./env.js";
import type {
  MenuItemDoc,
  OrderDoc,
  TransactionDoc,
  UserDoc,
} from "../types/index.js";

let client: MongoClient | null = null;
let database: Db | null = null;
let indexesInitialized = false;

export async function connectDB(): Promise<Db> {
  if (database) return database;

  client = new MongoClient(env.MONGODB_URI, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 10000,
  });

  await client.connect();
  database = client.db(env.MONGODB_DB_NAME);

  if (!indexesInitialized) {
    await ensureIndexes(database);
    indexesInitialized = true;
  }

  console.log(`✅ Connected to MongoDB database: ${env.MONGODB_DB_NAME}`);
  return database;
}

export function getDb(): Db {
  if (!database) {
    throw new Error("Database not initialized. Call connectDB() first.");
  }
  return database;
}

export function getUsersCollection(): Collection<UserDoc> {
  return getDb().collection<UserDoc>("users");
}

export function getMenuItemsCollection(): Collection<MenuItemDoc> {
  return getDb().collection<MenuItemDoc>("menuItems");
}

export function getOrdersCollection(): Collection<OrderDoc> {
  return getDb().collection<OrderDoc>("orders");
}

export function getTransactionsCollection(): Collection<TransactionDoc> {
  return getDb().collection<TransactionDoc>("transactions");
}

async function ensureIndexes(db: Db): Promise<void> {
  try {
    await Promise.all([
      db.collection("users").createIndex({ email: 1 }, { unique: true }),
      db.collection("users").createIndex({ role: 1, isBlocked: 1 }),

      db.collection("menuItems").createIndex({ status: 1, category: 1, price: 1 }),
      db.collection("menuItems").createIndex({ vendorId: 1, status: 1 }),
      db.collection("menuItems").createIndex({ location: 1, status: 1 }),
      db
        .collection("menuItems")
        .createIndex({ itemName: "text", description: "text", location: "text" }),

      db.collection("orders").createIndex({ customerId: 1, createdAt: -1 }),
      db.collection("orders").createIndex({ vendorId: 1, status: 1, createdAt: -1 }),
      db.collection("orders").createIndex({ itemId: 1, customerId: 1, deliveryDate: 1 }),

      db
        .collection("transactions")
        .createIndex({ stripeSessionId: 1 }, { unique: true }),
      db.collection("transactions").createIndex({ vendorId: 1, createdAt: -1 }),
    ]);
  } catch (err) {
    console.warn("⚠️ Index creation warning:", (err as Error).message);
  }
}

export async function closeDB(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    database = null;
    indexesInitialized = false;
  }
}
