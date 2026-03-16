import { shopifyApi, ApiVersion, type Session } from "@shopify/shopify-api";
import { env } from "../config/env.js";

export const shopify = shopifyApi({
  apiKey: env.SHOPIFY_API_KEY,
  apiSecretKey: env.SHOPIFY_API_SECRET,
  scopes: env.SHOPIFY_SCOPES.split(","),
  hostName: new URL(env.SHOPIFY_APP_URL).hostname,
  apiVersion: ApiVersion.July24,
  isEmbeddedApp: true
});

export const SHOPIFY_WEBHOOK_SUBSCRIPTIONS = [
  { topic: "APP_UNINSTALLED", callbackPath: "/webhooks/app/uninstalled" },
  { topic: "PRODUCTS_UPDATE", callbackPath: "/webhooks/products/update" },
  { topic: "PRODUCTS_DELETE", callbackPath: "/webhooks/products/delete" },
  { topic: "ORDERS_CREATE", callbackPath: "/webhooks/orders/create" },
  { topic: "CUSTOMERS_DELETE", callbackPath: "/webhooks/customers/delete" }
] as const;

export async function runAdminGraphql(shop: string, accessToken: string, query: string, variables: Record<string, unknown>) {
  const client = new shopify.clients.Graphql({ session: { shop, accessToken, id: "offline", state: "", isOnline: false } });
  return client.query({ data: { query, variables } });
}

export async function registerWebhookSubscriptions(session: Session) {
  const results = await Promise.all(
    SHOPIFY_WEBHOOK_SUBSCRIPTIONS.map((subscription) =>
      shopify.webhooks.register({
        session,
        path: subscription.callbackPath,
        topic: subscription.topic
      })
    )
  );

  return results;
}
