import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type Redis from "ioredis";

export class IdempotencyConflictError extends Error {
  constructor(message: string) {
    super(message);
  }
}

type BeginInput = {
  shopId: string;
  lotId: string;
  shopifyCustomerId: string;
  idempotencyKey: string;
  requestHash: string;
  expiresAt: Date;
};

type BeginResult =
  | { mode: "proceed"; recordId: string }
  | { mode: "replay"; statusCode: number; body: unknown };

export class BidIdempotencyService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis
  ) {}

  static hashRequest(payload: unknown): string {
    return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  }

  async begin(input: BeginInput): Promise<BeginResult> {
    const lockKey = `bid:idem:lock:${input.shopId}:${input.lotId}:${input.shopifyCustomerId}:${input.idempotencyKey}`;
    const acquired = await this.redis.set(lockKey, "1", "NX", "PX", 10_000);
    if (acquired !== "OK") {
      throw new IdempotencyConflictError("Duplicate bid request is currently processing.");
    }

    try {
      const created = await this.prisma.bidRequestIdempotency.create({
        data: {
          shopId: input.shopId,
          lotId: input.lotId,
          shopifyCustomerId: input.shopifyCustomerId,
          idempotencyKey: input.idempotencyKey,
          requestHash: input.requestHash,
          status: "IN_PROGRESS",
          expiresAt: input.expiresAt
        }
      });

      return { mode: "proceed", recordId: created.id };
    } catch {
      const existing = await this.prisma.bidRequestIdempotency.findUnique({
        where: {
          shopId_lotId_shopifyCustomerId_idempotencyKey: {
            shopId: input.shopId,
            lotId: input.lotId,
            shopifyCustomerId: input.shopifyCustomerId,
            idempotencyKey: input.idempotencyKey
          }
        }
      });

      if (!existing) {
        throw new IdempotencyConflictError("Idempotency check failed.");
      }

      if (existing.requestHash !== input.requestHash) {
        throw new IdempotencyConflictError("Idempotency key reuse with different payload is not allowed.");
      }

      if (existing.status === "COMPLETED") {
        return {
          mode: "replay",
          statusCode: existing.responseCode ?? 200,
          body: existing.responseBody
        };
      }

      if (existing.status === "FAILED") {
        const reset = await this.prisma.bidRequestIdempotency.update({
          where: { id: existing.id },
          data: {
            status: "IN_PROGRESS",
            errorCode: null,
            responseCode: null,
            responseBody: null,
            requestHash: input.requestHash,
            expiresAt: input.expiresAt
          }
        });

        return { mode: "proceed", recordId: reset.id };
      }

      throw new IdempotencyConflictError("Duplicate bid request is currently processing.");
    } finally {
      await this.redis.del(lockKey);
    }
  }

  async complete(recordId: string, statusCode: number, body: unknown) {
    await this.prisma.bidRequestIdempotency.update({
      where: { id: recordId },
      data: {
        status: "COMPLETED",
        responseCode: statusCode,
        responseBody: body
      }
    });
  }

  async fail(recordId: string, errorCode: string) {
    await this.prisma.bidRequestIdempotency.update({
      where: { id: recordId },
      data: {
        status: "FAILED",
        errorCode
      }
    });
  }
}
