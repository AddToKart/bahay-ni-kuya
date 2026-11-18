// Hamon recovery paths: cancel, approve, retry, follow-up and session-error handling.
import { audit } from "../../core/audit.ts";
import { log } from "../../core/log.ts";
import type { CollabSubtask, CollabTask } from "../../types";
import type { CollabContext } from "./engine.ts";

export function cancelTask(ctx: CollabContext, id: string): boolean {
  const task = ctx.tasks.get(id);
  if (!task) return false;
  if (task.status === "done" || task.status === "failed") return false;

  task.status = "canceled";
  task.completedAt = Date.now();
  if (ctx.activeTaskId === id) ctx.activeTaskId = null;

  for (const m of task.members) {
    m.state = "done";
    const rec = ctx.housemates.get(m.key);
    if (rec) {
      rec.state = "idle";
      void ctx.housemates.abortSession(rec.sessionId).catch(() => undefined);
    }
    ctx.store.ingest({
      harness: "opencode",
      sessionId: m.sessionId,
      type: "collab_completed",
      state: "idle",
    });
  }

  const cancelMsg = `Collaboration challenge canceled: "${task.goal.slice(0, 40)}".`;
  ctx.announce(cancelMsg);
  task.log.push({ agent: "kuya", name: "Kuya", text: `❌ CANCELED: ${cancelMsg}`, ts: Date.now() });
  return true;
}

export function approveTask(ctx: CollabContext, id: string): CollabTask {
  const task = ctx.tasks.get(id);
  if (!task) throw new Error("Collaboration task not found");
  task.status = "done";
  task.completedAt = Date.now();
  task.currentStep = "done";
  if (ctx.activeTaskId === id) ctx.activeTaskId = null;

  if (task.subtasks) {
    for (const st of task.subtasks) {
      st.completed = true;
    }
  }

  for (const m of task.members) {
    m.state = "done";
    delete m.lastError;
    const rec = ctx.housemates.get(m.key);
    if (rec) {
      rec.state = "idle";
      delete rec.lastError;
      delete rec.errorTimestamp;
      void ctx.housemates.dismissCall(m.key).catch(() => undefined);
    }
    ctx.store.ingest({
      harness: "opencode",
      sessionId: m.sessionId,
      type: "collab_completed",
      state: "idle",
    });
  }

  const winMsg = `Kuya has approved and marked the challenge complete: "${task.goal.slice(0, 40)}"! Outstanding work, team! 🎉`;
  ctx.announce(winMsg);
  task.log.push({ agent: "kuya", name: "Kuya", text: `✅ APPROVED BY KUYA: ${winMsg}`, ts: Date.now() });
  audit("kuya", "collab_approved", task.id, { goal: task.goal });
  return task;
}

/** Handles unexpected errors, rate limits (429), or token exhaustion from an OpenCode housemate */
export async function handleSessionError(
  ctx: CollabContext,
  sessionId: string,
  errorText: string,
): Promise<boolean> {
  const task = ctx.getActiveTask();
  if (!task || (task.status !== "running" && task.status !== "blocked")) return false;
  const member = task.members.find((m) => m.sessionId === sessionId);
  if (!member) return false;

  const cleanError = errorText.trim() || "Unknown error occurred";
  member.state = "error";
  member.lastError = cleanError;

  const rec = ctx.housemates.get(member.key);
  if (rec) {
    rec.state = "error";
    rec.lastError = cleanError;
    rec.errorTimestamp = Date.now();
    rec.currentAction = `Error: ${cleanError.slice(0, 60)}`;
  }

  let errorCategory = "Agent Execution Error";
  if (/free\s*usage\s*limit|usage\s*limit\s*reached/i.test(cleanError)) {
    errorCategory = "Free Usage Limit Reached (Provider Quota)";
  } else if (/rate\s*limit|429/i.test(cleanError)) {
    errorCategory = "Rate Limit Reached (HTTP 429)";
  } else if (/token|quota|credit|balance|exhaust/i.test(cleanError)) {
    errorCategory = "Out of Tokens / Quota Exceeded";
  } else if (/ProviderModelNotFoundError|Model not found/i.test(cleanError)) {
    errorCategory = "Model Not Found / Configuration Error";
  } else if (/timeout/i.test(cleanError)) {
    errorCategory = "Request Timeout";
  }

  let tip = "💡 Tip: Check if the model ID, provider, and credentials are valid in OpenCode. You can click 'Retry Hamon' to retry.";
  if (errorCategory.includes("Free Usage Limit") || errorCategory.includes("Rate Limit") || errorCategory.includes("Quota") || errorCategory.includes("Tokens")) {
    tip = "💡 Tip: Provider daily free tier quota or token rate limit reached. Switch housemates to another model/provider in the summon panel (e.g. Gemini, Groq, or OpenCode Go), or retry after the provider window resets.";
  } else if (errorCategory.includes("Model Not Found")) {
    tip = "💡 Tip: The model ID was not found by the provider. Please evict this housemate and re-summon with a valid model ID.";
  }

  ctx.announce(`⚠️ Problem with ${member.name} (${member.agent}): [${errorCategory}] ${cleanError}`);
  task.log.push({
    agent: "kuya",
    name: "Kuya",
    text: `🛑 AGENT ERROR [${member.name} - ${member.agent}]:\nCategory: ${errorCategory}\nDetails: ${cleanError}\n\n${tip}`,
    ts: Date.now(),
  });

  ctx.store.ingest({
    harness: "opencode",
    sessionId: member.sessionId,
    type: "error",
    state: "error",
    error: cleanError,
    currentAction: `Error: ${errorCategory}`,
  });

  const activeBuilders = task.members.filter((m) => !m.isVerifier);
  const allBuildersErrored = activeBuilders.every(
    (b) => b.state === "error" || b.state === "blocked" || b.state === "done",
  );
  if (allBuildersErrored && activeBuilders.some((b) => b.state === "error")) {
    task.status = "blocked";
    task.currentStep = "blocked";
    ctx.announce(`🛑 Collaboration challenge halted due to a housemate error. Kuya can retry or reassign.`);
  }

  return true;
}

export async function retryTask(
  ctx: CollabContext,
  id: string,
  feedback?: string,
): Promise<CollabTask> {
  const task = ctx.tasks.get(id);
  if (!task) throw new Error("Collaboration task not found");

  task.maxAttempts = Math.max(task.maxAttempts + 1, task.attempt + 1);
  task.status = "running";
  ctx.activeTaskId = id;

  const builder = task.members.find((m) => !m.isVerifier) || task.members[0];
  task.activeMemberKey = builder.key;
  task.currentStep = "building";

  // Dismiss builder from confession if called
  await ctx.housemates.dismissCall(builder.key).catch(() => undefined);

  for (const m of task.members) {
    delete m.lastError;
    const isWorking = m.key === builder.key;
    m.state = isWorking ? "working" : "standby";
    const rec = ctx.housemates.get(m.key);
    if (rec) {
      delete rec.lastError;
      delete rec.errorTimestamp;
      rec.state = isWorking ? "working" : "standby";
      rec.currentAction = isWorking ? "Working on task" : "standby";
    }
    ctx.store.ingest({
      harness: "opencode",
      sessionId: m.sessionId,
      type: "collab_step",
      state: isWorking ? "working" : "standby",
      title: isWorking
        ? `[Lingguhang Hamon Retry] ${m.name} Fixing (${task.attempt}/${task.maxAttempts})`
        : `[Lingguhang Hamon] ${m.name} Standby`,
    });
  }

  // If task is in Rush Mode, resume parallel builders
  if (task.rushMode && task.subtasks && task.subtasks.length > 0) {
    const unfinished = task.subtasks.filter((s) => !s.completed);
    const targetSubtasks = unfinished.length > 0 ? unfinished : task.subtasks;
    for (const st of targetSubtasks) {
      st.completed = false;
      const b = task.members.find((m) => m.key === st.memberKey);
      if (b) {
        b.state = "working";
        const rec = ctx.housemates.get(b.key);
        if (rec) {
          delete rec.lastError;
          delete rec.errorTimestamp;
          rec.state = "working";
          rec.currentAction = "Working on subtask";
        }
        await ctx.promptRushBuilder(task, b, st);
      }
    }
    const rushRetryNotice = `Rush Mode resumed by Kuya! All builders are actively working in parallel again!`;
    ctx.announce(rushRetryNotice);
    task.log.push({
      agent: "kuya",
      name: "Kuya",
      text: `🔄 RUSH MODE RETRY AUTHORIZED BY KUYA: ${rushRetryNotice}${feedback ? `\nKuya's Guidance: ${feedback}` : ""}`,
      ts: Date.now(),
    });
    return task;
  }

  const retryNotice = `Challenge reopened for new attempt (${task.attempt}/${task.maxAttempts})! ${builder.name}, please begin fixing!`;
  ctx.announce(retryNotice);
  task.log.push({
    agent: "kuya",
    name: "Kuya",
    text: `🔄 RETRY AUTHORIZED BY KUYA: ${retryNotice}${feedback ? `\nKuya's Guidance: ${feedback}` : ""}`,
    ts: Date.now(),
  });

  await ctx.promptActiveMember(
    task,
    builder,
    feedback ? `Kuya's Guidance for this retry:\n${feedback}` : undefined,
  );

  return task;
}

export async function followupTask(
  ctx: CollabContext,
  id: string,
  message: string,
  targetKey?: string,
): Promise<CollabTask> {
  const task = ctx.tasks.get(id);
  if (!task) throw new Error("Collaboration task not found");
  const cleanMsg = message.trim();
  if (!cleanMsg) throw new Error("Follow-up message cannot be empty");

  task.status = "running";
  ctx.activeTaskId = id;

  if (targetKey === "all") {
    const builders = task.members.filter((m) => !m.isVerifier);
    const targetBuilders = builders.length > 0 ? builders : task.members;

    // Dismiss all builders from confession if called
    for (const b of targetBuilders) {
      await ctx.housemates.dismissCall(b.key).catch(() => undefined);
    }

    // Decompose follow-up among all builders
    let subtasks: CollabSubtask[] = [];
    if (task.rushMode && targetBuilders.length >= 2) {
      subtasks = await ctx.decomposeWithKuya(cleanMsg, task.cwd, targetBuilders, task.kuyaConfig);
    } else {
      subtasks = targetBuilders.map((b, idx) => ({
        memberKey: b.key,
        memberName: b.name,
        agent: b.agent,
        title: `Follow-up Directive #${idx + 1}`,
        instructions: cleanMsg,
        assignedFiles: [],
        completed: false,
      }));
    }

    task.subtasks = subtasks;
    task.currentStep = "building";

    for (const m of task.members) {
      delete m.lastError;
      const isTarget = targetBuilders.some((b) => b.key === m.key);
      m.state = isTarget ? "working" : "standby";
      const rec = ctx.housemates.get(m.key);
      if (rec) {
        delete rec.lastError;
        delete rec.errorTimestamp;
        rec.state = isTarget ? "working" : "standby";
        rec.currentAction = isTarget ? "Working on follow-up directive" : "standby";
      }
      ctx.store.ingest({
        harness: "opencode",
        sessionId: m.sessionId,
        type: "collab_step",
        state: isTarget ? "working" : "standby",
        title: isTarget
          ? `[Lingguhang Hamon] ${m.name} Follow-up Directive`
          : `[Lingguhang Hamon] ${m.name} Standby`,
      });
    }

    const note = `Kuya dispatched team follow-up directive to all builders: "${cleanMsg}"`;
    ctx.announce(note);
    task.log.push({
      agent: "kuya",
      name: "Kuya",
      text: `👥 KUYA'S TEAM FOLLOW-UP DIRECTIVE:\n${cleanMsg}\n\nDecomposed to ${targetBuilders.length} builders:\n${subtasks.map((s) => `• 🦫 ${s.memberName} [${s.title}]: ${s.instructions}`).join("\n")}`,
      ts: Date.now(),
    });

    // Prompt all target builders in parallel
    for (const b of targetBuilders) {
      const sub = subtasks.find((s) => s.memberKey === b.key);
      await ctx.promptRushBuilder(task, b, sub);
    }

    return task;
  }

  let targetMember = targetKey ? task.members.find((m) => m.key === targetKey) : undefined;
  if (!targetMember) {
    targetMember = task.members.find((m) => !m.isVerifier) || task.members[0];
  }

  task.activeMemberKey = targetMember.key;
  task.currentStep = targetMember.isVerifier ? "verifying" : "building";

  // Dismiss target from confession room if currently called
  await ctx.housemates.dismissCall(targetMember.key).catch(() => undefined);

  // If subtasks exist, update target member's subtask
  if (task.subtasks) {
    const existingSub = task.subtasks.find((s) => s.memberKey === targetMember.key);
    if (existingSub) {
      existingSub.completed = false;
      existingSub.instructions = cleanMsg;
    }
  }

  for (const m of task.members) {
    delete m.lastError;
    const isWorking = m.key === targetMember.key;
    m.state = isWorking ? "working" : "standby";
    const rec = ctx.housemates.get(m.key);
    if (rec) {
      delete rec.lastError;
      delete rec.errorTimestamp;
      rec.state = isWorking ? "working" : "standby";
      rec.currentAction = isWorking ? "Working on follow-up" : "standby";
    }
    ctx.store.ingest({
      harness: "opencode",
      sessionId: m.sessionId,
      type: "collab_step",
      state: isWorking ? "working" : "standby",
      title: isWorking
        ? `[Lingguhang Hamon] ${m.name} Follow-up`
        : `[Lingguhang Hamon] ${m.name} Standby`,
    });
  }

  const note = `New guidance from Kuya for ${targetMember.name}: "${cleanMsg}"`;
  ctx.announce(note);
  task.log.push({
    agent: "kuya",
    name: "Kuya",
    text: `📝 KUYA'S FOLLOW-UP:\n${cleanMsg}`,
    ts: Date.now(),
  });

  const client = ctx.supervisor.client;
  if (client) {
    const rec = ctx.housemates.get(targetMember.key);
    if (rec) {
      const fullPrompt = [
        `[KUYA'S FOLLOW-UP INSTRUCTION - LINGGUHANG HAMON]`,
        `Task Goal: ${task.goal}`,
        `New Instruction from Kuya:`,
        cleanMsg,
        ``,
        `Please proceed to address Kuya's request in the codebase.`,
        `When complete, summarize your changes and report back.`,
      ].join("\n");

      void client
        .promptAsync(rec.sessionId, rec.directory, {
          message: fullPrompt,
          agent: rec.agent,
          model: {
            providerID: rec.provider,
            modelID: rec.model,
            ...(rec.variant ? { variant: rec.variant } : {}),
          },
        })
        .catch((err: unknown) => {
          log(`collab: promptAsync followup failed for ${targetMember.name}: ${String(err)}`);
        });
    }
  }

  return task;
}
