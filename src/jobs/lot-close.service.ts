import { LotStatus, NotificationType, SettlementStatus } from "@prisma/client";
import { AuditService } from "../audit/audit.service.js";
import type { LotCloseRepository } from "./lot-close.repository.js";
import type { CloseLotDecision } from "./lot-close.types.js";
import { internalEventBus } from "../events/internal-event.bus.js";

export class LotCloseService {
  constructor(
    private readonly repository: LotCloseRepository,
    private readonly audit: AuditService
  ) {}

  async closeLotIfDue(input: { shopId: string; lotId: string; expectedCloseTime: Date; now?: Date }): Promise<CloseLotDecision> {
    const now = input.now ?? new Date();

    return this.repository.inTransaction(async (tx) => {
      const lot = await tx.getLotForUpdate(input.shopId, input.lotId);
      if (!lot) {
        return { outcome: "NOOP", reason: "lot_not_found" };
      }

      if ([LotStatus.ENDED, LotStatus.SOLD, LotStatus.UNSOLD, LotStatus.CANCELLED].includes(lot.status)) {
        return { outcome: "NOOP", reason: "already_closed" };
      }

      if (lot.finalCloseTime > now) {
        return {
          outcome: "RESCHEDULED",
          reason: "close_time_in_future",
          nextCloseTimeIso: lot.finalCloseTime.toISOString()
        };
      }

      if (lot.finalCloseTime.getTime() > input.expectedCloseTime.getTime()) {
        return {
          outcome: "RESCHEDULED",
          reason: "lot_extended_during_processing",
          nextCloseTimeIso: lot.finalCloseTime.toISOString()
        };
      }

      let winningBidId: string | null = null;
      let winningCustomerId: string | null = null;
      let finalAmount: number | null = null;
      let finalLotStatus: LotStatus.SOLD | LotStatus.UNSOLD = LotStatus.UNSOLD;

      if (lot.reserveMet && lot.currentWinningBidId) {
        const validWinningBid = await tx.getWinningBid(lot.id, lot.currentWinningBidId);
        if (validWinningBid) {
          winningBidId = validWinningBid.id;
          winningCustomerId = validWinningBid.shopifyCustomerId;
          finalAmount = validWinningBid.amount;
          finalLotStatus = LotStatus.SOLD;
        }
      }

      await tx.closeLot({
        lotId: lot.id,
        version: lot.version,
        status: finalLotStatus,
        closedAt: now
      });

      const settlement = await tx.upsertSettlement({
        shopId: lot.shopId,
        lotId: lot.id,
        winningBidId,
        amount: finalAmount,
        status: winningBidId ? SettlementStatus.PENDING : SettlementStatus.VOIDED
      });

      await tx.createNotificationEvent({
        shopId: lot.shopId,
        auctionId: lot.auctionId,
        lotId: lot.id,
        bidId: winningBidId ?? undefined,
        shopifyCustomerId: winningCustomerId ?? undefined,
        type: winningBidId ? NotificationType.LOT_WON : NotificationType.LOT_UNSOLD,
        payload: {
          lotId: lot.id,
          outcome: finalLotStatus,
          amount: finalAmount
        }
      });

      if (winningBidId && winningCustomerId && finalAmount !== null) {
        await tx.createNotificationEvent({
          shopId: lot.shopId,
          auctionId: lot.auctionId,
          lotId: lot.id,
          bidId: winningBidId,
          shopifyCustomerId: winningCustomerId,
          type: NotificationType.SETTLEMENT_PENDING,
          payload: {
            lotId: lot.id,
            settlementId: settlement.id,
            amount: finalAmount,
            checkoutState: "pending_handoff"
          }
        });
      }

      await this.audit.log({
        shopId: lot.shopId,
        auctionId: lot.auctionId,
        lotId: lot.id,
        bidId: winningBidId ?? undefined,
        action: "LOT_CLOSED",
        actorType: "SYSTEM",
        payload: {
          finalLotStatus,
          finalAmount,
          winningCustomerId,
          settlementId: settlement.id
        }
      });

      if (winningBidId && winningCustomerId && finalAmount !== null) {
        await internalEventBus.publish({
          type: "lot_won",
          shopId: lot.shopId,
          source: "lot_close_worker",
          payload: {
            lotId: lot.id,
            winningBidId,
            winningCustomerId,
            amount: finalAmount
          }
        });
      }

      await internalEventBus.publish({
        type: "settlement_created",
        shopId: lot.shopId,
        source: "lot_close_worker",
        payload: {
          lotId: lot.id,
          settlementId: settlement.id,
          status: settlement.status
        }
      });

      return {
        outcome: "CLOSED",
        lotId: lot.id,
        shopId: lot.shopId,
        status: finalLotStatus,
        winningBidId,
        winningCustomerId,
        settlementId: settlement.id,
        shouldCreateCheckout: Boolean(winningBidId && winningCustomerId && finalAmount !== null),
        checkoutPayload:
          winningBidId && winningCustomerId && finalAmount !== null
            ? {
                lotId: lot.id,
                shopId: lot.shopId,
                settlementId: settlement.id,
                winningBidId,
                winningCustomerId,
                amount: finalAmount
              }
            : null
      };
    });
  }
}
