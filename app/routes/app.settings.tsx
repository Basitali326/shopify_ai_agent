import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getSettings } from "../lib/tenant.server";

const HEX = /^#[0-9a-f]{6}$/i;

/** WCAG relative-luminance contrast ratio between two hex colours. */
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const settings = await getSettings(session.shop);
  const shop = await db.shop.findUnique({ where: { shop: session.shop } });
  return { settings, notifyEmail: shop?.notifyEmail ?? "" };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const f = await request.formData();
  const s = (k: string) => String(f.get(k) ?? "").trim();
  const primaryColor = s("primaryColor");
  const textColor = s("textColor");
  const accentColor = s("accentColor");
  if (![primaryColor, textColor, accentColor].every((c) => HEX.test(c))) {
    return { error: "Colours must be hex values like #1F2A44." };
  }
  const ratio = contrast(primaryColor, textColor);
  if (ratio < 4.5) {
    return { error: `Text on the primary colour has contrast ${ratio.toFixed(2)}:1. WCAG AA needs at least 4.5:1.` };
  }
  await db.widgetSettings.update({
    where: { shop: session.shop },
    data: {
      enabled: f.get("enabled") !== null,
      primaryColor,
      accentColor,
      textColor,
      greetingEn: s("greetingEn"),
      greetingAr: s("greetingAr"),
      defaultLanguage: s("defaultLanguage") === "ar" ? "ar" : "en",
      position: s("position") === "left" ? "left" : "right",
    },
  });
  await db.shop.update({ where: { shop: session.shop }, data: { notifyEmail: s("notifyEmail") || null } });
  return { ok: "Settings saved." };
};

export default function Settings() {
  const { settings, notifyEmail } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  return (
    <s-page heading="Widget settings">
      {result && "ok" in result && <s-banner tone="success">{result.ok}</s-banner>}
      {result && "error" in result && <s-banner tone="critical">{result.error}</s-banner>}
      <Form method="post">
        <s-section heading="General">
          <s-stack direction="block" gap="base">
            <s-checkbox label="Assistant enabled on the storefront" name="enabled" {...(settings.enabled ? { checked: true } : {})} />
            <s-select label="Default language" name="defaultLanguage" value={settings.defaultLanguage}>
              <s-option value="en">English</s-option>
              <s-option value="ar">Arabic</s-option>
            </s-select>
            <s-select label="Position" name="position" value={settings.position}>
              <s-option value="right">Bottom right (bottom left in Arabic)</s-option>
              <s-option value="left">Bottom left (bottom right in Arabic)</s-option>
            </s-select>
            <s-email-field label="Email for new fit requests" name="notifyEmail" value={notifyEmail} />
          </s-stack>
        </s-section>
        <s-section heading="Brand colours">
          <s-stack direction="block" gap="base">
            <s-color-field label="Primary colour" name="primaryColor" value={settings.primaryColor} />
            <s-color-field label="Text on primary" name="textColor" value={settings.textColor} />
            <s-color-field label="Accent colour" name="accentColor" value={settings.accentColor} />
          </s-stack>
        </s-section>
        <s-section heading="Greeting">
          <s-stack direction="block" gap="base">
            <s-text-area label="Greeting (English)" name="greetingEn" value={settings.greetingEn} rows={3} />
            <s-text-area label="Greeting (Arabic)" name="greetingAr" value={settings.greetingAr} rows={3} />
          </s-stack>
        </s-section>
        <s-button type="submit" variant="primary">Save</s-button>
      </Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (h) => boundary.headers(h);
