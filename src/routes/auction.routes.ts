import { Router } from "express";
import { z } from "zod";
import { AuctionStatus } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { redis } from "../redis/client.js";
import { AuditService } from "../audit/audit.service.js";
import { BidService } from "../auction/bid.service.js";
import { BidConflictError, BidValidationError } from "../auction/errors.js";
import { PrismaBidRepository } from "../auction/bid.repository.js";
import { RedisLockManager } from "../auction/lock.manager.js";
import { requireAdminAuth, type AdminAuthedRequest } from "../auth/admin-auth.middleware.js";
import { requireVerifiedBidder, type BidderAuthedRequest } from "../auth/app-proxy-bidder.middleware.js";
import { BidIdempotencyService, IdempotencyConflictError } from "../bidding/bid-idempotency.service.js";
import { BidRateLimitError, BidRateLimitService } from "../bidding/bid-rate-limit.service.js";
import { env } from "../config/env.js";

const createAuctionSchema = z.object({
  title: z.string().min(1),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  timezone: z.string().default("UTC")
});

const proxyBidSchema = z.object({
  lotId: z.string(),
  bidderEmail: z.string().email().optional(),
  bidAmount: z.coerce.number().positive(),
  maxBidAmount: z.coerce.number().positive().optional()
});

const router = Router();
const bidService = new BidService(new PrismaBidRepository(prisma), new RedisLockManager(redis), new AuditService(prisma));
const bidIdempotency = new BidIdempotencyService(prisma, redis);
const bidRateLimit = new BidRateLimitService(redis);

router.post("/admin/auctions", requireAdminAuth, async (req, res) => {
  const parsed = createAuctionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const data = parsed.data;
  const auth = (req as AdminAuthedRequest).auth;

  const auction = await prisma.auction.create({
    data: {
      shopId: auth.shopId,
      title: data.title,
      startsAt: new Date(data.startsAt),
      endsAt: new Date(data.endsAt),
      timezone: data.timezone,
      status: AuctionStatus.SCHEDULED
    }
  });

  return res.status(201).json({ id: auction.id });
});

router.post("/proxy/bids", requireVerifiedBidder, async (req, res) => {
  const parsed = proxyBidSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const bidder = (req as BidderAuthedRequest).bidder;
  const idempotencyKey = req.header("idempotency-key");
  if (!idempotencyKey) {
    return res.status(400).json({ error: "Missing Idempotency-Key header" });
  }

  const payload = parsed.data;
  const requestHash = BidIdempotencyService.hashRequest({
    lotId: payload.lotId,
    bidderEmail: payload.bidderEmail,
    bidAmount: payload.bidAmount,
    maxBidAmount: payload.maxBidAmount
  });

  try {
    const begin = await bidIdempotency.begin({
      shopId: bidder.shopId,
      lotId: payload.lotId,
      shopifyCustomerId: bidder.shopifyCustomerId,
      idempotencyKey,
      requestHash,
      expiresAt: new Date(Date.now() + env.BID_IDEMPOTENCY_TTL_SECONDS * 1000)
    });

    if (begin.mode === "replay") {
      return res.status(begin.statusCode).json(begin.body);
    }

    try {
      await bidRateLimit.assertWithinLimits({
        shopId: bidder.shopId,
        lotId: payload.lotId,
        customerId: bidder.shopifyCustomerId,
        ip: req.ip,
        ipLimit: env.BID_RATE_LIMIT_IP_MAX,
        customerLimit: env.BID_RATE_LIMIT_CUSTOMER_MAX,
        lotLimit: env.BID_RATE_LIMIT_LOT_MAX,
        windowMs: env.BID_RATE_LIMIT_WINDOW_MS
      });

      const result = await bidService.placeBid({
        shopId: bidder.shopId,
        lotId: payload.lotId,
        shopifyCustomerId: bidder.shopifyCustomerId,
        bidderEmail: payload.bidderEmail,
        bidAmount: payload.bidAmount,
        maxBidAmount: payload.maxBidAmount
      });

      await bidIdempotency.complete(begin.recordId, 201, result);
      return res.status(201).json(result);
    } catch (error) {
      if (error instanceof BidRateLimitError) {
        const body = { error: error.message };
        await bidIdempotency.complete(begin.recordId, 429, body);
        res.setHeader("Retry-After", String(error.retryAfterSeconds));
        return res.status(429).json(body);
      }

      if (error instanceof BidValidationError) {
        const body = { error: error.message };
        await bidIdempotency.complete(begin.recordId, 422, body);
        return res.status(422).json(body);
      }

      if (error instanceof BidConflictError) {
        const body = { error: error.message };
        await bidIdempotency.complete(begin.recordId, 409, body);
        return res.status(409).json(body);
      }

      await bidIdempotency.fail(begin.recordId, "UNEXPECTED_ERROR");
      return res.status(500).json({ error: "Failed to place bid" });
    }
  } catch (error) {
    if (error instanceof IdempotencyConflictError) {
      return res.status(409).json({ error: error.message });
    }

    return res.status(500).json({ error: "Failed to place bid" });
  }
});

export default router;
