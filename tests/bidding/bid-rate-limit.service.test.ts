import { describe, expect, it } from "vitest";
import { BidRateLimitError, BidRateLimitService } from "../../src/bidding/bid-rate-limit.service.js";

class InMemoryRedis {
  private values = new Map<string, number>();
  private ttl = new Map<string, number>();

  multi() {
    const ops: Array<() => unknown> = [];
    return {
      incr: (key: string) => {
        ops.push(() => {
          const next = (this.values.get(key) ?? 0) + 1;
          this.values.set(key, next);
          return next;
        });
      },
      pttl: (key: string) => {
        ops.push(() => this.ttl.get(key) ?? -1);
      },
      exec: async () => ops.map((op) => [null, op()])
    };
  }

  async pexpire(key: string, ms: number) {
    this.ttl.set(key, ms);
    return 1;
  }
}

describe("BidRateLimitService", () => {
  it("allows requests within limits", async () => {
    const service = new BidRateLimitService(new InMemoryRedis() as never);

    await expect(
      service.assertWithinLimits({
        shopId: "shop-1",
        lotId: "lot-1",
        customerId: "cust-1",
        ip: "127.0.0.1",
        ipLimit: 2,
        customerLimit: 2,
        lotLimit: 5,
        windowMs: 1000
      })
    ).resolves.toBeUndefined();
  });

  it("throws when exceeding a bucket", async () => {
    const redis = new InMemoryRedis();
    const service = new BidRateLimitService(redis as never);

    await service.assertWithinLimits({
      shopId: "shop-1",
      lotId: "lot-1",
      customerId: "cust-1",
      ip: "127.0.0.1",
      ipLimit: 1,
      customerLimit: 10,
      lotLimit: 10,
      windowMs: 1000
    });

    await expect(
      service.assertWithinLimits({
        shopId: "shop-1",
        lotId: "lot-1",
        customerId: "cust-2",
        ip: "127.0.0.1",
        ipLimit: 1,
        customerLimit: 10,
        lotLimit: 10,
        windowMs: 1000
      })
    ).rejects.toBeInstanceOf(BidRateLimitError);
  });


  it("throws when redis operations fail", async () => {
    const badRedis = {
      multi() {
        throw new Error("redis down");
      }
    };

    const service = new BidRateLimitService(badRedis as never);

    await expect(
      service.assertWithinLimits({
        shopId: "shop-1",
        lotId: "lot-1",
        customerId: "cust-1",
        ip: "127.0.0.1",
        ipLimit: 1,
        customerLimit: 1,
        lotLimit: 1,
        windowMs: 1000
      })
    ).rejects.toBeInstanceOf(Error);
  });
});
