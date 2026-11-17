// Demo-only simulation endpoint: drives the Phase 2 fake flow.
import { jsonResponse } from "../respond.ts";
import { isAuthenticated } from "../../core/security.ts";
import type { Route } from "./types.ts";

const SIMULATABLE: Record<string, true> = {
  housemate_summoned: true,
  housemate_arrived: true,
  housemate_evict_started: true,
  housemate_evicted: true,
  question_asked: true,
  question_answered: true,
  kuya_call: true,
  kuya_call_ended: true,
  chat_message: true,
  guest_arrived: true,
  guest_left: true,
};

export const simulateRoute: Route = async (req, url, ctx) => {
  if (req.method !== "POST" || url.pathname !== "/api/simulate") return null;
  if (!isAuthenticated(req)) {
    return jsonResponse({ error: "Unauthorized: invalid or missing bearer token" }, 401);
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "Bad json" }, 400);
  }
  if (!body || typeof body.type !== "string" || SIMULATABLE[body.type] !== true) {
    return jsonResponse({ error: "unsupported simulate type" }, 400);
  }
  const result = ctx.store.ingest({
    ...body,
    harness: typeof body.harness === "string" ? body.harness : "opencode",
    sessionId:
      typeof body.sessionId === "string"
        ? body.sessionId
        : typeof body.housemateKey === "string"
          ? body.housemateKey
          : typeof body.guestKey === "string"
            ? body.guestKey
            : "sim",
  });
  if (!result.ok) return jsonResponse({ error: result.reason ?? "simulate failed" }, 400);
  ctx.scheduleBroadcast();
  return new Response(null, { status: 202 });
};
