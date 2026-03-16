export type PublicLotSummary = {
  id: string;
  slug: string;
  lotNumber: number;
  title: string;
  status: "SCHEDULED" | "LIVE" | "EXTENDED" | "ENDED" | "SOLD" | "UNSOLD";
  finalCloseTime: string;
  currentBid: number | null;
  reserveMet: boolean;
  buyNowEnabled: boolean;
  buyNowPrice: number | null;
  productId: string;
  variantId: string;
};

export type PublicLotDetail = {
  id: string;
  slug: string;
  lotNumber: number;
  title: string;
  status: "SCHEDULED" | "LIVE" | "EXTENDED" | "ENDED" | "SOLD" | "UNSOLD";
  startsAt: string;
  scheduledEndAt: string;
  finalCloseTime: string;
  currentBid: number | null;
  reserveMet: boolean;
  buyNowEnabled: boolean;
  buyNowPrice: number | null;
  productId: string;
  variantId: string;
  bidCount: number;
  bidHistorySummary: Array<{ id: string; amount: number; placedAt: string; isAutoBid: boolean; status: string }>;
};

const APP_PROXY_PATH = "/apps/auction";

function createIdempotencyKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function fetchPublicAuctions(shopDomain: string) {
  const r = await fetch(`/api/public/auctions?shopDomain=${encodeURIComponent(shopDomain)}&limit=24`);
  if (!r.ok) throw new Error("Failed to fetch public auctions");
  return (await r.json()) as { items: PublicLotSummary[]; nextCursor: string | null };
}

export async function fetchPublicLot(shopDomain: string, lotIdOrSlug: string) {
  const r = await fetch(`/api/public/lots/${encodeURIComponent(lotIdOrSlug)}?shopDomain=${encodeURIComponent(shopDomain)}`);
  if (!r.ok) throw new Error("Failed to fetch lot");
  return (await r.json()) as PublicLotDetail;
}

export async function submitPublicBid(input: {
  lotId: string;
  bidderEmail?: string;
  bidAmount: number;
  maxBidAmount?: number;
  devShopDomain?: string;
  devCustomerId?: string;
}) {
  const search = window.location.search || "";
  const isSignedProxy = search.includes("signature=") && search.includes("shop=");
  const endpoint = isSignedProxy
    ? `${APP_PROXY_PATH}/public/lots/${encodeURIComponent(input.lotId)}/bids${search}`
    : `/api/public/lots/${encodeURIComponent(input.lotId)}/bids`;

  const headers: Record<string, string> = {
    "content-type": "application/json",
    "idempotency-key": createIdempotencyKey()
  };

  if (!isSignedProxy && input.devShopDomain && input.devCustomerId) {
    headers["x-dev-shop-domain"] = input.devShopDomain;
    headers["x-dev-customer-id"] = input.devCustomerId;
  }

  const r = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      bidderEmail: input.bidderEmail,
      bidAmount: input.bidAmount,
      maxBidAmount: input.maxBidAmount
    })
  });

  const payload = await r.json();
  if (!r.ok) {
    throw new Error(payload.error ?? "Bid failed");
  }
  return payload as {
    visibleCurrentBid: number;
    winningCustomerId: string;
    outbidCustomerId?: string;
    finalCloseTime: string;
  };
}
