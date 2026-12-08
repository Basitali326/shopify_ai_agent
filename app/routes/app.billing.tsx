import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { PLAN_GROWTH, PLAN_PRO, PLANS } from "../lib/plans";
import db from "../db.server";

const PLAN_KEYS: Record<string, keyof typeof PLANS> = { [PLAN_GROWTH]: "growth", [PLAN_PRO]: "pro" };
const isTest = process.env.NODE_ENV !== "production" || process.env.BILLING_TEST === "true";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, billing } = await authenticate.admin(request);
  const { appSubscriptions } = await billing.check({ plans: [PLAN_GROWTH, PLAN_PRO], isTest });
  const active = appSubscriptions[0];
  const key = active ? PLAN_KEYS[active.name] ?? "free" : "free";

  // Keep the tenant's plan + limit in sync with Shopify billing.
  await db.shop.update({
    where: { shop: session.shop },
    data: { plan: key, billingStatus: active?.status ?? "none", monthlyChatLimit: PLANS[key].monthlyChatLimit },
  });
  return { current: key };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { billing } = await authenticate.admin(request);
  const f = await request.formData();
  const plan = String(f.get("plan"));
  if (plan === "free") {
    const { appSubscriptions } = await billing.check({ plans: [PLAN_GROWTH, PLAN_PRO], isTest });
    for (const s of appSubscriptions) await billing.cancel({ subscriptionId: s.id, isTest, prorate: true });
    return null;
  }
  // Redirects the merchant to Shopify's approval page.
  return billing.request({ plan: plan as typeof PLAN_GROWTH | typeof PLAN_PRO, isTest });
};

export default function Billing() {
  const { current } = useLoaderData<typeof loader>();
  const tiers = [
    { key: "free", plan: "free", price: "Free", limit: PLANS.free.monthlyChatLimit },
    { key: "growth", plan: PLAN_GROWTH, price: "$29 / month", limit: PLANS.growth.monthlyChatLimit },
    { key: "pro", plan: PLAN_PRO, price: "$79 / month", limit: PLANS.pro.monthlyChatLimit },
  ];
  return (
    <s-page heading="Plan">
      <s-section>
        <s-stack direction="inline" gap="base">
          {tiers.map((t) => (
            <s-box key={t.key} padding="base" borderWidth="base" borderRadius="base" minInlineSize="200px">
              <s-heading>{PLANS[t.key as keyof typeof PLANS].name}</s-heading>
              <s-paragraph>{t.price}</s-paragraph>
              <s-paragraph>{t.limit.toLocaleString()} conversations / month</s-paragraph>
              {current === t.key ? (
                <s-badge tone="success">Current plan</s-badge>
              ) : (
                <Form method="post">
                  <input type="hidden" name="plan" value={t.plan} />
                  <s-button type="submit">Choose</s-button>
                </Form>
              )}
            </s-box>
          ))}
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (h) => boundary.headers(h);
