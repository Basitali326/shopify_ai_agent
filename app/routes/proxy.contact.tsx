// POST /apps/qiyafa/contact — contact form: save lead, create tagged customer, email merchant.
import type { ActionFunctionArgs } from "react-router";
import { z } from "zod";
import db from "../db.server";
import { json, requireProxyShop } from "../lib/proxy.server";
import { upsertFitRequestCustomer } from "../lib/shopify/orders.server";
import { sendEmail } from "../lib/email.server";

const Body = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().max(30).optional(),
  message: z.string().trim().max(2000).default(""),
  conversationId: z.string().optional(),
  productId: z.string().optional(),
  consent: z.literal(true), // shopper ticked "contact me about my fitting"
});

export const action = async ({ request }: ActionFunctionArgs) => {
  const shop = await requireProxyShop(request);
  const parsed = Body.safeParse(await request.json());
  if (!parsed.success) return json({ error: "invalid", issues: parsed.error.issues }, { status: 400 });
  const b = parsed.data;

  const lead = await db.lead.create({
    data: {
      shop,
      name: b.name,
      email: b.email,
      phone: b.phone,
      message: b.message,
      conversationId: b.conversationId,
      productId: b.productId,
    },
  });

  let customerId: string | null = null;
  try {
    customerId = await upsertFitRequestCustomer({
      shop,
      name: b.name,
      email: b.email,
      phone: b.phone,
      note: `Qiyafa fit request: ${b.message}`,
    });
  } catch (e) {
    console.error("[contact] customer create failed", e);
  }

  const shopRow = await db.shop.findUnique({ where: { shop } });
  let emailedAt: Date | null = null;
  if (shopRow?.notifyEmail) {
    const sent = await sendEmail(
      shopRow.notifyEmail,
      `New fit request from ${b.name}`,
      `Name: ${b.name}\nEmail: ${b.email}\nPhone: ${b.phone ?? "-"}\nProduct: ${b.productId ?? "-"}\n\n${b.message}\n\nOpen the Qiyafa app in Shopify admin to view the conversation.`,
    ).catch((e) => {
      console.error("[contact] email failed", e);
      return false;
    });
    if (sent) emailedAt = new Date();
  }

  await db.lead.update({ where: { id: lead.id }, data: { customerId, emailedAt } });
  return json({ ok: true });
};
