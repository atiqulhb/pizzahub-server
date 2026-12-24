import type { IncomingMessage, ServerResponse } from "http";
import { createApp } from "../src/app.js";

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
) {
  const app = await createApp();
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
