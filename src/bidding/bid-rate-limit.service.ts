import type Redis from "ioredis";

export class BidRateLimitError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super("Too many bid requests. Please retry later.");
  }
}

type Bucket = {
  key: string;
  max: number;
  windowMs: number;
};

export class BidRateLimitService {
  constructor(private readonly redis: Redis) {}

  private async incrementBucket(bucket: Bucket): Promise<{ count: number; ttlMs: number }> {
    const tx = this.redis.multi();
    tx.incr(bucket.key);
    tx.pttl(bucket.key);
    const [incrResult, ttlResult] = await tx.exec();

    const count = Number(incrResult?.[1] ?? 0);
    let ttlMs = Number(ttlResult?.[1] ?? -1);

    if (count === 1 || ttlMs < 0) {
      await this.redis.pexpire(bucket.key, bucket.windowMs);
      ttlMs = bucket.windowMs;
    }

    return { count, ttlMs };
  }

  async assertWithinLimits(input: {
    shopId: string;
    lotId: string;
    customerId: string;
    ip: string;
    ipLimit: number;
    customerLimit: number;
    lotLimit: number;
    windowMs: number;
  }) {
    const buckets: Bucket[] = [
      { key: `rl:bid:ip:${input.shopId}:${input.ip}`, max: input.ipLimit, windowMs: input.windowMs },
      {
        key: `rl:bid:customer:${input.shopId}:${input.customerId}`,
        max: input.customerLimit,
        windowMs: input.windowMs
      },
      { key: `rl:bid:lot:${input.shopId}:${input.lotId}`, max: input.lotLimit, windowMs: input.windowMs }
    ];

    for (const bucket of buckets) {
      const state = await this.incrementBucket(bucket);
      if (state.count > bucket.max) {
        throw new BidRateLimitError(Math.max(1, Math.ceil(state.ttlMs / 1000)));
      }
    }
  }
}
