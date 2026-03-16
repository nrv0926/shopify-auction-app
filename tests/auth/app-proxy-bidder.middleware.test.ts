import crypto from "node:crypto";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const findUnique = vi.fn();
const redisSet = vi.fn();

vi.mock("../../src/db/prisma.js", () => ({
  prisma: {
    shop: {
      findUnique
    }
  }
}));

vi.mock("../../src/redis/client.js", () => ({
  redis: {
    set: redisSet
  }
}));

function setBaseEnv() {
  process.env.SHOPIFY_API_KEY = "k";
  process.env.SHOPIFY_API_SECRET = "test_secret";
  process.env.SHOPIFY_APP_URL = "https://example.com";
  process.env.SHOPIFY_SCOPES = "read_products";
  process.env.SHOPIFY_WEBHOOK_SECRET = "wh";
  process.env.DATABASE_URL = "postgresql://a:b@localhost:5432/db";
  process.env.REDIS_URL = "redis://localhost:6379";
  process.env.AUTH_CLOCK_SKEW_SECONDS = "60";
  process.env.APP_PROXY_MAX_AGE_SECONDS = "300";
}

function sign(query: Record<string, string>) {
  const msg = Object.keys(query)
    .sort()
    .filter((k) => k !== "signature")
    .map((k) => `${k}=${query[k]}`)
    .join("");

  return crypto.createHmac("sha256", "test_secret").update(msg).digest("hex");
}

describe("requireVerifiedBidder", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    setBaseEnv();
    findUnique.mockResolvedValue({ id: "shop-1", shopDomain: "dev-collectibles.myshopify.com" });
    redisSet.mockResolvedValue("OK");
  });

  it("returns true for valid app-proxy signature helper", async () => {
    process.env.NODE_ENV = "development";
    process.env.ALLOW_DEV_AUTH_BYPASS = "false";

    const { validateAppProxySignature } = await import("../../src/auth/app-proxy-bidder.middleware.js");

    const query: Record<string, string> = {
      shop: "dev-collectibles.myshopify.com",
      logged_in_customer_id: "123",
      timestamp: `${Math.floor(Date.now() / 1000)}`
    };
    query.signature = sign(query);

    expect(validateAppProxySignature(query)).toBe(true);
  });

  it("rejects stale signed proxy requests", async () => {
    process.env.NODE_ENV = "development";
    process.env.ALLOW_DEV_AUTH_BYPASS = "false";

    const { requireVerifiedBidder } = await import("../../src/auth/app-proxy-bidder.middleware.js");

    const app = express();
    app.post("/bid", requireVerifiedBidder, (_req, res) => res.json({ ok: true }));

    const ts = Math.floor(Date.now() / 1000) - 3600;
    const query: Record<string, string> = {
      shop: "dev-collectibles.myshopify.com",
      logged_in_customer_id: "123",
      timestamp: String(ts)
    };
    query.signature = sign(query);

    const res = await request(app).post("/bid").query(query);
    expect(res.status).toBe(401);
    expect(redisSet).not.toHaveBeenCalled();
  });

  it("rejects replayed signed requests", async () => {
    process.env.NODE_ENV = "development";
    process.env.ALLOW_DEV_AUTH_BYPASS = "false";

    const { requireVerifiedBidder } = await import("../../src/auth/app-proxy-bidder.middleware.js");

    const app = express();
    app.post("/bid", requireVerifiedBidder, (_req, res) => res.json({ ok: true }));

    const ts = Math.floor(Date.now() / 1000);
    const query: Record<string, string> = {
      shop: "dev-collectibles.myshopify.com",
      logged_in_customer_id: "123",
      timestamp: String(ts)
    };
    query.signature = sign(query);

    const ok = await request(app).post("/bid").query(query);
    expect(ok.status).toBe(200);

    redisSet.mockResolvedValueOnce(null);
    const replay = await request(app).post("/bid").query(query);
    expect(replay.status).toBe(409);
  });

  it("rejects dev bypass headers in production", async () => {
    process.env.NODE_ENV = "production";
    process.env.ALLOW_DEV_AUTH_BYPASS = "true";

    const { requireVerifiedBidder } = await import("../../src/auth/app-proxy-bidder.middleware.js");

    const app = express();
    app.post("/bid", requireVerifiedBidder, (_req, res) => res.json({ ok: true }));

    const res = await request(app)
      .post("/bid")
      .set("x-dev-shop-domain", "dev-collectibles.myshopify.com")
      .set("x-dev-customer-id", "123");

    expect(res.status).toBe(403);
  });

  it("returns 503 when replay-store redis is unavailable", async () => {
    process.env.NODE_ENV = "development";
    process.env.ALLOW_DEV_AUTH_BYPASS = "false";

    redisSet.mockRejectedValueOnce(new Error("redis down"));

    const { requireVerifiedBidder } = await import("../../src/auth/app-proxy-bidder.middleware.js");

    const app = express();
    app.post("/bid", requireVerifiedBidder, (_req, res) => res.json({ ok: true }));

    const ts = Math.floor(Date.now() / 1000);
    const query: Record<string, string> = {
      shop: "dev-collectibles.myshopify.com",
      logged_in_customer_id: "123",
      timestamp: String(ts)
    };
    query.signature = sign(query);

    const res = await request(app).post("/bid").query(query);
    expect(res.status).toBe(503);
  });
});
