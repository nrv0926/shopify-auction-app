import { Badge, Button, ButtonGroup, Card, DescriptionList, Page, Text } from "@shopify/polaris";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { ADMIN_LOT_DETAIL_QUERY, ADMIN_LOT_MANUAL_CONTROL_MUTATION } from "../graphql/admin";
import { adminGraphql } from "../lib/admin-api";

type LotDetail = {
  id: string;
  lotNumber: number;
  title: string;
  marketingTitle?: string;
  status: string;
  startsAt: string;
  scheduledEndAt: string;
  finalCloseTime: string;
  reserveMet: boolean;
  currentHighestBidAmount?: number;
  bidCount: number;
  buyNowEnabled: boolean;
  buyNowPrice?: number;
  extensionCount: number;
  maxExtensions: number;
};

export default function LotDetailPage() {
  const { lotId = "" } = useParams();
  const [lot, setLot] = useState<LotDetail | null>(null);

  const load = async () => {
    const data = await adminGraphql<{ auctionLot: LotDetail }>(ADMIN_LOT_DETAIL_QUERY, { lotId });
    setLot(data.auctionLot);
  };

  useEffect(() => {
    void load().catch(() => setLot(null));
  }, [lotId]);

  const runManualControl = async (action: "PAUSE" | "RESUME" | "FORCE_CLOSE" | "REOPEN") => {
    await adminGraphql(ADMIN_LOT_MANUAL_CONTROL_MUTATION, {
      input: {
        lotId,
        action
      }
    });
    await load();
  };

  if (!lot) {
    return (
      <Page title="Lot detail">
        <Card>
          <Text as="p" variant="bodyMd">
            Loading lot details...
          </Text>
        </Card>
      </Page>
    );
  }

  return (
    <Page
      title={`Lot #${lot.lotNumber}: ${lot.title}`}
      subtitle={lot.marketingTitle ?? "Lot detail and admin controls"}
      secondaryActions={[{ content: "Back to dashboard", url: "/" }]}
    >
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Badge>{lot.status}</Badge>
          <ButtonGroup>
            <Button onClick={() => void runManualControl("PAUSE")}>Pause</Button>
            <Button onClick={() => void runManualControl("RESUME")}>Resume</Button>
            <Button tone="critical" onClick={() => void runManualControl("FORCE_CLOSE")}>Force close</Button>
            <Button onClick={() => void runManualControl("REOPEN")}>Reopen</Button>
          </ButtonGroup>
        </div>
      </Card>

      <Card>
        <DescriptionList
          items={[
            { term: "Current state", description: lot.status },
            { term: "Bid count", description: String(lot.bidCount) },
            { term: "Current price", description: lot.currentHighestBidAmount ? `$${lot.currentHighestBidAmount}` : "No bids" },
            { term: "Reserve met", description: lot.reserveMet ? "Yes" : "No" },
            { term: "Start", description: new Date(lot.startsAt).toLocaleString() },
            { term: "Scheduled close", description: new Date(lot.scheduledEndAt).toLocaleString() },
            { term: "Final close", description: new Date(lot.finalCloseTime).toLocaleString() },
            { term: "Extension", description: `${lot.extensionCount} / ${lot.maxExtensions}` },
            { term: "Buy now", description: lot.buyNowEnabled ? `$${lot.buyNowPrice ?? "-"}` : "Disabled" }
          ]}
        />
      </Card>
    </Page>
  );
}
