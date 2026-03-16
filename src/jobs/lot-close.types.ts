import { LotStatus } from "@prisma/client";

export type CloseLotJobData = {
  shopId: string;
  lotId: string;
  expectedCloseTimeIso: string;
  reason: "scheduled" | "sweeper" | "retry";
};

export type CloseLotDecision =
  | { outcome: "NOOP"; reason: string }
  | { outcome: "RESCHEDULED"; nextCloseTimeIso: string; reason: string }
  | {
      outcome: "CLOSED";
      lotId: string;
      shopId: string;
      status: LotStatus.SOLD | LotStatus.UNSOLD;
      winningBidId: string | null;
      winningCustomerId: string | null;
      settlementId: string;
      shouldCreateCheckout: boolean;
      checkoutPayload: {
        lotId: string;
        shopId: string;
        settlementId: string;
        winningBidId: string;
        winningCustomerId: string;
        amount: number;
      } | null;
    };
