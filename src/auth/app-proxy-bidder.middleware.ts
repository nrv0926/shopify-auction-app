import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { prisma } from "../db/prisma.js";
import { redis } from "../redis/client.js";

export type BidderContext = {
  shopId: string;
  shopDomain: string;
  shopifyCustomerId: string;
};

export type BidderAuthedRequest = Request & { bidder: BidderContext };

type QueryInput = Record<string, string | string[] | undefined>;

function normalizeQueryForSignature(query: QueryInput): string {
  const pairs: string[] = [];

  for (const key of Object.keys(query).sort()) {
    if (key === "signature") continue;
    const value = query[key];
    if (typeof value === "undefined") continue;

    if (Array.isArray(value)) {
      for (const item of [...value].sort()) {
        pairs.push(`${key}=${item}`);
      }
    } else {
      pairs.push(`${key}=${value}`);
    }
  }

  return pairs.join("");
}

export function validateAppProxySignature(query: QueryInput): boolean {
  const signature = query.signature;
  if (!signature || Array.isArray(signature)) {
    return false;
  }

  const sorted = normalizeQueryForSignature(query);
  const digest = crypto.createHmac("sha256", env.SHOPIFY_API_SECRET).update(sorted).digest("hex");

  const expected = Buffer.from(digest, "utf8");
  const actual = Buffer.from(signature, "utf8");

  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function validateProxyTimestamp(timestampRaw: string | null): { ok: true; timestamp: number } | { ok: false; message: string } {
  if (!timestampRaw) {
    return { ok: false, message: "Missing signed timestamp" };
  }

  const timestamp = Number(timestampRaw);
  if (!Number.isFinite(timestamp)) {
    return { ok: false, message: "Invalid signed timestamp" };
  }

  const nowEpoch = Math.floor(Date.now() / 1000);
  const maxAge = env.APP_PROXY_MAX_AGE_SECONDS;
  const skew = env.AUTH_CLOCK_SKEW_SECONDS;
  const oldestAllowed = nowEpoch - maxAge;
  const newestAllowed = nowEpoch + skew;

  if (timestamp < oldestAllowed) {
    return { ok: false, message: "Stale signed request" };
  }

  if (timestamp > newestAllowed) {
    return { ok: false, message: "Signed request timestamp too far in the future" };
  }

  return { ok: true, timestamp };
}

async function attachBidder(req: Request, res: Response, input: { shopDomain: string; shopifyCustomerId: string }) {
  const shop = await prisma.shop.findUnique({ where: { shopDomain: input.shopDomain } });
  if (!shop) {
    res.status(403).json({ error: "Unknown shop" });
    return false;
  }

  (req as BidderAuthedRequest).bidder = {
    shopId: shop.id,
    shopDomain: input.shopDomain,
    shopifyCustomerId: input.shopifyCustomerId
  };

  return true;
}

async function assertNotReplay(signature: string, timestamp: number) {
  const replayKey = `app_proxy:replay:${signature}:${timestamp}`;
  const ttl = env.APP_PROXY_MAX_AGE_SECONDS + env.AUTH_CLOCK_SKEW_SECONDS;

  let result: string | null;
  try {
    result = await redis.set(replayKey, "1", "NX", "EX", ttl);
  } catch {
    throw new Error("APP_PROXY_REPLAY_STORE_UNAVAILABLE");
  }

  if (result !== "OK") {
    throw new Error("APP_PROXY_REPLAY_DETECTED");
  }
}

export async function requireVerifiedBidder(req: Request, res: Response, next: NextFunction) {
  const devShopDomain = req.header("x-dev-shop-domain");
  const devCustomerId = req.header("x-dev-customer-id");

  if (env.NODE_ENV === "production" && (devShopDomain || devCustomerId)) {
    return res.status(403).json({ error: "Development bidder bypass is forbidden in production" });
  }

  if (env.NODE_ENV !== "production" && env.ALLOW_DEV_AUTH_BYPASS && devShopDomain && devCustomerId) {
    const ok = await attachBidder(req, res, { shopDomain: devShopDomain, shopifyCustomerId: devCustomerId });
    if (!ok) return;
    return next();
  }

  if (!validateAppProxySignature(req.query)) {
    return res.status(401).json({ error: "Invalid app proxy signature" });
  }

  const signatureRaw = req.query.signature;
  const signature = typeof signatureRaw === "string" ? signatureRaw : null;
  if (!signature) {
    return res.status(401).json({ error: "Missing app proxy signature" });
  }

  const timestampRaw = typeof req.query.timestamp === "string" ? req.query.timestamp : null;
  const freshness = validateProxyTimestamp(timestampRaw);
  if (!freshness.ok) {
    return res.status(401).json({ error: freshness.message });
  }

  try {
    await assertNotReplay(signature, freshness.timestamp);
  } catch (error) {
    if (error instanceof Error && error.message === "APP_PROXY_REPLAY_DETECTED") {
      return res.status(409).json({ error: "Replay detected for signed request" });
    }

    return res.status(503).json({ error: "Bidder verification unavailable" });
  }

  const shopDomainRaw = req.query.shop;
  const customerIdRaw = req.query.logged_in_customer_id;
  const shopDomain = typeof shopDomainRaw === "string" ? shopDomainRaw : null;
  const customerId = typeof customerIdRaw === "string" ? customerIdRaw : null;

  if (!shopDomain) {
    return res.status(401).json({ error: "Missing signed shop context" });
  }

  if (!customerId || !customerId.trim()) {
    return res.status(401).json({ error: "Customer login required" });
  }

  const ok = await attachBidder(req, res, { shopDomain, shopifyCustomerId: customerId });
  if (!ok) return;

  return next();
}
