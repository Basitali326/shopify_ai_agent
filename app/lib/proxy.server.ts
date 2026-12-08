import { authenticate } from "../shopify.server";

/** Verifies the App Proxy HMAC signature and returns the calling shop. */
export async function requireProxyShop(request: Request): Promise<string> {
  const { session } = await authenticate.public.appProxy(request);
  if (!session) throw new Response("App not installed", { status: 401 });
  return session.shop;
}

export function json(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}
