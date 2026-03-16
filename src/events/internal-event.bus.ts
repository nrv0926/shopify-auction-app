import { Queue } from "bullmq";
import { redis } from "../redis/client.js";
import type { InternalEventEnvelope, InternalEventType } from "./internal-event.types.js";

const internalEventQueueName = "internal-events";
export const internalEventQueue = new Queue<InternalEventEnvelope>(internalEventQueueName, { connection: redis });

export class InternalEventBus {
  async publish(input: {
    type: InternalEventType;
    shopId: string;
    source: InternalEventEnvelope["source"];
    payload: Record<string, unknown>;
    idempotencyKey?: string;
  }) {
    const event: InternalEventEnvelope = {
      id: input.idempotencyKey ?? `${input.type}:${input.shopId}:${Date.now()}`,
      type: input.type,
      shopId: input.shopId,
      occurredAt: new Date().toISOString(),
      source: input.source,
      payload: input.payload
    };

    await internalEventQueue.add(event.id, event, {
      jobId: event.id,
      removeOnComplete: true,
      attempts: 20,
      backoff: { type: "exponential", delay: 1000 }
    });
  }
}

export const internalEventBus = new InternalEventBus();
