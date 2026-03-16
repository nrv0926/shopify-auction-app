# Local seed data outline

## Goal
Create realistic local data for end-to-end auction flow testing.

## Seed order

1. **Shop**
   - `shopDomain`: `dev-collectibles.myshopify.com`
2. **UserSession**
   - one offline admin session token
3. **BidIncrementRule**
   - default fixed increment: `1.00`
   - optional tiered JSON rule
4. **Auction**
   - one scheduled auction and one live auction
5. **Consignor**
   - at least 2 consignors (different payout terms)
6. **AuctionLot**
   - 3 lots:
     - lot A: reserve not met yet
     - lot B: reserve already met
     - lot C: buy-now enabled
   - include Shopify product/variant IDs (string GIDs)
7. **MaxBid**
   - two competing max bids on one live lot
8. **Bid**
   - immutable bid sequence history (manual + auto)
9. **Settlement**
   - one pending, one checkout created
10. **NotificationEvent**
   - pending outbid event and sent win event
11. **AuditLog**
   - lot created, bid placed, lot extended, lot closed

## Suggested script shape

- file: `prisma/seed.ts`
- use `upsert` for idempotent local reruns
- keep IDs stable in seed constants for predictable tests

## Post-seed checks

- verify lot close query returns expected live/scheduled lots ordered by `finalCloseTime`
- verify bid ordering by `bidSequence` per lot
- verify one active max bid per `(lotId, shopifyCustomerId)`
