import { Router } from "express";
import { LotStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { BidService } from "../auction/bid.service.js";
import { PrismaBidRepository } from "../auction/bid.repository.js";
import { RedisLockManager } from "../auction/lock.manager.js";
import { redis } from "../redis/client.js";
import { AuditService } from "../audit/audit.service.js";
import { BidConflictError, BidValidationError } from "../auction/errors.js";
import { requireVerifiedBidder, type BidderAuthedRequest } from "../auth/app-proxy-bidder.middleware.js";
import { BidIdempotencyService, IdempotencyConflictError } from "../bidding/bid-idempotency.service.js";
import { BidRateLimitError, BidRateLimitService } from "../bidding/bid-rate-limit.service.js";
import { env } from "../config/env.js";

const router = Router();

const bidService = new BidService(new PrismaBidRepository(prisma), new RedisLockManager(redis), new AuditService(prisma));
const bidIdempotency = new BidIdempotencyService(prisma, redis);
const bidRateLimit = new BidRateLimitService(redis);

const listQuerySchema = z.object({
  shopDomain: z.string().min(1),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().positive().max(50).default(24)
});

const placeBidSchema = z.object({
  bidderEmail: z.string().email().optional(),
  bidAmount: z.coerce.number().positive(),
  maxBidAmount: z.coerce.number().positive().optional()
});

router.get("/public/auctions", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const { shopDomain, cursor, limit } = parsed.data;
  const shop = await prisma.shop.findUnique({ where: { shopDomain } });
  if (!shop) {
    return res.status(404).json({ error: "Shop not found" });
  }

  const lots = await prisma.auctionLot.findMany({
    where: {
      shopId: shop.id,
      status: { in: [LotStatus.LIVE, LotStatus.EXTENDED, LotStatus.SCHEDULED] },
      ...(cursor ? { id: { gt: cursor } } : {})
    },
    orderBy: [{ finalCloseTime: "asc" }, { id: "asc" }],
    take: limit + 1,
    select: {
      id: true,
      lotNumber: true,
      title: true,
      status: true,
      finalCloseTime: true,
      currentHighestBidAmount: true,
      reserveMet: true,
      buyNowEnabled: true,
      buyNowPrice: true,
      shopifyProductId: true,
      shopifyVariantId: true
    }
  });

  const hasNext = lots.length > limit;
  const slice = hasNext ? lots.slice(0, limit) : lots;

  return res.json({
    items: slice.map((lot) => ({
      id: lot.id,
      slug: `${lot.id}--${lot.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")}`,
      lotNumber: lot.lotNumber,
      title: lot.title,
      status: lot.status,
      finalCloseTime: lot.finalCloseTime.toISOString(),
      currentBid: lot.currentHighestBidAmount ? Number(lot.currentHighestBidAmount) : null,
      reserveMet: lot.reserveMet,
      buyNowEnabled: lot.buyNowEnabled,
      buyNowPrice: lot.buyNowPrice ? Number(lot.buyNowPrice) : null,
      productId: lot.shopifyProductId,
      variantId: lot.shopifyVariantId
    })),
    nextCursor: hasNext ? slice[slice.length - 1]?.id ?? null : null
  });
});

router.get("/public/lots/:lotIdOrSlug", async (req, res) => {
  const { lotIdOrSlug } = req.params;
  const parsedQuery = z.object({ shopDomain: z.string().min(1) }).safeParse(req.query);
  if (!parsedQuery.success) {
    return res.status(400).json(parsedQuery.error.flatten());
  }
  const { shopDomain } = parsedQuery.data;

  const shop = await prisma.shop.findUnique({ where: { shopDomain } });
  if (!shop) {
    return res.status(404).json({ error: "Shop not found" });
  }

  const lotId = lotIdOrSlug.includes("--") ? lotIdOrSlug.split("--")[0] : lotIdOrSlug;

  const lot = await prisma.auctionLot.findFirst({
    where: { id: lotId, shopId: shop.id },
    include: {
      bids: {
        orderBy: { placedAt: "desc" },
        take: 20,
        select: {
          id: true,
          amount: true,
          placedAt: true,
          isAutoBid: true,
          status: true
        }
      }
    }
  });

  if (!lot) {
    return res.status(404).json({ error: "Lot not found" });
  }

  return res.json({
    id: lot.id,
    slug: `${lot.id}--${lot.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")}`,
    lotNumber: lot.lotNumber,
    title: lot.title,
    status: lot.status,
    startsAt: lot.startsAt.toISOString(),
    scheduledEndAt: lot.scheduledEndAt.toISOString(),
    finalCloseTime: lot.finalCloseTime.toISOString(),
    currentBid: lot.currentHighestBidAmount ? Number(lot.currentHighestBidAmount) : null,
    reserveMet: lot.reserveMet,
    buyNowEnabled: lot.buyNowEnabled,
    buyNowPrice: lot.buyNowPrice ? Number(lot.buyNowPrice) : null,
    productId: lot.shopifyProductId,
    variantId: lot.shopifyVariantId,
    bidCount: lot.bids.length,
    bidHistorySummary: lot.bids.map((bid) => ({
      id: bid.id,
      amount: Number(bid.amount),
      placedAt: bid.placedAt.toISOString(),
      isAutoBid: bid.isAutoBid,
      status: bid.status
    }))
  });
});

router.post("/public/lots/:lotId/bids", requireVerifiedBidder, async (req, res) => {
  const parsed = placeBidSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const { lotId } = req.params;
  const bidder = (req as BidderAuthedRequest).bidder;
  const body = parsed.data;

  const idempotencyKey = req.header("idempotency-key");
  if (!idempotencyKey) {
    return res.status(400).json({ error: "Missing Idempotency-Key header" });
  }

  const requestHash = BidIdempotencyService.hashRequest({
    lotId,
    bidderEmail: body.bidderEmail,
    bidAmount: body.bidAmount,
    maxBidAmount: body.maxBidAmount
  });

  try {
    const begin = await bidIdempotency.begin({
      shopId: bidder.shopId,
      lotId,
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
        lotId,
        customerId: bidder.shopifyCustomerId,
        ip: req.ip,
        ipLimit: env.BID_RATE_LIMIT_IP_MAX,
        customerLimit: env.BID_RATE_LIMIT_CUSTOMER_MAX,
        lotLimit: env.BID_RATE_LIMIT_LOT_MAX,
        windowMs: env.BID_RATE_LIMIT_WINDOW_MS
      });

      const result = await bidService.placeBid({
        shopId: bidder.shopId,
        lotId,
        shopifyCustomerId: bidder.shopifyCustomerId,
        bidderEmail: body.bidderEmail,
        bidAmount: body.bidAmount,
        maxBidAmount: body.maxBidAmount
      });

      await bidIdempotency.complete(begin.recordId, 201, result);
      return res.status(201).json(result);
    } catch (error) {
      if (error instanceof BidRateLimitError) {
        const payload = { error: error.message };
        await bidIdempotency.complete(begin.recordId, 429, payload);
        res.setHeader("Retry-After", String(error.retryAfterSeconds));
        return res.status(429).json(payload);
      }
      if (error instanceof BidValidationError) {
        const payload = { error: error.message };
        await bidIdempotency.complete(begin.recordId, 422, payload);
        return res.status(422).json(payload);
      }
      if (error instanceof BidConflictError) {
        const payload = { error: error.message };
        await bidIdempotency.complete(begin.recordId, 409, payload);
        return res.status(409).json(payload);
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
