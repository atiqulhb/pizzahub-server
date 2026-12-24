import { Router, type Request, type Response } from "express";
import { ObjectId } from "mongodb";
import Stripe from "stripe";
import {
  getTransactionsCollection,
  getUsersCollection,
} from "../config/db.js";
import { env } from "../config/env.js";
import {
  requireNotBlocked,
  requireRole,
  verifyJWT,
} from "../middleware/auth.js";
import { AppError, asyncHandler } from "../middleware/errorHandler.js";
import { isPremiumActive, isValidObjectIdString } from "../utils/constants.js";

const router = Router();

let stripeClient: Stripe | null = null;
function getStripe(): Stripe {
  if (!env.hasStripe) {
    throw new AppError(
      "Stripe is not configured on the server. Please set STRIPE_SECRET_KEY.",
      503
    );
  }
  if (!stripeClient) {
    stripeClient = new Stripe(env.STRIPE_SECRET_KEY);
  }
  return stripeClient;
}

/**
 * Stripe Webhook handler — MUST be mounted with express.raw({ type: "application/json" })
 * before express.json() middleware so signature verification succeeds.
 */
export async function stripeWebhookHandler(
  req: Request,
  res: Response
): Promise<void> {
  if (!env.hasStripe || !env.STRIPE_WEBHOOK_SECRET) {
    res.status(503).json({
      success: false,
      message: "Stripe webhook secret is not configured.",
    });
    return;
  }

  const sig = req.headers["stripe-signature"];
  if (!sig || typeof sig !== "string") {
    res.status(400).json({ success: false, message: "Missing Stripe signature." });
    return;
  }

  const stripe = getStripe();
  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body as Buffer,
      sig,
      env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error("❌ Stripe webhook signature verification failed:", (err as Error).message);
    res.status(400).json({
      success: false,
      message: `Webhook Error: ${(err as Error).message}`,
    });
    return;
  }

  try {
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const vendorId = session.metadata?.vendorId;
      const plan = session.metadata?.plan === "premium" ? "premium" : "free";

      if (vendorId && isValidObjectIdString(vendorId) && session.payment_status === "paid") {
        const expiresAt = new Date(
          Date.now() + env.STRIPE_PREMIUM_DURATION_DAYS * 24 * 60 * 60 * 1000
        );
        const amount = Number(((session.amount_total || env.STRIPE_PREMIUM_PRICE_AMOUNT) / 100).toFixed(2));
        const currency = (session.currency || env.STRIPE_CURRENCY).toUpperCase();

        await getTransactionsCollection().updateOne(
          { stripeSessionId: session.id },
          {
            $set: {
              vendorId,
              plan,
              amount,
              currency,
              stripeSessionId: session.id,
              stripeSubscriptionId:
                typeof session.subscription === "string"
                  ? session.subscription
                  : null,
              status: "paid",
            },
            $setOnInsert: {
              _id: new ObjectId(),
              createdAt: new Date(),
            },
          },
          { upsert: true }
        );

        await getUsersCollection().updateOne(
          { _id: new ObjectId(vendorId) },
          {
            $set: {
              subscriptionPlan: plan,
              subscriptionExpiresAt: expiresAt,
              updatedAt: new Date(),
            },
          }
        );

        console.log(`✅ Activated ${plan} subscription for vendor ${vendorId}`);
      }
    } else if (
      event.type === "checkout.session.expired" ||
      event.type === "checkout.session.async_payment_failed"
    ) {
      const session = event.data.object as Stripe.Checkout.Session;
      const vendorId = session.metadata?.vendorId;
      if (vendorId && isValidObjectIdString(vendorId)) {
        const nextStatus =
          event.type === "checkout.session.expired" ? "cancelled" : "failed";
        await getTransactionsCollection().updateOne(
          { stripeSessionId: session.id },
          {
            $set: { status: nextStatus },
            $setOnInsert: {
              _id: new ObjectId(),
              vendorId,
              plan: "premium",
              amount: Number((env.STRIPE_PREMIUM_PRICE_AMOUNT / 100).toFixed(2)),
              currency: env.STRIPE_CURRENCY.toUpperCase(),
              stripeSessionId: session.id,
              stripeSubscriptionId: null,
              createdAt: new Date(),
            },
          },
          { upsert: true }
        );
      }
    } else if (event.type === "customer.subscription.deleted") {
      const subscription = event.data.object as Stripe.Subscription;
      const tx = await getTransactionsCollection().findOne({
        stripeSubscriptionId: subscription.id,
      });
      if (tx && isValidObjectIdString(tx.vendorId)) {
        await getUsersCollection().updateOne(
          { _id: new ObjectId(tx.vendorId) },
          {
            $set: {
              subscriptionPlan: "free",
              subscriptionExpiresAt: null,
              updatedAt: new Date(),
            },
          }
        );
      }
    }

    res.json({ received: true });
  } catch (err) {
    console.error("Stripe webhook processing error:", err);
    res.status(500).json({ received: false });
  }
}

/**
 * Vendor: Create a Stripe Checkout Session for Premium subscription.
 * Security: Always uses req.user.id — never accepts vendorId from the request body.
 * POST /api/payments/create-checkout-session
 */
router.post(
  "/create-checkout-session",
  verifyJWT,
  requireNotBlocked,
  requireRole("vendor"),
  asyncHandler(async (req, res) => {
    const vendor = req.user!;

    if (isPremiumActive(vendor.subscriptionPlan, vendor.subscriptionExpiresAt)) {
      throw new AppError("Your restaurant already has an active Premium plan.", 400);
    }

    const stripe = getStripe();
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: vendor.email,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: env.STRIPE_CURRENCY.toLowerCase(),
            unit_amount: env.STRIPE_PREMIUM_PRICE_AMOUNT,
            product_data: {
              name: "PizzaHub Vendor Premium Plan",
              description: `Unlimited active menu items, Premium vendor badge, and featured homepage placement for ${env.STRIPE_PREMIUM_DURATION_DAYS} days.`,
            },
          },
        },
      ],
      metadata: {
        vendorId: vendor.id,
        plan: "premium",
      },
      success_url: `${env.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${env.CLIENT_URL}/payment/cancel`,
    });

    // Save pending transaction record (activated strictly via verified Stripe webhook!)
    await getTransactionsCollection().updateOne(
      { stripeSessionId: session.id },
      {
        $setOnInsert: {
          _id: new ObjectId(),
          vendorId: vendor.id,
          plan: "premium",
          amount: Number((env.STRIPE_PREMIUM_PRICE_AMOUNT / 100).toFixed(2)),
          currency: env.STRIPE_CURRENCY.toUpperCase(),
          stripeSessionId: session.id,
          stripeSubscriptionId: null,
          status: "pending",
          createdAt: new Date(),
        },
      },
      { upsert: true }
    );

    res.status(201).json({
      success: true,
      data: {
        sessionId: session.id,
        url: session.url,
      },
    });
  })
);

/**
 * Vendor: Read-only status check for the Payment Success page.
 * Does NOT activate Premium from the frontend redirect — strictly reads DB/Stripe state
 * populated by the verified webhook.
 * GET /api/payments/session/:sessionId
 */
router.get(
  "/session/:sessionId",
  verifyJWT,
  requireNotBlocked,
  requireRole("vendor"),
  asyncHandler(async (req, res) => {
    const sessionId = String(req.params.sessionId);
    const tx = await getTransactionsCollection().findOne({
      stripeSessionId: sessionId,
    });

    if (!tx) {
      throw new AppError("Payment session not found.", 404);
    }
    if (tx.vendorId !== req.user!.id) {
      throw new AppError("Forbidden. You cannot view another vendor's payment session.", 403);
    }

    res.json({
      success: true,
      data: {
        sessionId: tx.stripeSessionId,
        plan: tx.plan,
        amount: tx.amount,
        currency: tx.currency,
        status: tx.status,
        subscriptionPlan: req.user!.subscriptionPlan,
        subscriptionExpiresAt: req.user!.subscriptionExpiresAt,
        createdAt: tx.createdAt,
      },
    });
  })
);

/**
 * Vendor: Get their own subscription transactions (read-only).
 * GET /api/payments/my-transactions
 */
router.get(
  "/my-transactions",
  verifyJWT,
  requireNotBlocked,
  requireRole("vendor"),
  asyncHandler(async (req, res) => {
    const docs = await getTransactionsCollection()
      .find({ vendorId: req.user!.id })
      .sort({ createdAt: -1 })
      .toArray();

    res.json({
      success: true,
      data: docs.map((tx) => ({
        id: tx._id.toString(),
        plan: tx.plan,
        amount: tx.amount,
        currency: tx.currency,
        stripeSessionId: tx.stripeSessionId,
        status: tx.status,
        createdAt: tx.createdAt,
      })),
    });
  })
);

export default router;
