# Storefront integration (v1)

## 1) Recommended storefront architecture

- Public storefront pages are rendered in the app frontend (React) and/or surfaced in theme via app block.
- Live auction data and bid writes use **secure backend endpoints** under `/api/public/*` (or app proxy path `/apps/auction/*`).
- Theme extension is display-first; no transactional logic in Liquid.
- Critical bidding and winner logic remains in backend service (`BidService`) with Redis + DB transaction protections.

### Flow
1. Listing page calls `/api/public/auctions?shopDomain=...`
2. Lot page calls `/api/public/lots/:lotIdOrSlug?shopDomain=...`
3. Bid form posts to `/api/public/lots/:lotId/bids`
4. UI polls lot endpoint every 8s for graceful live updates; if updates fail, UI stays usable with stale data notice.

## 2) API contract for public lot data

### `GET /api/public/auctions`
Query:
- `shopDomain` (required)
- `cursor` (optional)
- `limit` (optional, max 50)

Response:
- `items[]`
  - `id`, `slug`, `lotNumber`, `title`, `status`
  - `finalCloseTime`, `currentBid`
  - `reserveMet` (boolean only)
  - `buyNowEnabled`, `buyNowPrice`
  - `productId`, `variantId`
- `nextCursor`

### `GET /api/public/lots/:lotIdOrSlug`
Query:
- `shopDomain` (required)

Response:
- core lot fields (`id`, `slug`, `title`, status/times)
- `currentBid`, `reserveMet` (never reserve amount)
- `buyNowEnabled`, `buyNowPrice`
- `bidCount`
- `bidHistorySummary[]` (bounded summary)

### `POST /api/public/lots/:lotId/bids`
Body:
- `shopDomain`
- `shopifyCustomerId`
- `bidderEmail` (optional)
- `bidAmount`
- `maxBidAmount` (optional)

Response:
- `visibleCurrentBid`
- `winningCustomerId`
- `outbidCustomerId?`
- `finalCloseTime`

## 3) Liquid/theme extension outline

- `extensions/theme-app-extension/blocks/auction-lot-card.liquid`
  - fetches lot summary from app proxy endpoint
  - displays current bid / reserve-met / countdown
  - links to SEO lot URL
  - degrades gracefully if fetch fails

## 4) Full code for lot rendering and bid submission flow

- Listing page: `web/frontend/src/pages/storefront/PublicAuctionListingPage.tsx`
- Lot page: `web/frontend/src/pages/storefront/PublicLotPage.tsx`
- Storefront API client: `web/frontend/src/lib/storefront-api.ts`
- Storefront backend routes: `src/routes/storefront.routes.ts`

## 5) Security notes

1. **Never trust Liquid/frontend amounts**; backend re-validates all bids.
2. **No reserve amount exposure**; only `reserveMet` boolean is public.
3. **Per-shop isolation** via `shopDomain -> shopId` lookup on every request.
4. **Rate limiting + bot protection** should be added at edge for public bid endpoints.
5. **CSRF/session checks** for logged-in customer actions should be enforced when integrating with Shopify customer auth tokens.
6. **Auditability**: accepted bids and close outcomes remain immutable in backend DB.
7. **Graceful degradation**: polling fallback and stale-data messaging if live updates fail.
