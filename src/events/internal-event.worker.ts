import { Worker } from "bullmq";
import { internalEventQueue } from "./internal-event.bus.js";
import { redis } from "../redis/client.js";
import { prisma } from "../db/prisma.js";
import { ConsoleEmailNotificationProvider } from "../notifications/email.stub.js";
import type { InternalEventEnvelope } from "./internal-event.types.js";

const emailProvider = new ConsoleEmailNotificationProvider();

function buildEmail(event: InternalEventEnvelope) {
  switch (event.type) {
    case "bidder_outbid":
      return {
        to: String(event.payload.bidderEmail ?? ""),
        subject: "You were outbid",
        template: "bidder_outbid",
        variables: event.payload
      };
    case "lot_won":
      return {
        to: String(event.payload.bidderEmail ?? ""),
        subject: "You won the lot",
        template: "lot_won",
        variables: event.payload
      };
    case "settlement_created":
      return {
        to: String(event.payload.bidderEmail ?? ""),
        subject: "Checkout is ready",
        template: "settlement_created",
        variables: event.payload
      };
    default:
      return null;
  }
}

export const internalEventWorker = new Worker<InternalEventEnvelope>(
  internalEventQueue.name,
  async (job) => {
    const event = job.data;

    try {
      await prisma.auditLog.create({
        data: {
          shopId: event.shopId,
          action: `INTERNAL_EVENT_${event.type}`,
          actorType: "SYSTEM",
          payload: {
            id: event.id,
            source: event.source,
            payload: event.payload
          }
        }
      });

      const email = buildEmail(event);
      if (email && email.to) {
        await emailProvider.send(email);
      }
    } catch (error) {
      await prisma.auditLog.create({
        data: {
          shopId: event.shopId,
          action: "INTERNAL_EVENT_FAILED",
          actorType: "SYSTEM",
          payload: {
            id: event.id,
            type: event.type,
            error: error instanceof Error ? error.message : "Unknown"
          }
        }
      });
      throw error;
    }
  },
  {
    connection: redis,
    concurrency: 20
  }
);
