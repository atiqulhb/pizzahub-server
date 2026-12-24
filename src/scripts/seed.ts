import "dotenv/config";
import { ObjectId } from "mongodb";
import {
  closeDB,
  connectDB,
  getMenuItemsCollection,
  getOrdersCollection,
  getTransactionsCollection,
  getUsersCollection,
} from "../config/db.js";
import { env } from "../config/env.js";
import { createAuth } from "../lib/auth.js";
import type { PizzaCategory } from "../utils/constants.js";

async function ensureUser(
  auth: ReturnType<typeof createAuth>,
  input: {
    name: string;
    email: string;
    password: string;
    role: "admin" | "vendor" | "customer";
    businessName?: string;
    subscriptionPlan?: "free" | "premium";
    image?: string;
    phone?: string;
    address?: string;
  }
): Promise<string> {
  const usersCol = getUsersCollection();
  const existing = await usersCol.findOne({ email: input.email.toLowerCase() });

  if (existing) {
    // Ensure role/subscription matches seed expectations for admin & sample accounts
    await usersCol.updateOne(
      { _id: existing._id },
      {
        $set: {
          role: input.role,
          businessName: input.businessName ?? existing.businessName ?? null,
          subscriptionPlan: input.subscriptionPlan ?? existing.subscriptionPlan ?? "free",
          subscriptionExpiresAt:
            input.subscriptionPlan === "premium"
              ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
              : existing.subscriptionExpiresAt ?? null,
          updatedAt: new Date(),
        },
      }
    );
    return existing._id.toString();
  }

  // Create through Better Auth so password hashing matches exactly
  const created = await auth.api.signUpEmail({
    body: {
      name: input.name,
      email: input.email.toLowerCase(),
      password: input.password,
      role: input.role === "vendor" ? "vendor" : "customer",
      image: input.image,
      businessName: input.businessName,
      phone: input.phone,
      address: input.address,
    },
  });

  const userId = String(created.user.id);
  const query = /^[a-f\d]{24}$/i.test(userId)
    ? { _id: new ObjectId(userId) }
    : { email: input.email.toLowerCase() };

  // Elevate role/plan securely directly in DB (never possible via public HTTP API)
  await usersCol.updateOne(query, {
    $set: {
      role: input.role,
      isBlocked: false,
      businessName: input.businessName ?? null,
      subscriptionPlan: input.subscriptionPlan ?? "free",
      subscriptionExpiresAt:
        input.subscriptionPlan === "premium"
          ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
          : null,
      phone: input.phone ?? null,
      address: input.address ?? null,
      favorites: [],
      updatedAt: new Date(),
    },
  });

  const saved = await usersCol.findOne({ email: input.email.toLowerCase() });
  return saved!._id.toString();
}

const SAMPLE_ITEMS: Array<{
  vendorIndex: number;
  itemName: string;
  category: PizzaCategory;
  description: string;
  price: number;
  location: string;
  images: string[];
  status: "approved" | "pending";
  averageRating: number;
  reviewCount: number;
}> = [
  {
    vendorIndex: 0,
    itemName: "Wood-Fired Margherita Classica",
    category: "Classic Pizzas",
    description:
      "Hand-stretched 48-hour sourdough crust topped with San Marzano DOP tomatoes, fresh buffalo mozzarella, sweet basil leaves, and cold-pressed extra virgin olive oil baked at 485°C.",
    price: 14.5,
    location: "Gulshan, Dhaka",
    images: [
      "https://images.unsplash.com/photo-1574071318508-1cdbab80d002?auto=format&fit=crop&w=1000&q=80",
      "https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=1000&q=80",
    ],
    status: "approved",
    averageRating: 4.9,
    reviewCount: 2,
  },
  {
    vendorIndex: 0,
    itemName: "Truffle Mushroom & Ricotta Bianca",
    category: "Specialty / Gourmet Pizzas",
    description:
      "Velvety garlic ricotta base layered with roasted cremini and shiitake mushrooms, caramelized shallots, fior di latte, wild thyme, and fragrant white truffle oil drizzle.",
    price: 21.0,
    location: "Gulshan, Dhaka",
    images: [
      "https://images.unsplash.com/photo-1595854341625-f33ee10dbf94?auto=format&fit=crop&w=1000&q=80",
      "https://images.unsplash.com/photo-1571407970349-bc81e7e96d47?auto=format&fit=crop&w=1000&q=80",
    ],
    status: "approved",
    averageRating: 4.8,
    reviewCount: 1,
  },
  {
    vendorIndex: 0,
    itemName: "Double Pepperoni Hot Honey",
    category: "Meat Lovers",
    description:
      "Crispy cup-and-char beef pepperoni piled high over aged provolone and bright crushed tomato sauce, finished with our house chili-infused wildflower honey.",
    price: 19.5,
    location: "Banani, Dhaka",
    images: [
      "https://images.unsplash.com/photo-1628840042765-356cda07504e?auto=format&fit=crop&w=1000&q=80",
      "https://images.unsplash.com/photo-1534308983496-4fabb1a015ee?auto=format&fit=crop&w=1000&q=80",
    ],
    status: "approved",
    averageRating: 4.9,
    reviewCount: 1,
  },
  {
    vendorIndex: 0,
    itemName: "Smoky Burrata Prosciutto Feast",
    category: "Specialty / Gourmet Pizzas",
    description:
      "Blistered Neapolitan crust crowned with creamy Pugliese burrata, baby arugula, shaved Parmigiano-Reggiano, cherry tomatoes, and aged balsamic glaze.",
    price: 23.0,
    location: "Gulshan, Dhaka",
    images: [
      "https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=1000&q=80",
    ],
    status: "approved",
    averageRating: 4.7,
    reviewCount: 1,
  },
  {
    vendorIndex: 1,
    itemName: "Mediterranean Garden Veggie",
    category: "Vegetarian Pizzas",
    description:
      "Roasted zucchini, charred bell peppers, Kalamata olives, red onion ribbons, marinated artichoke hearts, and tangy feta over herb-infused tomato sauce.",
    price: 15.75,
    location: "Dhanmondi, Dhaka",
    images: [
      "https://images.unsplash.com/photo-1571407970349-bc81e7e96d47?auto=format&fit=crop&w=1000&q=80",
    ],
    status: "approved",
    averageRating: 4.6,
    reviewCount: 1,
  },
  {
    vendorIndex: 1,
    itemName: "Garlic Herb Knots & Marinara",
    category: "Sides & Appetizers",
    description:
      "Six pillowy hand-tied dough knots brushed with roasted garlic compound butter, sea salt, Pecorino, and parsley, served alongside warm chunky marinara dip.",
    price: 7.5,
    location: "Dhanmondi, Dhaka",
    images: [
      "https://images.unsplash.com/photo-1541745537411-b8046dc6d66c?auto=format&fit=crop&w=1000&q=80",
    ],
    status: "approved",
    averageRating: 4.5,
    reviewCount: 1,
  },
  {
    vendorIndex: 1,
    itemName: "Classic Tiramisu & Blood Orange Soda",
    category: "Beverages & Desserts",
    description:
      "Espresso-soaked savoiardi layered with whipped mascarpone and dusted with dark cocoa, paired with a chilled sparkling Sicilian blood orange soda.",
    price: 9.25,
    location: "Dhanmondi, Dhaka",
    images: [
      "https://images.unsplash.com/photo-1571877227200-a0d98ea607e9?auto=format&fit=crop&w=1000&q=80",
    ],
    status: "approved",
    averageRating: 4.8,
    reviewCount: 1,
  },
  {
    vendorIndex: 2,
    itemName: "BBQ Brisket & Jalapeño Inferno",
    category: "Meat Lovers",
    description:
      "Slow-smoked beef brisket, crispy turkey bacon, sweet red onions, pickled jalapeños, and tangy hickory barbecue sauce under melted smoked mozzarella.",
    price: 20.5,
    location: "Uttara, Dhaka",
    images: [
      "https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=1000&q=80",
    ],
    status: "approved",
    averageRating: 4.7,
    reviewCount: 1,
  },
  {
    vendorIndex: 2,
    itemName: "New York Cheese Slice Pie (16\")",
    category: "Classic Pizzas",
    description:
      "Foldable thin-crust New York classic with bright crushed tomato sauce, whole-milk low-moisture mozzarella blend, dried oregano, and toasted sesame edge.",
    price: 16.0,
    location: "Uttara, Dhaka",
    images: [
      "https://images.unsplash.com/photo-1590947132387-155cc02f3212?auto=format&fit=crop&w=1000&q=80",
    ],
    status: "approved",
    averageRating: 4.5,
    reviewCount: 0,
  },
  {
    vendorIndex: 2,
    itemName: "Peri-Peri Paneer Tikka Pizza",
    category: "Vegetarian Pizzas",
    description:
      "Char-grilled spiced paneer cubes, fire-roasted capsicum, sweet corn, red onion, and cooling mint yogurt drizzle over smoky tomato base.",
    price: 16.5,
    location: "Uttara, Dhaka",
    images: [
      "https://images.unsplash.com/photo-1604382355076-af4b0eb60143?auto=format&fit=crop&w=1000&q=80",
    ],
    status: "pending",
    averageRating: 0,
    reviewCount: 0,
  },
];

async function runSeed() {
  console.log("🌱 Starting PizzaHub database seed...");
  const db = await connectDB();
  const auth = createAuth(db);

  const adminId = await ensureUser(auth, {
    name: env.ADMIN_NAME,
    email: env.ADMIN_EMAIL,
    password: env.ADMIN_PASSWORD,
    role: "admin",
    phone: "+880 1700-000001",
    address: "PizzaHub HQ, Gulshan 2, Dhaka",
  });
  console.log(`✅ Admin ready: ${env.ADMIN_EMAIL} (${adminId})`);

  const vendor1Id = await ensureUser(auth, {
    name: "Marco Rossi",
    email: "marco@bellanapoli.com",
    password: "Vendor@123Password",
    role: "vendor",
    businessName: "Bella Napoli Wood-Fired",
    subscriptionPlan: "premium",
    phone: "+880 1711-223344",
    address: "Road 45, Gulshan 2, Dhaka",
    image:
      "https://images.unsplash.com/photo-1583394293214-28ded15ee548?auto=format&fit=crop&w=300&q=80",
  });

  const vendor2Id = await ensureUser(auth, {
    name: "Nadia Rahman",
    email: "nadia@crustcraft.com",
    password: "Vendor@123Password",
    role: "vendor",
    businessName: "Crust & Craft Pizzeria",
    subscriptionPlan: "free",
    phone: "+880 1712-334455",
    address: "House 18, Dhanmondi 27, Dhaka",
    image:
      "https://images.unsplash.com/photo-1577219491135-ce391730fb2c?auto=format&fit=crop&w=300&q=80",
  });

  const vendor3Id = await ensureUser(auth, {
    name: "Rafiq Hasan",
    email: "rafiq@ovenstreet.com",
    password: "Vendor@123Password",
    role: "vendor",
    businessName: "Oven Street Slices",
    subscriptionPlan: "free",
    phone: "+880 1713-445566",
    address: "Sector 7, Uttara, Dhaka",
    image:
      "https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=300&q=80",
  });

  const customer1Id = await ensureUser(auth, {
    name: "Ayesha Siddiqui",
    email: "ayesha@customer.com",
    password: "Customer@123Password",
    role: "customer",
    phone: "+880 1811-556677",
    address: "Flat 4B, Road 11, Banani, Dhaka",
  });

  const vendorIds = [vendor1Id, vendor2Id, vendor3Id];
  const menuCol = getMenuItemsCollection();
  const createdItemIds: string[] = [];

  for (const item of SAMPLE_ITEMS) {
    const vendorId = vendorIds[item.vendorIndex];
    const existing = await menuCol.findOne({ itemName: item.itemName, vendorId });
    if (existing) {
      createdItemIds.push(existing._id.toString());
      continue;
    }

    const now = new Date();
    const doc = {
      _id: new ObjectId(),
      vendorId,
      itemName: item.itemName,
      category: item.category,
      description: item.description,
      price: item.price,
      location: item.location,
      images: item.images,
      status: item.status,
      reviews:
        item.reviewCount > 0
          ? [
              {
                _id: new ObjectId(),
                userId: customer1Id,
                userName: "Ayesha Siddiqui",
                userImage: null,
                rating: Math.min(5, Math.max(4, Math.round(item.averageRating))),
                comment:
                  "Arrived piping hot with crisp blistered crust! Easily one of our weekend favorites.",
                createdAt: now,
              },
            ]
          : [],
      averageRating: item.averageRating,
      reviewCount: item.reviewCount,
      createdAt: now,
      updatedAt: now,
    };
    await menuCol.insertOne(doc);
    createdItemIds.push(doc._id.toString());
  }
  console.log(`✅ Menu items ready: ${createdItemIds.length} items`);

  // Seed one paid transaction for Premium vendor
  const txCol = getTransactionsCollection();
  await txCol.updateOne(
    { stripeSessionId: "cs_seed_premium_bellanapoli_001" },
    {
      $setOnInsert: {
        _id: new ObjectId(),
        vendorId: vendor1Id,
        plan: "premium",
        amount: 19.99,
        currency: "USD",
        stripeSessionId: "cs_seed_premium_bellanapoli_001",
        stripeSubscriptionId: null,
        status: "paid",
        createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
      },
    },
    { upsert: true }
  );

  // Seed sample orders for customer1
  const ordersCol = getOrdersCollection();
  const existingOrdersCount = await ordersCol.countDocuments({
    customerId: customer1Id,
  });

  if (existingOrdersCount === 0 && createdItemIds.length >= 3) {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const nextWeek = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const now = new Date();

    await ordersCol.insertMany([
      {
        _id: new ObjectId(),
        itemId: createdItemIds[0],
        vendorId: vendor1Id,
        customerId: customer1Id,
        quantity: 2,
        unitPrice: 14.5,
        totalPrice: 29.0,
        deliveryDate: tomorrow,
        deliveryAddress: "Flat 4B, Road 11, Banani, Dhaka",
        message: "Please include extra chili flakes and fresh basil.",
        status: "accepted",
        statusHistory: [
          {
            status: "pending",
            note: "Order submitted and awaiting restaurant confirmation.",
            timestamp: new Date(now.getTime() - 2 * 60 * 60 * 1000),
          },
          {
            status: "accepted",
            note: "Order accepted by Bella Napoli Wood-Fired!",
            timestamp: new Date(now.getTime() - 60 * 60 * 1000),
          },
        ],
        createdAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
        updatedAt: now,
      },
      {
        _id: new ObjectId(),
        itemId: createdItemIds[4],
        vendorId: vendor2Id,
        customerId: customer1Id,
        quantity: 1,
        unitPrice: 15.75,
        totalPrice: 15.75,
        deliveryDate: nextWeek,
        deliveryAddress: "Flat 4B, Road 11, Banani, Dhaka",
        message: "Ring the intercom at gate 2.",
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
      },
    ]);
    console.log("✅ Sample orders seeded");
  }

  console.log("\n🎉 Seed completed successfully!");
  console.log("   Admin:    ", env.ADMIN_EMAIL);
  console.log("   Vendor 1:  marco@bellanapoli.com / Vendor@123Password (Premium)");
  console.log("   Vendor 2:  nadia@crustcraft.com / Vendor@123Password (Free)");
  console.log("   Customer:  ayesha@customer.com / Customer@123Password");

  await closeDB();
}

runSeed().catch((err) => {
  console.error("❌ Seed failed:", err);
  process.exit(1);
});
