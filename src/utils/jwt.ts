import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env.js";
import type { JwtPayload } from "../types/index.js";
import type { UserRole } from "./constants.js";

export function signAccessToken(user: {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}): string {
  const payload: JwtPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };

  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions["expiresIn"],
    issuer: "pizzahub-api",
    audience: "pizzahub-client",
  });
}

export function verifyAccessToken(token: string): JwtPayload {
  const decoded = jwt.verify(token, env.JWT_SECRET, {
    issuer: "pizzahub-api",
    audience: "pizzahub-client",
  });

  if (typeof decoded === "string" || !decoded.sub) {
    throw new Error("Invalid token payload");
  }

  return decoded as JwtPayload;
}
