import crypto from "node:crypto";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const shopFindUnique = vi.fn();
const auctionCreate = vi.fn();
const redisSet = vi.fn();
const placeBidMock = vi.fn();

vi.mock("../../src/db/prisma.js", () => ({
  prisma: {
    shop: { findUnique: shopFindUnique },
    auction: { create: auctionCreate }
  }
}));

vi.mock("../../src/redis/client.js", () => ({
  redis: {
    set: redisSet
  }
}));

vi.mock("../../src/auction/bid.service.js", () => ({
  BidService: class {
    async placeBid(input: unknown) {
      return placeBidMock(input);
    }
  }
}));

vi.mock("../../src/bidding/bid-idempotency.service.js", () => ({
  IdempotencyConflictError: class extends Error {},
  BidIdempotencyService: class {
    static hashRequest(payload: unknown) {
      return `hash:${JSON.stringify(payload)}`;
    }
    async begin() {
      return { mode: "proceed", recordId: "idem-1" };
    }
    async complete() {}
    async fail() {}
  }
}));

vi.mock("../../src/bidding/bid-rate-limit.service.js", () => ({
  BidRateLimitError: class extends Error {
    retryAfterSeconds = 1;
  },
  BidRateLimitService: class {
    async assertWithinLimits() {}
  }
}));

function setBaseEnv() {
  process.env.SHOPIFY_API_KEY = "api_key";
  process.env.SHOPIFY_API_SECRET = "secret";
  process.env.SHOPIFY_APP_URL = "https://example.com";
  process.env.SHOPIFY_SCOPES = "read_products";
  process.env.SHOPIFY_WEBHOOK_SECRET = "wh";
  process.env.DATABASE_URL = "postgresql://a:b@localhost:5432/db";
  process.env.REDIS_URL = "redis://localhost:6379";
  process.env.AUTH_CLOCK_SKEW_SECONDS = "60";
  process.env.APP_PROXY_MAX_AGE_SECONDS = "300";
}

function b64url(input: Buffer) {
  return input.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function signJwt(payload: Record<string, unknown>, secret: string) {
  const header = { alg: "HS256", typ: "JWT" };
  const headerPart = b64url(Buffer.from(JSON.stringify(header)));
  const payloadPart = b64url(Buffer.from(JSON.stringify(payload)));
  const signingInput = `${headerPart}.${payloadPart}`;
  const signature = b64url(crypto.createHmac("sha256", secret).update(signingInput).digest());
  return `${signingInput}.${signature}`;
}

function signProxy(query: Record<string, string>) {
  const msg = Object.keys(query)
    .sort()
    .filter((k) => k !== "signature")
    .map((k) => `${k}=${query[k]}`)
    .join("");

  return crypto.createHmac("sha256", "secret").update(msg).digest("hex");
}

describe("P0 write-path identity trust boundaries", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    setBaseEnv();
    shopFindUnique.mockResolvedValue({ id: "shop-real", shopDomain: "dev-collectibles.myshopify.com" });
    auctionCreate.mockResolvedValue({ id: "auc-1" });
    redisSet.mockResolvedValue("OK");
    placeBidMock.mockResolvedValue({ visibleCurrentBid: 100, winningCustomerId: "123", finalCloseTime: new Date().toISOString() });
  });

  it("admin write path ignores client shopId and uses server-derived shop identity", async () => {
    process.env.NODE_ENV = "development";
    process.env.ALLOW_DEV_AUTH_BYPASS = "false";

    const now = Math.floor(Date.now() / 1000);
    const token = signJwt(
      {
        iss: "https://dev-collectibles.myshopify.com/admin",
        dest: "https://dev-collectibles.myshopify.com",
        aud: "api_key",
        sub: "gid://shopify/User/1",
        iat: now,
        nbf: now,
        exp: now + 120
      },
      "secret"
    );

    const routes = (await import("../../src/routes/auction.routes.js")).default;
    const app = express();
    app.use(express.json());
    app.use("/api", routes);

    const res = await request(app)
      .post("/api/admin/auctions")
      .set("authorization", `Bearer ${token}`)
      .send({
        shopId: "attacker-shop",
        title: "Auction",
        startsAt: "2026-01-01T00:00:00.000Z",
        endsAt: "2026-01-02T00:00:00.000Z"
      });

    expect(res.status).toBe(201);
    expect(auctionCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ shopId: "shop-real" })
      })
    );
  });

  it("bid write path ignores client identity fields and uses signed proxy context", async () => {
    process.env.NODE_ENV = "development";
    process.env.ALLOW_DEV_AUTH_BYPASS = "false";

    const routes = (await import("../../src/routes/storefront.routes.js")).default;
    const app = express();
    app.use(express.json());
    app.use("/api", routes);

    const ts = Math.floor(Date.now() / 1000);
    const query: Record<string, string> = {
      shop: "dev-collectibles.myshopify.com",
      logged_in_customer_id: "123",
      timestamp: String(ts)
    };
    query.signature = signProxy(query);

    const res = await request(app)
      .post("/api/public/lots/lot-1/bids")
      .query(query)
      .set("idempotency-key", "k1")
      .send({
        shopDomain: "attacker.myshopify.com",
        shopifyCustomerId: "attacker-customer",
        bidAmount: 100,
        maxBidAmount: 120
      });

    expect(res.status).toBe(201);
    expect(placeBidMock).toHaveBeenCalledWith(
      expect.objectContaining({
        shopId: "shop-real",
        shopifyCustomerId: "123",
        lotId: "lot-1"
      })
    );
  });
});
