import { BidStatus, LotStatus } from "@prisma/client";
import { env } from "../config/env.js";
import { AuditService } from "../audit/audit.service.js";
import { BidConflictError, BidValidationError, LotStateError } from "./errors.js";
import { internalEventBus } from "../events/internal-event.bus.js";
import type { BidRepository } from "./bid.repository.js";
import type { LockManager } from "./lock.manager.js";
import type { PlaceBidInput, PlaceBidResult, LotSnapshot, MaxBidSnapshot } from "./bid.types.js";

function minRequiredBid(lot: LotSnapshot): number {
  const current = lot.currentHighestBidAmount ?? lot.openingBid - lot.minimumIncrement;
  return current + lot.minimumIncrement;
}

function computeExtendedClose(lot: LotSnapshot, now: Date): { finalCloseTime: Date; extensionCount: number } {
  const msRemaining = lot.finalCloseTime.getTime() - now.getTime();
  const inWindow = msRemaining > 0 && msRemaining <= lot.extensionWindowSeconds * 1000;
  const extensionAllowed = lot.extensionCount < lot.maxExtensions;

  if (!inWindow || !extensionAllowed) {
    return {
      finalCloseTime: lot.finalCloseTime,
      extensionCount: lot.extensionCount
    };
  }

  return {
    finalCloseTime: new Date(lot.finalCloseTime.getTime() + lot.extensionDurationSeconds * 1000),
    extensionCount: lot.extensionCount + 1
  };
}

export class BidService {
  constructor(
    private readonly bids: BidRepository,
    private readonly locks: LockManager,
    private readonly audit: AuditService
  ) {}

  async placeBid(input: PlaceBidInput): Promise<PlaceBidResult> {
    const now = input.now ?? new Date();
    const lockKey = `auction:lot:bid:${input.shopId}:${input.lotId}`;

    try {
      return await this.locks.withLock(lockKey, env.BID_LOCK_TTL_MS, async () =>
        this.bids.inTransaction(async (tx) => {
          const lot = await tx.getLotForUpdate(input.shopId, input.lotId);
          if (!lot) {
            throw new BidValidationError("Lot not found.");
          }

          this.validateLotState(lot, now);

          const incomingMax = input.maxBidAmount ?? input.bidAmount;
          if (incomingMax < input.bidAmount) {
            throw new BidValidationError("maxBidAmount cannot be lower than bidAmount.");
          }

          const minBid = minRequiredBid(lot);
          if (input.bidAmount < minBid || incomingMax < minBid) {
            throw new BidValidationError(`Minimum acceptable bid is ${minBid}.`);
          }

          const existingLeader = await tx.getLeadingMaxBid(lot.id);
          const existingCustomerMax = await tx.getCustomerMaxBid(lot.id, input.shopifyCustomerId);

          if (
            existingCustomerMax &&
            existingLeader?.shopifyCustomerId === input.shopifyCustomerId &&
            incomingMax <= existingCustomerMax.maxAmount
          ) {
            throw new BidValidationError("Bid ignored: already leading with same or higher max bid.");
          }

          await tx.upsertMaxBid({
            shopId: input.shopId,
            lotId: lot.id,
            shopifyCustomerId: input.shopifyCustomerId,
            maxAmount: incomingMax
          });

          const leaderAfterBid = this.computeLeader(existingLeader, input.shopifyCustomerId, incomingMax, now);
          const visibleCurrentBid = this.computeVisibleCurrentBid({
            lot,
            incomingBidAmount: input.bidAmount,
            incomingMax,
            incomingCustomerId: input.shopifyCustomerId,
            existingLeader,
            leaderAfterBid
          });

          const challengerBid = await tx.createBid({
            shopId: input.shopId,
            lotId: lot.id,
            shopifyCustomerId: input.shopifyCustomerId,
            bidderEmail: input.bidderEmail,
            amount: input.bidAmount,
            isAutoBid: false,
            status: leaderAfterBid.shopifyCustomerId === input.shopifyCustomerId ? BidStatus.LEADING : BidStatus.OUTBID
          });

          let winningBidId = challengerBid.id;
          if (leaderAfterBid.shopifyCustomerId !== input.shopifyCustomerId) {
            const leaderAutoBid = await tx.createBid({
              shopId: input.shopId,
              lotId: lot.id,
              shopifyCustomerId: leaderAfterBid.shopifyCustomerId,
              amount: visibleCurrentBid,
              isAutoBid: true,
              status: BidStatus.LEADING
            });
            winningBidId = leaderAutoBid.id;
          }

          const reserveMet = lot.reservePrice ? visibleCurrentBid >= lot.reservePrice : true;
          const extension = computeExtendedClose(lot, now);

          await tx.updateLotState({
            lotId: lot.id,
            version: lot.version,
            currentHighestBidAmount: visibleCurrentBid,
            currentWinningBidId: winningBidId,
            currentWinningCustomerId: leaderAfterBid.shopifyCustomerId,
            reserveMet,
            finalCloseTime: extension.finalCloseTime,
            extensionCount: extension.extensionCount
          });

          await this.audit.log({
            shopId: input.shopId,
            auctionId: lot.auctionId,
            lotId: lot.id,
            action: "BID_PLACED",
            actorType: "BIDDER",
            actorId: input.shopifyCustomerId,
            payload: {
              bidAmount: input.bidAmount,
              maxBidAmount: incomingMax,
              visibleCurrentBid,
              winningCustomerId: leaderAfterBid.shopifyCustomerId,
              reserveMet,
              finalCloseTime: extension.finalCloseTime.toISOString()
            }
          });

          await internalEventBus.publish({
            type: "bid_placed",
            shopId: input.shopId,
            source: "auction_engine",
            payload: {
              lotId: lot.id,
              bidAmount: input.bidAmount,
              maxBidAmount: incomingMax,
              winningCustomerId: leaderAfterBid.shopifyCustomerId
            }
          });

          if (leaderAfterBid.shopifyCustomerId !== input.shopifyCustomerId) {
            await internalEventBus.publish({
              type: "bidder_outbid",
              shopId: input.shopId,
              source: "auction_engine",
              payload: {
                lotId: lot.id,
                outbidCustomerId: input.shopifyCustomerId
              }
            });
          }

          if (!lot.reserveMet && reserveMet) {
            await internalEventBus.publish({
              type: "reserve_met",
              shopId: input.shopId,
              source: "auction_engine",
              payload: {
                lotId: lot.id,
                currentBid: visibleCurrentBid
              }
            });
          }

          if (extension.extensionCount > lot.extensionCount) {
            await internalEventBus.publish({
              type: "lot_extended",
              shopId: input.shopId,
              source: "auction_engine",
              payload: {
                lotId: lot.id,
                finalCloseTime: extension.finalCloseTime.toISOString(),
                extensionCount: extension.extensionCount
              }
            });
          }

          return {
            lotId: lot.id,
            visibleCurrentBid,
            winningCustomerId: leaderAfterBid.shopifyCustomerId,
            winningBidId,
            reserveMet,
            finalCloseTime: extension.finalCloseTime.toISOString(),
            outbidCustomerId: leaderAfterBid.shopifyCustomerId === input.shopifyCustomerId ? undefined : input.shopifyCustomerId
          };
        })
      );
    } catch (error) {
      if (error instanceof BidValidationError || error instanceof LotStateError) {
        throw error;
      }
      if (error instanceof Error && (error.message === "LOCK_NOT_ACQUIRED" || error.message === "LOT_VERSION_CONFLICT")) {
        throw new BidConflictError();
      }
      throw error;
    }
  }

  private validateLotState(lot: LotSnapshot, now: Date) {
    if (lot.status !== LotStatus.LIVE && lot.status !== LotStatus.EXTENDED) {
      throw new LotStateError("Lot is not currently open for bids.");
    }
    if (lot.startsAt > now) {
      throw new LotStateError("Lot has not opened yet.");
    }
    if (lot.finalCloseTime <= now) {
      throw new LotStateError("Lot is closed.");
    }
  }

  private computeLeader(
    existingLeader: MaxBidSnapshot | null,
    incomingCustomerId: string,
    incomingMax: number,
    now: Date
  ): MaxBidSnapshot {
    if (!existingLeader || incomingMax > existingLeader.maxAmount) {
      return {
        id: "incoming",
        lotId: existingLeader?.lotId ?? "",
        shopId: existingLeader?.shopId ?? "",
        shopifyCustomerId: incomingCustomerId,
        maxAmount: incomingMax,
        active: true,
        createdAt: now
      };
    }

    if (existingLeader.shopifyCustomerId === incomingCustomerId) {
      return {
        ...existingLeader,
        maxAmount: Math.max(existingLeader.maxAmount, incomingMax)
      };
    }

    return existingLeader;
  }

  private computeVisibleCurrentBid(input: {
    lot: LotSnapshot;
    incomingBidAmount: number;
    incomingMax: number;
    incomingCustomerId: string;
    existingLeader: MaxBidSnapshot | null;
    leaderAfterBid: MaxBidSnapshot;
  }): number {
    const increment = input.lot.minimumIncrement;
    const currentVisible = input.lot.currentHighestBidAmount ?? input.lot.openingBid;

    if (!input.existingLeader) {
      return Math.max(currentVisible, input.incomingBidAmount);
    }

    if (input.existingLeader.shopifyCustomerId === input.incomingCustomerId) {
      // reduce self-outbid noise; keep visible price if leader is unchanged.
      return currentVisible;
    }

    if (input.leaderAfterBid.shopifyCustomerId === input.incomingCustomerId) {
      return Math.max(currentVisible, Math.min(input.incomingMax, input.existingLeader.maxAmount + increment));
    }

    return Math.max(currentVisible, Math.min(input.existingLeader.maxAmount, input.incomingMax + increment));
  }
}
