import { Card, DataTable, Page, Select, Text } from "@shopify/polaris";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { adminGraphql } from "../lib/admin-api";
import { ADMIN_AUCTIONS_QUERY } from "../graphql/admin";
import { AuctionStatusBadge } from "../components/AuctionStatusBadge";

type DashboardAuction = {
  id: string;
  title: string;
  status: "draft" | "scheduled" | "live" | "closed" | "settled";
  startsAt: string;
  endsAt: string;
  lotCount: number;
  liveLotCount: number;
  settledLotCount: number;
};

export default function AuctionDashboardPage() {
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [items, setItems] = useState<DashboardAuction[]>([]);

  useEffect(() => {
    void adminGraphql<{ auctions: DashboardAuction[] }>(ADMIN_AUCTIONS_QUERY, {
      status: statusFilter === "all" ? null : statusFilter,
      take: 50,
      skip: 0
    })
      .then((res) => setItems(res.auctions ?? []))
      .catch(() => setItems([]));
  }, [statusFilter]);

  const rows = useMemo(
    () =>
      items.map((a) => [
        <Link key={`${a.id}-link`} to={`/auctions/${a.id}`}>
          {a.title}
        </Link>,
        <AuctionStatusBadge key={`${a.id}-status`} status={a.status} />,
        new Date(a.startsAt).toLocaleString(),
        new Date(a.endsAt).toLocaleString(),
        a.lotCount,
        a.liveLotCount,
        a.settledLotCount
      ]),
    [items]
  );

  return (
    <Page
      title="Auction Dashboard"
      subtitle="Track all auction statuses across draft, scheduled, live, closed, and settled."
      primaryAction={{ content: "Create Auction", url: "/auctions/new" }}
    >
      <Card>
        <div style={{ marginBottom: 12, maxWidth: 260 }}>
          <Select
            label="Status"
            options={[
              { label: "All", value: "all" },
              { label: "Draft", value: "draft" },
              { label: "Scheduled", value: "scheduled" },
              { label: "Live", value: "live" },
              { label: "Closed", value: "closed" },
              { label: "Settled", value: "settled" }
            ]}
            onChange={setStatusFilter}
            value={statusFilter}
          />
        </div>

        {items.length ? (
          <DataTable
            columnContentTypes={["text", "text", "text", "text", "numeric", "numeric", "numeric"]}
            headings={["Auction", "Status", "Start", "End", "Lots", "Live Lots", "Settled Lots"]}
            rows={rows}
          />
        ) : (
          <Text as="p" variant="bodyMd">
            No auctions found for this filter.
          </Text>
        )}
      </Card>
    </Page>
  );
}
