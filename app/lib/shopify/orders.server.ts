// Draft orders for modification pre-orders, and customers for contact leads.
import { unauthenticated } from "../../shopify.server";

type UserError = { field?: string[] | null; message: string };

export async function createModificationDraftOrder(opts: {
  shop: string;
  variantId: string;
  productTitle: string;
  modifications: { code: string; name: string; priceDelta: number; notes?: string }[];
  notes: string;
  previewUrl?: string | null;
  email?: string | null;
  requestId: string;
}) {
  const { admin } = await unauthenticated.admin(opts.shop);

  const shopRes = await admin.graphql(`#graphql
    query QiyafaShopCurrency { shop { currencyCode } }`);
  const currencyCode = ((await shopRes.json()) as {
    data: { shop: { currencyCode: string } };
  }).data.shop.currencyCode;

  const modSummary = opts.modifications.map((m) => m.name).join(", ");
  const lineItems: Record<string, unknown>[] = [
    {
      variantId: opts.variantId,
      quantity: 1,
      customAttributes: [
        { key: "Modifications", value: modSummary },
        ...(opts.notes ? [{ key: "Fit notes", value: opts.notes.slice(0, 250) }] : []),
        ...(opts.previewUrl ? [{ key: "Preview", value: opts.previewUrl }] : []),
        { key: "Qiyafa request", value: opts.requestId },
      ],
    },
  ];
  // Paid modifications become their own custom line items so the price is visible.
  for (const m of opts.modifications.filter((m) => m.priceDelta > 0)) {
    lineItems.push({
      title: `Modification: ${m.name}`,
      quantity: 1,
      originalUnitPriceWithCurrency: { amount: m.priceDelta.toFixed(2), currencyCode },
      requiresShipping: false,
      taxable: true,
    });
  }

  const res = await admin.graphql(
    `#graphql
    mutation QiyafaDraftOrder($input: DraftOrderInput!) {
      draftOrderCreate(input: $input) {
        draftOrder { id name invoiceUrl }
        userErrors { field message }
      }
    }`,
    {
      variables: {
        input: {
          lineItems,
          note: `Qiyafa adaptive modification pre-order for "${opts.productTitle}".\nModifications: ${modSummary}\n${opts.notes}`,
          tags: ["qiyafa", "modification-preorder"],
          ...(opts.email ? { email: opts.email } : {}),
        },
      },
    },
  );
  const json = (await res.json()) as {
    data: {
      draftOrderCreate: {
        draftOrder: { id: string; name: string; invoiceUrl: string } | null;
        userErrors: UserError[];
      };
    };
  };
  const out = json.data.draftOrderCreate;
  if (out.userErrors.length || !out.draftOrder) {
    throw new Error(out.userErrors.map((e) => e.message).join("; ") || "Draft order failed");
  }
  return out.draftOrder;
}

export async function upsertFitRequestCustomer(opts: {
  shop: string;
  name: string;
  email: string;
  phone?: string | null;
  note: string;
}): Promise<string> {
  const { admin } = await unauthenticated.admin(opts.shop);
  const [firstName, ...rest] = opts.name.trim().split(/\s+/);
  const phone = opts.phone && /^\+[1-9]\d{6,14}$/.test(opts.phone) ? opts.phone : undefined;

  const existing = await admin.graphql(
    `#graphql
    query QiyafaFindCustomer($q: String!) { customers(first: 1, query: $q) { nodes { id } } }`,
    { variables: { q: `email:${JSON.stringify(opts.email)}` } },
  );
  const found = ((await existing.json()) as {
    data: { customers: { nodes: { id: string }[] } };
  }).data.customers.nodes[0];

  if (found) {
    await admin.graphql(
      `#graphql
      mutation QiyafaTagCustomer($id: ID!, $tags: [String!]!) {
        tagsAdd(id: $id, tags: $tags) { userErrors { message } }
      }`,
      { variables: { id: found.id, tags: ["fit-request", "qiyafa-lead"] } },
    );
    return found.id;
  }

  const res = await admin.graphql(
    `#graphql
    mutation QiyafaCreateCustomer($input: CustomerInput!) {
      customerCreate(input: $input) {
        customer { id }
        userErrors { field message }
      }
    }`,
    {
      variables: {
        input: {
          firstName,
          lastName: rest.join(" ") || undefined,
          email: opts.email,
          phone,
          note: opts.note + (opts.phone && !phone ? `\nPhone: ${opts.phone}` : ""),
          tags: ["fit-request", "qiyafa-lead"],
        },
      },
    },
  );
  const json = (await res.json()) as {
    data: {
      customerCreate: { customer: { id: string } | null; userErrors: UserError[] };
    };
  };
  const out = json.data.customerCreate;
  if (!out.customer) {
    throw new Error(out.userErrors.map((e) => e.message).join("; ") || "Customer create failed");
  }
  return out.customer.id;
}
