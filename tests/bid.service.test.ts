import { describe, it, expect, vi } from "vitest";
import { LotStatus } from "@prisma/client";
import { BidService } from "../src/auction/bid.service.js";
import { BidConflictError, BidValidationError } from "../src/auction/errors.js";
import type { BidRepository, BidTxRepository } from "../src/auction/bid.repository.js";
import type { LockManager } from "../src/auction/lock.manager.js";
import type { BidRecordInput, LotSnapshot, MaxBidSnapshot } from "../src/auction/bid.types.js";

class InMemoryBidRepository implements BidRepository {
  lot: LotSnapshot;
  bids: Array<{ id: string } & BidRecordInput> = [];
  maxBids = new Map<string, MaxBidSnapshot>();
  sequence = 0;

  constructor(lot?: Partial<LotSnapshot>) {
    this.lot = {
      id: "lot-1",
      shopId: "shop-1",
      auctionId: "auc-1",
      status: LotStatus.LIVE,
      startsAt: new Date(Date.now() - 60_000),
      finalCloseTime: new Date(Date.now() + 60_000),
      openingBid: 10,
      minimumIncrement: 1,
      reservePrice: null,
      reserveMet: true,
      extensionWindowSeconds: 120,
      extensionDurationSeconds: 120,
      maxExtensions: 2,
      extensionCount: 0,
      currentHighestBidAmount: null,
      currentWinningBidId: null,
      currentWinningCustomerId: null,
      version: 1,
      ...lot
    };
  }

  async inTransaction<T>(fn: (tx: BidTxRepository) => Promise<T>): Promise<T> {
    const tx: BidTxRepository = {
      getLotForUpdate: async (shopId, lotId) => (this.lot.shopId === shopId && this.lot.id === lotId ? { ...this.lot } : null),
      getLeadingMaxBid: async (lotId) => {
        const rows = [...this.maxBids.values()].filter((x) => x.lotId === lotId && x.active);
        rows.sort((a, b) => (b.maxAmount - a.maxAmount) || (a.createdAt.getTime() - b.createdAt.getTime()));
        return rows[0] ?? null;
      },
      getCustomerMaxBid: async (lotId, customerId) => this.maxBids.get(`${lotId}:${customerId}`) ?? null,
      nextBidSequence: async () => this.sequence + 1,
      createBid: async (input) => {
        const id = `bid-${++this.sequence}`;
        this.bids.push({ id, ...input });
        return { id };
      },
      upsertMaxBid: async ({ lotId, shopId, shopifyCustomerId, maxAmount }) => {
        this.maxBids.set(`${lotId}:${shopifyCustomerId}`, {
          id: `mb-${shopifyCustomerId}`,
          lotId,
          shopId,
          shopifyCustomerId,
          maxAmount,
          active: true,
          createdAt: this.maxBids.get(`${lotId}:${shopifyCustomerId}`)?.createdAt ?? new Date()
        });
      },
      updateLotState: async (input) => {
        if (this.lot.version !== input.version) {
          throw new Error("LOT_VERSION_CONFLICT");
        }
        this.lot.currentHighestBidAmount = input.currentHighestBidAmount;
        this.lot.currentWinningBidId = input.currentWinningBidId;
        this.lot.currentWinningCustomerId = input.currentWinningCustomerId;
        this.lot.reserveMet = input.reserveMet;
        this.lot.finalCloseTime = input.finalCloseTime;
        this.lot.extensionCount = input.extensionCount;
        this.lot.version += 1;
      }
    };

    return fn(tx);
  }
}

class MemoryLockManager implements LockManager {
  private locked = false;

  constructor(private readonly holdMs = 0) {}

  async withLock<T>(_key: string, _ttlMs: number, fn: () => Promise<T>): Promise<T> {
    if (this.locked) {
      throw new Error("LOCK_NOT_ACQUIRED");
    }
    this.locked = true;
    try {
      if (this.holdMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.holdMs));
      }
      return await fn();
    } finally {
      this.locked = false;
    }
  }
}

describe("BidService", () => {
  it("handles equal max bids while preserving first bidder as winner", async () => {
    const repo = new InMemoryBidRepository();
    const lock = new MemoryLockManager(20);
    const audit = { log: vi.fn().mockResolvedValue(undefined) };
    const service = new BidService(repo, lock, audit as never);

    const first = await service.placeBid({
      shopId: "shop-1",
      lotId: "lot-1",
      shopifyCustomerId: "cust-A",
      bidAmount: 10,
      maxBidAmount: 20
    });

    const second = await service.placeBid({
      shopId: "shop-1",
      lotId: "lot-1",
      shopifyCustomerId: "cust-B",
      bidAmount: 11,
      maxBidAmount: 20
    });

    expect(first.winningCustomerId).toBe("cust-A");
    expect(second.winningCustomerId).toBe("cust-A");
    expect(second.visibleCurrentBid).toBe(20);
  });

  it("keeps reserve unmet when visible current bid is below reserve", async () => {
    const repo = new InMemoryBidRepository({ reservePrice: 100, reserveMet: false, openingBid: 10 });
    const lock = new MemoryLockManager(20);
    const service = new BidService(repo, lock, { log: vi.fn() } as never);

    const result = await service.placeBid({
      shopId: "shop-1",
      lotId: "lot-1",
      shopifyCustomerId: "cust-A",
      bidAmount: 10,
      maxBidAmount: 15
    });

    expect(result.reserveMet).toBe(false);
    expect(result.visibleCurrentBid).toBe(10);
  });

  it("extends lot close time when bid arrives inside anti-sniping window", async () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    const repo = new InMemoryBidRepository({
      finalCloseTime: new Date("2026-01-01T00:01:00.000Z"),
      extensionWindowSeconds: 120,
      extensionDurationSeconds: 180
    });
    const service = new BidService(repo, new MemoryLockManager(), { log: vi.fn() } as never);

    const result = await service.placeBid({
      shopId: "shop-1",
      lotId: "lot-1",
      shopifyCustomerId: "cust-A",
      bidAmount: 10,
      now
    });

    expect(result.finalCloseTime).toBe("2026-01-01T00:04:00.000Z");
    expect(repo.lot.extensionCount).toBe(1);
  });

  it("rejects bids below minimum increment", async () => {
    const repo = new InMemoryBidRepository({
      openingBid: 10,
      minimumIncrement: 1,
      currentHighestBidAmount: 19,
      currentWinningCustomerId: "cust-A"
    });
    const service = new BidService(repo, new MemoryLockManager(), { log: vi.fn() } as never);

    await expect(
      service.placeBid({
        shopId: "shop-1",
        lotId: "lot-1",
        shopifyCustomerId: "cust-B",
        bidAmount: 19
      })
    ).rejects.toBeInstanceOf(BidValidationError);
  });

  it("returns bid conflict on simultaneous competing bids", async () => {
    const repo = new InMemoryBidRepository();
    const lock = new MemoryLockManager(20);
    const service = new BidService(repo, lock, { log: vi.fn() } as never);

    const p1 = service.placeBid({
      shopId: "shop-1",
      lotId: "lot-1",
      shopifyCustomerId: "cust-A",
      bidAmount: 10
    });

    const p2 = service.placeBid({
      shopId: "shop-1",
      lotId: "lot-1",
      shopifyCustomerId: "cust-B",
      bidAmount: 11
    });

    const results = await Promise.allSettled([p1, p2]);
    const rejected = results.filter((x): x is PromiseRejectedResult => x.status === "rejected");
    expect(rejected.length).toBe(1);
    expect(rejected[0].reason).toBeInstanceOf(BidConflictError);
  });

  it("rejects bidder trying to outbid their own leading max with lower-or-equal max", async () => {
    const repo = new InMemoryBidRepository({
      currentHighestBidAmount: 15,
      currentWinningCustomerId: "cust-A"
    });
    repo.maxBids.set("lot-1:cust-A", {
      id: "mb-cust-A",
      lotId: "lot-1",
      shopId: "shop-1",
      shopifyCustomerId: "cust-A",
      maxAmount: 40,
      active: true,
      createdAt: new Date("2026-01-01T00:00:00.000Z")
    });

    const service = new BidService(repo, new MemoryLockManager(), { log: vi.fn() } as never);

    await expect(
      service.placeBid({
        shopId: "shop-1",
        lotId: "lot-1",
        shopifyCustomerId: "cust-A",
        bidAmount: 16,
        maxBidAmount: 40
      })
    ).rejects.toBeInstanceOf(BidValidationError);
  });
});
