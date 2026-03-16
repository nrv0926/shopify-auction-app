import type { Request, Response } from "express";
import { prisma } from "../db/prisma.js";
import { AuditService } from "../audit/audit.service.js";
import { validateShopifyWebhookSignature } from "./shopify-webhook-auth.js";
import { redis } from "../redis/client.js";
import { internalEventBus } from "../events/internal-event.bus.js";

type Deps = {
  resolveShop: (shopDomain: string) => Promise<{ id: string; shopDomain: string } | null>;
  dedupeWebhook: (shopId: string, webhookId: string) => Promise<boolean>;
  publishEvent: (input: {
    type:
      | "shopify.app_uninstalled"
      | "shopify.products_update"
      | "shopify.products_delete"
      | "shopify.orders_create"
      | "shopify.customers_delete";
    shopId: string;
    webhookId: string;
    topic: string;
    payload: unknown;
  }) => Promise<void>;
  onUninstall: (shopId: string) => Promise<void>;
  audit: AuditService;
  validate: (req: Request) => boolean;
};

export function createShopifyWebhookHandlers(deps: Deps) {
  async function handleWebhook(
    req: Request,
    res: Response,
    cfg: {
      eventType: "shopify.app_uninstalled" | "shopify.products_update" | "shopify.products_delete" | "shopify.orders_create" | "shopify.customers_delete";
      topicFallback: string;
      onProcessed?: (shopId: string) => Promise<void>;
    }
  ) {
    const verified = deps.validate(req);
    if (!verified) {
      return res.status(401).send("Invalid webhook signature");
    }

    const webhookId = req.header("x-shopify-webhook-id");
    const topic = req.header("x-shopify-topic") ?? cfg.topicFallback;
    const shopDomain = req.header("x-shopify-shop-domain");

    if (!webhookId) {
      return res.status(400).send("Missing webhook id");
    }
    if (!shopDomain) {
      return res.status(400).send("Missing shop domain");
    }

    const shop = await deps.resolveShop(shopDomain);
    if (!shop) {
      return res.status(204).send();
    }

    const isNew = await deps.dedupeWebhook(shop.id, webhookId);
    if (!isNew) {
      return res.status(200).send("duplicate");
    }

    try {
      await deps.publishEvent({
        type: cfg.eventType,
        shopId: shop.id,
        webhookId,
        topic,
        payload: req.body
      });

      if (cfg.onProcessed) {
        await cfg.onProcessed(shop.id);
      }

      await deps.audit.log({
        shopId: shop.id,
        action: "WEBHOOK_ACCEPTED",
        actorType: "SYSTEM",
        payload: {
          webhookId,
          topic,
          eventType: cfg.eventType
        }
      });

      return res.status(200).send("ok");
    } catch (error) {
      await deps.audit.log({
        shopId: shop.id,
        action: "WEBHOOK_PROCESSING_FAILED",
        actorType: "SYSTEM",
        payload: {
          webhookId,
          topic,
          eventType: cfg.eventType,
          error: error instanceof Error ? error.message : "Unknown"
        }
      });

      return res.status(500).send("Webhook processing failed");
    }
  }

  return {
    handleProductUpdate: (req: Request, res: Response) =>
      handleWebhook(req, res, {
        eventType: "shopify.products_update",
        topicFallback: "products/update"
      }),
    handleProductDelete: (req: Request, res: Response) =>
      handleWebhook(req, res, {
        eventType: "shopify.products_delete",
        topicFallback: "products/delete"
      }),
    handleOrderCreate: (req: Request, res: Response) =>
      handleWebhook(req, res, {
        eventType: "shopify.orders_create",
        topicFallback: "orders/create"
      }),
    handleCustomerDelete: (req: Request, res: Response) =>
      handleWebhook(req, res, {
        eventType: "shopify.customers_delete",
        topicFallback: "customers/delete"
      }),
    handleAppUninstalled: (req: Request, res: Response) =>
      handleWebhook(req, res, {
        eventType: "shopify.app_uninstalled",
        topicFallback: "app/uninstalled",
        onProcessed: deps.onUninstall
      })
  };
}

const audit = new AuditService(prisma);

const handlers = createShopifyWebhookHandlers({
  resolveShop: async (shopDomain: string) => {
    const shop = await prisma.shop.findUnique({ where: { shopDomain } });
    return shop ? { id: shop.id, shopDomain: shop.shopDomain } : null;
  },
  dedupeWebhook: async (shopId: string, webhookId: string) => {
    const dedupeKey = `webhook:dedupe:${shopId}:${webhookId}`;
    const result = await redis.set(dedupeKey, "1", "NX", "EX", 60 * 60 * 24 * 7);
    return result === "OK";
  },
  publishEvent: async (input) => {
    await internalEventBus.publish({
      type: input.type,
      shopId: input.shopId,
      source: "webhook",
      idempotencyKey: `webhook:${input.webhookId}`,
      payload: {
        topic: input.topic,
        payload: input.payload
      }
    });
  },
  onUninstall: async (shopId: string) => {
    await prisma.shop.update({
      where: { id: shopId },
      data: { accessToken: "", uninstalledAt: new Date() }
    });
  },
  audit,
  validate: validateShopifyWebhookSignature
});

export const {
  handleProductUpdate,
  handleProductDelete,
  handleOrderCreate,
  handleCustomerDelete,
  handleAppUninstalled
} = handlers;
