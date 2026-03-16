import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { prisma } from "../db/prisma.js";
import { env } from "../config/env.js";

type AdminAuthContext = {
  shopId: string;
  shopDomain: string;
  userId?: string;
};

type JwtPayload = {
  exp?: number;
  nbf?: number;
  iat?: number;
  iss?: string;
  sub?: string;
  dest?: string;
  aud?: string;
};

export type AdminAuthedRequest = Request & { auth: AdminAuthContext };

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + padding, "base64");
}

function base64UrlEncode(input: Buffer): string {
  return input
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function parseJwt(token: string): { header: Record<string, unknown>; payload: JwtPayload; signaturePart: string; signingInput: string } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [headerPart, payloadPart, signaturePart] = parts;
  const signingInput = `${headerPart}.${payloadPart}`;

  try {
    const header = JSON.parse(base64UrlDecode(headerPart).toString("utf8")) as Record<string, unknown>;
    const payload = JSON.parse(base64UrlDecode(payloadPart).toString("utf8")) as JwtPayload;
    return { header, payload, signaturePart, signingInput };
  } catch {
    return null;
  }
}

function verifySignature(signingInput: string, signaturePart: string, secret: string): boolean {
  const expectedSignature = base64UrlEncode(crypto.createHmac("sha256", secret).update(signingInput).digest());
  const expected = Buffer.from(expectedSignature, "utf8");
  const actual = Buffer.from(signaturePart, "utf8");
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function getShopDomainFromPayload(payload: JwtPayload): string | null {
  if (!payload.dest) {
    return null;
  }

  try {
    return new URL(payload.dest).hostname;
  } catch {
    return null;
  }
}

function hasValidClaims(payload: JwtPayload, nowEpoch: number): { ok: true; shopDomain: string } | { ok: false; message: string } {
  const skew = env.AUTH_CLOCK_SKEW_SECONDS;

  if (!payload.exp || !payload.nbf || !payload.iat || !payload.iss || !payload.sub || !payload.dest || !payload.aud) {
    return { ok: false, message: "Missing required session token claims" };
  }

  if (payload.aud !== env.SHOPIFY_API_KEY) {
    return { ok: false, message: "Invalid token audience" };
  }

  if (payload.nbf > nowEpoch + skew) {
    return { ok: false, message: "Token not yet valid" };
  }

  if (payload.iat > nowEpoch + skew) {
    return { ok: false, message: "Token issued in the future" };
  }

  if (payload.exp <= nowEpoch - skew) {
    return { ok: false, message: "Token expired" };
  }

  const destUrl = new URL(payload.dest);
  const issUrl = new URL(payload.iss);

  if (destUrl.protocol !== "https:") {
    return { ok: false, message: "Invalid destination protocol" };
  }

  if (issUrl.hostname !== destUrl.hostname || issUrl.pathname !== "/admin") {
    return { ok: false, message: "Issuer does not match destination shop" };
  }

  if (!payload.sub.startsWith("gid://shopify/User/")) {
    return { ok: false, message: "Invalid user subject claim" };
  }

  return { ok: true, shopDomain: destUrl.hostname };
}

async function attachAuthContext(req: Request, res: Response, shopDomain: string, userId?: string) {
  const shop = await prisma.shop.findUnique({ where: { shopDomain } });
  if (!shop) {
    res.status(403).json({ error: "Unknown shop" });
    return false;
  }

  (req as AdminAuthedRequest).auth = {
    shopId: shop.id,
    shopDomain,
    userId
  };

  return true;
}

export async function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
  const devShopDomain = req.header("x-dev-shop-domain");

  if (env.NODE_ENV !== "production" && env.ALLOW_DEV_AUTH_BYPASS && devShopDomain) {
    const ok = await attachAuthContext(req, res, devShopDomain);
    if (!ok) return;
    return next();
  }

  if (env.NODE_ENV === "production" && devShopDomain) {
    return res.status(403).json({ error: "Development auth bypass is forbidden in production" });
  }

  const authHeader = req.header("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice("Bearer ".length) : null;

  if (!token) {
    return res.status(401).json({ error: "Missing admin session token" });
  }

  const parsed = parseJwt(token);
  if (!parsed) {
    return res.status(401).json({ error: "Malformed admin session token" });
  }

  if (parsed.header.alg !== "HS256" || parsed.header.typ !== "JWT") {
    return res.status(401).json({ error: "Unsupported token header" });
  }

  if (!verifySignature(parsed.signingInput, parsed.signaturePart, env.SHOPIFY_API_SECRET)) {
    return res.status(401).json({ error: "Invalid admin session token signature" });
  }

  const nowEpoch = Math.floor(Date.now() / 1000);
  const claims = hasValidClaims(parsed.payload, nowEpoch);
  if (!claims.ok) {
    return res.status(401).json({ error: claims.message });
  }

  const shopDomainFromDest = getShopDomainFromPayload(parsed.payload);
  if (!shopDomainFromDest || shopDomainFromDest !== claims.shopDomain) {
    return res.status(401).json({ error: "Session token missing destination shop" });
  }

  const ok = await attachAuthContext(req, res, claims.shopDomain, parsed.payload.sub);
  if (!ok) return;

  return next();
}
