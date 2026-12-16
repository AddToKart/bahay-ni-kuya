// The SSE event pipeline: opencode events -> store ingests and housemate state updates.
//
// Rule 11: child sessions are only observed from the stream (guest arrivals/leaves); this module
// never creates a session and never passes parentID.
import type { OpenCodeEvent, OpenCodeSession } from "../../opencode-client";
import { log } from "../../core/log.ts";
import { HARNESS, MIN_GUEST_VISIBLE_MS, modelString } from "./state.ts";
import { drainQueue } from "./turns.ts";
import type { HousemateContext } from "./types.ts";

export async function handleEvent(
  ctx: HousemateContext,
  event: OpenCodeEvent,
): Promise<void> {
  const p = (event.properties ?? {}) as Record<string, any>;
  switch (event.type) {
    case "session.created": {
      const info = p.info as OpenCodeSession | undefined;
      if (!info?.id) break;
      if (info.parentID) {
        ctx.state.guestHost.set(info.id, info.parentID);
        ctx.store.updateSessionMeta(HARNESS, info.id, {
          agent: info.agent,
          model: modelString(info),
          cost: info.cost,
          tokens: info.tokens,
        });
        ctx.store.ingest({
          harness: HARNESS,
          type: "guest_arrived",
          guestKey: info.id,
          hostKey: info.parentID,
        });
        const parentKey = ctx.state.sessionToKey.get(info.parentID);
        if (parentKey) {
          const host = ctx.state.recs.get(parentKey);
          if (host) host.guests.push(info.id);
        }
      }
      break;
    }
    case "session.updated": {
      const info = p.info as OpenCodeSession | undefined;
      if (!info?.id) break;
      ctx.store.updateSessionMeta(HARNESS, info.id, {
        agent: info.agent,
        model: modelString(info),
        cost: info.cost,
        tokens: info.tokens,
      });
      const key = ctx.state.sessionToKey.get(info.id);
      if (key) {
        const rec = ctx.state.recs.get(key);
        if (rec) {
          rec.cost = info.cost ?? rec.cost;
          rec.tokens = info.tokens ?? rec.tokens;
        }
      }
      break;
    }
    case "session.status": {
      const sid = typeof p.sessionID === "string" ? p.sessionID : "";
      const status = p.status as
        | { type?: string; message?: string }
        | undefined;
      if (!sid || !status) break;
      const key = ctx.state.sessionToKey.get(sid);
      if (key) {
        const rec = ctx.state.recs.get(key);
        if (rec && (rec.state === "called" || ctx.state.callActive.has(key))) {
          if (status.type === "busy") {
            ctx.state.activeTurns.add(key);
          } else if (status.type === "idle") {
            ctx.state.activeTurns.delete(key);
            drainQueue(ctx);
          }
          break;
        }
        if (status.type === "busy") {
          if (rec) {
            rec.state = "working";
            // A new turn supersedes whatever the previous one failed with.
            delete rec.lastError;
            delete rec.errorTimestamp;
          }
          ctx.state.activeTurns.add(key);
          ctx.store.ingest({
            harness: HARNESS,
            type: "task_started",
            sessionId: sid,
            title: key,
          });
        } else if (status.type === "idle") {
          if (ctx.isSessionInCollab?.(sid)) {
            // Collab turns must only complete on genuine session.idle events, never transient session.status idle
            break;
          }
          if (rec) rec.state = "idle";
          ctx.state.activeTurns.delete(key);
          ctx.state.callActive.delete(key);
          ctx.store.ingest({
            harness: HARNESS,
            type: "task_completed",
            sessionId: sid,
          });
          drainQueue(ctx);
        } else if (
          (status.type === "retry" ||
            status.type === "error" ||
            status.type === "failed") &&
          key
        ) {
          const errorMsg = status.message || `Session status: ${status.type}`;
          const isHardError =
            status.type === "error" ||
            status.type === "failed" ||
            /rate\s*limit|429|quota|token|credit/i.test(errorMsg);
          // OpenCode retries transient failures itself; that is progress, not an error.
          if (!isHardError) {
            if (rec) rec.currentAction = `Retrying: ${errorMsg.slice(0, 60)}`;
            break;
          }
          if (rec) {
            rec.lastError = errorMsg;
            rec.errorTimestamp = Date.now();
            rec.state = "error";
            rec.currentAction = `Error: ${errorMsg.slice(0, 60)}`;
          }
          ctx.store.ingest({
            harness: HARNESS,
            type: "error",
            sessionId: sid,
            error: errorMsg,
          });
          if (ctx.onSessionError) {
            void ctx.onSessionError(sid, errorMsg);
          }
        }
      } else if (ctx.state.guestHost.has(sid) && status.type === "idle") {
        scheduleGuestLeft(ctx, sid);
      }
      break;
    }
    case "session.idle": {
      const sid = typeof p.sessionID === "string" ? p.sessionID : "";
      if (!sid) break;
      // A finished or cancelled turn cannot still be waiting on an answer
      for (const [id, route] of ctx.state.questions) {
        if (route.sessionId !== sid) continue;
        ctx.state.questions.delete(id);
        ctx.store.withdrawQuestion(id);
      }
      const key = ctx.state.sessionToKey.get(sid);
      if (key) {
        const rec = ctx.state.recs.get(key);
        const taskId = ctx.state.sessionToTaskId.get(sid);
        if (taskId) {
          ctx.state.sessionToTaskId.delete(sid);
          ctx.onTaskCompleted?.(taskId, 0);
        }
        if (ctx.onSessionIdle) {
          const handled = await ctx.onSessionIdle(sid);
          if (handled) {
            ctx.state.activeTurns.delete(key);
            drainQueue(ctx);
            break;
          }
        }
        if (rec && (rec.state === "called" || ctx.state.callActive.has(key))) {
          ctx.state.activeTurns.delete(key);
          drainQueue(ctx);
          break;
        }
        if (ctx.isSessionInCollab?.(sid)) {
          ctx.state.activeTurns.delete(key);
          drainQueue(ctx);
          break;
        }
        ctx.state.activeTurns.delete(key);
        ctx.state.callActive.delete(key);
        // OpenCode 2 reports the end of a turn only through this event
        if (rec) {
          if (rec.state !== "error") rec.state = "idle";
          rec.currentAction = undefined;
        }
        ctx.store.ingest({
          harness: HARNESS,
          type: "task_completed",
          sessionId: sid,
          currentAction: "",
        });
        drainQueue(ctx);
      } else if (ctx.state.guestHost.has(sid)) {
        scheduleGuestLeft(ctx, sid);
      }
      break;
    }
    case "session.error": {
      const sid = typeof p.sessionID === "string" ? p.sessionID : "";
      if (sid && ctx.state.sessionToKey.has(sid)) {
        const key = ctx.state.sessionToKey.get(sid);
        const rec = key ? ctx.state.recs.get(key) : undefined;
        let errorMsg = "";
        const rawErr = p.error || (p as any).err;
        if (typeof rawErr === "string" && rawErr.trim()) {
          errorMsg = rawErr.trim();
        } else if (typeof rawErr?.error === "string" && rawErr.error.trim()) {
          errorMsg = rawErr.error.trim();
        } else if (typeof rawErr?.message === "string" && rawErr.message.trim()) {
          errorMsg = rawErr.message.trim();
        } else if (typeof rawErr?.data?.message === "string" && rawErr.data.message.trim()) {
          errorMsg = rawErr.data.message.trim();
        } else if (typeof rawErr?.data?.error === "string" && rawErr.data.error.trim()) {
          errorMsg = rawErr.data.error.trim();
        } else if (typeof (p as any).message === "string" && (p as any).message.trim()) {
          errorMsg = (p as any).message.trim();
        } else if (typeof rawErr?.cause === "string" && rawErr.cause.trim()) {
          errorMsg = rawErr.cause.trim();
        } else if (typeof (p as any).cause === "string" && (p as any).cause.trim()) {
          errorMsg = (p as any).cause.trim();
        } else if (rawErr && typeof rawErr === "object") {
          try {
            const str = JSON.stringify(rawErr);
            if (str && str !== "{}" && str !== "[]") errorMsg = str;
          } catch {}
        }

        // If error message is still generic or empty, inspect recent messages from OpenCode client
        if (!errorMsg || errorMsg === "OpenCode session error") {
          if (rec && ctx.supervisor.client) {
            try {
              const msgs = await ctx.supervisor.client.messages(sid, rec.directory);
              if (Array.isArray(msgs)) {
                for (let i = msgs.length - 1; i >= 0; i--) {
                  const m = msgs[i];
                  if (m.error) {
                    errorMsg = typeof m.error === "string" ? m.error : m.error.message || JSON.stringify(m.error);
                    break;
                  }
                  if (Array.isArray(m.parts)) {
                    for (const pt of m.parts) {
                      if (pt.type === "error" || pt.error) {
                        errorMsg = typeof pt.error === "string" ? pt.error : pt.text || pt.error?.message || "Model execution error";
                        break;
                      }
                      if (
                        typeof pt.text === "string" &&
                        /rate\s*limit|quota exceeded|out of tokens|429 too many|free usage limit|APICallError/i.test(pt.text)
                      ) {
                        errorMsg = pt.text;
                        break;
                      }
                    }
                  }
                  if (errorMsg) break;
                }
              }
            } catch {}
          }
        }
        if (!errorMsg) errorMsg = "OpenCode session error";
        log(`housemates: session.error for ${key} (${sid}): ${errorMsg}`);
        // A failed turn emits no idle event, so release its turn slot here.
        if (key) ctx.state.activeTurns.delete(key);
        drainQueue(ctx);
        if (rec) {
          rec.state = "error";
          rec.lastError = errorMsg;
          rec.errorTimestamp = Date.now();
          rec.currentAction = `Error: ${errorMsg.slice(0, 60)}`;
          if (!rec.recentActivities) rec.recentActivities = [];
          rec.recentActivities.push({
            id: `act_${Date.now()}_err`,
            type: "error",
            title: "Session Error",
            detail: errorMsg,
            ts: Date.now(),
          });
        }
        const taskId = ctx.state.sessionToTaskId.get(sid);
        if (taskId) {
          ctx.state.sessionToTaskId.delete(sid);
          ctx.onTaskCompleted?.(taskId, 1);
        }
        ctx.store.ingest({
          harness: HARNESS,
          type: "error",
          sessionId: sid,
          error: errorMsg,
        });
        if (ctx.onSessionError) {
          void ctx.onSessionError(sid, errorMsg);
        }
      }
      break;
    }
    case "session.deleted": {
      const sid = typeof p.sessionID === "string" ? p.sessionID : "";
      if (!sid) break;
      if (ctx.state.sessionToKey.has(sid)) {
        ctx.store.ingest({
          harness: HARNESS,
          type: "session_end",
          sessionId: sid,
        });
        const key = ctx.state.sessionToKey.get(sid);
        if (key) {
          ctx.state.recs.delete(key);
          ctx.state.sessionToKey.delete(sid);
        }
      } else if (ctx.state.guestHost.has(sid)) {
        scheduleGuestLeft(ctx, sid);
      }
      break;
    }
    case "message.part.updated": {
      const part = p.part as any;
      const msg = p.message as { role?: string } | undefined;
      const sid = typeof p.sessionID === "string" ? p.sessionID : "";
      if (!part || !sid) break;
      const key = ctx.state.sessionToKey.get(sid);
      const rec = key ? ctx.state.recs.get(key) : undefined;
      const partRole = part?.role ?? msg?.role;
      if (partRole === "user") break;

      // 1. Thought / Reasoning
      if (
        part.type === "thought" ||
        part.type === "reasoning" ||
        (typeof part.thought === "string" && part.thought)
      ) {
        const thoughtText =
          typeof part.text === "string"
            ? part.text
            : typeof part.thought === "string"
              ? part.thought
              : "";
        if (thoughtText && rec) {
          rec.currentThought = thoughtText;
          rec.currentAction = "Thinking & analyzing...";
          if (!rec.recentActivities) rec.recentActivities = [];
          const lastAct = rec.recentActivities[rec.recentActivities.length - 1];
          if (lastAct && lastAct.type === "thought" && Date.now() - lastAct.ts < 4000) {
            lastAct.detail = thoughtText;
            lastAct.ts = Date.now();
          } else {
            rec.recentActivities.push({
              id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              type: "thought",
              title: "Thought Process",
              detail: thoughtText,
              ts: Date.now(),
            });
            if (rec.recentActivities.length > 60) rec.recentActivities.shift();
          }
          ctx.store.ingest({
            harness: HARNESS,
            type: "state",
            sessionId: sid,
            currentAction: rec.currentAction,
            currentThought: thoughtText.slice(0, 300),
          });
        }
      }

      // 2. Tool / File Edit / Command
      else if (part.type === "tool" && (part.tool || part.state?.tool)) {
        const toolName = String(part.tool || part.state?.tool || "tool");
        let targetFile = "";
        let command = "";
        const input = part.input || part.args || part.parameters || part.state?.input || {};
        const output = typeof part.output === "string" ? part.output : typeof part.state?.output === "string" ? part.state.output : "";
        if (typeof input.path === "string") targetFile = input.path;
        else if (typeof input.filePath === "string") targetFile = input.filePath;
        else if (typeof input.file === "string") targetFile = input.file;
        if (typeof input.command === "string") {
          command = input.command;
          const m = command.match(/(?:>{1,2}|\btouch\s+)\s*([\w./\\-]+\.[a-zA-Z0-9]+|[\w./\\-]+)/);
          if (m && m[1] && m[1] !== "dev/null") targetFile = m[1];
        }

        if (rec) {
          rec.currentTool = toolName;
          if (targetFile) {
            if (!rec.filesEdited) rec.filesEdited = [];
            if (!rec.filesEdited.includes(targetFile)) rec.filesEdited.push(targetFile);
            rec.currentAction = `${toolName.includes("edit") || toolName.includes("write") ? "Editing" : "Inspecting"} ${targetFile}`;
          } else if (command) {
            const shortCmd = command.trim().split("\n")[0].slice(0, 50);
            rec.currentAction = `⚡ ${toolName}: ${shortCmd}`;
          } else {
            rec.currentAction = `Using tool: ${toolName}`;
          }

          if (!rec.recentActivities) rec.recentActivities = [];
          const displayTitle = targetFile
            ? `📝 ${toolName}: ${targetFile}`
            : command
              ? `⚡ ${toolName}: ${command.trim().split("\n")[0].slice(0, 50)}`
              : `Using tool: ${toolName}`;

          const displayDetail = command
            ? (output ? `Command:\n${command}\n\nOutput:\n${output}` : `Command:\n${command}`)
            : output
              ? `Input:\n${JSON.stringify(input, null, 2)}\n\nOutput:\n${output}`
              : JSON.stringify(input, null, 2);

          const lastAct = rec.recentActivities[rec.recentActivities.length - 1];
          if (lastAct && lastAct.type === (targetFile ? "patch" : command ? "command" : "tool") && Date.now() - lastAct.ts < 3000) {
            lastAct.title = displayTitle;
            lastAct.detail = displayDetail;
            lastAct.file = targetFile || lastAct.file;
            lastAct.ts = Date.now();
          } else {
            rec.recentActivities.push({
              id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              type: targetFile ? "patch" : command ? "command" : "tool",
              title: displayTitle,
              detail: displayDetail,
              file: targetFile || undefined,
              ts: Date.now(),
            });
            if (rec.recentActivities.length > 60) rec.recentActivities.shift();
          }
        }

        ctx.store.ingest({
          harness: HARNESS,
          type: "tool",
          sessionId: sid,
          tool: toolName,
          currentAction: rec?.currentAction,
          currentThought: rec?.currentThought?.slice(0, 300),
        });
      }

      // 3. Patch / File modification directly
      else if (part.type === "patch" && (part.file || part.path)) {
        const file = String(part.file || part.path);
        if (rec) {
          if (!rec.filesEdited) rec.filesEdited = [];
          if (!rec.filesEdited.includes(file)) rec.filesEdited.push(file);
          rec.currentAction = `Modifying ${file}`;
          if (!rec.recentActivities) rec.recentActivities = [];
          rec.recentActivities.push({
            id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            type: "patch",
            title: `Modified ${file}`,
            detail: typeof part.patch === "string" ? part.patch : undefined,
            file,
            ts: Date.now(),
          });
          if (rec.recentActivities.length > 60) rec.recentActivities.shift();
        }
      }

      // 4. Assistant Text (streaming response or confession chat)
      else if (part.type === "text" && part.text) {
        const activeUntil = key ? (ctx.state.callActive.get(key) ?? 0) : 0;
        if (
          key &&
          (Date.now() < activeUntil || ctx.state.recs.get(key)?.state === "called")
        ) {
          ctx.store.ingest({
            harness: HARNESS,
            type: "chat_message",
            sessionId: sid,
            role: "housemate",
            text: part.text.slice(0, 400),
          });
        }
      }
      break;
    }
    case "permission.asked": {
      const id = typeof p.id === "string" ? p.id : "";
      const sid = typeof p.sessionID === "string" ? p.sessionID : "";
      // A subagent's request belongs to its host housemate but is answered on the child session.
      const hostSid = ctx.state.guestHost.get(sid) ?? sid;
      const key = ctx.state.sessionToKey.get(hostSid);
      if (!id || !key) break;
      const rec = ctx.state.recs.get(key);
      if (
        rec &&
        (rec.autoApprove ||
          rec.permissions?.bash === "allow" ||
          rec.permissions?.["*"] === "allow")
      ) {
        const client = ctx.supervisor.client;
        if (client) {
          void client
            // "always" would save a lasting project rule, so approve each request once.
            .replyPermission(id, "once", sid)
            .catch(() => {});
          break;
        }
      }
      const meta = p.metadata as { command?: string } | undefined;
      // Shown and queued under the host so the guest is not promoted to a housemate.
      const text = meta?.command
        ? `Bash: ${meta.command}`
        : `Permission: ${String(p.permission ?? "request")}`;
      ctx.state.questions.set(id, {
        kind: "permission",
        requestId: id,
        sessionId: sid,
        directory: rec?.directory ?? "",
      });
      ctx.store.ingest({
        harness: HARNESS,
        type: "question_asked",
        sessionId: hostSid,
        housemateKey: key,
        id,
        kind: "permission",
        text: text.slice(0, 400),
        options: ["Allow once", "Reject"],
      });
      break;
    }
    case "question.asked": {
      const id = typeof p.id === "string" ? p.id : "";
      const sid = typeof p.sessionID === "string" ? p.sessionID : "";
      const hostSid = ctx.state.guestHost.get(sid) ?? sid;
      const key = ctx.state.sessionToKey.get(hostSid);
      if (!id || !key) break;
      const questions = Array.isArray(p.questions) ? p.questions : [];
      const first = questions[0] as
        | { question?: string; options?: Array<{ label?: string }> }
        | undefined;
      if (!first?.question) break;
      const options = (first.options ?? [])
        .map((option) => option.label)
        .filter((label): label is string => typeof label === "string");
      ctx.state.questions.set(id, {
        kind: "question",
        requestId: id,
        sessionId: sid,
        directory: ctx.state.recs.get(key)?.directory ?? "",
        options,
      });
      ctx.store.ingest({
        harness: HARNESS,
        type: "question_asked",
        sessionId: hostSid,
        housemateKey: key,
        id,
        kind: options.length > 0 ? "choice" : "text",
        text: first.question.slice(0, 400),
        options,
      });
      break;
    }
    case "question.replied": {
      const id = typeof p.requestID === "string" ? p.requestID : "";
      const answers = Array.isArray(p.answers)
        ? p.answers.flat().join(", ")
        : undefined;
      if (id)
        ctx.store.ingest({
          harness: HARNESS,
          type: "question_answered",
          id,
          text: answers,
        });
      break;
    }
    case "permission.replied": {
      const id = typeof p.requestID === "string" ? p.requestID : "";
      if (id)
        ctx.store.ingest({
          harness: HARNESS,
          type: "question_answered",
          id,
        });
      break;
    }
    default:
      break;
  }
}

export function scheduleGuestLeft(ctx: HousemateContext, sid: string): void {
  const hostKey = ctx.state.guestHost.get(sid);
  if (!hostKey) return;
  ctx.state.guestHost.delete(sid);
  const parentKey = ctx.state.sessionToKey.get(hostKey);
  if (parentKey) {
    const host = ctx.state.recs.get(parentKey);
    if (host) host.guests = host.guests.filter((guest) => guest !== sid);
  }
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, MIN_GUEST_VISIBLE_MS);
  void promise.then(() => {
    ctx.store.ingest({
      harness: HARNESS,
      type: "guest_left",
      guestKey: sid,
      hostKey,
    });
  });
}
