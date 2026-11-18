// Prompt builders for the Hamon engine: rush-mode parallel assignment and turn-based dispatch.
import { log } from "../../core/log.ts";
import type { CollabMember, CollabSubtask, CollabTask } from "../../types";
import type { CollabContext } from "./engine.ts";

export async function promptRushBuilder(
  ctx: CollabContext,
  task: CollabTask,
  member: CollabMember,
  subtask?: CollabSubtask,
): Promise<void> {
  const client = ctx.supervisor.client;
  if (!client) throw new Error("opencode supervisor not ready");
  const rec = ctx.housemates.get(member.key);
  if (!rec) return;

  const teamList = task.members.map((m) => `- ${m.name} (OpenCode Agent: ${m.agent})`).join("\n");
  const assignedFilesStr = subtask?.assignedFiles?.length ? subtask.assignedFiles.join(", ") : "your specific domain files";

  const message = [
    `[KUYA'S LINGGUHANG HAMON - ⚡ RUSH MODE PARALLEL ASSIGNMENT]`,
    `Overall Mission Goal: ${task.goal}`,
    `Your Assigned Subtask: ${subtask?.title || "Implementation"}`,
    `Your OpenCode Agent: ${member.agent}`,
    `Team Roster:`,
    teamList,
    ``,
    `⚡ RUSH MODE PARALLEL DIRECTIVE:`,
    `You are working SIMULTANEOUSLY alongside other housemates. To prevent file collision / merge conflicts:`,
    `- STRICTLY limit your modifications and additions to your assigned files/domain: ${assignedFilesStr}.`,
    `- Do NOT overwrite or touch files belonging to other housemates.`,
    ``,
    `Detailed Instructions for ${member.name}:`,
    subtask?.instructions || task.goal,
    ``,
    `When complete, provide a concise handoff summary describing:`,
    `- What files you modified or created.`,
    `- What features or changes were implemented.`,
    `- Confirmation of completion of your assigned subtask.`,
  ].join("\n");

  task.log.push({ agent: "kuya", name: "Kuya", text: message, ts: Date.now() });

  void client
    .promptAsync(rec.sessionId, rec.directory, {
      message,
      agent: rec.agent,
      model: {
        providerID: rec.provider,
        modelID: rec.model,
        ...(rec.variant ? { variant: rec.variant } : {}),
      },
    })
    .catch((err: unknown) => {
      const errorMsg = err instanceof Error ? err.message : String(err);
      log(`collab: promptAsync failed for ${member.name}: ${errorMsg}`);
      void ctx.handleSessionError(rec.sessionId, errorMsg);
    });
}

/** Dispatches an OpenCode prompt to the active member using their native agent */
export async function promptActiveMember(
  ctx: CollabContext,
  task: CollabTask,
  member: CollabMember,
  extraPrompt?: string,
): Promise<void> {
  const client = ctx.supervisor.client;
  if (!client) throw new Error("opencode supervisor not ready");

  const rec = ctx.housemates.get(member.key);
  if (!rec) return;

  const teamList = task.members.map((m) => `- ${m.name} (OpenCode Agent: ${m.agent})`).join("\n");
  let message = "";

  if (member.isVerifier) {
    message = [
      `[KUYA'S LINGGUHANG HAMON - VERIFICATION STEP (Attempt ${task.attempt}/${task.maxAttempts})]`,
      `Overall Mission Goal: ${task.goal}`,
      `Team Roster:`,
      teamList,
      ``,
      `Recent Handoff Report from Builder:`,
      task.lastHandoffReport || "(None provided)",
      ``,
      `Instructions for ${member.name} (${member.agent}):`,
      `1. Using your capabilities as '${member.agent}', inspect the changes in this repository.`,
      `2. Run tests and validations (e.g. bun test, npm test, or your testing tools).`,
      `3. If all tests PASS and the goal is satisfied, end your reply with:`,
      `   VERIFICATION_PASSED: <summary of tests run and verified>`,
      `4. If any tests FAIL or bugs are found, end your reply with:`,
      `   VERIFICATION_FAILED: <exact error output, failing file, and description of what broke>`,
    ].join("\n");
  } else {
    // Builder / Developer
    const builders = task.members.filter((m) => !m.isVerifier);
    const isRelay = builders.length > 1 && builders[0].key !== member.key;
    const priorBuilder = isRelay ? builders[builders.findIndex((m) => m.key === member.key) - 1] : null;

    let builderContext = "";
    if (task.attempt > 1) {
      builderContext = `[BUG FIX ROUND ${task.attempt}/${task.maxAttempts}]\nThe verification agent found the following issues:\n${extraPrompt || task.lastHandoffReport}\n`;
    } else if (isRelay && task.lastHandoffReport) {
      builderContext = `[BUILDER RELAY - PREVIOUS WORK]\n${priorBuilder?.name || "Previous housemate"} (${priorBuilder?.agent || "builder"}) completed their part with this handoff summary:\n${task.lastHandoffReport}\n\nPlease build upon their work and contribute your specialized capabilities to complete the mission goal.\n`;
    }

    const nextBuilderIndex = builders.findIndex((m) => m.key === member.key) + 1;
    const nextMember = nextBuilderIndex < builders.length
      ? builders[nextBuilderIndex]
      : task.members.find((m) => m.isVerifier);

    const nextActionPrompt = nextMember
      ? (nextMember.isVerifier
          ? `- What the next housemate (${nextMember.name} [${nextMember.agent}]) should test or check.`
          : `- What the next housemate (${nextMember.name} [${nextMember.agent}]) should build upon or style.`)
      : `- Summary of completed work for Kuya's inspection.`;

    message = [
      `[KUYA'S LINGGUHANG HAMON - COLLABORATION TASK]`,
      `Overall Mission Goal: ${task.goal}`,
      `Your OpenCode Agent: ${member.agent}`,
      `Team Roster:`,
      teamList,
      ``,
      builderContext,
      `Instructions for ${member.name}:`,
      `Use your '${member.agent}' agent capabilities in this repository to achieve the mission goal.`,
      `When complete, provide a concise handoff summary describing:`,
      `- What files you modified or created.`,
      `- What features, styling, or fixes were implemented.`,
      nextActionPrompt,
    ].join("\n");
  }

  task.log.push({ agent: "kuya", name: "Kuya", text: message, ts: Date.now() });

  void client
    .promptAsync(rec.sessionId, rec.directory, {
      message,
      agent: rec.agent, // Native OpenCode custom agent!
      model: {
        providerID: rec.provider,
        modelID: rec.model,
        ...(rec.variant ? { variant: rec.variant } : {}),
      },
    })
    .catch((err: unknown) => {
      const errorMsg = err instanceof Error ? err.message : String(err);
      log(`collab: promptAsync failed for ${member.name}: ${errorMsg}`);
      void ctx.handleSessionError(rec.sessionId, errorMsg);
    });
}
