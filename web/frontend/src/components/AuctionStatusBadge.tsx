import { Badge } from "@shopify/polaris";

export function AuctionStatusBadge({ status }: { status: "draft" | "scheduled" | "live" | "closed" | "settled" }) {
  const tone =
    status === "live" ? "success" : status === "scheduled" ? "attention" : status === "closed" ? "critical" : "info";

  return (
    <Badge tone={tone as never}>
      {status.toUpperCase()}
    </Badge>
  );
}
