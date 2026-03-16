import crypto from "node:crypto";
import type { Request } from "express";
import { env } from "../config/env.js";

export function validateShopifyWebhookSignature(req: Request): boolean {
  const hmacHeader = req.header("x-shopify-hmac-sha256");
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;

  if (!hmacHeader || !rawBody) {
    return false;
  }

  const digest = crypto
    .createHmac("sha256", env.SHOPIFY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("base64");

  const expected = Buffer.from(digest, "utf8");
  const actual = Buffer.from(hmacHeader, "utf8");
  if (expected.length !== actual.length) {
    return false;
  }

  return crypto.timingSafeEqual(expected, actual);
}
