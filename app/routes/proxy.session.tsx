// POST /apps/qiyafa/session — start (or resume) a conversation for the widget.
import type { ActionFunctionArgs } from "react-router";
import { z } from "zod";
import db from "../db.server";
import { json, requireProxyShop } from "../lib/proxy.server";
import { getSettings, withinChatLimit } from "../lib/tenant.server";
import { findProduct } from "../lib/shopify/catalog.server";
import { signWidgetToken } from "../lib/widget-auth.server";

const Body = z.object({
  productId: z.string().optional().nullable(),
  language: z.enum(["en", "ar"]).default("en"),
  visitorId: z.string().max(64).optional(),
  conversationId: z.string().optional().nullable(),
});

export const action = async ({ request }: ActionFunctionArgs) => {
  const shop = await requireProxyShop(request);
  const body = Body.parse(await request.json());
  const settings = await getSettings(shop);
  if (!settings.enabled) return json({ enabled: false });

  // Resume an existing conversation from this visitor if it is still ours.
  let convo = body.conversationId
    ? await db.conversation.findFirst({
        where: { id: body.conversationId, shop },
        include: { messages: { orderBy: { createdAt: "asc" } } },
      })
    : null;

  if (!convo) {
    const limit = await withinChatLimit(shop);
    if (!limit.ok) return json({ enabled: false, reason: "limit" });
    const product = await findProduct(shop, body.productId);
    convo = await db.conversation.create({
      data: {
        shop,
        productId: product?.id ?? null,
        language: body.language,
        visitorId: body.visitorId,
      },
      include: { messages: true },
    });
  }

  return json({
    enabled: true,
    conversationId: convo.id,
    token: signWidgetToken(shop, convo.id),
    chatUrl: `${process.env.SHOPIFY_APP_URL}/api/chat`,
    settings: {
      primaryColor: settings.primaryColor,
      accentColor: settings.accentColor,
      textColor: settings.textColor,
      position: settings.position,
      greeting: body.language === "ar" ? settings.greetingAr : settings.greetingEn,
    },
    history: convo.messages
      .filter((m) => (m.role === "user" || m.role === "assistant") && m.text)
      .map((m) => ({ id: m.id, role: m.role, text: m.text, rating: m.rating })),
  });
};
