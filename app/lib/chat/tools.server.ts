// Tools the fitting assistant can call. Each tool validates its input with zod,
// may emit a UI event for the widget (preview card, video, form…) and returns
// a JSON string as the tool_result.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import db from "../../db.server";
import { searchKnowledge } from "../knowledge.server";
import { findProduct } from "../shopify/catalog.server";
import { generateGarmentImage } from "../ai/providers.server";
import { uploadBuffer } from "../storage/blob.server";

export type UiEvent =
  | { type: "preview"; imageUrl: string; caption: string }
  | { type: "tutorial"; title: string; videoUrl: string; posterUrl?: string | null; captionsUrl?: string | null }
  | {
      type: "preorder_confirm";
      requestId: string;
      productTitle: string;
      modifications: { name: string; priceDelta: number }[];
      previewUrl?: string | null;
    }
  | { type: "contact_form"; reason: string }
  | { type: "modification_options"; options: { code: string; name: string; description: string; priceDelta: number; leadDays: number }[] };

export type ToolContext = {
  shop: string;
  conversationId: string;
  productId: string | null;
  language: string;
  emit: (event: UiEvent) => void;
};

type ToolDef<S extends z.ZodTypeAny> = {
  definition: Anthropic.Beta.BetaTool;
  schema: S;
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<unknown>;
};

function tool<S extends z.ZodTypeAny>(t: ToolDef<S>) {
  return t;
}

const productRef = {
  type: "string",
  description:
    "Shopify product id or handle. Omit to use the product the shopper is currently viewing.",
} as const;

async function resolveProduct(ctx: ToolContext, ref?: string) {
  return findProduct(ctx.shop, ref ?? ctx.productId);
}

async function resolveModifications(ctx: ToolContext, productId: string | null, codes: string[]) {
  const options = await db.modificationOption.findMany({
    where: {
      shop: ctx.shop,
      active: true,
      code: { in: codes },
      OR: [{ productId: null }, { productId }],
    },
  });
  return options;
}

export const TOOLS = [
  tool({
    definition: {
      name: "search_knowledge",
      description:
        "Search the brand's knowledge base and pre-written answers about fit, fabric, sizing, care, accessibility and policies. Use before answering any factual question about the brand or a garment. If a result has source=canned_answer, prefer its wording.",
      input_schema: {
        type: "object",
        properties: { query: { type: "string", description: "What to look up, in the shopper's words." } },
        required: ["query"],
      },
    },
    schema: z.object({ query: z.string().min(1) }),
    run: async ({ query }, ctx) => searchKnowledge(ctx.shop, query, { productId: ctx.productId }),
  }),

  tool({
    definition: {
      name: "get_product",
      description: "Get title, description, fabric/tags, options (sizes, colours) and variants of a product.",
      input_schema: { type: "object", properties: { product: productRef } },
    },
    schema: z.object({ product: z.string().optional() }),
    run: async ({ product }, ctx) => {
      const p = await resolveProduct(ctx, product);
      if (!p) return { error: "Product not found" };
      return {
        id: p.id,
        handle: p.handle,
        title: p.title,
        description: p.description,
        productType: p.productType,
        tags: p.tags,
        options: p.options,
        variants: p.variants,
      };
    },
  }),

  tool({
    definition: {
      name: "list_modification_options",
      description:
        "List the adaptive modifications available for a product (e.g. hidden shoulder zip, magnetic closures, seated-fit cut) with price and lead time. Also shows them to the shopper as selectable cards.",
      input_schema: { type: "object", properties: { product: productRef } },
    },
    schema: z.object({ product: z.string().optional() }),
    run: async ({ product }, ctx) => {
      const p = await resolveProduct(ctx, product);
      const options = await db.modificationOption.findMany({
        where: { shop: ctx.shop, active: true, OR: [{ productId: null }, { productId: p?.id ?? "__none__" }] },
        orderBy: { nameEn: "asc" },
      });
      const list = options.map((o) => ({
        code: o.code,
        name: ctx.language === "ar" && o.nameAr ? o.nameAr : o.nameEn,
        description: o.description,
        priceDelta: Number(o.priceDelta),
        leadDays: o.leadDays,
      }));
      if (list.length) ctx.emit({ type: "modification_options", options: list });
      return { product: p?.title ?? null, options: list };
    },
  }),

  tool({
    definition: {
      name: "show_tutorial",
      description: "Play the short how-to-wear video for a product in the chat, if one exists.",
      input_schema: { type: "object", properties: { product: productRef } },
    },
    schema: z.object({ product: z.string().optional() }),
    run: async ({ product }, ctx) => {
      const p = await resolveProduct(ctx, product);
      const tutorial =
        (await db.tutorial.findFirst({
          where: { shop: ctx.shop, productId: p?.id ?? "__none__", language: ctx.language },
        })) ??
        (await db.tutorial.findFirst({ where: { shop: ctx.shop, productId: p?.id ?? "__none__" } })) ??
        (await db.tutorial.findFirst({ where: { shop: ctx.shop, productId: null } }));
      if (!tutorial) return { found: false };
      ctx.emit({
        type: "tutorial",
        title: tutorial.title,
        videoUrl: tutorial.videoUrl,
        posterUrl: tutorial.posterUrl,
        captionsUrl: tutorial.captions,
      });
      return { found: true, title: tutorial.title };
    },
  }),

  tool({
    definition: {
      name: "generate_preview",
      description:
        "Generate an AI preview image of the garment with the requested modifications and show it to the shopper. Takes ~20 seconds; tell the shopper it is an illustration, not an exact photo.",
      input_schema: {
        type: "object",
        properties: {
          modification_codes: { type: "array", items: { type: "string" }, description: "Codes from list_modification_options." },
          details: { type: "string", description: "Extra visual details the shopper asked for." },
          product: productRef,
        },
        required: ["modification_codes"],
      },
    },
    schema: z.object({
      modification_codes: z.array(z.string()).min(1),
      details: z.string().optional(),
      product: z.string().optional(),
    }),
    run: async ({ modification_codes, details, product }, ctx) => {
      const p = await resolveProduct(ctx, product);
      if (!p) return { error: "Product not found" };
      const mods = await resolveModifications(ctx, p.id, modification_codes);
      if (!mods.length) return { error: "None of those modification codes are available for this product" };
      const prompt = [
        `Product photo of the garment "${p.title}" (${p.productType}), shown with these adaptive clothing modifications:`,
        ...mods.map((m) => `- ${m.nameEn}: ${m.description}`),
        details ? `Additional details: ${details}` : "",
        "Keep the same fabric, colour, pattern and silhouette. Clean studio background, modest styling, no visible face.",
      ].join("\n");
      const png = await generateGarmentImage({ prompt, sourceImageUrl: p.imageUrl });
      const url = await uploadBuffer({ kind: "image", shop: ctx.shop, data: png, contentType: "image/png", extension: "png" });
      await db.previewImage.create({
        data: { shop: ctx.shop, conversationId: ctx.conversationId, productId: p.id, prompt, blobUrl: url },
      });
      const caption = mods.map((m) => (ctx.language === "ar" && m.nameAr ? m.nameAr : m.nameEn)).join(" + ");
      ctx.emit({ type: "preview", imageUrl: url, caption });
      return { shown: true, imageUrl: url };
    },
  }),

  tool({
    definition: {
      name: "create_modification_request",
      description:
        "Prepare a pre-order for the garment with modifications. Shows the shopper a confirmation card; the draft order is only created when they press Confirm. Use once the shopper says they want to order.",
      input_schema: {
        type: "object",
        properties: {
          modification_codes: { type: "array", items: { type: "string" } },
          variant_id: { type: "string", description: "Variant GID for the chosen size/colour. Ask if unclear." },
          notes: { type: "string", description: "Fit notes, measurements or special requests from the shopper." },
          preview_url: { type: "string", description: "URL of a preview generated earlier, if any." },
          product: productRef,
        },
        required: ["modification_codes", "variant_id"],
      },
    },
    schema: z.object({
      modification_codes: z.array(z.string()).min(1),
      variant_id: z.string(),
      notes: z.string().optional(),
      preview_url: z.string().optional(),
      product: z.string().optional(),
    }),
    run: async (input, ctx) => {
      const p = await resolveProduct(ctx, input.product);
      if (!p) return { error: "Product not found" };
      const variants = p.variants as { id: string }[];
      if (!variants.some((v) => v.id === input.variant_id)) {
        return { error: "variant_id does not belong to this product; call get_product to pick a valid one" };
      }
      const mods = await resolveModifications(ctx, p.id, input.modification_codes);
      if (!mods.length) return { error: "No valid modification codes" };
      const req = await db.modificationRequest.create({
        data: {
          shop: ctx.shop,
          conversationId: ctx.conversationId,
          productId: p.id,
          variantId: input.variant_id,
          modifications: mods.map((m) => ({
            code: m.code,
            name: m.nameEn,
            priceDelta: Number(m.priceDelta),
          })),
          notes: input.notes ?? "",
          previewUrl: input.preview_url ?? null,
        },
      });
      ctx.emit({
        type: "preorder_confirm",
        requestId: req.id,
        productTitle: p.title,
        modifications: mods.map((m) => ({
          name: ctx.language === "ar" && m.nameAr ? m.nameAr : m.nameEn,
          priceDelta: Number(m.priceDelta),
        })),
        previewUrl: input.preview_url ?? null,
      });
      return { awaiting_shopper_confirmation: true, requestId: req.id };
    },
  }),

  tool({
    definition: {
      name: "open_contact_form",
      description:
        "Show a contact form so the shopper can leave their details for a personal fitting consultation. Use when the question needs a human, or the shopper asks to be contacted.",
      input_schema: {
        type: "object",
        properties: { reason: { type: "string", description: "Short summary of what the shopper needs." } },
        required: ["reason"],
      },
    },
    schema: z.object({ reason: z.string() }),
    run: async ({ reason }, ctx) => {
      ctx.emit({ type: "contact_form", reason });
      return { shown: true };
    },
  }),
];

// eager_input_streaming streams tool inputs as they are generated; inputs are
// validated with zod before running (see runTool).
export const toolDefinitions: Anthropic.Beta.BetaTool[] = TOOLS.map((t) => ({
  ...t.definition,
  eager_input_streaming: true,
}));

export async function runTool(
  name: string,
  input: unknown,
  ctx: ToolContext,
): Promise<{ content: string; isError: boolean }> {
  const t = TOOLS.find((x) => x.definition.name === name);
  if (!t) return { content: JSON.stringify({ error: `Unknown tool ${name}` }), isError: true };
  const parsed = t.schema.safeParse(input);
  if (!parsed.success) {
    return {
      content: JSON.stringify({ INVALID_INPUT: parsed.error.issues, received: input }),
      isError: true,
    };
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await t.run(parsed.data as any, ctx);
    return { content: JSON.stringify(result), isError: false };
  } catch (err) {
    console.error(`[tool ${name}]`, err);
    return { content: JSON.stringify({ error: (err as Error).message }), isError: true };
  }
}
