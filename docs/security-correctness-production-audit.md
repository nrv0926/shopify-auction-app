# Shopify Auction App Audit: Security, Correctness, Production Readiness

This audit reviews the current v1 codebase with focus on the requested risk areas:

- bid replay attacks
- forged customer identity
- auction close race conditions
- webhook replay / duplicate processing
- time zone mistakes
- stale current bid reads
- reserve leakage
- insufficient authorization in admin routes
- broken checkout handoff
- missing audit logs
- abuse / bid spam / rate limiting gaps

## 1) Top 20 production risks with severity and concrete fixes

| # | Risk | Severity | Why it matters | Concrete fix |
|---|------|----------|----------------|--------------|
| 1 | Admin APIs trust `shopId` in request body and have no auth middleware. | Critical | Any caller can create auctions for another shop by guessing IDs. | Require embedded-session auth, derive `shopId` from session, remove `shopId` from body schema, and add role checks. |
| 2 | Public bid endpoint accepts raw `shopifyCustomerId` from client body. | Critical | Enables forged bidder identity and account takeover-by-claim for bidding. | Bind bidder identity to signed customer session token/JWT and ignore client-supplied customer IDs. |
| 3 | No idempotency token on bid requests. | High | Retries or replayed POSTs can create duplicate bid events from same client action. | Add `Idempotency-Key` + `(shopId, lotId, customerId, key)` dedupe store with TTL and response replay. |
| 4 | No API rate limiting / abuse throttling. | High | Bid spam, brute-force, and lock starvation risk. | Add edge + app-level sliding-window limits per IP/customer/lot, with stricter limits near close window. |
| 5 | Webhook dedupe key expires after 7 days only in Redis. | Medium | Late replay beyond TTL may be processed again. | Persist webhook IDs in Postgres with unique `(shopId, webhookId)` and long retention; keep Redis as fast path cache. |
| 6 | Webhook route accepts unknown topics if endpoint hit directly. | Medium | Topic confusion may enqueue wrong event type. | Enforce strict topic-to-endpoint match and reject mismatches with 400. |
| 7 | Close worker uses optimistic version update; retries may still spam downstream handoff jobs. | Medium | Duplicate checkout-handoff attempts can occur under repeated close/reschedule churn. | Add unique DB-backed handoff attempt key per settlement and worker-side idempotency guard before enqueue. |
| 8 | Checkout handoff is a local placeholder URL and not Shopify Checkout creation. | High | Settlement may be marked checkout-created without valid payable checkout. | Implement real Shopify draft order/checkout creation, persist external ID, and transition state only on confirmed success. |
| 9 | Settlement update in handoff worker uses `updateMany` and ignores rows affected. | Medium | Silent no-op leaves settlement stuck with no alert. | Assert affected row count; log and throw retryable error on 0 updates. |
| 10 | Auction timezone field is stored but bid/close logic relies only on UTC timestamps. | Medium | Merchant misconfiguration could produce unexpected open/close behavior. | Normalize merchant-local input at write time, store canonical UTC + original timezone for display only, validate conversion in tests. |
| 11 | Storefront list uses cursor `id > cursor` while ordering by `finalCloseTime, id`. | Medium | Pagination can skip/duplicate lots under same close time or out-of-order IDs. | Use composite cursor `(finalCloseTime, id)` and matching where clause. |
| 12 | Potential stale reads for storefront current bid due to polling and eventual projection. | Low | Users may see old current price and place losing bids unexpectedly. | Return server timestamp + lot version in API; implement ETag/If-None-Match and short poll/WebSocket fallback. |
| 13 | Reserve logic may leak indirectly through response patterns and audit payloads if overexposed downstream. | Medium | Inferred reserve thresholds can harm auction integrity. | Ensure public responses expose only `reserveMet`; redact reserve-sensitive fields from outward events and logs. |
| 14 | Audit logging exists for bid/close/webhook, but not all admin control paths are present/guarded. | Medium | Critical merchant actions may become non-repudiable gaps. | Add required audit events for every admin mutation and manual override path. |
| 15 | Missing explicit authorization model for admin manual lot controls. | High | Staff without proper role can pause/close/reopen lots. | Introduce role matrix (`owner`, `manager`, `support`) and enforce per-action ACL. |
| 16 | Internal event bus lacks dead-letter queue policy in code. | Medium | Poison messages can retry indefinitely or be lost operationally. | Configure DLQ + max attempts + alerting on repeated failures. |
| 17 | Bid lock key is per lot; no fallback when Redis unavailable. | High | Redis outage can halt bids or force unsafe bypass pressure. | Use degraded mode policy: fail-closed for bids, health-based circuit breaker, and clear operator runbook. |
| 18 | No explicit anti-automation controls (captcha/challenge) for anonymous/public bidding surfaces. | Medium | Bot bidding may inflate traffic and abuse resources. | Require authenticated customer sessions + risk scoring/challenge on suspicious patterns. |
| 19 | Webhook signature validation depends on raw body setup; regression risk if middleware changes. | Medium | Incorrect middleware ordering can invalidate authenticity checks silently. | Add integration test asserting raw body preserved and signature check fails/passes correctly through Express stack. |
| 20 | Observability is incomplete: no SLOs/alerts codified for bid latency, close lag, webhook failures. | High | Incidents may be detected too late (missed closes, stuck settlements). | Add metrics, dashboards, and paging thresholds for key auction lifecycle indicators. |

## 2) Severity ranking (roll-up)

- **Critical (2):** #1, #2
- **High (6):** #3, #4, #8, #15, #17, #20
- **Medium (10):** #5, #6, #7, #9, #10, #11, #13, #14, #16, #19
- **Low (2):** #12, #18 (can become high depending on traffic profile)

## 3) Concrete implementation fixes (priority order)

### P0 (ship before production)

1. Add authentication and tenant derivation middleware for all `/admin/*` routes.
2. Replace client-supplied `shopifyCustomerId` with server-verified customer identity.
3. Add bid idempotency keys + request replay-safe behavior.
4. Add rate limiting on bid and public lot endpoints.
5. Implement real Shopify checkout handoff and strict settlement transitions.

### P1

6. Harden webhook dedupe with durable Postgres uniqueness.
7. Fix pagination cursor logic for storefront listings.
8. Add explicit topic/path validation for webhook handlers.
9. Add DLQ and retry policy for internal events.
10. Add handoff worker row-count assertions and failure alerts.

### P2

11. Improve stale-read handling with versioned responses.
12. Tighten reserve redaction policy across events/logs.
13. Add detailed RBAC for admin manual controls.
14. Add runbooks and degraded-mode behavior for Redis outages.
15. Expand audit coverage for all merchant control mutations.

## 4) Missing tests

1. Admin route unauthorized/forbidden tests (no session, wrong shop session).
2. Forged `shopifyCustomerId` rejection tests on bid endpoints.
3. Bid idempotency tests (`Idempotency-Key` repeat returns same result).
4. Rate-limit tests for burst bidding and distributed IP patterns.
5. Webhook topic/path mismatch rejection test.
6. Webhook dedupe durability test across Redis restart.
7. Close worker duplicate enqueue test to ensure single settlement/handoff side effects.
8. Checkout handoff failure/retry/idempotency integration tests.
9. Timezone conversion tests around DST boundaries.
10. Storefront pagination correctness test for `(finalCloseTime, id)` cursor.
11. Audit completeness tests for every admin mutation path.
12. Reserve leakage contract tests on all public APIs/events.

## 5) Load test plan

### Goals

- Validate correctness under high contention and close-time spikes.
- Verify queue throughput and lag for lot-close + handoff workers.
- Ensure API remains within latency/error SLOs.

### Scenarios

1. **Hot lot bidding burst:** 1 lot, 500 concurrent bidders, mixed straight/max bids.
2. **Portfolio close wave:** 10k lots closing in a 5-minute window.
3. **Webhook storm:** 50k mixed webhook deliveries with duplicates.
4. **Storefront read-heavy:** 5k RPS on listing/lot detail while bids continue.
5. **Failure injection:** Redis failover, Postgres slow queries, Shopify API 429/5xx.

### KPIs

- Bid write p95/p99 latency, conflict rate, rejected invalid bid rate.
- Lot-close queue lag, missed-close count, close-to-settlement latency.
- Handoff success rate, retry count, terminal failure count.
- Webhook dedupe hit ratio and processing latency.
- DB lock wait times and deadlock count.

### Exit criteria

- No double-close and no duplicate settlement creation.
- No identity-forged bid accepted.
- <1s median, <2s p95 bid response under target load.
- 0 missed lot closures at planned concurrency envelope.

## 6) Monitoring and alerting checklist

### Metrics

- API: request rate, latency (p50/p95/p99), error rate by route.
- Bid engine: lock acquisition failure count, version conflict rate, accepted/rejected bids.
- Workers: queue depth, lag, retries, DLQ count.
- Webhooks: signature failures, dedupe duplicates, processing failures.
- Settlement/handoff: pending age histogram, success/failure counters.
- Infrastructure: Redis memory/latency, Postgres CPU/locks/connections.

### Alerts

- Bid endpoint 5xx > 1% for 5m.
- Lot-close lag > 30s for live lots nearing close.
- Settlement pending > threshold age (e.g., >10m).
- Webhook failure rate > 2% or signature failure spike.
- Redis unavailable or lock failures above baseline.
- Internal event retries above threshold / DLQ non-zero.

### Logs and tracing

- Correlate by `shopId`, `lotId`, `webhookId`, `settlementId`, `idempotencyKey`.
- Structured error logs with reason codes for reject paths.
- Distributed traces spanning bid API -> DB -> event bus -> workers.

### Operational runbooks

- Redis outage bid policy (fail-closed + status communication).
- Stuck settlement replay procedure.
- Webhook replay safety procedure.
- Manual lot close intervention with audit-preserving commands.

---

## Evidence from current code (selected)

- Admin routes accept `shopId` from body and no auth middleware is present in route wiring.
- Public bid endpoint accepts `shopifyCustomerId` from body.
- Webhook dedupe currently uses Redis-only TTL key.
- Close worker marks placeholder checkout URL and does not integrate Shopify checkout APIs.
- Timezone is persisted on auction model but close/bid checks compare timestamp fields directly.
