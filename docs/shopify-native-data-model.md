# Shopify-native data model for Auction App (v1)

This document defines **exact Shopify metafields/metaobjects** for storefront surfacing while keeping all transactional auction behavior in the app database.

## Principles

- Shopify is source-of-truth for catalog primitives (products, variants, media, customer accounts).
- Auction app DB is source-of-truth for auction lifecycle, bidding, max-bid logic, anti-sniping, reserve logic, winner determination, and settlement transitions.
- Shopify metafields only mirror lightweight, denormalized display references.
- Metaobjects are only used for reusable, merchant-authored content that naturally belongs in Shopify content workflows.

---

## 1) Exact metafield definitions

Namespace convention used below: `auction`.

### Product metafields (`ownerType: PRODUCT`)

1. `auction.active_lot_gid`
   - Type: `single_line_text_field`
   - Value format: `gid://auction-app/AuctionLot/{lotId}`
   - Purpose: quick pointer from PDP to active lot in app

2. `auction.active_lot_slug`
   - Type: `single_line_text_field`
   - Value format: `2026-topps-jordan-rookie-psa8-lot-12345`
   - Purpose: SEO-friendly routing helper for theme links

3. `auction.lot_state`
   - Type: `single_line_text_field`
   - Allowed values: `draft|scheduled|live|ended|sold|unsold|paused|cancelled`
   - Purpose: lightweight storefront badge/state rendering

4. `auction.current_price`
   - Type: `number_decimal`
   - Purpose: current visible bid amount for merchandising display

5. `auction.reserve_met`
   - Type: `boolean`
   - Purpose: display reserve-met badge only (never reserve amount)

6. `auction.ends_at`
   - Type: `date_time`
   - Purpose: countdown target timestamp for storefront

7. `auction.buy_now_enabled`
   - Type: `boolean`
   - Purpose: toggles Buy Now CTA availability

8. `auction.buy_now_price`
   - Type: `number_decimal`
   - Purpose: display Buy Now amount when enabled

9. `auction.bid_count`
   - Type: `number_integer`
   - Purpose: low-cost social proof on listing/PDP cards

10. `auction.marketing_title`
    - Type: `single_line_text_field`
    - Purpose: optional auction-specific storefront title override

11. `auction.consignor_label`
    - Type: `single_line_text_field`
    - Purpose: public consignor attribution label (if merchant chooses)

12. `auction.public_status_page_url`
    - Type: `url`
    - Purpose: link from product page to app-hosted lot status page

### Variant metafields (`ownerType: PRODUCTVARIANT`)

Use when auction is variant-specific (recommended if lots map to a variant).

1. `auction.active_lot_gid`
   - Type: `single_line_text_field`
   - Value format: `gid://auction-app/AuctionLot/{lotId}`

2. `auction.lot_state`
   - Type: `single_line_text_field`

3. `auction.current_price`
   - Type: `number_decimal`

4. `auction.reserve_met`
   - Type: `boolean`

5. `auction.ends_at`
   - Type: `date_time`

6. `auction.buy_now_enabled`
   - Type: `boolean`

7. `auction.buy_now_price`
   - Type: `number_decimal`

8. `auction.bid_count`
   - Type: `number_integer`

9. `auction.public_status_page_url`
   - Type: `url`

> Recommendation: mirror to both Product + Variant only when needed for theme compatibility. Prefer Variant as the canonical Shopify display surface for lot-level auctions.

---

## 2) Metaobject definitions worth creating

Only create metaobjects for reusable, merchant-managed content not tied to transactional bidding.

### Metaobject: `auction_lot_marketing_block`

Use case: reusable content snippets for lot pages/cards curated by merchant staff.

Fields:
- `headline` (`single_line_text_field`, required)
- `subheadline` (`single_line_text_field`, optional)
- `body` (`rich_text_field`, optional)
- `highlight_bullets` (`list.single_line_text_field`, optional)
- `grading_notes` (`multi_line_text_field`, optional)
- `authenticity_notes` (`multi_line_text_field`, optional)
- `video_url` (`url`, optional)
- `cta_label` (`single_line_text_field`, optional)
- `cta_url` (`url`, optional)

Optional link metafield:
- Product/Variant metafield `auction.marketing_block_ref` of type `metaobject_reference` referencing `auction_lot_marketing_block`.

Do **not** create metaobjects for bid history, timers, winner state, or reserve logic.

---

## 3) Fields mirrored from app DB into Shopify (for display)

Mirror these fields asynchronously from app DB to Shopify metafields:

- `lotId` (as `active_lot_gid`)
- `lotSlug`
- `lotStatus`
- `currentVisibleBid`
- `reserveMet` (boolean only)
- `finalCloseTime`
- `buyNowEnabled`
- `buyNowPrice`
- `bidCount`
- `marketingTitle`
- `publicConsignorLabel`
- `publicStatusPageUrl`

Mirror strategy:
- Trigger on internal events: `bid_placed`, `bidder_outbid`, `reserve_met`, `lot_extended`, `lot_won`, `settlement_created`.
- Batch updates with retry/backoff to avoid Admin API saturation.
- Last-write-wins by event timestamp and lot version.

---

## 4) Fields that must never be source-of-truth in Shopify

Never trust Shopify metafields/metaobjects as authoritative for:

- max bid amounts and proxy bid strategy
- complete bid ledger / immutable bid history
- anti-sniping extension counters and extension decisioning
- reserve price value
- winning bidder/customer determination
- lot close finalization and settlement state machine
- idempotency keys, lock tokens, and version counters
- webhook dedupe records and audit trail

These remain exclusively in Postgres/Redis + audited event flow.

---

## 5) GraphQL mutations for definitions and updates

### A. Create product metafield definitions

```graphql
mutation CreateProductAuctionMetafields {
  m1: metafieldDefinitionCreate(definition: {
    name: "Auction Active Lot GID"
    namespace: "auction"
    key: "active_lot_gid"
    type: "single_line_text_field"
    ownerType: PRODUCT
    description: "App lot reference gid"
  }) { createdDefinition { id } userErrors { field message code } }

  m2: metafieldDefinitionCreate(definition: {
    name: "Auction Active Lot Slug"
    namespace: "auction"
    key: "active_lot_slug"
    type: "single_line_text_field"
    ownerType: PRODUCT
  }) { createdDefinition { id } userErrors { field message code } }

  m3: metafieldDefinitionCreate(definition: {
    name: "Auction Lot State"
    namespace: "auction"
    key: "lot_state"
    type: "single_line_text_field"
    ownerType: PRODUCT
  }) { createdDefinition { id } userErrors { field message code } }

  m4: metafieldDefinitionCreate(definition: {
    name: "Auction Current Price"
    namespace: "auction"
    key: "current_price"
    type: "number_decimal"
    ownerType: PRODUCT
  }) { createdDefinition { id } userErrors { field message code } }

  m5: metafieldDefinitionCreate(definition: {
    name: "Auction Reserve Met"
    namespace: "auction"
    key: "reserve_met"
    type: "boolean"
    ownerType: PRODUCT
  }) { createdDefinition { id } userErrors { field message code } }

  m6: metafieldDefinitionCreate(definition: {
    name: "Auction Ends At"
    namespace: "auction"
    key: "ends_at"
    type: "date_time"
    ownerType: PRODUCT
  }) { createdDefinition { id } userErrors { field message code } }

  m7: metafieldDefinitionCreate(definition: {
    name: "Auction Buy Now Enabled"
    namespace: "auction"
    key: "buy_now_enabled"
    type: "boolean"
    ownerType: PRODUCT
  }) { createdDefinition { id } userErrors { field message code } }

  m8: metafieldDefinitionCreate(definition: {
    name: "Auction Buy Now Price"
    namespace: "auction"
    key: "buy_now_price"
    type: "number_decimal"
    ownerType: PRODUCT
  }) { createdDefinition { id } userErrors { field message code } }

  m9: metafieldDefinitionCreate(definition: {
    name: "Auction Bid Count"
    namespace: "auction"
    key: "bid_count"
    type: "number_integer"
    ownerType: PRODUCT
  }) { createdDefinition { id } userErrors { field message code } }

  m10: metafieldDefinitionCreate(definition: {
    name: "Auction Marketing Title"
    namespace: "auction"
    key: "marketing_title"
    type: "single_line_text_field"
    ownerType: PRODUCT
  }) { createdDefinition { id } userErrors { field message code } }

  m11: metafieldDefinitionCreate(definition: {
    name: "Auction Consignor Label"
    namespace: "auction"
    key: "consignor_label"
    type: "single_line_text_field"
    ownerType: PRODUCT
  }) { createdDefinition { id } userErrors { field message code } }

  m12: metafieldDefinitionCreate(definition: {
    name: "Auction Public Status URL"
    namespace: "auction"
    key: "public_status_page_url"
    type: "url"
    ownerType: PRODUCT
  }) { createdDefinition { id } userErrors { field message code } }
}
```

### B. Create variant metafield definitions

Use same keys/types with `ownerType: PRODUCTVARIANT`.

```graphql
mutation CreateVariantAuctionMetafield($name: String!, $key: String!, $type: String!) {
  metafieldDefinitionCreate(definition: {
    name: $name
    namespace: "auction"
    key: $key
    type: $type
    ownerType: PRODUCTVARIANT
  }) {
    createdDefinition { id name key type { name } }
    userErrors { field message code }
  }
}
```

### C. Upsert mirrored metafield values on product/variant

```graphql
mutation UpsertAuctionDisplayMetafields($metafields: [MetafieldsSetInput!]!) {
  metafieldsSet(metafields: $metafields) {
    metafields {
      id
      namespace
      key
      value
      owner { ... on Product { id } ... on ProductVariant { id } }
    }
    userErrors { field message code }
  }
}
```

Example variable item:

```json
{
  "ownerId": "gid://shopify/ProductVariant/123456789",
  "namespace": "auction",
  "key": "current_price",
  "type": "number_decimal",
  "value": "2150.00"
}
```

### D. Create metaobject definition (`auction_lot_marketing_block`)

```graphql
mutation CreateAuctionMarketingMetaobjectDef {
  metaobjectDefinitionCreate(definition: {
    name: "Auction Lot Marketing Block"
    type: "auction_lot_marketing_block"
    fieldDefinitions: [
      { key: "headline", name: "Headline", type: "single_line_text_field", required: true },
      { key: "subheadline", name: "Subheadline", type: "single_line_text_field" },
      { key: "body", name: "Body", type: "rich_text_field" },
      { key: "highlight_bullets", name: "Highlight Bullets", type: "list.single_line_text_field" },
      { key: "grading_notes", name: "Grading Notes", type: "multi_line_text_field" },
      { key: "authenticity_notes", name: "Authenticity Notes", type: "multi_line_text_field" },
      { key: "video_url", name: "Video URL", type: "url" },
      { key: "cta_label", name: "CTA Label", type: "single_line_text_field" },
      { key: "cta_url", name: "CTA URL", type: "url" }
    ]
  }) {
    metaobjectDefinition { id type name }
    userErrors { field message code }
  }
}
```

---

## 6) Naming conventions

### Namespace

- Use namespace: `auction`
- Avoid app-version namespaces (`auction_v1`) unless a breaking key migration is planned.

### Key naming

- `snake_case`
- noun-first, display-oriented keys for storefront: `current_price`, `reserve_met`, `ends_at`
- use `_url` suffix for URL fields, `_enabled` for booleans, `_gid` for resource identifiers

### Metaobject type and field naming

- type: `auction_lot_marketing_block`
- fields: `snake_case`, concise and merchant-readable

### Reserved/internal keys (do not create in Shopify)

Never expose internal-only keys like:
- `max_bid_amount`
- `reserve_amount`
- `lock_token`
- `idempotency_key`
- `lot_version`
- `winner_customer_id`

---

## Implementation note

Treat Shopify metafield writes as a **projection** from app DB events, not in-request transactional updates for bid placement. That preserves bid latency and correctness under contention.
