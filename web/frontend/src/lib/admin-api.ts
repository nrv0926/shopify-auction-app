export type GraphqlResponse<T> = {
  data?: T;
  errors?: Array<{ message: string }>;
};

async function getAdminAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "content-type": "application/json"
  };

  const token = (window as Window & { __SHOPIFY_SESSION_TOKEN__?: string }).__SHOPIFY_SESSION_TOKEN__;
  if (token) {
    headers.authorization = `Bearer ${token}`;
    return headers;
  }

  if (window.location.hostname.includes("myshopify") === false) {
    headers["x-dev-shop-domain"] = "dev-collectibles.myshopify.com";
    return headers;
  }

  throw new Error("Missing admin session token");
}

export async function adminGraphql<TData>(query: string, variables?: Record<string, unknown>): Promise<TData> {
  const response = await fetch("/api/admin/graphql", {
    method: "POST",
    headers: await getAdminAuthHeaders(),
    body: JSON.stringify({ query, variables })
  });

  const json = (await response.json()) as GraphqlResponse<TData>;
  if (!response.ok || json.errors?.length) {
    const msg = json.errors?.map((x) => x.message).join(", ") ?? "GraphQL request failed";
    throw new Error(msg);
  }

  if (!json.data) {
    throw new Error("Missing GraphQL data");
  }

  return json.data;
}
