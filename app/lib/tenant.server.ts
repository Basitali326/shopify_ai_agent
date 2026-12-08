import db from "../db.server";

export { PLANS } from "./plans";

export async function ensureShop(shop: string) {
  return db.shop.upsert({
    where: { shop },
    create: { shop, settings: { create: {} } },
    update: { uninstalledAt: null },
    include: { settings: true },
  });
}

export async function getSettings(shop: string) {
  const s = await ensureShop(shop);
  return s.settings ?? (await db.widgetSettings.create({ data: { shop } }));
}

/** Conversations started this calendar month vs. the plan limit. */
export async function withinChatLimit(shop: string) {
  const s = await ensureShop(shop);
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const used = await db.conversation.count({ where: { shop, createdAt: { gte: start } } });
  return { ok: used < s.monthlyChatLimit, used, limit: s.monthlyChatLimit };
}
