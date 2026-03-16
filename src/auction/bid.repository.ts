import { Prisma } from "@prisma/client";
import type { PrismaClient } from "@prisma/client";
import { LotSnapshot, MaxBidSnapshot, BidRecordInput, LotUpdateInput } from "./bid.types.js";

export interface BidTxRepository {
  getLotForUpdate(shopId: string, lotId: string): Promise<LotSnapshot | null>;
  getLeadingMaxBid(lotId: string): Promise<MaxBidSnapshot | null>;
  getCustomerMaxBid(lotId: string, shopifyCustomerId: string): Promise<MaxBidSnapshot | null>;
  nextBidSequence(lotId: string): Promise<number>;
  createBid(input: BidRecordInput): Promise<{ id: string }>;
  upsertMaxBid(input: { shopId: string; lotId: string; shopifyCustomerId: string; maxAmount: number }): Promise<void>;
  updateLotState(input: LotUpdateInput): Promise<void>;
}

export interface BidRepository {
  inTransaction<T>(fn: (tx: BidTxRepository) => Promise<T>): Promise<T>;
}

export class PrismaBidRepository implements BidRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async inTransaction<T>(fn: (tx: BidTxRepository) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (db) => {
      const txRepo: BidTxRepository = {
        getLotForUpdate: async (shopId: string, lotId: string) => {
          // row lock assumption: selecting with FOR UPDATE to serialize lot mutations.
          await db.$queryRaw`SELECT id FROM "AuctionLot" WHERE id = ${lotId} AND "shopId" = ${shopId} FOR UPDATE`;

          const lot = await db.auctionLot.findFirst({ where: { id: lotId, shopId }, include: { bidIncrementRule: true } });
          if (!lot) {
            return null;
          }

          return {
            id: lot.id,
            shopId: lot.shopId,
            auctionId: lot.auctionId,
            status: lot.status,
            startsAt: lot.startsAt,
            finalCloseTime: lot.finalCloseTime,
            openingBid: Number(lot.openingBid),
            minimumIncrement: lot.bidIncrementRule?.fixedIncrement ? Number(lot.bidIncrementRule.fixedIncrement) : 1,
            reservePrice: lot.reservePrice ? Number(lot.reservePrice) : null,
            reserveMet: lot.reserveMet,
            extensionWindowSeconds: lot.extensionWindowSeconds,
            extensionDurationSeconds: lot.extensionDurationSeconds,
            maxExtensions: lot.maxExtensions,
            extensionCount: lot.extensionCount,
            currentHighestBidAmount: lot.currentHighestBidAmount ? Number(lot.currentHighestBidAmount) : null,
            currentWinningBidId: lot.currentWinningBidId,
            currentWinningCustomerId: lot.currentWinningCustomerId,
            version: lot.version
          };
        },
        getLeadingMaxBid: async (lotId: string) => {
          const winning = await db.maxBid.findFirst({
            where: { lotId, active: true },
            orderBy: [{ maxAmount: "desc" }, { createdAt: "asc" }]
          });

          return winning
            ? {
                id: winning.id,
                lotId: winning.lotId,
                shopId: winning.shopId,
                shopifyCustomerId: winning.shopifyCustomerId,
                maxAmount: Number(winning.maxAmount),
                active: winning.active,
                createdAt: winning.createdAt
              }
            : null;
        },
        getCustomerMaxBid: async (lotId: string, shopifyCustomerId: string) => {
          const row = await db.maxBid.findUnique({
            where: { lotId_shopifyCustomerId: { lotId, shopifyCustomerId } }
          });
          if (!row) {
            return null;
          }

          return {
            id: row.id,
            lotId: row.lotId,
            shopId: row.shopId,
            shopifyCustomerId: row.shopifyCustomerId,
            maxAmount: Number(row.maxAmount),
            active: row.active,
            createdAt: row.createdAt
          };
        },
        nextBidSequence: async (lotId: string) => {
          const maxSeq = await db.bid.aggregate({ where: { lotId }, _max: { bidSequence: true } });
          return (maxSeq._max.bidSequence ?? 0) + 1;
        },
        createBid: async (input: BidRecordInput) => {
          const bidSequence = await txRepo.nextBidSequence(input.lotId);
          const created = await db.bid.create({
            data: {
              shopId: input.shopId,
              lotId: input.lotId,
              shopifyCustomerId: input.shopifyCustomerId,
              bidderEmail: input.bidderEmail,
              amount: new Prisma.Decimal(input.amount),
              status: input.status,
              isAutoBid: input.isAutoBid,
              bidSequence
            }
          });
          return { id: created.id };
        },
        upsertMaxBid: async (input) => {
          await db.maxBid.upsert({
            where: {
              lotId_shopifyCustomerId: {
                lotId: input.lotId,
                shopifyCustomerId: input.shopifyCustomerId
              }
            },
            update: {
              maxAmount: new Prisma.Decimal(input.maxAmount),
              active: true
            },
            create: {
              shopId: input.shopId,
              lotId: input.lotId,
              shopifyCustomerId: input.shopifyCustomerId,
              maxAmount: new Prisma.Decimal(input.maxAmount),
              active: true
            }
          });
        },
        updateLotState: async (input) => {
          const result = await db.auctionLot.updateMany({
            where: { id: input.lotId, version: input.version },
            data: {
              currentHighestBidAmount: new Prisma.Decimal(input.currentHighestBidAmount),
              currentWinningBidId: input.currentWinningBidId,
              currentWinningCustomerId: input.currentWinningCustomerId,
              reserveMet: input.reserveMet,
              finalCloseTime: input.finalCloseTime,
              extensionCount: input.extensionCount,
              version: { increment: 1 }
            }
          });

          if (result.count !== 1) {
            throw new Error("LOT_VERSION_CONFLICT");
          }
        }
      };

      return fn(txRepo);
    });
  }
}
