import { describe, expect, it, vi } from "vitest";
import { LotStatus, SettlementStatus, NotificationType } from "@prisma/client";
import { LotCloseService } from "../src/jobs/lot-close.service.js";
import type { LotCloseRepository, LotCloseTxRepository, ClosableLot } from "../src/jobs/lot-close.repository.js";

class InMemoryLotCloseRepository implements LotCloseRepository {
  lot: ClosableLot | null;
  winningBid: { id: string; shopifyCustomerId: string; amount: number } | null;
  settlement: { id: string; status: SettlementStatus } | null = null;
  notifications: Array<{ type: NotificationType }> = [];

  constructor(input: { lot: ClosableLot | null; winningBid?: { id: string; shopifyCustomerId: string; amount: number } | null }) {
    this.lot = input.lot;
    this.winningBid = input.winningBid ?? null;
  }

  async inTransaction<T>(fn: (tx: LotCloseTxRepository) => Promise<T>): Promise<T> {
    const tx: LotCloseTxRepository = {
      getLotForUpdate: async () => (this.lot ? { ...this.lot } : null),
      getWinningBid: async (_lotId, bidId) => (this.winningBid?.id === bidId ? this.winningBid : null),
      closeLot: async ({ status, closedAt, version }) => {
        if (!this.lot) throw new Error("missing lot");
        if (version !== this.lot.version) throw new Error("LOT_VERSION_CONFLICT");
        this.lot.status = status;
        this.lot.closedAt = closedAt;
        this.lot.version += 1;
      },
      upsertSettlement: async ({ status }) => {
        this.settlement = { id: "settlement-1", status };
        return this.settlement;
      },
      createNotificationEvent: async ({ type }) => {
        this.notifications.push({ type });
      }
    };

    return fn(tx);
  }

  async listLotsNeedingCloseScan(): Promise<Array<{ shopId: string; lotId: string; finalCloseTime: Date }>> {
    return [];
  }
}

function makeLot(overrides: Partial<ClosableLot> = {}): ClosableLot {
  return {
    id: "lot-1",
    shopId: "shop-1",
    auctionId: "auc-1",
    status: LotStatus.LIVE,
    finalCloseTime: new Date("2026-01-01T00:00:00.000Z"),
    reserveMet: true,
    currentHighestBidAmount: 120,
    currentWinningBidId: "bid-1",
    currentWinningCustomerId: "cust-1",
    closedAt: null,
    version: 4,
    ...overrides
  };
}

describe("LotCloseService", () => {
  it("closes sold lot, creates settlement, and emits notifications", async () => {
    const repo = new InMemoryLotCloseRepository({
      lot: makeLot(),
      winningBid: { id: "bid-1", shopifyCustomerId: "cust-1", amount: 120 }
    });

    const service = new LotCloseService(repo, { log: vi.fn() } as never);
    const result = await service.closeLotIfDue({
      shopId: "shop-1",
      lotId: "lot-1",
      expectedCloseTime: new Date("2026-01-01T00:00:00.000Z"),
      now: new Date("2026-01-01T00:00:10.000Z")
    });

    expect(result.outcome).toBe("CLOSED");
    if (result.outcome === "CLOSED") {
      expect(result.status).toBe(LotStatus.SOLD);
      expect(result.shouldCreateCheckout).toBe(true);
    }
    expect(repo.settlement?.status).toBe(SettlementStatus.PENDING);
    expect(repo.notifications.map((n) => n.type)).toEqual([NotificationType.LOT_WON, NotificationType.SETTLEMENT_PENDING]);
  });

  it("returns rescheduled when extension moved close time", async () => {
    const repo = new InMemoryLotCloseRepository({
      lot: makeLot({ finalCloseTime: new Date("2026-01-01T00:05:00.000Z") })
    });

    const service = new LotCloseService(repo, { log: vi.fn() } as never);
    const result = await service.closeLotIfDue({
      shopId: "shop-1",
      lotId: "lot-1",
      expectedCloseTime: new Date("2026-01-01T00:00:00.000Z"),
      now: new Date("2026-01-01T00:05:01.000Z")
    });

    expect(result.outcome).toBe("RESCHEDULED");
    if (result.outcome === "RESCHEDULED") {
      expect(result.reason).toBe("lot_extended_during_processing");
      expect(result.nextCloseTimeIso).toBe("2026-01-01T00:05:00.000Z");
    }
  });

  it("is idempotent when lot already terminal", async () => {
    const repo = new InMemoryLotCloseRepository({
      lot: makeLot({ status: LotStatus.SOLD, closedAt: new Date("2026-01-01T00:00:10.000Z") })
    });

    const service = new LotCloseService(repo, { log: vi.fn() } as never);
    const result = await service.closeLotIfDue({
      shopId: "shop-1",
      lotId: "lot-1",
      expectedCloseTime: new Date("2026-01-01T00:00:00.000Z"),
      now: new Date("2026-01-01T00:00:11.000Z")
    });

    expect(result).toEqual({ outcome: "NOOP", reason: "already_closed" });
  });

  it("marks unsold when reserve is not met", async () => {
    const repo = new InMemoryLotCloseRepository({
      lot: makeLot({ reserveMet: false, currentWinningBidId: "bid-1" }),
      winningBid: { id: "bid-1", shopifyCustomerId: "cust-1", amount: 120 }
    });

    const service = new LotCloseService(repo, { log: vi.fn() } as never);
    const result = await service.closeLotIfDue({
      shopId: "shop-1",
      lotId: "lot-1",
      expectedCloseTime: new Date("2026-01-01T00:00:00.000Z"),
      now: new Date("2026-01-01T00:00:10.000Z")
    });

    expect(result.outcome).toBe("CLOSED");
    if (result.outcome === "CLOSED") {
      expect(result.status).toBe(LotStatus.UNSOLD);
      expect(result.shouldCreateCheckout).toBe(false);
    }
    expect(repo.settlement?.status).toBe(SettlementStatus.VOIDED);
  });
});
