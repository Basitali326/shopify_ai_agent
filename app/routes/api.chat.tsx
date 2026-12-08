// POST /api/chat — streams the assistant reply as Server-Sent Events.
// Auth: Bearer token issued by /apps/qiyafa/session (App Proxy, HMAC-verified).
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { z } from "zod";
import { runChatTurn, type StreamEvent } from "../lib/chat/agent.server";
import { corsHeaders, verifyWidgetToken } from "../lib/widget-auth.server";

const Body = z.object({ message: z.string().trim().min(1).max(2000) });

// CORS preflight
export const loader = async ({ request }: LoaderFunctionArgs) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  return new Response("Method not allowed", { status: 405, headers: corsHeaders });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

  const claims = verifyWidgetToken(request.headers.get("Authorization")?.replace(/^Bearer /, ""));
  if (!claims) return new Response("Unauthorized", { status: 401, headers: corsHeaders });

  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return new Response("Bad request", { status: 400, headers: corsHeaders });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: StreamEvent) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
      try {
        await runChatTurn({
          shop: claims.shop,
          conversationId: claims.conversationId,
          userText: parsed.data.message,
          send,
        });
      } catch (err) {
        console.error("[api.chat]", err);
        send({ type: "error", message: "unavailable" });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      ...corsHeaders,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
};
