import { Banner, Card, FormLayout, Page, Select, TextField } from "@shopify/polaris";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ADD_AUCTION_LOT_MUTATION, ADMIN_CONSIGNORS_QUERY, ADMIN_PRODUCTS_QUERY } from "../graphql/admin";
import { adminGraphql } from "../lib/admin-api";
import { addLotSchema } from "../lib/validation";

type ProductNode = {
  id: string;
  title: string;
  featuredImage?: { url: string };
  variants: { edges: Array<{ node: { id: string; title: string; price: string } }> };
};

export default function AddLotPage() {
  const { auctionId = "" } = useParams();
  const navigate = useNavigate();
  const [products, setProducts] = useState<ProductNode[]>([]);
  const [consignors, setConsignors] = useState<Array<{ id: string; displayName: string }>>([]);
  const [error, setError] = useState<string | null>(null);

  const [productId, setProductId] = useState("");
  const [variantId, setVariantId] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [reserve, setReserve] = useState("0");
  const [buyNowPrice, setBuyNowPrice] = useState("");
  const [incrementRuleId, setIncrementRuleId] = useState("default");
  const [antiSnipeWindowSeconds, setAntiSnipeWindowSeconds] = useState("120");
  const [antiSnipeExtensionSeconds, setAntiSnipeExtensionSeconds] = useState("120");
  const [consignorId, setConsignorId] = useState("");
  const [featuredImageOverride, setFeaturedImageOverride] = useState("");
  const [marketingTitle, setMarketingTitle] = useState("");

  useEffect(() => {
    void adminGraphql<{ products: { edges: Array<{ node: ProductNode }> } }>(ADMIN_PRODUCTS_QUERY, { first: 30, query: "" })
      .then((res) => setProducts(res.products.edges.map((e) => e.node)))
      .catch(() => setProducts([]));

    void adminGraphql<{ consignors: Array<{ id: string; displayName: string }> }>(ADMIN_CONSIGNORS_QUERY, { first: 30 })
      .then((res) => setConsignors(res.consignors ?? []))
      .catch(() => setConsignors([]));
  }, []);

  const selectedProduct = useMemo(() => products.find((p) => p.id === productId), [products, productId]);

  const onSave = async () => {
    const parsed = addLotSchema.safeParse({
      auctionId,
      productId,
      variantId,
      startsAt,
      endsAt,
      reserve,
      buyNowPrice: buyNowPrice || undefined,
      incrementRuleId,
      antiSnipeWindowSeconds,
      antiSnipeExtensionSeconds,
      consignorId: consignorId || undefined,
      marketingTitle,
      featuredImageOverride: featuredImageOverride || undefined
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Invalid lot payload");
      return;
    }

    setError(null);
    const data = await adminGraphql<{
      addAuctionLot: { lot?: { id: string }; userErrors?: Array<{ message: string }> };
    }>(ADD_AUCTION_LOT_MUTATION, { input: parsed.data });

    const userError = data.addAuctionLot.userErrors?.[0];
    if (userError) {
      setError(userError.message);
      return;
    }

    if (data.addAuctionLot.lot?.id) {
      navigate(`/admin/lots/${data.addAuctionLot.lot.id}`);
    }
  };

  return (
    <Page
      title="Add Lot"
      subtitle="Attach an existing Shopify product variant and configure auction behavior."
      primaryAction={{ content: "Add Lot", onAction: onSave }}
    >
      {error ? (
        <Banner tone="critical" title="Could not add lot">
          {error}
        </Banner>
      ) : null}

      <Card>
        <FormLayout>
          <Select
            label="Product"
            options={[{ label: "Select product", value: "" }, ...products.map((p) => ({ label: p.title, value: p.id }))]}
            value={productId}
            onChange={setProductId}
          />
          <Select
            label="Variant"
            options={[
              { label: "Select variant", value: "" },
              ...(selectedProduct?.variants.edges.map((v) => ({ label: `${v.node.title} (${v.node.price})`, value: v.node.id })) ?? [])
            ]}
            value={variantId}
            onChange={setVariantId}
          />

          <TextField label="Marketing title" value={marketingTitle} onChange={setMarketingTitle} autoComplete="off" />
          <TextField
            label="Featured image override URL"
            value={featuredImageOverride}
            onChange={setFeaturedImageOverride}
            autoComplete="off"
          />

          <TextField label="Lot start" type="datetime-local" value={startsAt} onChange={setStartsAt} autoComplete="off" />
          <TextField label="Lot end" type="datetime-local" value={endsAt} onChange={setEndsAt} autoComplete="off" />

          <TextField label="Reserve" value={reserve} onChange={setReserve} type="number" autoComplete="off" />
          <TextField label="Buy now price (optional)" value={buyNowPrice} onChange={setBuyNowPrice} type="number" autoComplete="off" />

          <Select
            label="Increment rule"
            options={[{ label: "Default fixed increment", value: "default" }, { label: "Tiered rule (future)", value: "tiered" }]}
            value={incrementRuleId}
            onChange={setIncrementRuleId}
          />

          <TextField
            label="Anti-sniping window (seconds)"
            value={antiSnipeWindowSeconds}
            onChange={setAntiSnipeWindowSeconds}
            type="number"
            autoComplete="off"
          />
          <TextField
            label="Anti-sniping extension (seconds)"
            value={antiSnipeExtensionSeconds}
            onChange={setAntiSnipeExtensionSeconds}
            type="number"
            autoComplete="off"
          />

          <Select
            label="Consignor"
            options={[{ label: "No consignor", value: "" }, ...consignors.map((c) => ({ label: c.displayName, value: c.id }))]}
            value={consignorId}
            onChange={setConsignorId}
          />
        </FormLayout>
      </Card>
    </Page>
  );
}
