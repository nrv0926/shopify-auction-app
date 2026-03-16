# Prisma migration notes (example)

## 1) Generate and review migration

```bash
npx prisma format
npx prisma migrate dev --name init_auction_v1
```

Review generated SQL for:
- enum creation order
- FK delete behavior (`Cascade` vs `SetNull`)
- high-value indexes:
  - `AuctionLot(shopId, status, finalCloseTime)` for close workers
  - `Bid(shopId, lotId, placedAt)` for lot history and current-state reads
  - `NotificationEvent(shopId, status, nextAttemptAt)` for retry workers

## 2) Add manual SQL for partial unique constraints

Prisma cannot fully express filtered/partial unique indexes. Add raw SQL migration step:

```sql
-- enforce only one active lot per variant per shop
CREATE UNIQUE INDEX IF NOT EXISTS auction_lot_active_variant_unique
ON "AuctionLot" ("shopId", "shopifyVariantId")
WHERE "status" IN ('SCHEDULED', 'LIVE', 'EXTENDED');
```

## 3) Locking/consistency guidance

For bid placement transaction:
- lock target lot row with `SELECT ... FOR UPDATE`
- update using `version = version + 1`
- optionally enforce optimistic check `WHERE id = ? AND version = ?`

## 4) Production migration rollout

1. Apply migration in maintenance-safe window.
2. Run `npx prisma migrate deploy`.
3. Run post-deploy validation query for index existence.
4. Smoke test lot close worker query latency.
