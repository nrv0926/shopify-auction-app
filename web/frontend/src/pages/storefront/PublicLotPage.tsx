import { Badge, Banner, Button, Card, FormLayout, Page, Text, TextField } from "@shopify/polaris";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { fetchPublicLot, submitPublicBid } from "../../lib/storefront-api";

function useCountdown(targetIso: string) {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const ms = Math.max(new Date(targetIso).getTime() - now, 0);
  const hours = Math.floor(ms / 1000 / 3600);
  const minutes = Math.floor((ms / 1000 % 3600) / 60);
  const seconds = Math.floor(ms / 1000 % 60);
  return `${hours}h ${minutes}m ${seconds}s`;
}

export default function PublicLotPage() {
  const { lotSlug = "" } = useParams();
  const [lot, setLot] = useState<Awaited<ReturnType<typeof fetchPublicLot>> | null>(null);
  const [bidAmount, setBidAmount] = useState("");
  const [maxBidAmount, setMaxBidAmount] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [watchState, setWatchState] = useState<"WATCHING" | "WINNING" | "OUTBID">("WATCHING");

  const shopDomain = window.location.hostname.includes("myshopify") ? window.location.hostname : "dev-collectibles.myshopify.com";
  const viewerCustomerId = new URLSearchParams(window.location.search).get("logged_in_customer_id") ?? "dev-customer";

  const load = async () => {
    try {
      const data = await fetchPublicLot(shopDomain, lotSlug);
      setLot(data);

      if (data.status === "LIVE" || data.status === "EXTENDED") {
        setWatchState((s) => s);
      }
    } catch {
      setMessage("Live bid updates temporarily unavailable. Please refresh.");
    }
  };

  useEffect(() => {
    void load();
    const poll = setInterval(() => {
      void load();
    }, 8000);
    return () => clearInterval(poll);
  }, [lotSlug]);

  const countdown = useCountdown(lot?.finalCloseTime ?? new Date().toISOString());

  const canBid = useMemo(() => lot && (lot.status === "LIVE" || lot.status === "EXTENDED"), [lot]);

  const onBid = async () => {
    if (!lot) return;
    try {
      const result = await submitPublicBid({
        lotId: lot.id,
        devShopDomain: shopDomain,
        devCustomerId: viewerCustomerId,
        bidAmount: Number(bidAmount),
        maxBidAmount: maxBidAmount ? Number(maxBidAmount) : undefined
      });

      setMessage(`Bid accepted at visible price $${result.visibleCurrentBid}`);
      if (result.winningCustomerId === viewerCustomerId) {
        setWatchState("WINNING");
      } else {
        setWatchState("OUTBID");
      }
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Bid failed");
    }
  };

  if (!lot) {
    return (
      <Page title="Auction lot">
        <Card>
          <Text as="p" variant="bodyMd">Loading lot...</Text>
        </Card>
      </Page>
    );
  }

  return (
    <Page title={`Lot #${lot.lotNumber}: ${lot.title}`} subtitle={`SEO URL: /lots/${lot.slug}`}>
      {message ? (
        <Banner tone="info" title="Status update">{message}</Banner>
      ) : null}

      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <Text as="p" variant="bodyMd">Current bid: {lot.currentBid ? `$${lot.currentBid}` : "No bids yet"}</Text>
            <Text as="p" variant="bodyMd">Countdown: {countdown}</Text>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Badge>{lot.status}</Badge>
            <Badge tone={lot.reserveMet ? "success" as never : "attention" as never}>{lot.reserveMet ? "Reserve met" : "Reserve not met"}</Badge>
            <Badge>{watchState}</Badge>
          </div>
        </div>
      </Card>

      <Card>
        <FormLayout>
          <TextField label="Your bid" type="number" value={bidAmount} onChange={setBidAmount} autoComplete="off" />
          <TextField label="Max bid (optional)" type="number" value={maxBidAmount} onChange={setMaxBidAmount} autoComplete="off" />
          <Button variant="primary" onClick={() => void onBid()} disabled={!canBid}>Place bid</Button>
          {lot.buyNowEnabled && lot.buyNowPrice ? <Button>Buy now for ${lot.buyNowPrice}</Button> : null}
        </FormLayout>
      </Card>

      <Card>
        <Text as="h3" variant="headingMd">Bid history summary</Text>
        {lot.bidHistorySummary.slice(0, 10).map((bid) => (
          <Text as="p" variant="bodyMd" key={bid.id}>
            ${bid.amount} • {new Date(bid.placedAt).toLocaleString()} {bid.isAutoBid ? "(auto)" : ""}
          </Text>
        ))}
      </Card>
    </Page>
  );
}
