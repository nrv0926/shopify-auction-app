import { describe, expect, it, vi } from "vitest";
import { createShopifyWebhookHandlers } from "../../src/webhooks/shopify.webhooks.js";

function createRes() {
  const res = {
    code: 200,
    body: "",
    status(code: number) {
      this.code = code;
      return this;
    },
    send(payload: string) {
      this.body = payload;
      return this;
    }
  };
  return res;
}

describe("shopify webhook handlers", () => {
  it("rejects invalid signature", async () => {
    const handlers = createShopifyWebhookHandlers({
      resolveShop: vi.fn(),
      dedupeWebhook: vi.fn(),
      publishEvent: vi.fn(),
      onUninstall: vi.fn(),
      audit: { log: vi.fn() } as never,
      validate: () => false
    });

    const req = {
      header: () => undefined,
      body: {}
    };
    const res = createRes();

    await handlers.handleProductUpdate(req as never, res as never);
    expect(res.code).toBe(401);
  });

  it("returns duplicate on replayed webhook id", async () => {
    const handlers = createShopifyWebhookHandlers({
      resolveShop: vi.fn().mockResolvedValue({ id: "shop-1", shopDomain: "x.myshopify.com" }),
      dedupeWebhook: vi.fn().mockResolvedValue(false),
      publishEvent: vi.fn(),
      onUninstall: vi.fn(),
      audit: { log: vi.fn() } as never,
      validate: () => true
    });

    const req = {
      header: (name: string) => {
        if (name === "x-shopify-webhook-id") return "wh_1";
        if (name === "x-shopify-shop-domain") return "x.myshopify.com";
        if (name === "x-shopify-topic") return "products/update";
        return undefined;
      },
      body: { id: 99 }
    };

    const res = createRes();
    await handlers.handleProductUpdate(req as never, res as never);
    expect(res.code).toBe(200);
    expect(res.body).toBe("duplicate");
  });

  it("publishes event when webhook is valid and unique", async () => {
    const publishEvent = vi.fn().mockResolvedValue(undefined);
    const handlers = createShopifyWebhookHandlers({
      resolveShop: vi.fn().mockResolvedValue({ id: "shop-1", shopDomain: "x.myshopify.com" }),
      dedupeWebhook: vi.fn().mockResolvedValue(true),
      publishEvent,
      onUninstall: vi.fn(),
      audit: { log: vi.fn().mockResolvedValue(undefined) } as never,
      validate: () => true
    });

    const req = {
      header: (name: string) => {
        if (name === "x-shopify-webhook-id") return "wh_2";
        if (name === "x-shopify-shop-domain") return "x.myshopify.com";
        if (name === "x-shopify-topic") return "orders/create";
        return undefined;
      },
      body: { id: 1 }
    };

    const res = createRes();
    await handlers.handleOrderCreate(req as never, res as never);

    expect(res.code).toBe(200);
    expect(publishEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "shopify.orders_create", shopId: "shop-1", webhookId: "wh_2" })
    );
  });
});
