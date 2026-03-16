# Shopify Collectibles Auction App (v1)

Production-oriented embedded Shopify app foundation for timed auctions.

## What this implementation includes

- Embedded app-friendly backend architecture (Node.js + TypeScript)
- PostgreSQL + Prisma models for auctions, bids, audits, and webhook events
- Redis lock-based concurrency control for bid writes
- BullMQ background worker for deterministic auction close processing
- Shopify Admin API client utility + webhook ingestion endpoints
- App proxy-compatible bid endpoint (`/api/proxy/bids`)
- Minimal React Router + Polaris embedded admin shell

## Why one requirement needed correction

The initial assumption that a single unique index on `(shopId, variantId, status)` fully prevents duplicate active auctions is incomplete. It can still allow multiple active states if status transitions race. In production, add a partial unique index constrained to active statuses (`SCHEDULED`, `LIVE`) via raw SQL migration. This v1 keeps the schema simple and documents this hardening step.

## Environment

Copy `.env.example` to `.env` and fill values.

## Run

```bash
npm install
npm run prisma:generate
npm run build
npm test
npm run dev
```

## Acceptance criteria (v1)

- Merchant can create a scheduled auction tied to a Shopify variant.
- Bid API rejects invalid bids and concurrent collisions safely.
- Last-second bids extend auction end time up to configured max extension count.
- Auction close runs in background and writes terminal status.
- Every bid and close event writes an immutable audit log row.
- Product/order webhooks are persisted for reconciliation workflows.
- Codebase is multi-tenant safe (`shopId` keyed entities), while operationally optimized for single-store launch.

## Edge cases handled

- Simultaneous bids: Redis lock + DB transaction.
- Bid below increment: hard reject with 422.
- Bid outside active time window: hard reject.
- Worker re-run/idempotency: close job exits if auction already terminal.
- Near-end anti-sniping: auto-extends timer on accepted bid.

## Tests

- Unit test verifies minimum increment validation in `BidService`.

## Additional design docs

- `docs/v1-architecture.md`
- `docs/shopify-native-data-model.md`
- `docs/storefront-integration.md`
- `docs/webhooks-and-events.md`
- `docs/security-correctness-production-audit.md`
