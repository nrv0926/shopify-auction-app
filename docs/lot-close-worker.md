# Auction lot close worker (v1)

## 1) Worker architecture

- **`lot-close` queue**: executes close for a single lot (`shopId + lotId + expectedCloseTimeIso`).
- **`lot-close-sweep` queue**: periodic sweeper that discovers overdue lots and enqueues close jobs (safety net if scheduled jobs were missed).
- **`lot-checkout-handoff` queue**: isolated network/API stage to prepare Shopify checkout handoff after close has committed.
- **`LotCloseService`**: pure close decision engine with transaction boundaries and no queue coupling.
- **`PrismaLotCloseRepository`**: DB transaction + row locking + optimistic version guard.

This split ensures final auction state is committed atomically before any flaky network work starts.

## 2) Queue/job design

### Queue: `lot-close`
- Job data:
  - `shopId`
  - `lotId`
  - `expectedCloseTimeIso`
  - `reason` (`scheduled | sweeper | retry`)
- Concurrency: `50`
- Retries: `25`, exponential backoff
- Behavior:
  - close if due
  - reschedule if extension/future close detected
  - no-op if already terminal

### Queue: `lot-close-sweep`
- Repeat job every 5s
- Fetch due lots (`LIVE|EXTENDED` and `finalCloseTime <= now`) in batches
- Enqueue `lot-close` jobs with reason `sweeper`

### Queue: `lot-checkout-handoff`
- Runs only when close commits a `SOLD` lot
- Retries independently (`20`, exponential)
- Updates settlement to `CHECKOUT_CREATED` with handoff URL payload

## 3) Full code locations

- `src/jobs/lot-close.types.ts`
- `src/jobs/lot-close.repository.ts`
- `src/jobs/lot-close.service.ts`
- `src/jobs/lot-close.worker.ts`

## 4) Idempotency strategy

1. Terminal-state short-circuit: `SOLD|UNSOLD|ENDED|CANCELLED` => noop.
2. Settlement upsert by unique `lotId` prevents duplicate settlement records.
3. Lot close update guarded by `version` check prevents duplicate or stale writes.
4. Extension check compares job `expectedCloseTimeIso` vs DB `finalCloseTime`; if changed, reschedule.
5. Checkout handoff is decoupled and retryable without mutating close result.

## 5) Retry strategy

- **Close job retries** for transient DB/Redis issues.
- **Reschedule** (not fail) when lot close time moved due to anti-sniping.
- **Checkout handoff retries** isolate external/API failures from lot close integrity.
- **Sweeper** provides eventual consistency if delayed jobs are lost.

## 6) Tests

`tests/lot-close.service.test.ts` covers:
- sold close path with settlement + notifications
- extension detected during close processing -> reschedule
- idempotent noop when already closed
- reserve unmet -> unsold + voided settlement
