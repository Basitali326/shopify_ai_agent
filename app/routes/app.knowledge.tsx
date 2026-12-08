// Brand knowledge documents + pre-written answers (both embedded into pgvector).
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { indexCannedAnswer, indexKnowledgeDoc } from "../lib/knowledge.server";

const CATEGORIES = ["fit", "fabric", "sizing", "care", "accessibility", "brand", "general"];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const [docs, answers, products] = await Promise.all([
    db.knowledgeDoc.findMany({ where: { shop }, orderBy: { updatedAt: "desc" } }),
    db.cannedAnswer.findMany({ where: { shop }, orderBy: { updatedAt: "desc" } }),
    db.product.findMany({ where: { shop }, select: { id: true, title: true }, orderBy: { title: "asc" } }),
  ]);
  return { docs, answers, products };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const f = await request.formData();
  const intent = String(f.get("intent"));
  const s = (k: string) => String(f.get(k) ?? "").trim();
  const productId = s("productId") || null;

  try {
    if (intent === "save-doc") {
      const data = { title: s("title"), category: s("category") || "general", language: s("language") || "en", content: s("content"), productId };
      if (!data.title || !data.content) return { error: "Title and content are required." };
      const doc = s("id")
        ? await db.knowledgeDoc.update({ where: { id: s("id"), shop }, data })
        : await db.knowledgeDoc.create({ data: { shop, ...data } });
      await indexKnowledgeDoc(doc.id);
      return { ok: "Knowledge saved and indexed." };
    }
    if (intent === "delete-doc") {
      await db.knowledgeDoc.delete({ where: { id: s("id"), shop } });
      return { ok: "Deleted." };
    }
    if (intent === "save-answer") {
      const data = { question: s("question"), answer: s("answer"), language: s("language") || "en", productId };
      if (!data.question || !data.answer) return { error: "Question and answer are required." };
      const a = s("id")
        ? await db.cannedAnswer.update({ where: { id: s("id"), shop }, data })
        : await db.cannedAnswer.create({ data: { shop, ...data } });
      await indexCannedAnswer(a.id);
      return { ok: "Answer saved and indexed." };
    }
    if (intent === "delete-answer") {
      await db.cannedAnswer.delete({ where: { id: s("id"), shop } });
      return { ok: "Deleted." };
    }
  } catch (e) {
    console.error("[knowledge]", e);
    return { error: `Could not save: ${(e as Error).message}` };
  }
  return { error: "Unknown action" };
};

function ProductSelect({ products, value }: { products: { id: string; title: string }[]; value?: string | null }) {
  return (
    <s-select label="Applies to" name="productId" value={value ?? ""}>
      <s-option value="">All products</s-option>
      {products.map((p) => (
        <s-option key={p.id} value={p.id}>{p.title}</s-option>
      ))}
    </s-select>
  );
}

function LanguageSelect({ value }: { value?: string }) {
  return (
    <s-select label="Language" name="language" value={value ?? "en"}>
      <s-option value="en">English</s-option>
      <s-option value="ar">Arabic</s-option>
    </s-select>
  );
}

export default function Knowledge() {
  const { docs, answers, products } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const busy = useNavigation().state !== "idle";

  return (
    <s-page heading="Knowledge & pre-written answers">
      {result && "ok" in result && <s-banner tone="success">{result.ok}</s-banner>}
      {result && "error" in result && <s-banner tone="critical">{result.error}</s-banner>}

      <s-section heading="Add brand knowledge">
        <s-paragraph>
          Paste your size guides, fabric details, care instructions and accessibility notes. The assistant
          only answers from this content and your product data.
        </s-paragraph>
        <Form method="post">
          <input type="hidden" name="intent" value="save-doc" />
          <s-stack direction="block" gap="base">
            <s-text-field label="Title" name="title" required />
            <s-select label="Category" name="category">
              {CATEGORIES.map((c) => <s-option key={c} value={c}>{c}</s-option>)}
            </s-select>
            <LanguageSelect />
            <ProductSelect products={products} />
            <s-text-area label="Content" name="content" rows={8} required />
            <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>Save & index</s-button>
          </s-stack>
        </Form>
      </s-section>

      <s-section heading={`Knowledge documents (${docs.length})`}>
        {docs.length === 0 && <s-paragraph>No documents yet.</s-paragraph>}
        {docs.map((d) => (
          <s-box key={d.id} padding="base" borderWidth="base" borderRadius="base">
            <details>
              <summary>
                <strong>{d.title}</strong> · {d.category} · {d.language}
              </summary>
              <Form method="post">
                <input type="hidden" name="intent" value="save-doc" />
                <input type="hidden" name="id" value={d.id} />
                <s-stack direction="block" gap="base">
                  <s-text-field label="Title" name="title" value={d.title} />
                  <s-select label="Category" name="category" value={d.category}>
                    {CATEGORIES.map((c) => <s-option key={c} value={c}>{c}</s-option>)}
                  </s-select>
                  <LanguageSelect value={d.language} />
                  <ProductSelect products={products} value={d.productId} />
                  <s-text-area label="Content" name="content" rows={8} value={d.content} />
                  <s-button type="submit">Update</s-button>
                </s-stack>
              </Form>
              <Form method="post">
                <input type="hidden" name="intent" value="delete-doc" />
                <input type="hidden" name="id" value={d.id} />
                <s-button type="submit" tone="critical" variant="tertiary">Delete</s-button>
              </Form>
            </details>
          </s-box>
        ))}
      </s-section>

      <s-section heading="Add a pre-written answer">
        <s-paragraph>When a shopper asks something similar, the assistant uses your wording.</s-paragraph>
        <Form method="post">
          <input type="hidden" name="intent" value="save-answer" />
          <s-stack direction="block" gap="base">
            <s-text-field label="Question" name="question" required />
            <s-text-area label="Answer" name="answer" rows={4} required />
            <LanguageSelect />
            <ProductSelect products={products} />
            <s-button type="submit" variant="primary">Save answer</s-button>
          </s-stack>
        </Form>
      </s-section>

      <s-section heading={`Pre-written answers (${answers.length})`}>
        {answers.map((a) => (
          <s-box key={a.id} padding="base" borderWidth="base" borderRadius="base">
            <s-heading>{a.question}</s-heading>
            <s-paragraph>{a.answer}</s-paragraph>
            <Form method="post">
              <input type="hidden" name="intent" value="delete-answer" />
              <input type="hidden" name="id" value={a.id} />
              <s-button type="submit" tone="critical" variant="tertiary">Delete</s-button>
            </Form>
          </s-box>
        ))}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (h) => boundary.headers(h);
