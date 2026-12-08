import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { deleteProduct, syncProduct } from "../lib/shopify/catalog.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  const p = payload as { id: number; admin_graphql_api_id?: string };
  const gid = p.admin_graphql_api_id ?? `gid://shopify/Product/${p.id}`;

  try {
    if (topic === "PRODUCTS_DELETE") await deleteProduct(shop, gid);
    else await syncProduct(shop, gid);
  } catch (e) {
    console.error(`[webhook ${topic}] ${shop}`, e);
    return new Response(null, { status: 500 }); // Shopify will retry
  }
  return new Response();
};
