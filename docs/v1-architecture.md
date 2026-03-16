# Shopify Sports Cards & Collectibles Auction App — v1 Architecture

## 0) First: challenge bad assumptions directly

1. **Shopify should NOT own auction transactional logic.**
   - Do not store bid state, timer state, max-bid logic, reserve logic, or winner selection in theme code, metafields, or Liquid.
   - Shopify is excellent for catalog, checkout, orders, and customer identity — not for low-latency, concurrency-heavy auction engines.

2. **Theme/app proxy UI is not a trusted execution environment.**
   - Bids must be accepted only by app backend APIs.
   - Storefront/theme can display state and submit intent; app backend validates and commits.

3. **Webhooks are eventually consistent, not real-time guarantees.**
   - They are reconciliation/event triggers, not a lock or source-of-truth for lot state transitions.

---

## 1) High-level architecture (v1)

### Core components

- **Embedded Admin App (React Router + Polaris + App Bridge)**
  - Auction creation/editing
  - Lot assignment to Shopify product/variant
  - Reserve, increments, anti-sniping config
  - Consignment metadata entry
  - Auction status + bid history monitoring

- **Auction API (Node.js + TypeScript + Express/Remix server layer)**
  - Authenticated Admin endpoints
  - App-proxy/storefront endpoints for bid placement and public lot status
  - Shopify Admin GraphQL client for product/variant/order operations

- **Auction Engine (domain services)**
  - Max/proxy bid resolution
  - Increment rules
  - Reserve logic
  - Winner determination
  - Buy Now exclusivity and lockout behavior

- **PostgreSQL + Prisma (primary auction DB)**
  - Lot lifecycle, bids, max bids, outbid events, audit logs, consignment fields
  - Multi-tenant-safe schema (`shop_id` everywhere), even if launched single-merchant

- **Redis**
  - Per-lot lock (SET NX PX) for bid serialization
  - Hot cache for lot summary and countdown snapshots
  - Optional pub/sub channels for real-time status fanout

- **Background Jobs (BullMQ)**
  - Auction start/close transitions
  - Outbid notification fanout
  - Email hooks
  - Reconciliation jobs for Shopify data changes

- **Webhooks Ingestion**
  - product/update, product/delete, order/create, app/uninstalled, customer/data requests (privacy)
  - Persist raw payload + processing status for auditable replay

- **Storefront integration**
  - Theme app extension blocks for lot card/status UI
  - App proxy endpoints for public lot state and bid submission

---

## 2) Data flow diagram (text)

### A. Admin creates a lot

1. Merchant opens embedded app in Shopify Admin.
2. App queries Shopify Admin GraphQL for product/variant choices.
3. Merchant configures lot (start/end, reserve, increment, anti-sniping, buy-now, consignment).
4. API writes `auction_lot` in Postgres.
5. API writes lightweight Shopify metafield/metaobject references for storefront discovery (lot id/status pointer only).
6. API schedules `LOT_START` and `LOT_CLOSE` jobs.

### B. Bid placement (max/proxy aware)

1. Buyer submits bid via storefront/app proxy endpoint.
2. API authenticates context, validates lot status/time window.
3. API acquires Redis lock `lock:lot:{shop}:{lot}`.
4. In DB transaction:
   - Load lot + current leading proxy state `FOR UPDATE` semantics.
   - Validate increment/min next bid.
   - Apply proxy bidding algorithm.
   - Insert normalized bid events (manual/auto).
   - Update lot current price, leader, reserve_met, anti-sniping extension if applicable.
   - Insert audit trail rows + outbid event rows.
5. Commit transaction.
6. Release Redis lock.
7. Enqueue async jobs: notifications, cache invalidation, live-feed broadcast.
8. Return canonical lot state response.

### C. Lot close and checkout handoff

1. `LOT_CLOSE` job executes when `end_at` reached.
2. Worker re-reads lot state and re-validates no extension pending.
3. Determine winner:
   - If reserve unmet => unsold.
   - If reserve met => winning bidder/customer.
4. Create checkout handoff in Shopify:
   - v1 recommended: create Draft Order (or checkout deep-link strategy if business prefers).
5. Mark lot as `AWAITING_PAYMENT` / `SOLD` depending on workflow.
6. Emit notifications (winner, underbidder, merchant).
7. Persist audit log and immutable close snapshot.

### D. Buy Now path

1. Buyer triggers Buy Now on eligible lot.
2. API lock lot, validate still buy-now enabled and not closed/not sold.
3. Mark lot terminal sold by buy-now, cancel auction timer job.
4. Create Shopify checkout handoff.
5. Emit outbid/ended notifications and audit entry.

---

## 3) Recommended folder structure

```txt
src/
  app/
    server.ts
    routes/
      admin.auctions.ts
      admin.lots.ts
      proxy.bid.ts
      proxy.lot-status.ts
      webhooks.shopify.ts
  core/
    auction/
      auction.service.ts
      lot-state-machine.ts
      proxy-bidding.service.ts
      increment-rule.service.ts
      reserve.service.ts
      buy-now.service.ts
      winner.service.ts
    notifications/
      notification-events.ts
      email-hooks.service.ts
    audit/
      audit.service.ts
  infra/
    db/
      prisma.ts
      repositories/
    redis/
      client.ts
      locks.ts
      cache.ts
    queue/
      bullmq.ts
      jobs/
        lot-start.job.ts
        lot-close.job.ts
        outbid-notify.job.ts
        reconciliation.job.ts
  integrations/
    shopify/
      admin-client.ts
      draft-order.service.ts
      metafields.service.ts
      webhooks/
        verify.ts
  schemas/
    api/
      place-bid.schema.ts
      create-lot.schema.ts
  workers/
    index.ts
  config/
    env.ts
prisma/
  schema.prisma
  migrations/
web/
  admin/
    routes/
    components/
extensions/
  theme-app-extension/
docs/
  v1-architecture.md
```

---

## 4) Database schema proposal (v1)

### Core tables

- `shops`
  - `id`, `shop_domain`, `access_token_encrypted`, timestamps

- `auctions`
  - `id`, `shop_id`, `name`, `status` (`DRAFT|SCHEDULED|LIVE|ENDED`),
  - `starts_at`, `ends_at`, `timezone`,
  - `created_by_user_id`, timestamps

- `auction_lots`
  - `id`, `shop_id`, `auction_id`,
  - `shopify_product_id`, `shopify_variant_id` (nullable if product-level lot),
  - `title_snapshot`,
  - `status` (`SCHEDULED|LIVE|EXTENDED|ENDED|SOLD|UNSOLD|CANCELLED`),
  - `start_at`, `end_at`,
  - `opening_bid`, `current_price`, `min_increment_rule_id`,
  - `reserve_price`, `reserve_met_at`,
  - `buy_now_enabled`, `buy_now_price`, `buy_now_executed_at`,
  - `leading_bid_id`, `winning_bid_id`,
  - `anti_snipe_window_seconds`, `anti_snipe_extension_seconds`, `extension_count`, `max_extensions`,
  - timestamps

- `bids`
  - `id`, `shop_id`, `lot_id`,
  - `bidder_customer_id`, `bidder_email_snapshot`,
  - `bid_type` (`MANUAL|AUTO_PROXY|BUY_NOW`),
  - `amount`,
  - `max_amount` (present on bidder intent rows),
  - `is_winning`,
  - `placed_at`, timestamps

- `lot_bidder_states`
  - `id`, `shop_id`, `lot_id`, `bidder_customer_id`,
  - `max_bid_amount`, `last_manual_bid_amount`, timestamps
  - unique `(shop_id, lot_id, bidder_customer_id)`

- `increment_rules`
  - `id`, `shop_id`, `name`, `rule_json`
  - Supports fixed increment now; tiered increments later without schema rewrite

- `outbid_events`
  - `id`, `shop_id`, `lot_id`, `old_leader_customer_id`, `new_leader_customer_id`, `trigger_bid_id`, `created_at`, `processed_at`

- `checkout_handoffs`
  - `id`, `shop_id`, `lot_id`, `winning_bid_id`,
  - `shopify_draft_order_id`, `checkout_url`, `status`, timestamps

- `consignors`
  - `id`, `shop_id`, `external_ref`, `display_name`, `email`, `phone`, timestamps

- `lot_consignment`
  - `id`, `shop_id`, `lot_id`, `consignor_id`,
  - `payout_type`, `payout_value`, `consignment_terms_snapshot`, timestamps

- `audit_logs` (immutable)
  - `id`, `shop_id`, `entity_type`, `entity_id`, `action`, `actor_type`, `actor_id`, `payload_json`, `created_at`

- `webhook_events`
  - `id`, `shop_id`, `topic`, `payload_json`, `received_at`, `processed_at`, `status`, `error`

### Important indexes/constraints

- Unique active lot mapping to variant:
  - **Partial unique index** on `(shop_id, shopify_variant_id)` where `status IN ('SCHEDULED','LIVE','EXTENDED')`
- Bid ordering index `(lot_id, placed_at desc)`
- Lot close scheduler index `(status, end_at)`
- Outbid processing index `(processed_at, created_at)`

---

## 5) Which data belongs in Shopify vs our database

### Shopify source of truth

- Products, variants, media, inventory, merchandising
- Customers (identity)
- Orders, payments, fulfillments
- Tax/shipping rules

### Auction app DB source of truth

- Lot lifecycle and timers
- Bid history and max/proxy state
- Reserve state, anti-sniping extension counts
- Outbid events, winner determination snapshots
- Consignment business fields
- Auction audit ledger

---

## 6) Metafields vs metaobjects vs our DB

### Use metafields for

- Lightweight pointers on product/variant:
  - `auction.lot_id`
  - `auction.public_status`
  - maybe `auction.ends_at` cache hint

### Use metaobjects for

- Storefront-friendly structured display records (optional v1):
  - lot card presentation fields
  - non-transactional, denormalized data for theme rendering

### Use our DB for (mandatory)

- Anything transactional or requiring concurrency guarantees:
  - bids, max bids, increments, reserve checks, anti-sniping timers, winner logic

---

## 7) Synchronous vs async jobs

### Must be synchronous (in request transaction)

- Bid validation + acceptance/rejection
- Proxy-bidding resolution and resulting bid events
- Current price/leader update
- Reserve met status update
- Anti-sniping extension update
- Audit write for bid acceptance

### Async jobs

- Email notifications (outbid, winning, lot ended)
- Webhook side-effects/reconciliation
- Cache fanout and stale key cleanup
- Lot start/close scheduler execution
- Retryable Shopify calls for non-critical syncs

---

## 8) Key race conditions and prevention

1. **Two bids at same instant**
   - Prevent with Redis per-lot lock + DB transaction + row-level lock.

2. **Bid arrives exactly at end boundary while extension triggers**
   - Compare against DB canonical `end_at` inside transaction only.
   - If qualifying within anti-snipe window, atomically extend before commit.

3. **Close job runs while bid in-flight**
   - Close worker acquires same lot lock before finalization.
   - Idempotent close logic checks terminal status and latest `end_at`.

4. **Buy Now and bid conflict**
   - Same lock key for buy-now and bidding paths.
   - First committed terminal action wins; second path gets conflict/closed response.

5. **Duplicate webhook deliveries**
   - Persist event with dedupe key (topic + shop + webhook-id header).
   - Idempotent processors.

6. **Notification storms from rapid proxy bidding**
   - Create outbid events in transaction, debounce/aggregate in worker by lot+bidder windows.

---

## 9) MVP scope vs phase 2

### MVP (ship now)

- Single-store operational focus, multi-tenant-safe schema
- Variant-mapped lots
- Timed start/end + anti-sniping
- Manual + max/proxy bidding
- Fixed increment rules
- Reserve support
- Buy Now flag + execution path
- Basic consignment fields
- Status pages + bid history + audit log
- Winner + Shopify Draft Order handoff
- Basic email event hooks (outbid/win/end)

### Phase 2

- Multi-lot combined invoice/checkout
- Tiered increment ladders per price band
- Real-time websockets/SSE live room
- Extended fraud/risk controls and velocity limits
- Rich consignment accounting + settlement exports
- Advanced storefront metaobject rendering and search facets
- Multi-store control plane and role-based admin permissions

---

## Implementation notes for Shopify specifics (v1)

- Prefer **Draft Order** handoff for deterministic winner checkout creation.
- Use Admin GraphQL for product/variant snapshots and post-close order linking.
- Verify webhook HMAC signatures and persist raw payloads for replay.
- Keep any theme extension data read-only relative to auction engine.
