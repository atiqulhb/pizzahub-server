import { createApp } from "./app.js";
import { closeDB } from "./config/db.js";
import { env } from "./config/env.js";

async function start(): Promise<void> {
  try {
    const app = await createApp();
    const server = app.listen(env.PORT, () => {
      console.log(`🍕 PizzaHub API server running on http://localhost:${env.PORT}`);
      console.log(`   Allowed origins: ${env.trustedOrigins.join(", ")}`);
    });

    const shutdown = async (signal: string) => {
      console.log(`\nReceived ${signal}. Shutting down gracefully...`);
      server.close(async () => {
        await closeDB();
        process.exit(0);
      });
    };

    process.on("SIGINT", () => void shutdown("SIGINT"));
    process.on("SIGTERM", () => void shutdown("SIGTERM"));
  } catch (err) {
    console.error("❌ Failed to start PizzaHub server:", err);
    process.exit(1);
  }
}

void start();
