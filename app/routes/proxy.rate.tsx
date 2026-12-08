// POST /apps/qiyafa/rate — thumbs up/down on an assistant message.
import type { ActionFunctionArgs } from "react-router";
import { z } from "zod";
import db from "../db.server";
import { json, requireProxyShop } from "../lib/proxy.server";

const Body = z.object({
  messageId: z.string(),
  rating: z.union([z.literal(1), z.literal(-1)]),
  note: z.string().max(500).optional(),
});

export const action = async ({ request }: ActionFunctionArgs) => {
  const shop = await requireProxyShop(request);
  const b = Body.parse(await request.json());
  const updated = await db.message.updateMany({
    where: { id: b.messageId, role: "assistant", conversation: { shop } },
    data: { rating: b.rating, ratingNote: b.note },
  });
  return json({ ok: updated.count === 1 });
};
