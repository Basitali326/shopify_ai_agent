// GDPR / privacy compliance webhooks (required for the Shopify App Store).
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  const body = payload as {
    customer?: { id?: number; email?: string };
    orders_requested?: number[];
  };

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST": {
      // We only hold lead records keyed by email. Log for the merchant to export.
      const email = body.customer?.email;
      const leads = email ? await db.lead.findMany({ where: { shop, email } }) : [];
      console.log(`[compliance] data request ${shop}: ${leads.length} lead record(s)`);
      break;
    }
    case "CUSTOMERS_REDACT": {
      const email = body.customer?.email;
      const customerGid = body.customer?.id ? `gid://shopify/Customer/${body.customer.id}` : undefined;
      await db.lead.deleteMany({
        where: { shop, OR: [{ email: email ?? "__none__" }, { customerId: customerGid ?? "__none__" }] },
      });
      break;
    }
    case "SHOP_REDACT": {
      // 48h after uninstall: delete everything for this tenant.
      await db.$transaction([
        db.message.deleteMany({ where: { conversation: { shop } } }),
        db.conversation.deleteMany({ where: { shop } }),
        db.modificationRequest.deleteMany({ where: { shop } }),
        db.lead.deleteMany({ where: { shop } }),
        db.previewImage.deleteMany({ where: { shop } }),
        db.knowledgeChunk.deleteMany({ where: { shop } }),
        db.knowledgeDoc.deleteMany({ where: { shop } }),
        db.cannedAnswer.deleteMany({ where: { shop } }),
        db.tutorial.deleteMany({ where: { shop } }),
        db.modificationOption.deleteMany({ where: { shop } }),
        db.product.deleteMany({ where: { shop } }),
        db.shop.deleteMany({ where: { shop } }),
        db.session.deleteMany({ where: { shop } }),
      ]);
      break;
    }
  }
  return new Response();
};
