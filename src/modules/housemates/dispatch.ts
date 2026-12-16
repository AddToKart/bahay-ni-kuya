// Task dispatch, confession calls, question answers, usage and dismissal.
import { audit } from "../../audit.ts";
import { validateCwd } from "../../core/security.ts";
import type { HousemateRec, TokenUsage } from "../../types";
import { HARNESS, MAX_CONCURRENT_TURNS } from "./state.ts";
import { drainQueue, sendMessage } from "./turns.ts";
import type { HousemateContext } from "./types.ts";

/** Assign a work task to a housemate: walks them to an office desk to execute via opencode. */
export async function assignTask(
  ctx: HousemateContext,
  key: string,
  prompt: string,
  cwd?: string,
): Promise<{ taskId: string; sessionId: string }> {
  const { recs, callActive, activeTurns, sessionToTaskId } = ctx.state;
  const rec = recs.get(key);
  if (!rec) throw new Error(`unknown housemate: ${key}`);
  const client = ctx.supervisor.client;
  if (!client) throw new Error("opencode server not ready");

  const text = prompt.trim();
  if (!text) throw new Error("task prompt required");
  let executionDir = rec.directory;
  if (cwd) {
    const checked = validateCwd(cwd);
    if (!checked.ok || !checked.path) throw new Error(checked.error ?? "cwd is not allowlisted");
    executionDir = checked.path;
  }

  // Clear any active confession call since they are now dispatched to work in the office
  callActive.delete(key);
  rec.state = "working";
  activeTurns.add(key);

  const taskId = `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  sessionToTaskId.set(rec.sessionId, taskId);

  ctx.store.ingest({
    harness: HARNESS,
    sessionId: rec.sessionId,
    type: "task_started",
    state: "working",
    title: text.slice(0, 80),
    directory: executionDir,
  });

  void client
    .promptAsync(rec.sessionId, executionDir, {
      message: text,
      agent: rec.agent,
      model: {
        providerID: rec.provider,
        modelID: rec.model,
        ...(rec.variant ? { variant: rec.variant } : {}),
      },
    })
    .catch((error: unknown) => {
      ctx.store.ingest({
        harness: HARNESS,
        type: "error",
        sessionId: rec.sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
    });

  audit("kuya", "task", key, { prompt: text, directory: executionDir });
  return { taskId, sessionId: rec.sessionId };
}

export async function callHousemate(
  ctx: HousemateContext,
  key: string,
  message: string,
  when: "after-turn" | "interrupt",
): Promise<void> {
  const { recs, activeTurns, promptQueue } = ctx.state;
  const rec = recs.get(key);
  if (!rec) throw new Error(`unknown housemate: ${key}`);
  const text = message.trim().slice(0, 400);
  if (!text) throw new Error("message required");
  const client = ctx.supervisor.client;
  if (!client) throw new Error("opencode server not ready");

  if (when === "interrupt") {
    await client.abort(rec.sessionId, rec.directory).catch(() => false);
  }

  if (activeTurns.size >= MAX_CONCURRENT_TURNS) {
    promptQueue.push({ key, message: text });
    audit("kuya", "call-queued", key, { text });
    return;
  }
  await sendMessage(ctx, rec, text);
  audit("kuya", "call", key, { text, when });
}

/** Answer a question/permission through the verified opencode reply routes. */
export async function answerQuestion(
  ctx: HousemateContext,
  questionId: string,
  answer: { option?: number; text?: string },
): Promise<boolean> {
  const { questions } = ctx.state;
  const route = questions.get(questionId);
  const client = ctx.supervisor.client;
  if (!route || !client) return false;

  let ok = false;
  if (route.kind === "permission") {
    const text = (answer.text ?? "").toLowerCase();
    const reply = /always/.test(text)
      ? "always"
      : /no|hindi|reject|deny|huwag/.test(text)
        ? "reject"
        : "once";
    ok = await client.replyPermission(route.requestId, reply, route.sessionId);
  } else {
    const labels = route.options ?? [];
    const value =
      typeof answer.option === "number" && labels[answer.option]
        ? labels[answer.option]
        : (answer.text ?? "");
    ok = await client.replyQuestion(route.requestId, [[value]], route.sessionId);
  }

  if (ok) {
    questions.delete(questionId);
    ctx.store.ingest({
      harness: HARNESS,
      type: "question_answered",
      id: questionId,
      option: answer.option,
      text: answer.text,
    });
    audit("kuya", "answer", questionId, { kind: route.kind });
  }
  return ok;
}

export function getUsage(
  ctx: HousemateContext,
  key: string,
): { available: boolean; cost?: number; tokens?: TokenUsage } {
  const rec = ctx.state.recs.get(key);
  if (!rec) return { available: false };
  if (rec.tokens || typeof rec.cost === "number") {
    return { available: true, cost: rec.cost, tokens: rec.tokens };
  }
  return { available: false };
}

export async function dismissCall(
  ctx: HousemateContext,
  key: string,
): Promise<void> {
  const { recs, callActive, activeTurns } = ctx.state;
  const rec: HousemateRec | undefined = recs.get(key);
  if (!rec) return;
  callActive.delete(key);
  activeTurns.delete(key);
  const collabState = ctx.getCollabState?.(rec.sessionId);
  rec.state = collabState ?? "idle";
  ctx.store.ingest({
    harness: HARNESS,
    type: "kuya_call_ended",
    sessionId: rec.sessionId,
    housemateKey: key,
  });
  audit("kuya", "dismiss", key, {});
}

export function getSessionIdForTask(
  ctx: HousemateContext,
  taskId: string,
): string | undefined {
  for (const [sid, tid] of ctx.state.sessionToTaskId.entries()) {
    if (tid === taskId) return sid;
  }
  return undefined;
}

export async function abortSession(
  ctx: HousemateContext,
  sessionId: string,
): Promise<boolean> {
  const client = ctx.supervisor.client;
  const key = ctx.state.sessionToKey.get(sessionId);
  const rec = key ? ctx.state.recs.get(key) : undefined;
  if (!client || !rec) return false;
  return client.abort(sessionId, rec.directory).catch(() => false);
}
