import { Queue, Worker } from "bullmq";
import { redis } from "../redis/client.js";
import { prisma } from "../db/prisma.js";
import { AuditService } from "../audit/audit.service.js";
import { PrismaLotCloseRepository } from "./lot-close.repository.js";
import { LotCloseService } from "./lot-close.service.js";
import type { CloseLotJobData } from "./lot-close.types.js";

const lotCloseQueueName = "lot-close";
const lotCloseSweepQueueName = "lot-close-sweep";
const checkoutHandoffQueueName = "lot-checkout-handoff";

export const lotCloseQueue = new Queue<CloseLotJobData>(lotCloseQueueName, { connection: redis });
export const lotCloseSweepQueue = new Queue<{ triggerAtIso: string }>(lotCloseSweepQueueName, { connection: redis });
export const checkoutHandoffQueue = new Queue<{ settlementId: string; lotId: string; shopId: string }>(checkoutHandoffQueueName, {
  connection: redis
});

const lotCloseService = new LotCloseService(new PrismaLotCloseRepository(prisma), new AuditService(prisma));

export async function scheduleLotClose(input: { shopId: string; lotId: string; closeAt: Date; reason?: CloseLotJobData["reason"] }) {
  await lotCloseQueue.add(
    `close:${input.lotId}`,
    {
      shopId: input.shopId,
      lotId: input.lotId,
      expectedCloseTimeIso: input.closeAt.toISOString(),
      reason: input.reason ?? "scheduled"
    },
    {
      jobId: `close:${input.lotId}:${input.closeAt.toISOString()}`,
      delay: Math.max(input.closeAt.getTime() - Date.now(), 0),
      attempts: 25,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: true
    }
  );
}

export async function scheduleCloseSweep(triggerAt: Date) {
  await lotCloseSweepQueue.add(
    "sweep",
    { triggerAtIso: triggerAt.toISOString() },
    {
      repeat: { every: 5_000 },
      removeOnComplete: true,
      attempts: 10,
      backoff: { type: "exponential", delay: 1000 }
    }
  );
}

export const lotCloseWorker = new Worker<CloseLotJobData>(
  lotCloseQueueName,
  async (job) => {
    const result = await lotCloseService.closeLotIfDue({
      shopId: job.data.shopId,
      lotId: job.data.lotId,
      expectedCloseTime: new Date(job.data.expectedCloseTimeIso)
    });

    if (result.outcome === "RESCHEDULED") {
      await scheduleLotClose({
        shopId: job.data.shopId,
        lotId: job.data.lotId,
        closeAt: new Date(result.nextCloseTimeIso),
        reason: "retry"
      });
      return result;
    }

    if (result.outcome === "CLOSED" && result.shouldCreateCheckout && result.checkoutPayload) {
      await checkoutHandoffQueue.add(
        `handoff:${result.lotId}`,
        {
          settlementId: result.settlementId,
          lotId: result.lotId,
          shopId: result.shopId
        },
        {
          jobId: `handoff:${result.lotId}:${result.settlementId}`,
          attempts: 20,
          backoff: { type: "exponential", delay: 3_000 },
          removeOnComplete: true
        }
      );
    }

    return result;
  },
  {
    connection: redis,
    concurrency: 50,
    lockDuration: 120000
  }
);

export const lotCloseSweepWorker = new Worker<{ triggerAtIso: string }>(
  lotCloseSweepQueueName,
  async () => {
    const repository = new PrismaLotCloseRepository(prisma);
    const dueLots = await repository.listLotsNeedingCloseScan({
      cursorTime: new Date(),
      limit: 500
    });

    await Promise.all(
      dueLots.map((lot) =>
        scheduleLotClose({
          shopId: lot.shopId,
          lotId: lot.lotId,
          closeAt: lot.finalCloseTime,
          reason: "sweeper"
        })
      )
    );

    return { scanned: dueLots.length };
  },
  {
    connection: redis,
    concurrency: 2
  }
);

export const checkoutHandoffWorker = new Worker<{ settlementId: string; lotId: string; shopId: string }>(
  checkoutHandoffQueueName,
  async (job) => {
    // Network/API-dependent handoff should be retryable and isolated from close transaction.
    // In v1 this worker prepares payload and marks settlement checkout-created.
    await prisma.settlement.updateMany({
      where: {
        id: job.data.settlementId,
        lotId: job.data.lotId,
        shopId: job.data.shopId,
        status: "PENDING"
      },
      data: {
        status: "CHECKOUT_CREATED",
        checkoutUrl: `https://checkout.local/lot/${job.data.lotId}`
      }
    });
  },
  {
    connection: redis,
    concurrency: 20
  }
);
