// Confession answers and skips (house-local question queue).
import { jsonResponse } from "../respond.ts";
import { isAuthenticated } from "../../core/security.ts";
import type { Route } from "./types.ts";

export const confessionRoute: Route = async (req, url, ctx) => {
  if (!url.pathname.startsWith("/api/confession/")) return null;
  if (!isAuthenticated(req)) {
    return jsonResponse({ error: "Unauthorized: invalid or missing bearer token" }, 401);
  }
  if (req.method === "POST" && url.pathname === "/api/confession/answer") {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Bad json" }, 400);
    }
    const questionId = typeof body?.questionId === "string" ? body.questionId : undefined;
    if (!questionId) return jsonResponse({ error: "questionId required" }, 400);
    const hasOption = typeof body.option === "number";
    const hasText = typeof body.text === "string" && body.text.trim().length > 0;
    if (!hasOption && !hasText) return jsonResponse({ error: "option or text required" }, 400);
    const result = ctx.store.answerQuestion(questionId, {
      option: hasOption ? body.option : undefined,
      text: hasText ? body.text : undefined,
    });
    if (!result.ok) return jsonResponse({ error: result.reason ?? "answer failed" }, 400);
    ctx.scheduleBroadcast();
    return jsonResponse({ ok: true, promoted: result.promoted?.id ?? null });
  }
  if (req.method === "POST" && url.pathname === "/api/confession/skip") {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Bad json" }, 400);
    }
    const questionId = typeof body?.questionId === "string" ? body.questionId : undefined;
    if (!questionId) return jsonResponse({ error: "questionId required" }, 400);
    const result = ctx.store.skipQuestion(questionId);
    ctx.scheduleBroadcast();
    return jsonResponse({ ok: result.ok, promoted: result.promoted?.id ?? null });
  }
  return jsonResponse({ error: "not found" }, 404);
};
