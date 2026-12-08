import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { syncAllProducts } from "../lib/shopify/catalog.server";
import { withinChatLimit } from "../lib/tenant.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);

  const [products, docs, answers, options, tutorials, conversations, requests, leads, up, down, usage] =
    await Promise.all([
      db.product.count({ where: { shop } }),
      db.knowledgeDoc.count({ where: { shop } }),
      db.cannedAnswer.count({ where: { shop } }),
      db.modificationOption.count({ where: { shop } }),
      db.tutorial.count({ where: { shop } }),
      db.conversation.count({ where: { shop, createdAt: { gte: since } } }),
      db.modificationRequest.count({ where: { shop, createdAt: { gte: since } } }),
      db.lead.count({ where: { shop, createdAt: { gte: since } } }),
      db.message.count({ where: { rating: 1, conversation: { shop }, createdAt: { gte: since } } }),
      db.message.count({ where: { rating: -1, conversation: { shop }, createdAt: { gte: since } } }),
      withinChatLimit(shop),
    ]);

  return { products, docs, answers, options, tutorials, conversations, requests, leads, up, down, usage };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const count = await syncAllProducts(session.shop, admin.graphql);
  return { synced: count };
};

export default function Overview() {
  const d = useLoaderData<typeof loader>();
  const nav = useNavigation();
  const rated = d.up + d.down;
  const satisfaction = rated ? Math.round((d.up / rated) * 100) + "%" : "—";

  const checklist = [
    { done: d.products > 0, label: `Products synced (${d.products})` },
    { done: d.docs > 0, label: "Add brand knowledge (fit, fabric, care, sizing)", href: "/app/knowledge" },
    { done: d.options > 0, label: "Set up modification options", href: "/app/modifications" },
    { done: d.tutorials > 0, label: "Upload how-to-wear videos", href: "/app/tutorials" },
  ];

  return (
    <s-page heading="Qiyafa AI Fitting Assistant">
      <s-section heading="Last 30 days">
        <s-stack direction="inline" gap="large">
          <Stat label="Conversations" value={d.conversations} />
          <Stat label="Modification requests" value={d.requests} />
          <Stat label="Fit-request leads" value={d.leads} />
          <Stat label="Helpful ratings" value={satisfaction} />
        </s-stack>
      </s-section>

      <s-section heading="Setup checklist">
        <s-unordered-list>
          {checklist.map((c) => (
            <s-list-item key={c.label}>
              {c.done ? "✅ " : "⬜ "}
              {c.href ? <s-link href={c.href}>{c.label}</s-link> : c.label}
            </s-list-item>
          ))}
          <s-list-item>
            ⬜ Turn on the app embed: Online Store → Themes → Customize → App embeds → “Qiyafa Fitting Assistant”
          </s-list-item>
        </s-unordered-list>
        <Form method="post">
          <s-button type="submit" {...(nav.state !== "idle" ? { loading: true } : {})}>
            Re-sync products from Shopify
          </s-button>
        </Form>
      </s-section>

      <s-section slot="aside" heading="Plan usage">
        <s-paragraph>
          {d.usage.used} of {d.usage.limit} conversations this month.
        </s-paragraph>
        <s-link href="/app/billing">Change plan</s-link>
      </s-section>
      <s-section slot="aside" heading="Content">
        <s-paragraph>
          {d.docs} knowledge docs · {d.answers} pre-written answers · {d.options} modifications ·{" "}
          {d.tutorials} videos
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <s-box padding="base" borderWidth="base" borderRadius="base" minInlineSize="160px">
      <s-text color="subdued">{label}</s-text>
      <s-heading>{String(value)}</s-heading>
    </s-box>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
