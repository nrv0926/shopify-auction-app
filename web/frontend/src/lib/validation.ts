import { z } from "zod";

export const createAuctionSchema = z
  .object({
    title: z.string().min(3, "Title is required"),
    startsAt: z.string().min(1, "Start time is required"),
    endsAt: z.string().min(1, "End time is required")
  })
  .refine((x) => new Date(x.endsAt).getTime() > new Date(x.startsAt).getTime(), {
    path: ["endsAt"],
    message: "End time must be after start time"
  });

export const addLotSchema = z
  .object({
    auctionId: z.string().min(1),
    productId: z.string().min(1),
    variantId: z.string().min(1),
    startsAt: z.string().min(1),
    endsAt: z.string().min(1),
    reserve: z.coerce.number().nonnegative(),
    buyNowPrice: z.coerce.number().nonnegative().optional(),
    incrementRuleId: z.string().min(1),
    antiSnipeWindowSeconds: z.coerce.number().int().positive(),
    antiSnipeExtensionSeconds: z.coerce.number().int().positive(),
    consignorId: z.string().optional(),
    marketingTitle: z.string().min(1),
    featuredImageOverride: z.string().url().optional()
  })
  .refine((x) => new Date(x.endsAt).getTime() > new Date(x.startsAt).getTime(), {
    path: ["endsAt"],
    message: "Lot end time must be after start time"
  })
  .refine((x) => !x.buyNowPrice || x.buyNowPrice > x.reserve, {
    path: ["buyNowPrice"],
    message: "Buy now must be above reserve"
  });
