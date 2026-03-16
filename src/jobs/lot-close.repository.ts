import { LotStatus, NotificationStatus, NotificationType, Prisma, SettlementStatus } from "@prisma/client";
import type { PrismaClient } from "@prisma/client";

export type ClosableLot = {
  id: string;
  shopId: string;
  auctionId: string;
  status: LotStatus;
  finalCloseTime: Date;
  reserveMet: boolean;
  currentHighestBidAmount: number | null;
  currentWinningBidId: string | null;
  currentWinningCustomerId: string | null;
  closedAt: Date | null;
  version: number;
};

export type WinningBidSnapshot = {
  id: string;
  shopifyCustomerId: string;
  amount: number;
} | null;

export interface LotCloseTxRepository {
  getLotForUpdate(shopId: string, lotId: string): Promise<ClosableLot | null>;
  getWinningBid(lotId: string, bidId: string): Promise<WinningBidSnapshot>;
  closeLot(input: { lotId: string; version: number; status: LotStatus.SOLD | LotStatus.UNSOLD; closedAt: Date }): Promise<void>;
  upsertSettlement(input: {
    shopId: string;
    lotId: string;
    winningBidId: string | null;
    amount: number | null;
    status: SettlementStatus;
  }): Promise<{ id: string; status: SettlementStatus }>;
  createNotificationEvent(input: {
    shopId: string;
    auctionId: string;
    lotId: string;
    bidId?: string;
    shopifyCustomerId?: string;
    type: NotificationType;
    payload: Prisma.JsonObject;
  }): Promise<void>;
}

export interface LotCloseRepository {
  inTransaction<T>(fn: (tx: LotCloseTxRepository) => Promise<T>): Promise<T>;
  listLotsNeedingCloseScan(input: { cursorTime: Date; limit: number }): Promise<Array<{ shopId: string; lotId: string; finalCloseTime: Date }>>;
}

export class PrismaLotCloseRepository implements LotCloseRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async inTransaction<T>(fn: (tx: LotCloseTxRepository) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (db) => {
      const tx: LotCloseTxRepository = {
        getLotForUpdate: async (shopId, lotId) => {
          await db.$queryRaw`SELECT id FROM "AuctionLot" WHERE id = ${lotId} AND "shopId" = ${shopId} FOR UPDATE`;
          const lot = await db.auctionLot.findFirst({ where: { id: lotId, shopId } });
          if (!lot) {
            return null;
          }
          return {
            id: lot.id,
            shopId: lot.shopId,
            auctionId: lot.auctionId,
            status: lot.status,
            finalCloseTime: lot.finalCloseTime,
            reserveMet: lot.reserveMet,
            currentHighestBidAmount: lot.currentHighestBidAmount ? Number(lot.currentHighestBidAmount) : null,
            currentWinningBidId: lot.currentWinningBidId,
            currentWinningCustomerId: lot.currentWinningCustomerId,
            closedAt: lot.closedAt,
            version: lot.version
          };
        },
        getWinningBid: async (lotId, bidId) => {
          const bid = await db.bid.findFirst({
            where: {
              id: bidId,
              lotId,
              status: { notIn: ["REJECTED", "CANCELLED"] }
            }
          });
          if (!bid) {
            return null;
          }
          return {
            id: bid.id,
            shopifyCustomerId: bid.shopifyCustomerId,
            amount: Number(bid.amount)
          };
        },
        closeLot: async ({ lotId, version, status, closedAt }) => {
          const result = await db.auctionLot.updateMany({
            where: { id: lotId, version },
            data: { status, closedAt, version: { increment: 1 } }
          });
          if (result.count !== 1) {
            throw new Error("LOT_VERSION_CONFLICT");
          }
        },
        upsertSettlement: async ({ shopId, lotId, winningBidId, amount, status }) => {
          const settlement = await db.settlement.upsert({
            where: { lotId },
            update: {
              winningBidId,
              amount: amount === null ? null : new Prisma.Decimal(amount),
              status
            },
            create: {
              shopId,
              lotId,
              winningBidId,
              amount: amount === null ? null : new Prisma.Decimal(amount),
              status
            }
          });

          return { id: settlement.id, status: settlement.status };
        },
        createNotificationEvent: async (input) => {
          await db.notificationEvent.create({
            data: {
              shopId: input.shopId,
              auctionId: input.auctionId,
              lotId: input.lotId,
              bidId: input.bidId,
              shopifyCustomerId: input.shopifyCustomerId,
              type: input.type,
              status: NotificationStatus.PENDING,
              payload: input.payload
            }
          });
        }
      };

      return fn(tx);
    });
  }

  async listLotsNeedingCloseScan(input: { cursorTime: Date; limit: number }) {
    const lots = await this.prisma.auctionLot.findMany({
      where: {
        status: { in: [LotStatus.LIVE, LotStatus.EXTENDED] },
        finalCloseTime: { lte: input.cursorTime }
      },
      select: { shopId: true, id: true, finalCloseTime: true },
      orderBy: { finalCloseTime: "asc" },
      take: input.limit
    });

    return lots.map((lot) => ({
      shopId: lot.shopId,
      lotId: lot.id,
      finalCloseTime: lot.finalCloseTime
    }));
  }
}
