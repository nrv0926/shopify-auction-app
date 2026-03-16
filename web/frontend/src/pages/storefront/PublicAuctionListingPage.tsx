import { Card, Page, Text } from "@shopify/polaris";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchPublicAuctions, PublicLotSummary } from "../../lib/storefront-api";

export default function PublicAuctionListingPage() {
  const [lots, setLots] = useState<PublicLotSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const shopDomain = window.location.hostname.includes("myshopify") ? window.location.hostname : "dev-collectibles.myshopify.com";
    void fetchPublicAuctions(shopDomain)
      .then((res) => setLots(res.items))
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <Page title="Live Auctions" subtitle="Sports cards and collectibles lots now accepting bids.">
      {error ? (
        <Card>
          <Text as="p" variant="bodyMd">Live updates unavailable. Showing fallback content when possible.</Text>
        </Card>
      ) : null}

      {lots.map((lot) => (
        <Card key={lot.id}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <Text as="h3" variant="headingMd">Lot #{lot.lotNumber} — {lot.title}</Text>
              <Text as="p" variant="bodyMd">Current bid: {lot.currentBid ? `$${lot.currentBid}` : "No bids"}</Text>
              <Text as="p" variant="bodyMd">Reserve: {lot.reserveMet ? "Met" : "Not met"}</Text>
            </div>
            <Link to={`/lots/${lot.slug}`}>View lot</Link>
          </div>
        </Card>
      ))}
    </Page>
  );
}
