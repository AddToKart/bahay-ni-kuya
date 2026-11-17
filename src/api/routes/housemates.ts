// Housemate control: list, summon, inspect, evict, task, call, dismiss, answer, usage.
import { jsonResponse } from "../respond.ts";
import { isAuthenticated } from "../../core/security.ts";
import type { Route } from "./types.ts";

export const housematesRoute: Route = async (req, url, ctx) => {
  if (url.pathname !== "/api/housemates" && !url.pathname.startsWith("/api/housemates/")) {
    return null;
  }
  if (!isAuthenticated(req)) {
    return jsonResponse({ error: "Unauthorized: invalid or missing bearer token" }, 401);
  }
  if (req.method === "GET" && url.pathname === "/api/housemates") {
    return jsonResponse({ housemates: ctx.housemates.list(), cap: 6 });
  }
  if (req.method === "POST" && url.pathname === "/api/housemates") {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Bad json" }, 400);
    }
    const rawModel = body.model;
    const model =
      rawModel && typeof rawModel === "object"
        ? {
            providerID:
              "providerID" in rawModel && typeof rawModel.providerID === "string"
                ? rawModel.providerID
                : "",
            modelID:
              "modelID" in rawModel && typeof rawModel.modelID === "string"
                ? rawModel.modelID
                : "",
            variant:
              "variant" in rawModel && typeof rawModel.variant === "string"
                ? rawModel.variant
                : undefined,
          }
        : { providerID: "", modelID: "", variant: undefined };
    const name = typeof body.name === "string" ? body.name : "";
    const agent = typeof body.agent === "string" ? body.agent : "";
    const projectRoot = typeof body.projectRoot === "string" ? body.projectRoot : process.cwd();
    const houseId = typeof body.houseId === "string" ? body.houseId : undefined;
    const useWorktree = typeof body.useWorktree === "boolean" ? body.useWorktree : undefined;
    const autoApprove = typeof body.autoApprove === "boolean" ? body.autoApprove : undefined;
    const permissions =
      body.permissions && typeof body.permissions === "object"
        ? Object.fromEntries(
            Object.entries(body.permissions).filter(
              (entry): entry is [string, "ask" | "allow" | "deny"] =>
                entry[1] === "ask" || entry[1] === "allow" || entry[1] === "deny",
            ),
          )
        : undefined;
    if (!name || !agent || !model.providerID || !model.modelID) {
      return jsonResponse(
        { error: "name, agent and model {providerID,modelID} are required" },
        400,
      );
    }
    try {
      const result = await ctx.housemates.summon({
        name,
        agent,
        model,
        projectRoot,
        permissions,
        persona: typeof body.persona === "string" ? body.persona : undefined,
        houseId,
        useWorktree,
        autoApprove,
      });
      ctx.scheduleBroadcast();
      return jsonResponse(result, 201);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return jsonResponse({ error: message }, /cap/i.test(message) ? 429 : 400);
    }
  }

  const inspectMatch = url.pathname.match(/^\/api\/housemates\/([^/]+)\/inspect$/);
  if (req.method === "GET" && inspectMatch) {
    const key = decodeURIComponent(inspectMatch[1]);
    const data = await ctx.housemates.getAgentInspection(key);
    if (!data) return jsonResponse({ error: `housemate not found: ${key}` }, 404);
    return jsonResponse(data);
  }

  const evictMatch = url.pathname.match(/^\/api\/housemates\/([^/]+)$/);
  if (req.method === "DELETE" && evictMatch) {
    try {
      const result = await ctx.housemates.evict(decodeURIComponent(evictMatch[1]));
      ctx.scheduleBroadcast();
      return jsonResponse({ ok: true, ...result });
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  }

  const taskMatch = url.pathname.match(/^\/api\/housemates\/([^/]+)\/task$/);
  if (req.method === "POST" && taskMatch) {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Bad json" }, 400);
    }
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const cwd = typeof body.cwd === "string" ? body.cwd.trim() : undefined;
    if (!prompt) return jsonResponse({ error: "prompt is required" }, 400);
    try {
      const key = decodeURIComponent(taskMatch[1]);
      const result = await ctx.housemates.assignTask(key, prompt, cwd);
      const hm = ctx.housemates.get(key);
      ctx.dispatcher.recordExternalTask(
        result.taskId,
        "opencode",
        prompt,
        cwd || hm?.directory || "",
        hm?.name,
      );
      ctx.scheduleBroadcast();
      return jsonResponse(result, 200);
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  }

  const callMatch = url.pathname.match(/^\/api\/housemates\/([^/]+)\/call$/);
  if (req.method === "POST" && callMatch) {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Bad json" }, 400);
    }
    const message = typeof body.message === "string" ? body.message : "";
    const when = body.when === "interrupt" ? "interrupt" : "after-turn";
    if (!message) return jsonResponse({ error: "message required" }, 400);
    try {
      await ctx.housemates.call(decodeURIComponent(callMatch[1]), message, when);
      ctx.scheduleBroadcast();
      return new Response(null, { status: 202 });
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  }

  const dismissMatch = url.pathname.match(/^\/api\/housemates\/([^/]+)\/dismiss$/);
  if (req.method === "POST" && dismissMatch) {
    try {
      await ctx.housemates.dismissCall(decodeURIComponent(dismissMatch[1]));
      ctx.scheduleBroadcast();
      return new Response(null, { status: 200 });
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  }

  const answerMatch = url.pathname.match(/^\/api\/housemates\/([^/]+)\/answer$/);
  if (req.method === "POST" && answerMatch) {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Bad json" }, 400);
    }
    const questionId = typeof body.questionId === "string" ? body.questionId : "";
    if (!questionId) return jsonResponse({ error: "questionId required" }, 400);
    const option = typeof body.option === "number" ? body.option : undefined;
    const text = typeof body.text === "string" ? body.text : undefined;
    const answered = await ctx.housemates.answer(questionId, { option, text });
    if (answered) {
      ctx.scheduleBroadcast();
      return jsonResponse({ ok: true });
    }
    const fallback = ctx.store.answerQuestion(questionId, { option, text });
    if (fallback.ok) {
      ctx.scheduleBroadcast();
      return jsonResponse({ ok: true });
    }
    return jsonResponse({ error: "unknown question" }, 400);
  }

  const usageMatch = url.pathname.match(/^\/api\/housemates\/([^/]+)\/usage$/);
  if (req.method === "GET" && usageMatch) {
    return jsonResponse(ctx.housemates.getUsage(decodeURIComponent(usageMatch[1])));
  }

  return jsonResponse({ error: "not found" }, 404);
};
