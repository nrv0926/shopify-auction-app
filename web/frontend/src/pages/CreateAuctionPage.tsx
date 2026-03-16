import { Banner, Card, FormLayout, Page, TextField } from "@shopify/polaris";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { adminGraphql } from "../lib/admin-api";
import { CREATE_AUCTION_MUTATION } from "../graphql/admin";
import { createAuctionSchema } from "../lib/validation";

export default function CreateAuctionPage() {
  const [title, setTitle] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const onSave = async () => {
    const parsed = createAuctionSchema.safeParse({ title, startsAt, endsAt });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Invalid auction data");
      return;
    }

    setError(null);
    const data = await adminGraphql<{
      createAuction: { auction?: { id: string }; userErrors?: Array<{ message: string }> };
    }>(CREATE_AUCTION_MUTATION, {
      input: {
        title,
        startsAt,
        endsAt
      }
    });

    const userError = data.createAuction.userErrors?.[0];
    if (userError) {
      setError(userError.message);
      return;
    }

    const auctionId = data.createAuction.auction?.id;
    if (auctionId) {
      navigate(`/auctions/${auctionId}/lots/new`);
    }
  };

  return (
    <Page
      title="Create Auction"
      subtitle="Define the auction window before adding lots."
      primaryAction={{ content: "Save Auction", onAction: onSave }}
    >
      {error ? (
        <Banner tone="critical" title="Could not create auction">
          {error}
        </Banner>
      ) : null}

      <Card>
        <FormLayout>
          <TextField label="Auction title" value={title} onChange={setTitle} autoComplete="off" />
          <TextField
            label="Start time"
            type="datetime-local"
            value={startsAt}
            onChange={setStartsAt}
            autoComplete="off"
          />
          <TextField label="End time" type="datetime-local" value={endsAt} onChange={setEndsAt} autoComplete="off" />
        </FormLayout>
      </Card>
    </Page>
  );
}
