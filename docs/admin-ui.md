# Shopify admin UI (embedded) for auctions

## Route map

- `/` → Auction dashboard (status tabs/filter: draft, scheduled, live, closed, settled)
- `/auctions/new` → Create auction page
- `/auctions/:auctionId/lots/new` → Add lot from existing Shopify product/variant
- `/lots/:lotId` → Lot detail + manual controls

## UI component breakdown

### Dashboard
- Polaris `Page`, `Card`, `Select`, `DataTable`
- `AuctionStatusBadge` component for normalized status visual language
- Primary action: Create auction

### Create auction
- Polaris `FormLayout`, `TextField`, `Banner`
- Validates title/start/end
- Navigates directly to “add lot” flow after successful create

### Add lot
- Product and variant selectors (from Admin GraphQL)
- Lot behavior fields:
  - start/end
  - reserve
  - buy-now price
  - increment rule
  - anti-sniping window + extension
  - consignor
  - featured image override
  - marketing title
- Validates with zod prior to mutation

### Lot detail
- Status, bid count, current price, reserve-met flag
- Timing and extension stats
- Manual admin controls:
  - Pause
  - Resume
  - Force close
  - Reopen

## GraphQL operations used

### Queries
- `ADMIN_PRODUCTS_QUERY`
- `ADMIN_AUCTIONS_QUERY`
- `ADMIN_AUCTION_DETAIL_QUERY`
- `ADMIN_LOT_DETAIL_QUERY`
- `ADMIN_CONSIGNORS_QUERY`

### Mutations
- `CREATE_AUCTION_MUTATION`
- `ADD_AUCTION_LOT_MUTATION`
- `ADMIN_LOT_MANUAL_CONTROL_MUTATION`

## Validation strategy

- Client-side zod validation for immediate UX feedback:
  - auction window sanity (`end > start`)
  - lot window sanity
  - numeric checks for reserve/buy-now/anti-sniping settings
  - buy-now > reserve when provided
- Server must re-validate all fields and enforce business invariants; client validation is advisory.

## App block/action strategy

- **Theme app block**: render lightweight live lot module on PDP/collection pages using app-proxy read endpoints.
- **Admin action extension (future)**: add product-page quick action “Create auction lot from this variant”, pre-filling variant context into `/auctions/:id/lots/new`.
- Keep all transaction logic server-side; app block only displays state and sends user intent.
