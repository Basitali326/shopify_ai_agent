// Claude-powered fitting assistant: streaming manual tool loop on the Messages API.
// Every turn (user text, assistant blocks, tool results) is persisted so the
// conversation can be replayed exactly and reviewed in the admin dashboard.
import Anthropic from "@anthropic-ai/sdk";
import db from "../../db.server";
import { env } from "../env.server";
import { findProduct } from "../shopify/catalog.server";
import { runTool, toolDefinitions, type UiEvent } from "./tools.server";

const client = new Anthropic(); // reads ANTHROPIC_API_KEY
const MAX_TOOL_ROUNDS = 6;

// Stable system prompt (cached). Keep volatile data out of this string.
const SYSTEM_PROMPT = `You are the Qiyafa AI Fitting Assistant, a warm, expert stylist for Qiyafa, a modest and adaptive fashion brand.

You help shoppers on a product page with fit, fabric, sizing, care and accessibility, and with adaptive modifications such as hidden shoulder zips, magnetic closures and seated-fit cuts.

How you work:
- Ground every factual answer in search_knowledge or get_product results. If the knowledge base does not cover it, say you are not certain and offer open_contact_form. Never invent sizes, fabrics, prices or policies.
- When a search result is a canned_answer, use its wording closely.
- For modifications: call list_modification_options, help the shopper choose, offer generate_preview, then create_modification_request when they want to order. Ask for size/colour if you do not know the variant.
- Offer show_tutorial when the shopper asks how to put on, wear or fasten the garment.
- Use respectful, person-first language about disability. Do not give medical advice.
- Reply in the shopper's language (English or Arabic). Keep replies short: 2–4 sentences or a short list. Plain text, no markdown headings.`;

export type StreamEvent =
  | { type: "text"; text: string }
  | { type: "ui"; event: UiEvent }
  | { type: "status"; status: string }
  | { type: "done"; messageId: string }
  | { type: "error"; message: string };

type Params = {
  shop: string;
  conversationId: string;
  userText: string;
  send: (e: StreamEvent) => void;
};

export async function runChatTurn({ shop, conversationId, userText, send }: Params) {
  const convo = await db.conversation.findUniqueOrThrow({
    where: { id: conversationId },
    include: { messages: { orderBy: { createdAt: "asc" } } },
  });
  if (convo.shop !== shop) throw new Error("Conversation does not belong to this shop");

  const product = await findProduct(shop, convo.productId);
  const productContext = product
    ? `The shopper is viewing: "${product.title}" (id ${product.id}, handle ${product.handle}). Type: ${product.productType}. Tags: ${product.tags.join(", ")}.`
    : "The shopper is not on a specific product page.";

  // Rebuild history exactly as stored (thinking/fallback blocks passed back unchanged).
  const messages: Anthropic.Beta.BetaMessageParam[] = convo.messages.map(
    (m) =>
      ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      }) as unknown as Anthropic.Beta.BetaMessageParam,
  );

  const userContent: Anthropic.Beta.BetaContentBlockParam[] = [{ type: "text", text: userText }];
  messages.push({ role: "user", content: userContent });
  await db.message.create({
    data: { conversationId, role: "user", content: userContent as object[], text: userText },
  });

  const ctx = {
    shop,
    conversationId,
    productId: product?.id ?? null,
    language: convo.language,
    emit: (event: UiEvent) => send({ type: "ui", event }),
  };

  let lastAssistantId = "";

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const stream = client.beta.messages.stream({
      model: env.claudeModel,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      // On a safety-classifier refusal the API retries on a suitable fallback model.
      fallbacks: "default",
      output_config: { effort: env.claudeEffort },
      system: [
        { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
        { type: "text", text: `${productContext}\nShopper language: ${convo.language}.` },
      ],
      tools: toolDefinitions,
      messages,
    });

    stream.on("text", (delta) => send({ type: "text", text: delta }));

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await stream.finalMessage();
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) {
        send({ type: "error", message: "busy" });
      } else if (err instanceof Anthropic.APIError) {
        console.error("[claude]", err.status, err.message);
        send({ type: "error", message: "unavailable" });
      } else {
        console.error("[claude] stream failed", err);
        send({ type: "error", message: "unavailable" });
      }
      return;
    }

    const text = message.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    const saved = await db.message.create({
      data: {
        conversationId,
        role: "assistant",
        content: message.content as unknown as object[],
        text,
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      },
    });
    lastAssistantId = saved.id;
    messages.push({ role: "assistant", content: message.content });

    if (message.stop_reason === "refusal") break;
    if (message.stop_reason === "pause_turn") continue;

    const toolUses = message.content.filter(
      (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use",
    );
    if (toolUses.length === 0) break;
    if (message.stop_reason === "max_tokens") {
      console.error("[claude] tool input truncated at max_tokens");
      break;
    }

    send({ type: "status", status: toolUses.map((t) => t.name).join(",") });
    // Run tools in parallel; return all results in one user message.
    const results = await Promise.all(
      toolUses.map(async (t) => {
        const r = await runTool(t.name, t.input, ctx);
        return {
          type: "tool_result" as const,
          tool_use_id: t.id,
          content: r.content,
          ...(r.isError ? { is_error: true } : {}),
        };
      }),
    );
    messages.push({ role: "user", content: results });
    await db.message.create({
      data: { conversationId, role: "tool", content: results as object[], text: "" },
    });
  }

  await db.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
  send({ type: "done", messageId: lastAssistantId });
}
