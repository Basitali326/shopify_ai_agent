// Short-lived signed tokens for the storefront widget.
// The widget first calls the App Proxy (/apps/qiyafa/session), which Shopify
// signs and we verify; we then hand back a token that lets the widget open a
// streaming chat connection directly to the app (App Proxy buffers responses,
// so it cannot carry token-by-token streaming).
import { createHmac, timingSafeEqual } from "node:crypto";

const TTL_SECONDS = 60 * 60 * 2;

function secret() {
  const s = process.env.SHOPIFY_API_SECRET;
  if (!s) throw new Error("SHOPIFY_API_SECRET is not set");
  return s;
}

export type WidgetClaims = { shop: string; conversationId: string; exp: number };

export function signWidgetToken(shop: string, conversationId: string): string {
  const claims: WidgetClaims = {
    shop,
    conversationId,
    exp: Math.floor(Date.now() / 1000) + TTL_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const sig = createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyWidgetToken(token: string | null | undefined): WidgetClaims | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret()).update(body).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as WidgetClaims;
  if (claims.exp < Date.now() / 1000) return null;
  return claims;
}

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
};
