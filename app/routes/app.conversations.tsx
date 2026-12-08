// Review conversations, see thumbs up/down, and turn good/bad answers into
// pre-written answers to improve the assistant.
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, Link, useActionData, useLoaderData, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { indexCannedAnswer } from "../lib/knowledge.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const filter = url.searchParams.get("filter") ?? "all";
  const id = url.searchParams.get("id");

  const where = {
    shop: session.shop,
    ...(filter === "down" ? { messages: { some: { rating: -1 } } } : {}),
    ...(filter === "up" ? { messages: { some: { rating: 1 } } } : {}),
  };
  const conversations = await db.conversation.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    take: 50,
    include: { _count: { select: { messages: true } }, messages: { where: { role: "user" }, take: 1, orderBy: { createdAt: "asc" } } },
  });
  const selected = id
    ? await db.conversation.findFirst({
        where: { id, shop: session.shop },
        include: { messages: { where: { role: { in: ["user", "assistant"] } }, orderBy: { createdAt: "asc" } } },
      })
    : null;
  return { conversations, selected, filter };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const f = await request.formData();
  const question = String(f.get("question") ?? "").trim();
  const answer = String(f.get("answer") ?? "").trim();
  if (!question || !answer) return { error: "Question and answer are required." };
  const a = await db.cannedAnswer.create({
    data: { shop: session.shop, question, answer, language: String(f.get("language") ?? "en") },
  });
  await indexCannedAnswer(a.id);
  return { ok: "Saved as a pre-written answer. The assistant will use it next time." };
};

export default function Conversations() {
  const { conversations, selected, filter } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const [params] = useSearchParams();
  const link = (p: Record<string, string>) => `?${new URLSearchParams({ ...Object.fromEntries(params), ...p })}`;

  return (
    <s-page heading="Conversations">
      {result && "ok" in result && <s-banner tone="success">{result.ok}</s-banner>}
      {result && "error" in result && <s-banner tone="critical">{result.error}</s-banner>}

      <s-section>
        <s-stack direction="inline" gap="base">
          {[["all", "All"], ["down", "👎 Needs review"], ["up", "👍 Helpful"]].map(([k, label]) => (
            <Link key={k} to={link({ filter: k })} aria-current={filter === k ? "page" : undefined}>
              {label}
            </Link>
          ))}
        </s-stack>
      </s-section>

      {selected && (
        <s-section heading={`Conversation · ${new Date(selected.createdAt).toLocaleString()} · ${selected.language}`}>
          {selected.messages.map((m, i) => {
            const prevUser = selected.messages.slice(0, i).reverse().find((x) => x.role === "user");
            return (
              <s-box key={m.id} padding="base" borderWidth="base" borderRadius="base" background={m.role === "user" ? "subdued" : undefined}>
                <s-text type="strong">{m.role === "user" ? "Shopper" : "Assistant"}</s-text>
                {m.rating === 1 && " 👍"}
                {m.rating === -1 && " 👎"}
                <s-paragraph>{m.text || "(used tools)"}</s-paragraph>
                {m.role === "assistant" && m.text && prevUser && (
                  <details>
                    <summary>Improve: save a better answer for this question</summary>
                    <Form method="post">
                      <s-stack direction="block" gap="base">
                        <input type="hidden" name="language" value={selected.language} />
                        <s-text-field label="Question" name="question" value={prevUser.text} />
                        <s-text-area label="Approved answer" name="answer" value={m.text} rows={4} />
                        <s-button type="submit">Save as pre-written answer</s-button>
                      </s-stack>
                    </Form>
                  </details>
                )}
              </s-box>
            );
          })}
        </s-section>
      )}

      <s-section heading="Recent">
        <s-table>
          <s-table-header-row>
            <s-table-header>Started</s-table-header>
            <s-table-header>First question</s-table-header>
            <s-table-header>Messages</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {conversations.map((c) => (
              <s-table-row key={c.id}>
                <s-table-cell>
                  <Link to={link({ id: c.id })}>{new Date(c.createdAt).toLocaleString()}</Link>
                </s-table-cell>
                <s-table-cell>{c.messages[0]?.text.slice(0, 80) ?? "—"}</s-table-cell>
                <s-table-cell>{c._count.messages}</s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (h) => boundary.headers(h);
