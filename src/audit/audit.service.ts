import type { PrismaClient, Prisma } from "@prisma/client";

export class AuditService {
  constructor(private readonly db: PrismaClient) {}

  async log(input: {
    shopId: string;
    auctionId?: string;
    lotId?: string;
    bidId?: string;
    action: string;
    actorType: "SYSTEM" | "MERCHANT" | "BIDDER";
    actorId?: string;
    payload?: Prisma.JsonObject;
  }) {
    await this.db.auditLog.create({
      data: {
        shopId: input.shopId,
        auctionId: input.auctionId,
        lotId: input.lotId,
        bidId: input.bidId,
        action: input.action,
        actorType: input.actorType,
        actorId: input.actorId,
        payload: input.payload ?? {}
      }
    });
  }
}
