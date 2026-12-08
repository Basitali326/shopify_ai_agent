import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";

const REQUEST_STATUSES = ["new", "draft_created", "invoiced", "completed", "cancelled"];
const LEAD_STATUSES = ["new", "contacted", "converted", "closed"];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const [requests, leads, products] = await Promise.all([
    db.modificationRequest.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.lead.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.product.findMany({ where: { shop }, select: { id: true, title: true } }),
  ]);
  const titles = Object.fromEntries(products.map((p) => [p.id, p.title]));
  return { requests, leads, titles };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const f = await request.formData();
  const id = String(f.get("id"));
  const status = String(f.get("status"));
  if (f.get("kind") === "lead") await db.lead.update({ where: { id, shop: session.shop }, data: { status } });
  else await db.modificationRequest.update({ where: { id, shop: session.shop }, data: { status } });
  return null;
};

const numericId = (gid?: string | null) => gid?.split("/").pop();

function StatusForm({ id, kind, value, options }: { id: string; kind: string; value: string; options: string[] }) {
  return (
    <Form method="post">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="kind" value={kind} />
      <s-stack direction="inline" gap="small">
        <s-select label="Status" labelAccessibilityVisibility="exclusive" name="status" value={value}>
          {options.map((s) => <s-option key={s} value={s}>{s}</s-option>)}
        </s-select>
        <s-button type="submit" variant="tertiary">Save</s-button>
      </s-stack>
    </Form>
  );
}

export default function Requests() {
  const { requests, leads, titles } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Requests & leads">
      <s-section heading={`Modification pre-orders (${requests.length})`}>
        <s-table>
          <s-table-header-row>
            <s-table-header>Date</s-table-header>
            <s-table-header>Product</s-table-header>
            <s-table-header>Modifications</s-table-header>
            <s-table-header>Draft order</s-table-header>
            <s-table-header>Status</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {requests.map((r) => (
              <s-table-row key={r.id}>
                <s-table-cell>{new Date(r.createdAt).toLocaleDateString()}</s-table-cell>
                <s-table-cell>{titles[r.productId] ?? r.productId}</s-table-cell>
                <s-table-cell>
                  {(r.modifications as { name: string }[]).map((m) => m.name).join(", ")}
                  {r.notes ? ` — ${r.notes}` : ""}
                  {r.previewUrl && (
                    <> · <s-link href={r.previewUrl} target="_blank">preview</s-link></>
                  )}
                </s-table-cell>
                <s-table-cell>
                  {r.draftOrderId ? (
                    <s-link href={`shopify://admin/draft_orders/${numericId(r.draftOrderId)}`} target="_top">Open</s-link>
                  ) : "—"}
                </s-table-cell>
                <s-table-cell>
                  <StatusForm id={r.id} kind="request" value={r.status} options={REQUEST_STATUSES} />
                </s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>

      <s-section heading={`Fit-request leads (${leads.length})`}>
        <s-table>
          <s-table-header-row>
            <s-table-header>Date</s-table-header>
            <s-table-header>Name</s-table-header>
            <s-table-header>Contact</s-table-header>
            <s-table-header>Message</s-table-header>
            <s-table-header>Status</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {leads.map((l) => (
              <s-table-row key={l.id}>
                <s-table-cell>{new Date(l.createdAt).toLocaleDateString()}</s-table-cell>
                <s-table-cell>
                  {l.customerId ? (
                    <s-link href={`shopify://admin/customers/${numericId(l.customerId)}`} target="_top">{l.name}</s-link>
                  ) : l.name}
                </s-table-cell>
                <s-table-cell>{l.email}{l.phone ? ` · ${l.phone}` : ""}</s-table-cell>
                <s-table-cell>{l.message}</s-table-cell>
                <s-table-cell>
                  <StatusForm id={l.id} kind="lead" value={l.status} options={LEAD_STATUSES} />
                </s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (h) => boundary.headers(h);
