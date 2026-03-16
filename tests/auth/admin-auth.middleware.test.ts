import crypto from "node:crypto";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const findUnique = vi.fn();

vi.mock("../../src/db/prisma.js", () => ({
  prisma: {
    shop: {
      findUnique
    }
  }
}));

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

function setBaseEnv() {
  process.env.SHOPIFY_API_KEY = "api_key";
  process.env.SHOPIFY_API_SECRET = "secret";
  process.env.SHOPIFY_APP_URL = "https://app.example.com";
  process.env.SHOPIFY_SCOPES = "read_products";
  process.env.SHOPIFY_WEBHOOK_SECRET = "wh";
  process.env.DATABASE_URL = "postgresql://a:b@localhost:5432/db";
  process.env.REDIS_URL = "redis://localhost:6379";
  process.env.AUTH_CLOCK_SKEW_SECONDS = "60";
  process.env.APP_PROXY_MAX_AGE_SECONDS = "300";
}

describe("requireAdminAuth", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    setBaseEnv();
  });

  it("accepts a valid token with required claims", async () => {
    process.env.NODE_ENV = "development";
    process.env.ALLOW_DEV_AUTH_BYPASS = "false";

    findUnique.mockResolvedValue({ id: "shop-1", shopDomain: "dev-collectibles.myshopify.com" });

    const now = Math.floor(Date.now() / 1000);
    const token = signJwt(
      {
        iss: "https://dev-collectibles.myshopify.com/admin",
        dest: "https://dev-collectibles.myshopify.com",
        aud: "api_key",
        sub: "gid://shopify/User/1",
        iat: now,
        nbf: now,
        exp: now + 60
      },
      "secret"
    );

    const { requireAdminAuth } = await import("../../src/auth/admin-auth.middleware.js");

    const app = express();
    app.post("/admin/auctions", requireAdminAuth, (req, res) => {
      res.json((req as express.Request & { auth: { shopId: string; shopDomain: string } }).auth);
    });

    const res = await request(app).post("/admin/auctions").set("authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ shopId: "shop-1", shopDomain: "dev-collectibles.myshopify.com", userId: "gid://shopify/User/1" });
  });

  it("rejects token missing required claims", async () => {
    process.env.NODE_ENV = "development";
    process.env.ALLOW_DEV_AUTH_BYPASS = "false";

    const now = Math.floor(Date.now() / 1000);
    const token = signJwt(
      {
        iss: "https://dev-collectibles.myshopify.com/admin",
        dest: "https://dev-collectibles.myshopify.com",
        // aud intentionally omitted
        sub: "gid://shopify/User/1",
        iat: now,
        nbf: now,
        exp: now + 60
      },
      "secret"
    );

    const { requireAdminAuth } = await import("../../src/auth/admin-auth.middleware.js");

    const app = express();
    app.post("/admin/auctions", requireAdminAuth, (_req, res) => {
      res.json({ ok: true });
    });

    const res = await request(app).post("/admin/auctions").set("authorization", `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it("rejects dev bypass header in production", async () => {
    process.env.NODE_ENV = "production";
    process.env.ALLOW_DEV_AUTH_BYPASS = "true";

    const { requireAdminAuth } = await import("../../src/auth/admin-auth.middleware.js");

    const app = express();
    app.post("/admin/auctions", requireAdminAuth, (_req, res) => {
      res.json({ ok: true });
    });

    const res = await request(app).post("/admin/auctions").set("x-dev-shop-domain", "dev-collectibles.myshopify.com");
    expect(res.status).toBe(403);
  });
});
