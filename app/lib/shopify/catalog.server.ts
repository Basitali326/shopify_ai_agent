// Product sync from Shopify into Postgres (full sync on install + webhooks).
import db from "../../db.server";
import { unauthenticated } from "../../shopify.server";

type AdminGraphql = (
  query: string,
  options?: { variables?: Record<string, unknown> },
) => Promise<Response>;

const PRODUCT_FIELDS = `#graphql
  fragment QiyafaProduct on Product {
    id handle title description productType vendor tags status
    featuredMedia { preview { image { url } } }
    options { name values }
    variants(first: 100) {
      nodes { id title price sku selectedOptions { name value } }
    }
  }`;

type GqlProduct = {
  id: string;
  handle: string;
  title: string;
  description: string;
  productType: string;
  vendor: string;
  tags: string[];
  status: string;
  featuredMedia?: { preview?: { image?: { url: string } | null } | null } | null;
  options: { name: string; values: string[] }[];
  variants: {
    nodes: {
      id: string;
      title: string;
      price: string;
      sku: string | null;
      selectedOptions: { name: string; value: string }[];
    }[];
  };
};

async function upsertProduct(shop: string, p: GqlProduct) {
  const data = {
    shop,
    handle: p.handle,
    title: p.title,
    description: p.description ?? "",
    productType: p.productType ?? "",
    vendor: p.vendor ?? "",
    tags: p.tags ?? [],
    status: p.status,
    imageUrl: p.featuredMedia?.preview?.image?.url ?? null,
    options: p.options,
    variants: p.variants.nodes,
  };
  await db.product.upsert({
    where: { id: p.id },
    create: { id: p.id, ...data },
    update: data,
  });
}

export async function syncAllProducts(shop: string, graphql: AdminGraphql) {
  let cursor: string | null = null;
  let count = 0;
  do {
    const res = await graphql(
      `#graphql
      ${PRODUCT_FIELDS}
      query QiyafaSyncProducts($cursor: String) {
        products(first: 50, after: $cursor) {
          nodes { ...QiyafaProduct }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      { variables: { cursor } },
    );
    const json = (await res.json()) as {
      data: {
        products: {
          nodes: GqlProduct[];
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
        };
      };
    };
    for (const p of json.data.products.nodes) {
      await upsertProduct(shop, p);
      count++;
    }
    cursor = json.data.products.pageInfo.hasNextPage
      ? json.data.products.pageInfo.endCursor
      : null;
  } while (cursor);
  return count;
}

/** Re-fetch one product (used by products/create and products/update webhooks). */
export async function syncProduct(shop: string, productGid: string) {
  const { admin } = await unauthenticated.admin(shop);
  const res = await admin.graphql(
    `#graphql
    ${PRODUCT_FIELDS}
    query QiyafaOneProduct($id: ID!) { product(id: $id) { ...QiyafaProduct } }`,
    { variables: { id: productGid } },
  );
  const json = (await res.json()) as { data: { product: GqlProduct | null } };
  if (json.data.product) await upsertProduct(shop, json.data.product);
}

export async function deleteProduct(shop: string, productGid: string) {
  await db.product.deleteMany({ where: { shop, id: productGid } });
}

/** Find a product by GID, numeric id or handle (the widget may send any). */
export async function findProduct(shop: string, ref: string | null | undefined) {
  if (!ref) return null;
  const gid = /^\d+$/.test(ref) ? `gid://shopify/Product/${ref}` : ref;
  return db.product.findFirst({
    where: { shop, OR: [{ id: gid }, { handle: ref }] },
  });
}
