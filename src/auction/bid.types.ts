import { BidStatus, LotStatus } from "@prisma/client";

export type LotSnapshot = {
  id: string;
  shopId: string;
  auctionId: string;
  status: LotStatus;
  startsAt: Date;
  finalCloseTime: Date;
  openingBid: number;
  minimumIncrement: number;
  reservePrice: number | null;
  reserveMet: boolean;
  extensionWindowSeconds: number;
  extensionDurationSeconds: number;
  maxExtensions: number;
  extensionCount: number;
  currentHighestBidAmount: number | null;
  currentWinningBidId: string | null;
  currentWinningCustomerId: string | null;
  version: number;
};

export type MaxBidSnapshot = {
  id: string;
  lotId: string;
  shopId: string;
  shopifyCustomerId: string;
  maxAmount: number;
  active: boolean;
  createdAt: Date;
};

export type BidRecordInput = {
  shopId: string;
  lotId: string;
  shopifyCustomerId: string;
  bidderEmail?: string;
  amount: number;
  isAutoBid: boolean;
  status: BidStatus;
};

export type LotUpdateInput = {
  lotId: string;
  version: number;
  currentHighestBidAmount: number;
  currentWinningBidId: string;
  currentWinningCustomerId: string;
  reserveMet: boolean;
  finalCloseTime: Date;
  extensionCount: number;
};

export type PlaceBidInput = {
  shopId: string;
  lotId: string;
  shopifyCustomerId: string;
  bidderEmail?: string;
  bidAmount: number;
  maxBidAmount?: number;
  now?: Date;
};

export type PlaceBidResult = {
  lotId: string;
  visibleCurrentBid: number;
  winningCustomerId: string;
  winningBidId: string;
  reserveMet: boolean;
  finalCloseTime: string;
  outbidCustomerId?: string;
};
