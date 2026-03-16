-- P0 security hardening: bid idempotency persistence
CREATE TYPE "IdempotencyStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'FAILED');

CREATE TABLE "BidRequestIdempotency" (
  "id" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "lotId" TEXT NOT NULL,
  "shopifyCustomerId" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "status" "IdempotencyStatus" NOT NULL DEFAULT 'IN_PROGRESS',
  "responseCode" INTEGER,
  "responseBody" JSONB,
  "errorCode" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BidRequestIdempotency_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BidRequestIdempotency_shopId_lotId_shopifyCustomerId_idempotencyKey_key"
  ON "BidRequestIdempotency"("shopId", "lotId", "shopifyCustomerId", "idempotencyKey");

CREATE INDEX "BidRequestIdempotency_shopId_createdAt_idx"
  ON "BidRequestIdempotency"("shopId", "createdAt");

CREATE INDEX "BidRequestIdempotency_expiresAt_idx"
  ON "BidRequestIdempotency"("expiresAt");

ALTER TABLE "BidRequestIdempotency"
  ADD CONSTRAINT "BidRequestIdempotency_shopId_fkey"
  FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
