import type Redis from "ioredis";

export interface LockManager {
  withLock<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T>;
}

export class RedisLockManager implements LockManager {
  constructor(private readonly redis: Redis) {}

  async withLock<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const token = `${Date.now()}-${Math.random()}`;
    const acquired = await this.redis.set(key, token, "PX", ttlMs, "NX");
    if (acquired !== "OK") {
      throw new Error("LOCK_NOT_ACQUIRED");
    }

    try {
      return await fn();
    } finally {
      const script = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;
      await this.redis.eval(script, 1, key, token);
    }
  }
}
