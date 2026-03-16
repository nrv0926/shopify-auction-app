import { config } from "dotenv";
import { z } from "zod";

config();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),
  SHOPIFY_API_KEY: z.string().min(1),
  SHOPIFY_API_SECRET: z.string().min(1),
  SHOPIFY_APP_URL: z.string().url(),
  SHOPIFY_SCOPES: z.string().min(1),
  SHOPIFY_WEBHOOK_SECRET: z.string().min(1),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  APP_PROXY_PATH: z.string().default("/apps/auction"),
  AUCTION_EXTENSION_SECONDS: z.coerce.number().int().positive().default(120),
  DEFAULT_BID_INCREMENT: z.coerce.number().positive().default(1),
  BID_LOCK_TTL_MS: z.coerce.number().int().positive().default(3000),
  ALLOW_DEV_AUTH_BYPASS: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  BID_IDEMPOTENCY_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 30),
  BID_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  BID_RATE_LIMIT_IP_MAX: z.coerce.number().int().positive().default(30),
  BID_RATE_LIMIT_CUSTOMER_MAX: z.coerce.number().int().positive().default(20),
  BID_RATE_LIMIT_LOT_MAX: z.coerce.number().int().positive().default(300),
  AUTH_CLOCK_SKEW_SECONDS: z.coerce.number().int().nonnegative().default(60),
  APP_PROXY_MAX_AGE_SECONDS: z.coerce.number().int().positive().default(300)
});

export const env = envSchema.parse(process.env);
