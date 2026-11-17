// Lingguhang Hamon orchestration endpoints.
import { jsonResponse } from "../respond.ts";
import { isAuthenticated } from "../../core/security.ts";
import type { Route } from "./types.ts";

export const collabRoute: Route = async (req, url, ctx) => {
  if (!url.pathname.startsWith("/api/collab")) return null;
  if (!isAuthenticated(req)) {
    return jsonResponse({ error: "Unauthorized: invalid or missing bearer token" }, 401);
  }

  if (req.method === "POST" && url.pathname === "/api/collab/tasks") {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }
    const { goal, cwd, members, maxAttempts, rushMode, kuyaConfig } = body;
    try {
      const task = await ctx.collab.startTask({
        goal,
        cwd,
        members,
        maxAttempts,
        rushMode,
        kuyaConfig,
      });
      ctx.scheduleBroadcast();
      return jsonResponse(task, 201);
    } catch (err: any) {
      return jsonResponse({ error: err.message || "Failed to start collaboration task" }, 400);
    }
  }

  if (req.method === "GET" && url.pathname === "/api/collab/tasks") {
    return jsonResponse(ctx.collab.getTasks());
  }

  const cancelCollabMatch = url.pathname.match(/^\/api\/collab\/tasks\/([^/]+)\/cancel$/);
  if (req.method === "POST" && cancelCollabMatch) {
    const canceled = ctx.collab.cancelTask(cancelCollabMatch[1]);
    ctx.scheduleBroadcast();
    return jsonResponse({ ok: canceled });
  }

  const approveCollabMatch = url.pathname.match(/^\/api\/collab\/tasks\/([^/]+)\/approve$/);
  if (req.method === "POST" && approveCollabMatch) {
    try {
      const task = ctx.collab.approveTask(approveCollabMatch[1]);
      ctx.scheduleBroadcast();
      return jsonResponse(task);
    } catch (err: any) {
      return jsonResponse({ error: err.message || "Failed to approve task" }, 400);
    }
  }

  const retryCollabMatch = url.pathname.match(/^\/api\/collab\/tasks\/([^/]+)\/retry$/);
  if (req.method === "POST" && retryCollabMatch) {
    let body: any = {};
    try {
      body = await req.json();
    } catch {}
    try {
      const task = await ctx.collab.retryTask(retryCollabMatch[1], body.feedback);
      ctx.scheduleBroadcast();
      return jsonResponse(task);
    } catch (err: any) {
      return jsonResponse({ error: err.message || "Failed to retry task" }, 400);
    }
  }

  const followupCollabMatch = url.pathname.match(/^\/api\/collab\/tasks\/([^/]+)\/followup$/);
  if (req.method === "POST" && followupCollabMatch) {
    let body: any = {};
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }
    if (!body.message) {
      return jsonResponse({ error: "Follow-up message is required" }, 400);
    }
    try {
      const task = await ctx.collab.followupTask(
        followupCollabMatch[1],
        body.message,
        body.targetKey,
      );
      ctx.scheduleBroadcast();
      return jsonResponse(task);
    } catch (err: any) {
      return jsonResponse({ error: err.message || "Failed to submit follow-up" }, 400);
    }
  }

  const collabMatch = url.pathname.match(/^\/api\/collab\/tasks\/([^/]+)$/);
  if (req.method === "GET" && collabMatch) {
    const task = ctx.collab.getTask(collabMatch[1]);
    if (!task) return jsonResponse({ error: "Collaboration task not found" }, 404);
    return jsonResponse(task);
  }
  return null;
};
