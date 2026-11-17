// Observation and health endpoints: /event, /healthz, /state, /debug, /favicon.ico.
import { jsonResponse } from "../respond.ts";
import { logTail } from "../../core/log.ts";
import type { IngestEvent } from "../../types.ts";
import type { Route } from "./types.ts";

function isIngestEvent(value: unknown): value is IngestEvent {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.type !== "string") return false;
  const base = typeof record.harness === "string" && typeof record.sessionId === "string";
  const keyed =
    typeof record.housemateKey === "string" ||
    typeof record.guestKey === "string" ||
    typeof record.id === "string";
  return base || keyed;
}

export const ingestRoute: Route = async (req, url, ctx) => {
  if (req.method === "POST" && url.pathname === "/event") {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return new Response("bad json", { status: 400 });
    }
    if (!isIngestEvent(body)) return new Response("bad event shape", { status: 400 });
    const result = ctx.store.ingest(body);
    if (!result.ok) return jsonResponse({ ok: false, error: result.reason }, 400);
    ctx.scheduleBroadcast();
    return new Response(null, { status: 204 });
  }
  if (req.method === "GET" && url.pathname === "/healthz") {
    return jsonResponse({ ok: true, port: Number(process.env.BAHAY_NI_KUYA_PORT ?? 4777) });
  }
  if (req.method === "GET" && url.pathname === "/state") return jsonResponse(ctx.snapshot());
  if (req.method === "GET" && url.pathname === "/debug") {
    return jsonResponse({ ...ctx.snapshot(), log: logTail(80) });
  }
  if (req.method === "GET" && url.pathname === "/favicon.ico") {
    return new Response(null, { status: 204 });
  }
  return null;
};
