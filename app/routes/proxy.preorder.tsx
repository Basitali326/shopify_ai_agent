// POST /apps/qiyafa/preorder — shopper confirmed the pre-order card: create the draft order.
import type { ActionFunctionArgs } from "react-router";
import { z } from "zod";
import db from "../db.server";
import { json, requireProxyShop } from "../lib/proxy.server";
import { createModificationDraftOrder } from "../lib/shopify/orders.server";

const Body = z.object({
  requestId: z.string(),
  email: z.string().email().optional(),
});

export const action = async ({ request }: ActionFunctionArgs) => {
  const shop = await requireProxyShop(request);
  const body = Body.parse(await request.json());

  const req = await db.modificationRequest.findFirst({ where: { id: body.requestId, shop } });
  if (!req) return json({ error: "not_found" }, { status: 404 });
  if (req.draftOrderUrl) return json({ invoiceUrl: req.draftOrderUrl }); // idempotent

  const product = await db.product.findFirst({ where: { id: req.productId, shop } });
  const mods = req.modifications as { code: string; name: string; priceDelta: number }[];

  try {
    const draft = await createModificationDraftOrder({
      shop,
      variantId: req.variantId!,
      productTitle: product?.title ?? "Garment",
      modifications: mods,
      notes: req.notes,
      previewUrl: req.previewUrl,
      email: body.email,
      requestId: req.id,
    });
    await db.modificationRequest.update({
      where: { id: req.id },
      data: { draftOrderId: draft.id, draftOrderUrl: draft.invoiceUrl, status: "draft_created" },
    });
    return json({ invoiceUrl: draft.invoiceUrl, name: draft.name });
  } catch (e) {
    console.error("[preorder]", e);
    return json({ error: "draft_failed" }, { status: 502 });
  }
};
