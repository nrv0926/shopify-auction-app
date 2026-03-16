# Shopify webhooks and internal events

## 1) Webhook subscription config

Defined in `src/shopify/admin.ts` via `SHOPIFY_WEBHOOK_SUBSCRIPTIONS`:
- `APP_UNINSTALLED` -> `/webhooks/app/uninstalled`
- `PRODUCTS_UPDATE` -> `/webhooks/products/update`
- `PRODUCTS_DELETE` -> `/webhooks/products/delete`
- `ORDERS_CREATE` -> `/webhooks/orders/create`
- `CUSTOMERS_DELETE` -> `/webhooks/customers/delete`

`registerWebhookSubscriptions(session)` registers all subscriptions for a shop session.

## 2) Handlers

- signature validation with HMAC (`x-shopify-hmac-sha256`) using raw request body
- idempotency using Redis key `webhook:dedupe:{shopId}:{webhookId}`
- every accepted webhook is translated into an internal event and queued
- failures are persisted through audit logs (`WEBHOOK_PROCESSING_FAILED`)

## 3) Internal event bus design

Queue: `internal-events` (BullMQ)

Published event types:
- webhook-sourced:
  - `shopify.app_uninstalled`
  - `shopify.products_update`
  - `shopify.products_delete`
  - `shopify.orders_create`
  - `shopify.customers_delete`
- auction-sourced:
  - `bid_placed`
  - `bidder_outbid`
  - `reserve_met`
  - `lot_extended`
  - `lot_won`
  - `settlement_created`

Consumers:
- `internalEventWorker` writes event audit rows and invokes email stub provider.

## 4) Email notification stub architecture

- `ConsoleEmailNotificationProvider` is injected in worker and can be replaced with SES/SendGrid/Postmark adapter.
- email-triggering events currently include:
  - `bidder_outbid`
  - `lot_won`
  - `settlement_created`

## 5) Reliability

- webhook authenticity check before processing
- dedupe based on webhook id
- async queue decouples webhook transport from business logic
- retries configured by BullMQ
- all worker failures logged to audit table
