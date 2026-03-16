import { describe, expect, it } from "vitest";
import crypto from "node:crypto";

describe("validateShopifyWebhookSignature", () => {
  it("returns true for valid HMAC", async () => {
    process.env.SHOPIFY_WEBHOOK_SECRET = "test_secret";
    process.env.SHOPIFY_API_KEY = process.env.SHOPIFY_API_KEY ?? "k";
    process.env.SHOPIFY_API_SECRET = process.env.SHOPIFY_API_SECRET ?? "s";
    process.env.SHOPIFY_APP_URL = process.env.SHOPIFY_APP_URL ?? "https://example.com";
    process.env.SHOPIFY_SCOPES = process.env.SHOPIFY_SCOPES ?? "read_products";
    process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://a:b@localhost:5432/db";
    process.env.REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";

    const { validateShopifyWebhookSignature } = await import("../../src/webhooks/shopify-webhook-auth.js");

    const body = Buffer.from(JSON.stringify({ id: 1, topic: "products/update" }));
    const hmac = crypto.createHmac("sha256", "test_secret").update(body).digest("base64");

    const req = {
      header: (name: string) => (name.toLowerCase() === "x-shopify-hmac-sha256" ? hmac : undefined),
      rawBody: body
    };

    expect(validateShopifyWebhookSignature(req as never)).toBe(true);
  });

  it("returns false when signature mismatches", async () => {
    process.env.SHOPIFY_WEBHOOK_SECRET = "test_secret";
    process.env.SHOPIFY_API_KEY = process.env.SHOPIFY_API_KEY ?? "k";
    process.env.SHOPIFY_API_SECRET = process.env.SHOPIFY_API_SECRET ?? "s";
    process.env.SHOPIFY_APP_URL = process.env.SHOPIFY_APP_URL ?? "https://example.com";
    process.env.SHOPIFY_SCOPES = process.env.SHOPIFY_SCOPES ?? "read_products";
    process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://a:b@localhost:5432/db";
    process.env.REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";

    const { validateShopifyWebhookSignature } = await import("../../src/webhooks/shopify-webhook-auth.js");

    const req = {
      header: (name: string) => (name.toLowerCase() === "x-shopify-hmac-sha256" ? "bad" : undefined),
      rawBody: Buffer.from("{}")
    };

    expect(validateShopifyWebhookSignature(req as never)).toBe(false);
  });
});
