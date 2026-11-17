// Headless task dispatch (OpenCode runner) + status/cancel.
import { jsonResponse } from "../respond.ts";
import { isAuthenticated, validateCwd } from "../../core/security.ts";
import type { Route } from "./types.ts";

export const tasksRoute: Route = async (req, url, ctx) => {
  if (!url.pathname.startsWith("/api/tasks")) return null;
  if (!isAuthenticated(req)) {
    return jsonResponse({ error: "Unauthorized: invalid or missing bearer token" }, 401);
  }

  if (req.method === "POST" && url.pathname === "/api/tasks") {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }
    const { harness, prompt, cwd, callerHarness, caller_harness, depth, parentTaskId, parent_task_id } =
      body;
    if (!harness || !prompt) {
      return jsonResponse({ error: "harness and prompt are required" }, 400);
    }
    if (harness !== "opencode") {
      return jsonResponse({ error: `Unknown harness: ${harness}` }, 400);
    }
    const cwdValidation = validateCwd(cwd);
    if (!cwdValidation.ok) {
      return jsonResponse({ error: cwdValidation.error }, 400);
    }

    if (body.housemateKey) {
      const hmKey = String(body.housemateKey);
      const hm = ctx.housemates.get(hmKey);
      if (hm) {
        try {
          const res = await ctx.housemates.assignTask(hmKey, prompt, cwdValidation.path!);
          const record = ctx.dispatcher.recordExternalTask(
            res.taskId,
            "opencode",
            prompt,
            cwdValidation.path!,
          );
          ctx.scheduleBroadcast();
          return jsonResponse(record, 201);
        } catch (err: any) {
          return jsonResponse(
            { error: err.message || "Failed to submit task to housemate" },
            400,
          );
        }
      }
    }

    try {
      const caller = callerHarness || caller_harness;
      const taskDepth = typeof depth === "number" ? depth : depth ? parseInt(depth, 10) : 0;
      const parentId = parentTaskId || parent_task_id;
      const task = ctx.dispatcher.submitTask(
        harness,
        prompt,
        cwdValidation.path!,
        caller,
        taskDepth,
        parentId,
      );
      ctx.scheduleBroadcast();
      return jsonResponse(task, 201);
    } catch (err: any) {
      return jsonResponse({ error: err.message || "Failed to submit task" }, 400);
    }
  }

  if (req.method === "GET" && url.pathname === "/api/tasks") {
    return jsonResponse(ctx.dispatcher.getTasks());
  }

  const cancelMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
  if (req.method === "POST" && cancelMatch) {
    const canceled = ctx.dispatcher.cancelTask(cancelMatch[1]);
    ctx.scheduleBroadcast();
    return jsonResponse({ ok: canceled, status: canceled ? "canceled" : "failed_to_cancel" });
  }

  const taskMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)$/);
  if (req.method === "GET" && taskMatch) {
    const task = ctx.dispatcher.getTask(taskMatch[1]);
    if (!task) return jsonResponse({ error: "Task not found" }, 404);
    return jsonResponse(task);
  }
  return null;
};
