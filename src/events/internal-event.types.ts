export type InternalEventType =
  | "shopify.app_uninstalled"
  | "shopify.products_update"
  | "shopify.products_delete"
  | "shopify.orders_create"
  | "shopify.customers_delete"
  | "bid_placed"
  | "bidder_outbid"
  | "reserve_met"
  | "lot_extended"
  | "lot_won"
  | "settlement_created";

export type InternalEventEnvelope = {
  id: string;
  type: InternalEventType;
  shopId: string;
  occurredAt: string;
  source: "webhook" | "auction_engine" | "lot_close_worker";
  payload: Record<string, unknown>;
};
