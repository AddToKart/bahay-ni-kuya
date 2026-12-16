// CollabManager: Multi-housemate collaboration ("Lingguhang Hamon")
// Coordinates up to 4 OpenCode housemates using their actual OpenCode agents
// (e.g. custom agents like "tester", "build", "qa", etc.) in an autonomous test-fix pipeline:
// Builder/Coder -> Tester/Verifier -> Self-Healing Retry Loop -> Kuya Circuit Breaker.
//
// This module owns the state machine and the task registry. Prompt builders live in rush.ts,
// recovery operations (cancel/approve/retry/followup/errors) live in recovery.ts.
import { audit } from "../../core/audit.ts";
import { validateCwd } from "../../core/security.ts";
import { log } from "../../core/log.ts";
import type { Store } from "../../store";
import type { SessionState } from "../../types";
import type { Housemates } from "../../housemates.ts";
import type { OpenCodeSupervisor } from "../../opencode-supervisor";
import type {
  CollabMember,
  CollabMemberInput,
  CollabSubtask,
  CollabTask,
  KuyaConfig,
} from "../../types.ts";
import { decomposeWithKuya } from "./kuya.ts";
import { getCompletedTurnResponse as readCompletedTurn } from "./report.ts";
import {
  approveTask,
  cancelTask,
  followupTask,
  handleSessionError,
  retryTask,
} from "./recovery.ts";
import { promptActiveMember, promptRushBuilder } from "./rush.ts";

export function isVerifierAgent(agentName: string): boolean {
  const name = (agentName || "").toLowerCase();
  return (
    name.includes("test") ||
    name.includes("qa") ||
    name.includes("review") ||
    name.includes("eval") ||
    name.includes("check") ||
    name.includes("audit")
  );
}

/** Members the collab slices need from the manager (avoids a runtime import cycle). */
export interface CollabContext {
  store: Store;
  housemates: Housemates;
  supervisor: OpenCodeSupervisor;
  tasks: Map<string, CollabTask>;
  activeTaskId: string | null;
  announce(text: string): void;
  getActiveTask(): CollabTask | null;
  handleSessionError(sessionId: string, errorText: string): Promise<boolean>;
  decomposeWithKuya(
    goal: string,
    cwd: string,
    builders: CollabMember[],
    kuyaConfig?: KuyaConfig,
  ): Promise<CollabSubtask[]>;
  getCompletedTurnResponse(sessionId: string, directory: string): Promise<string | null>;
  promptActiveMember(task: CollabTask, member: CollabMember, extraPrompt?: string): Promise<void>;
  promptRushBuilder(task: CollabTask, member: CollabMember, subtask?: CollabSubtask): Promise<void>;
}

export class CollabManager implements CollabContext {
  readonly tasks = new Map<string, CollabTask>();
  activeTaskId: string | null = null;
  onAnnounce?: (line: string) => void;

  constructor(
    readonly store: Store,
    readonly housemates: Housemates,
    readonly supervisor: OpenCodeSupervisor,
  ) {
    this.housemates.onSessionError = (sessionId: string, error: string) => {
      void this.handleSessionError(sessionId, error);
    };
  }

  getActiveTask(): CollabTask | null {
    if (!this.activeTaskId) return null;
    return this.tasks.get(this.activeTaskId) || null;
  }

  getTasks(): CollabTask[] {
    return Array.from(this.tasks.values()).sort((a, b) => b.createdAt - a.createdAt);
  }

  getTask(id: string): CollabTask | undefined {
    return this.tasks.get(id);
  }

  isSessionInCollab(sessionId: string): boolean {
    const task = this.getActiveTask();
    if (!task || task.status !== "running") return false;
    return task.members.some((m) => m.sessionId === sessionId);
  }

  getMemberCollabState(sessionId: string): SessionState | null {
    const task = this.getActiveTask();
    if (!task || (task.status !== "running" && task.status !== "blocked")) return null;
    const member = task.members.find((m) => m.sessionId === sessionId);
    if (!member) return null;
    if (member.state === "error") return "error";
    if (member.state === "blocked") return "blocked";
    return member.state === "working" ? "working" : "standby";
  }

  /** Starts a multi-agent collaboration task with up to 4 housemates */
  async startTask(input: {
    goal: string;
    cwd?: string;
    members: CollabMemberInput[];
    maxAttempts?: number;
    rushMode?: boolean;
    kuyaConfig?: KuyaConfig;
  }): Promise<CollabTask> {
    const goal = input.goal?.trim();
    if (!goal) throw new Error("Task goal required");
    if (!Array.isArray(input.members) || input.members.length < 2) {
      throw new Error("Collaboration requires at least 2 housemates");
    }
    if (input.members.length > 4) {
      throw new Error("Collaboration supports up to 4 housemates");
    }

    if (input.cwd) {
      const checked = validateCwd(input.cwd);
      if (!checked.ok) throw new Error(checked.error ?? "cwd is not allowlisted");
    }

    // Resolve members from real summoned housemates and their OpenCode agents
    const resolvedMembers: CollabMember[] = [];
    for (const m of input.members) {
      const rec = this.housemates.get(m.key);
      if (!rec) throw new Error(`Housemate not found: ${m.key}`);
      const isVerifier = m.isVerifier ?? isVerifierAgent(rec.agent);
      resolvedMembers.push({
        key: rec.key,
        name: rec.name,
        agent: rec.agent,
        isVerifier,
        state: "standby",
        sessionId: rec.sessionId,
      });
    }

    const builders = resolvedMembers.filter((m) => !m.isVerifier);
    const primaryBuilder = builders[0] || resolvedMembers[0];
    const taskId = `collab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const cwd = input.cwd || this.housemates.get(primaryBuilder.key)?.directory || process.cwd();
    const isRushMode = Boolean(input.rushMode && builders.length >= 2);

    const task: CollabTask = {
      id: taskId,
      goal,
      cwd,
      members: resolvedMembers,
      currentStep: "building",
      activeMemberKey: primaryBuilder.key,
      attempt: 1,
      maxAttempts: input.maxAttempts && input.maxAttempts > 0 ? input.maxAttempts : 3,
      lastHandoffReport: "",
      createdAt: Date.now(),
      status: "running",
      log: [],
      rushMode: isRushMode,
      kuyaConfig: input.kuyaConfig,
    };

    this.tasks.set(taskId, task);
    this.activeTaskId = taskId;

    const memberSummary = resolvedMembers.map((m) => `${m.name} [agent: ${m.agent}]`).join(", ");
    const startMsg = `Weekly Challenge started: "${goal}". Team: ${memberSummary}`;
    this.announce(startMsg);
    task.log.push({ agent: "kuya", name: "Kuya", text: `📢 HAMON STARTED: "${goal}"\nTeam: ${memberSummary}`, ts: Date.now() });

    audit("kuya", "collab_start", taskId, {
      goal,
      members: memberSummary,
      rushMode: isRushMode,
    });

    if (isRushMode) {
      // Set all builders to working immediately so they walk to office desks while Kuya decomposes
      for (const m of resolvedMembers) {
        const isBuilder = !m.isVerifier;
        m.state = isBuilder ? "working" : "standby";
        const rec = this.housemates.get(m.key);
        if (rec) {
          rec.state = isBuilder ? "working" : "standby";
          rec.currentAction = isBuilder ? "Heading to desk for challenge..." : "On standby";
        }
        this.store.ingest({
          harness: "opencode",
          sessionId: m.sessionId,
          type: "collab_step",
          state: isBuilder ? "working" : "standby",
          title: isBuilder
            ? `[Rush Mode] ${m.name} [agent: ${m.agent}]`
            : `[Lingguhang Hamon] ${m.name} Standby [agent: ${m.agent}]`,
          directory: cwd,
        });
      }

      // ⚡ RUSH MODE: Kuya AI decomposes the task and dispatches all builders in parallel!
      const subtasks = await this.decomposeWithKuya(goal, cwd, builders, input.kuyaConfig);
      task.subtasks = subtasks;

      const rushAnnounce = `⚡ RUSH MODE: Kuya is leading parallel dispatch of ${builders.length} builders simultaneously!`;
      this.announce(rushAnnounce);
      task.log.push({
        agent: "kuya",
        name: "Kuya",
        text: `⚡ KUYA RUSH MODE ORCHESTRATION:\n${subtasks.map((s) => `• 🦫 ${s.memberName} [${s.agent}]: ${s.title}\n  Assigned Files: ${s.assignedFiles.join(", ") || "(Domain scoped)"}\n  Instructions: ${s.instructions}`).join("\n\n")}`,
        ts: Date.now(),
      });

      // Update titles with subtasks
      for (const m of resolvedMembers) {
        const isBuilder = !m.isVerifier;
        const subtask = subtasks.find((s) => s.memberKey === m.key);
        this.store.ingest({
          harness: "opencode",
          sessionId: m.sessionId,
          type: "collab_step",
          state: isBuilder ? "working" : "standby",
          title: isBuilder
            ? `[Rush Mode] ${m.name} [agent: ${m.agent}]: ${subtask?.title || goal.slice(0, 30)}`
            : `[Lingguhang Hamon] ${m.name} Standby [agent: ${m.agent}]`,
          directory: cwd,
        });
      }

      // Prompt each builder simultaneously
      for (const b of builders) {
        const subtask = subtasks.find((s) => s.memberKey === b.key);
        await this.promptRushBuilder(task, b, subtask);
      }
    } else {
      // Turn-based Relay mode: primary builder starts, others standby
      for (const m of resolvedMembers) {
        const isWorking = m.key === primaryBuilder.key;
        m.state = isWorking ? "working" : "standby";
        const rec = this.housemates.get(m.key);
        if (rec) {
          rec.state = isWorking ? "working" : "standby";
        }
        this.store.ingest({
          harness: "opencode",
          sessionId: m.sessionId,
          type: "collab_step",
          state: isWorking ? "working" : "standby",
          title: isWorking
            ? `[Lingguhang Hamon] ${m.name} [agent: ${m.agent}]: ${goal.slice(0, 40)}`
            : `[Lingguhang Hamon] ${m.name} Standby [agent: ${m.agent}]`,
          directory: cwd,
        });
      }

      // Prompt the primary builder to start
      await this.promptActiveMember(task, primaryBuilder);
    }

    return task;
  }

  async decomposeWithKuya(
    goal: string,
    cwd: string,
    builders: CollabMember[],
    kuyaConfig?: KuyaConfig,
  ): Promise<CollabSubtask[]> {
    return decomposeWithKuya(this.supervisor.client, goal, cwd, builders, kuyaConfig);
  }

  async promptRushBuilder(
    task: CollabTask,
    member: CollabMember,
    subtask?: CollabSubtask,
  ): Promise<void> {
    return promptRushBuilder(this, task, member, subtask);
  }

  announce(text: string): void {
    log(`collab: ${text}`);
    this.store.ingest({
      harness: "opencode",
      sessionId: "kuya",
      type: "chat_message",
      role: "kuya",
      text,
    });
    this.onAnnounce?.(text);
  }

  /**
   * Safely retrieves the assistant response for the latest turn dispatched to this session.
   * If the turn is still ongoing (e.g. latest message is role "user", or assistant hasn't finished),
   * returns null so we do NOT prematurely complete tasks.
   */
  async getCompletedTurnResponse(sessionId: string, directory: string): Promise<string | null> {
    return readCompletedTurn(this.supervisor.client, sessionId, directory);
  }

  /** Dispatches an OpenCode prompt to the active member using their native agent */
  async promptActiveMember(
    task: CollabTask,
    member: CollabMember,
    extraPrompt?: string,
  ): Promise<void> {
    return promptActiveMember(this, task, member, extraPrompt);
  }

  /**
   * Called when a housemate's turn reaches idle.
   * Handles handoff, verification pass/fail, and retry loops.
   */
  async handleSessionIdle(sessionId: string, replyText: string): Promise<boolean> {
    const task = this.getActiveTask();
    if (!task || task.status !== "running") return false;

    // ⚡ 1. Rush Mode: parallel builders running simultaneously
    if (task.rushMode && task.subtasks && task.subtasks.length > 0 && task.currentStep === "building") {
      const member = task.members.find((m) => m.sessionId === sessionId);
      if (!member) return false;

      const rec = this.housemates.get(member.key);
      if (member.state === "error" || rec?.lastError) {
        log(`collab: handleSessionIdle ignored for ${member.name} due to active error state: ${member.lastError || rec?.lastError}`);
        return true;
      }

      let reply = replyText.trim();
      if (!reply && rec) {
        const turnReply = await this.getCompletedTurnResponse(sessionId, rec.directory);
        if (!turnReply) {
          log(`collab: handleSessionIdle ignored for ${member.name} because turn response is still in progress`);
          return false;
        }
        reply = turnReply;
      }

      if (/rate\s*limit|quota exceeded|out of tokens|429 too many|credit balance/i.test(reply)) {
        await this.handleSessionError(sessionId, reply);
        return true;
      }

      task.log.push({ agent: member.agent, name: member.name, text: reply, ts: Date.now() });

      const subtask = task.subtasks.find((s) => s.memberKey === member.key);
      if (subtask && member.state === "working") {
        subtask.completed = true;
        subtask.report = reply;
        member.state = "standby";
        if (rec) rec.state = "standby";

        this.store.ingest({
          harness: "opencode",
          sessionId: member.sessionId,
          type: "collab_step",
          state: "standby",
          title: `[Hamon] ${member.name} (${member.agent}) Subtask Completed [Standby]`,
        });

        const subtaskDoneMsg = `${member.name} (${member.agent}) completed subtask "${subtask.title}". On standby awaiting remaining builders.`;
        this.announce(subtaskDoneMsg);
        task.log.push({ agent: "kuya", name: "Kuya", text: `✅ SUBTASK COMPLETED: ${subtaskDoneMsg}`, ts: Date.now() });

        const allDone = task.subtasks.every((s) => s.completed);
        if (!allDone) {
          return true; // Still waiting for remaining parallel builders
        }

        // All parallel builders are finished!
        const allDoneMsg = `⚡ RUSH MODE SUBTASKS COMPLETE: All builders have finished their parallel assignments!`;
        this.announce(allDoneMsg);
        task.log.push({
          agent: "kuya",
          name: "Kuya",
          text: `⚡ ALL SUBTASKS FINISHED:\n${task.subtasks.map((s) => `• 🦫 ${s.memberName} [${s.title}]:\n${s.report || "Done"}`).join("\n\n")}`,
          ts: Date.now(),
        });

        task.lastHandoffReport = task.subtasks
          .map((s) => `[${s.memberName} (${s.agent}) - ${s.title}]\n${s.report || "Done"}`)
          .join("\n\n");

        const verifier = task.members.find((m) => m.isVerifier);
        if (verifier) {
          const handoffText = `All builders have finished their Rush Mode assignments. Handoff to ${verifier.name} (${verifier.agent}) for verification!`;
          this.announce(handoffText);
          task.log.push({ agent: "kuya", name: "Kuya", text: `📢 HANDOFF TO VERIFIER: ${handoffText}`, ts: Date.now() });

          verifier.state = "working";
          const verifierRec = this.housemates.get(verifier.key);
          if (verifierRec) verifierRec.state = "working";
          task.activeMemberKey = verifier.key;
          task.currentStep = "verifying";

          this.store.ingest({
            harness: "opencode",
            sessionId: verifier.sessionId,
            type: "collab_step",
            state: "working",
            title: `[Hamon] ${verifier.name} (${verifier.agent}) Verification`,
          });

          await this.promptActiveMember(task, verifier);
          return true;
        }

        // No verifier present: Hamon completed ready for Kuya's inspection/approval
        task.status = "done";
        task.completedAt = Date.now();
        task.currentStep = "done";
        this.activeTaskId = null;

        for (const m of task.members) {
          m.state = "done";
          const mRec = this.housemates.get(m.key);
          if (mRec) mRec.state = "idle";
          this.store.ingest({
            harness: "opencode",
            sessionId: m.sessionId,
            type: "collab_completed",
            state: "idle",
          });
        }

        const finishMsg = `All builders have finished their work on "${task.goal.slice(0, 40)}"! Ready for Kuya's inspection and final approval. 🎉`;
        this.announce(finishMsg);
        task.log.push({
          agent: "kuya",
          name: "Kuya",
          text: `🏆 ALL BUILDERS FINISHED: ${finishMsg}\n(Kuya can send follow-up directives, or click 'Approve & Mark Done' to conclude.)`,
          ts: Date.now(),
        });
        audit("kuya", "collab_builders_done", task.id, { goal: task.goal });
        return true;
      }
    }

    // 2. Turn-based Relay or Verification step
    const activeMember = task.members.find((m) => m.key === task.activeMemberKey);
    if (!activeMember || activeMember.sessionId !== sessionId) {
      return false;
    }

    const rec = this.housemates.get(activeMember.key);
    if (activeMember.state === "error" || rec?.lastError) {
      log(`collab: handleSessionIdle ignored for ${activeMember.name} due to active error state: ${activeMember.lastError || rec?.lastError}`);
      return true;
    }

    let reply = replyText.trim();
    if (!reply && rec) {
      const turnReply = await this.getCompletedTurnResponse(sessionId, rec.directory);
      if (!turnReply) {
        log(`collab: handleSessionIdle ignored for ${activeMember.name} because turn response is still in progress`);
        return false;
      }
      reply = turnReply;
    }

    if (/rate\s*limit|quota exceeded|out of tokens|429 too many|credit balance/i.test(reply)) {
      await this.handleSessionError(sessionId, reply);
      return true;
    }

    task.log.push({ agent: activeMember.agent, name: activeMember.name, text: reply, ts: Date.now() });

    // Step 1: Was active member a Builder?
    if (!activeMember.isVerifier) {
      task.lastHandoffReport = reply;
      const builders = task.members.filter((m) => !m.isVerifier);
      const currentIndex = builders.findIndex((m) => m.key === activeMember.key);
      const nextBuilder = currentIndex >= 0 && currentIndex < builders.length - 1 ? builders[currentIndex + 1] : null;
      const verifier = task.members.find((m) => m.isVerifier);

      // Case 1A: There is another builder in the relay chain!
      if (nextBuilder) {
        const handoffText = `${activeMember.name} (${activeMember.agent}) completed their part. Handoff to ${nextBuilder.name} (${nextBuilder.agent}) to continue and enhance!`;
        this.announce(handoffText);
        task.log.push({ agent: "kuya", name: "Kuya", text: `📢 BUILDER RELAY: ${handoffText}`, ts: Date.now() });

        activeMember.state = "standby";
        if (rec) rec.state = "standby";
        this.store.ingest({
          harness: "opencode",
          sessionId: activeMember.sessionId,
          type: "collab_step",
          state: "standby",
          title: `[Hamon] ${activeMember.name} (${activeMember.agent}) Standby`,
        });

        nextBuilder.state = "working";
        const nextRec = this.housemates.get(nextBuilder.key);
        if (nextRec) nextRec.state = "working";
        task.activeMemberKey = nextBuilder.key;
        task.currentStep = "building";

        this.store.ingest({
          harness: "opencode",
          sessionId: nextBuilder.sessionId,
          type: "collab_step",
          state: "working",
          title: `[Hamon] ${nextBuilder.name} (${nextBuilder.agent}) Building`,
        });

        await this.promptActiveMember(task, nextBuilder);
        return true;
      }

      // Case 1B: Last builder finished, and a VERIFIER exists in the team!
      if (verifier) {
        const handoffText = `Builders have completed their parts. Handoff to ${verifier.name} (${verifier.agent}) for verification!`;
        this.announce(handoffText);
        task.log.push({ agent: "kuya", name: "Kuya", text: `📢 HANDOFF TO VERIFIER: ${handoffText}`, ts: Date.now() });

        activeMember.state = "standby";
        if (rec) rec.state = "standby";
        this.store.ingest({
          harness: "opencode",
          sessionId: activeMember.sessionId,
          type: "collab_step",
          state: "standby",
          title: `[Hamon] ${activeMember.name} (${activeMember.agent}) Standby`,
        });

        verifier.state = "working";
        const verifierRec = this.housemates.get(verifier.key);
        if (verifierRec) verifierRec.state = "working";
        task.activeMemberKey = verifier.key;
        task.currentStep = "verifying";

        this.store.ingest({
          harness: "opencode",
          sessionId: verifier.sessionId,
          type: "collab_step",
          state: "working",
          title: `[Hamon] ${verifier.name} (${verifier.agent}) Verification`,
        });

        await this.promptActiveMember(task, verifier);
        return true;
      }

      // Case 1C: Last builder finished, and NO verifier was summoned!
      // All builders have contributed. Complete task and await Kuya's inspection/approval.
      task.status = "done";
      task.completedAt = Date.now();
      task.currentStep = "done";
      this.activeTaskId = null;

      for (const m of task.members) {
        m.state = "done";
        const mRec = this.housemates.get(m.key);
        if (mRec) mRec.state = "idle";
        this.store.ingest({
          harness: "opencode",
          sessionId: m.sessionId,
          type: "collab_completed",
          state: "idle",
        });
      }

      const finishMsg = `All builders have finished their work on "${task.goal.slice(0, 40)}"! Ready for Kuya's inspection and final approval. 🎉`;
      this.announce(finishMsg);
      task.log.push({
        agent: "kuya",
        name: "Kuya",
        text: `🏆 ALL BUILDERS FINISHED: ${finishMsg}\n(Kuya can send follow-up directives, or click 'Approve & Mark Done' to conclude.)`,
        ts: Date.now(),
      });
      audit("kuya", "collab_builders_done", task.id, { goal: task.goal });
      return true;
    }

    // Step 2: Was active member the Verifier? -> Check if verification passed or failed
    const isPassed =
      reply.includes("VERIFICATION_PASSED") ||
      (/all tests pass|0 fail|tests passed/i.test(reply) && !/VERIFICATION_FAILED|1 fail|tests failed/i.test(reply));

    if (isPassed) {
      // 🏆 VICTORY! All tests passed!
      task.status = "done";
      task.completedAt = Date.now();
      task.currentStep = "done";
      this.activeTaskId = null;

      for (const m of task.members) {
        m.state = "done";
        const mRec = this.housemates.get(m.key);
        if (mRec) mRec.state = "idle";
        this.store.ingest({
          harness: "opencode",
          sessionId: m.sessionId,
          type: "collab_completed",
          state: "idle",
        });
      }

      const winMsg = `Challenge Success! All tests have passed. Outstanding work, housemates! 🎉`;
      this.announce(winMsg);
      task.log.push({ agent: "kuya", name: "Kuya", text: `🏆 VICTORY: ${winMsg}`, ts: Date.now() });
      audit("kuya", "collab_done", task.id, { goal: task.goal, attempts: task.attempt });
      return true;
    }

    // Verification failed! Self-healing loop trigger
    task.attempt++;
    if (task.attempt <= task.maxAttempts) {
      const builder = task.members.find((m) => !m.isVerifier) || task.members[0];
      const retryMsg = `Verification issues found by ${activeMember.name} (${activeMember.agent}) (Attempt ${task.attempt}/${task.maxAttempts}). ${builder.name} (${builder.agent}), please fix the reported bugs!`;
      this.announce(retryMsg);
      task.log.push({ agent: "kuya", name: "Kuya", text: `⚠️ BUG FIX LOOP: ${retryMsg}`, ts: Date.now() });

      // Verifier goes back to standby, builder wakes up to fix bugs
      activeMember.state = "standby";
      if (rec) rec.state = "standby";
      this.store.ingest({
        harness: "opencode",
        sessionId: activeMember.sessionId,
        type: "collab_step",
        state: "standby",
        title: `[Hamon] ${activeMember.name} (${activeMember.agent}) Standby`,
      });

      builder.state = "working";
      const builderRec = this.housemates.get(builder.key);
      if (builderRec) builderRec.state = "working";
      task.activeMemberKey = builder.key;
      task.currentStep = "building";

      this.store.ingest({
        harness: "opencode",
        sessionId: builder.sessionId,
        type: "collab_step",
        state: "working",
        title: `[Hamon] ${builder.name} (${builder.agent}) Fixing Bugs (Round ${task.attempt})`,
      });

      await this.promptActiveMember(task, builder, reply);
      return true;
    }

    // 🚨 Kuya Circuit Breaker: Max attempts exceeded!
    task.status = "blocked";
    task.currentStep = "blocked";
    const builder = task.members.find((m) => !m.isVerifier) || task.members[0];

    builder.state = "blocked";
    const builderRec = this.housemates.get(builder.key);
    if (builderRec) builderRec.state = "blocked";

    this.store.ingest({
      harness: "opencode",
      sessionId: builder.sessionId,
      type: "blocked",
      state: "blocked",
      error: `Circuit breaker tripped: ${task.maxAttempts} failed verification attempts`,
    });

    const cbMsg = `Collaboration challenge paused: exceeded ${task.maxAttempts} retry attempts. ${builder.name}, please report to the Confession Room.`;
    this.announce(cbMsg);
    task.log.push({ agent: "kuya", name: "Kuya", text: `🛑 CIRCUIT BREAKER TRIPPED: ${cbMsg}`, ts: Date.now() });

    // Call the builder to the Confession Room so Kuya can talk to them
    await this.housemates
      .call(
        builder.key,
        `Kuya: The collaboration challenge has encountered issues (${task.maxAttempts} attempts failed). What is your status and blocker?`,
        "interrupt",
      )
      .catch(() => undefined);

    return true;
  }

  cancelTask(id: string): boolean {
    return cancelTask(this, id);
  }

  approveTask(id: string): CollabTask {
    return approveTask(this, id);
  }

  handleSessionError(sessionId: string, errorText: string): Promise<boolean> {
    return handleSessionError(this, sessionId, errorText);
  }

  retryTask(id: string, feedback?: string): Promise<CollabTask> {
    return retryTask(this, id, feedback);
  }

  followupTask(id: string, message: string, targetKey?: string): Promise<CollabTask> {
    return followupTask(this, id, message, targetKey);
  }
}
