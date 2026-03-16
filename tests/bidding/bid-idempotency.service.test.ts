import { describe, expect, it } from "vitest";
import { BidIdempotencyService, IdempotencyConflictError } from "../../src/bidding/bid-idempotency.service.js";

type Row = {
  id: string;
  shopId: string;
  lotId: string;
  shopifyCustomerId: string;
  idempotencyKey: string;
  requestHash: string;
  status: "IN_PROGRESS" | "COMPLETED" | "FAILED";
  responseCode: number | null;
  responseBody: unknown;
  errorCode: string | null;
  expiresAt: Date;
};

class InMemoryRedis {
  private values = new Map<string, string>();

  async set(key: string, value: string, _nx: string, _px: string, _ttlMs: number) {
    if (this.values.has(key)) return null;
    this.values.set(key, value);
    return "OK";
  }

  async del(key: string) {
    this.values.delete(key);
    return 1;
  }
}

class InMemoryPrisma {
  rows = new Map<string, Row>();

  private keyOf(row: Pick<Row, "shopId" | "lotId" | "shopifyCustomerId" | "idempotencyKey">) {
    return `${row.shopId}:${row.lotId}:${row.shopifyCustomerId}:${row.idempotencyKey}`;
  }

  bidRequestIdempotency = {
    create: async ({ data }: { data: Omit<Row, "id" | "responseCode" | "responseBody" | "errorCode"> & { id?: string } }) => {
      const key = this.keyOf(data);
      if (this.rows.has(key)) {
        throw new Error("duplicate");
      }
      const row: Row = {
        id: data.id ?? `id-${this.rows.size + 1}`,
        shopId: data.shopId,
        lotId: data.lotId,
        shopifyCustomerId: data.shopifyCustomerId,
        idempotencyKey: data.idempotencyKey,
        requestHash: data.requestHash,
        status: data.status,
        responseCode: null,
        responseBody: null,
        errorCode: null,
        expiresAt: data.expiresAt
      };
      this.rows.set(key, row);
      return row;
    },
    findUnique: async ({ where }: { where: { shopId_lotId_shopifyCustomerId_idempotencyKey: Pick<Row, "shopId" | "lotId" | "shopifyCustomerId" | "idempotencyKey"> } }) => {
      const key = this.keyOf(where.shopId_lotId_shopifyCustomerId_idempotencyKey);
      return this.rows.get(key) ?? null;
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
      const row = [...this.rows.values()].find((r) => r.id === where.id);
      if (!row) throw new Error("not found");
      Object.assign(row, data);
      return row;
    }
  };
}

describe("BidIdempotencyService", () => {
  it("replays completed response for same key and payload", async () => {
    const prisma = new InMemoryPrisma();
    const redis = new InMemoryRedis();
    const service = new BidIdempotencyService(prisma as never, redis as never);

    const begin = await service.begin({
      shopId: "shop-1",
      lotId: "lot-1",
      shopifyCustomerId: "cust-1",
      idempotencyKey: "k1",
      requestHash: "h1",
      expiresAt: new Date(Date.now() + 1000)
    });

    expect(begin.mode).toBe("proceed");
    if (begin.mode === "proceed") {
      await service.complete(begin.recordId, 201, { ok: true });
    }

    const replay = await service.begin({
      shopId: "shop-1",
      lotId: "lot-1",
      shopifyCustomerId: "cust-1",
      idempotencyKey: "k1",
      requestHash: "h1",
      expiresAt: new Date(Date.now() + 1000)
    });

    expect(replay).toEqual({ mode: "replay", statusCode: 201, body: { ok: true } });
  });

  it("allows retry after failed record", async () => {
    const prisma = new InMemoryPrisma();
    const redis = new InMemoryRedis();
    const service = new BidIdempotencyService(prisma as never, redis as never);

    const begin = await service.begin({
      shopId: "shop-1",
      lotId: "lot-1",
      shopifyCustomerId: "cust-1",
      idempotencyKey: "k2",
      requestHash: "h1",
      expiresAt: new Date(Date.now() + 1000)
    });

    if (begin.mode === "proceed") {
      await service.fail(begin.recordId, "FAILED_ONCE");
    }

    const retry = await service.begin({
      shopId: "shop-1",
      lotId: "lot-1",
      shopifyCustomerId: "cust-1",
      idempotencyKey: "k2",
      requestHash: "h1",
      expiresAt: new Date(Date.now() + 1000)
    });

    expect(retry.mode).toBe("proceed");
  });

  it("rejects key reuse with different payload hash", async () => {
    const prisma = new InMemoryPrisma();
    const redis = new InMemoryRedis();
    const service = new BidIdempotencyService(prisma as never, redis as never);

    await service.begin({
      shopId: "shop-1",
      lotId: "lot-1",
      shopifyCustomerId: "cust-1",
      idempotencyKey: "k3",
      requestHash: "h1",
      expiresAt: new Date(Date.now() + 1000)
    });

    await expect(
      service.begin({
        shopId: "shop-1",
        lotId: "lot-1",
        shopifyCustomerId: "cust-1",
        idempotencyKey: "k3",
        requestHash: "h2",
        expiresAt: new Date(Date.now() + 1000)
      })
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
  });
});
