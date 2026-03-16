CREATE TYPE "AuctionStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'LIVE', 'ENDED', 'SETTLED', 'CANCELLED');
CREATE TYPE "SettlementStatus" AS ENUM ('PENDING', 'INVOICE_CREATED', 'PAID', 'FAILED', 'EXPIRED');

CREATE TABLE "Shop" (
  "id" TEXT PRIMARY KEY,
  "shopDomain" TEXT NOT NULL UNIQUE,
  "accessToken" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "Auction" (
  "id" TEXT PRIMARY KEY,
  "shopId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "variantId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "reservePrice" DECIMAL(12,2) NOT NULL,
  "currentPrice" DECIMAL(12,2) NOT NULL,
  "bidIncrement" DECIMAL(12,2) NOT NULL,
  "extensionSeconds" INTEGER NOT NULL DEFAULT 120,
  "maxExtensionCount" INTEGER NOT NULL DEFAULT 10,
  "extensionCount" INTEGER NOT NULL DEFAULT 0,
  "status" "AuctionStatus" NOT NULL DEFAULT 'DRAFT',
  "winningBidId" TEXT,
  "settlementStatus" "SettlementStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Auction_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop" ("id") ON DELETE CASCADE
);

CREATE TABLE "Bid" (
  "id" TEXT PRIMARY KEY,
  "shopId" TEXT NOT NULL,
  "auctionId" TEXT NOT NULL,
  "bidderId" TEXT NOT NULL,
  "bidderEmail" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "maxAmount" DECIMAL(12,2),
  "isAutoBid" BOOLEAN NOT NULL DEFAULT FALSE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Bid_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "Auction" ("id") ON DELETE CASCADE,
  CONSTRAINT "Bid_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop" ("id") ON DELETE CASCADE
);

CREATE TABLE "WebhookEvent" (
  "id" TEXT PRIMARY KEY,
  "shopId" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "processedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WebhookEvent_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop" ("id") ON DELETE CASCADE
);

CREATE TABLE "AuditLog" (
  "id" TEXT PRIMARY KEY,
  "shopId" TEXT NOT NULL,
  "auctionId" TEXT,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "actorType" TEXT NOT NULL,
  "actorId" TEXT,
  "metadata" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AuditLog_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop" ("id") ON DELETE CASCADE,
  CONSTRAINT "AuditLog_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "Auction" ("id") ON DELETE SET NULL
);

CREATE INDEX "Auction_shopId_status_endsAt_idx" ON "Auction" ("shopId", "status", "endsAt");
CREATE UNIQUE INDEX "Auction_shopId_variantId_status_key" ON "Auction" ("shopId", "variantId", "status");
CREATE INDEX "Bid_auctionId_createdAt_idx" ON "Bid" ("auctionId", "createdAt");
CREATE INDEX "WebhookEvent_shopId_topic_processedAt_idx" ON "WebhookEvent" ("shopId", "topic", "processedAt");
CREATE INDEX "AuditLog_shopId_createdAt_idx" ON "AuditLog" ("shopId", "createdAt");
CREATE INDEX "AuditLog_auctionId_createdAt_idx" ON "AuditLog" ("auctionId", "createdAt");
