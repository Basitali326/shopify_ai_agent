import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";

const PRESETS = [
  { code: "hidden_shoulder_zip", nameEn: "Hidden shoulder zip", nameAr: "سحاب كتف مخفي", description: "Concealed zip along the shoulder seam for easier dressing with limited arm movement." },
  { code: "magnetic_closures", nameEn: "Magnetic closures", nameAr: "أزرار مغناطيسية", description: "Buttons replaced with discreet magnets for one-handed fastening." },
  { code: "seated_fit", nameEn: "Seated-fit cut", nameAr: "قصة مناسبة للجلوس", description: "Higher back rise and shorter front for comfort when seated or using a wheelchair." },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const [options, products] = await Promise.all([
    db.modificationOption.findMany({ where: { shop: session.shop }, include: { product: { select: { title: true } } }, orderBy: { nameEn: "asc" } }),
    db.product.findMany({ where: { shop: session.shop }, select: { id: true, title: true }, orderBy: { title: "asc" } }),
  ]);
  return { options: options.map((o) => ({ ...o, priceDelta: Number(o.priceDelta) })), products };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const f = await request.formData();
  const s = (k: string) => String(f.get(k) ?? "").trim();
  const intent = s("intent");

  if (intent === "presets") {
    for (const p of PRESETS) {
      const exists = await db.modificationOption.findFirst({ where: { shop, code: p.code, productId: null } });
      if (!exists) await db.modificationOption.create({ data: { shop, ...p } });
    }
    return { ok: "Added the standard adaptive modifications." };
  }
  if (intent === "save") {
    const code = s("code").toLowerCase().replace(/[^a-z0-9_]+/g, "_");
    if (!code || !s("nameEn")) return { error: "Code and English name are required." };
    const data = {
      code,
      nameEn: s("nameEn"),
      nameAr: s("nameAr"),
      description: s("description"),
      priceDelta: Number(s("priceDelta") || 0),
      leadDays: Number(s("leadDays") || 7),
      productId: s("productId") || null,
      active: f.get("active") !== null,
    };
    if (s("id")) await db.modificationOption.update({ where: { id: s("id"), shop }, data });
    else await db.modificationOption.create({ data: { shop, ...data, active: true } });
    return { ok: "Saved." };
  }
  if (intent === "delete") {
    await db.modificationOption.delete({ where: { id: s("id"), shop } });
    return { ok: "Deleted." };
  }
  return { error: "Unknown action" };
};

export default function Modifications() {
  const { options, products } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();

  const fields = (o?: (typeof options)[number]) => (
    <s-stack direction="block" gap="base">
      <s-text-field label="Code (internal)" name="code" value={o?.code ?? ""} required />
      <s-text-field label="Name (English)" name="nameEn" value={o?.nameEn ?? ""} required />
      <s-text-field label="Name (Arabic)" name="nameAr" value={o?.nameAr ?? ""} />
      <s-text-area label="Description shown to shoppers" name="description" value={o?.description ?? ""} rows={3} />
      <s-number-field label="Extra price" name="priceDelta" value={String(o?.priceDelta ?? 0)} min={0} step={0.01} />
      <s-number-field label="Lead time (days)" name="leadDays" value={String(o?.leadDays ?? 7)} min={0} />
      <s-select label="Available on" name="productId" value={o?.productId ?? ""}>
        <s-option value="">All products</s-option>
        {products.map((p) => <s-option key={p.id} value={p.id}>{p.title}</s-option>)}
      </s-select>
      {o && <s-checkbox label="Active" name="active" {...(o.active ? { checked: true } : {})} />}
    </s-stack>
  );

  return (
    <s-page heading="Modification options">
      {result && "ok" in result && <s-banner tone="success">{result.ok}</s-banner>}
      {result && "error" in result && <s-banner tone="critical">{result.error}</s-banner>}

      <s-section heading="Quick start">
        <Form method="post">
          <input type="hidden" name="intent" value="presets" />
          <s-button type="submit">Add hidden zip, magnetic closures and seated-fit presets</s-button>
        </Form>
      </s-section>

      <s-section heading="New modification">
        <Form method="post">
          <input type="hidden" name="intent" value="save" />
          {fields()}
          <s-button type="submit" variant="primary">Add modification</s-button>
        </Form>
      </s-section>

      <s-section heading={`Modifications (${options.length})`}>
        {options.map((o) => (
          <s-box key={o.id} padding="base" borderWidth="base" borderRadius="base">
            <details>
              <summary>
                <strong>{o.nameEn}</strong> · {o.product?.title ?? "All products"} · +{o.priceDelta.toFixed(2)}
                {o.active ? "" : " · inactive"}
              </summary>
              <Form method="post">
                <input type="hidden" name="intent" value="save" />
                <input type="hidden" name="id" value={o.id} />
                {fields(o)}
                <s-button type="submit">Update</s-button>
              </Form>
              <Form method="post">
                <input type="hidden" name="intent" value="delete" />
                <input type="hidden" name="id" value={o.id} />
                <s-button type="submit" tone="critical" variant="tertiary">Delete</s-button>
              </Form>
            </details>
          </s-box>
        ))}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (h) => boundary.headers(h);
