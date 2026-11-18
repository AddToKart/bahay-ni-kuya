// Housemates facade: owns the registry state and delegates the lifecycle slices to modules.
//
// Rule 11: this module never creates a child session and never passes parentID. Child sessions
// are only observed from the event stream and rendered as guests.
import { buildAgentInspection } from "../opencode/activity.ts";
import type { OpenCodeClient, OpenCodeEvent } from "../../opencode-client";
import type { OpenCodeSupervisor } from "../../opencode-supervisor";
import type { Store } from "../../store";
import type {
  AgentInspectionData,
  EvictResult,
  HousemateRec,
  SessionState,
  SummonInput,
  SummonResult,
  TokenUsage,
} from "../../types";
import { abortSession, assignTask, answerQuestion, callHousemate, dismissCall, getSessionIdForTask, getUsage } from "./dispatch.ts";
import { evictHousemate } from "./evict.ts";
import { handleEvent } from "./events.ts";
import { summonHousemate } from "./cast.ts";
import { createState } from "./state.ts";
import type { HousemateContext, HousemateState } from "./types.ts";

export class Housemates implements HousemateContext {
  readonly state: HousemateState = createState();
  onTaskCompleted?: (taskId: string, exitCode: number) => void;
  onSessionIdle?: (sessionId: string) => Promise<boolean>;
  onSessionError?: (sessionId: string, error: string) => Promise<boolean> | void;
  isSessionInCollab?: (sessionId: string) => boolean;
  getCollabState?: (sessionId: string) => SessionState | null;

  constructor(
    readonly store: Store,
    readonly supervisor: OpenCodeSupervisor,
  ) {}

  list(): HousemateRec[] {
    return [...this.state.recs.values()];
  }

  get(key: string): HousemateRec | undefined {
    return this.state.recs.get(key);
  }

  async getAgentInspection(key: string): Promise<AgentInspectionData | null> {
    const rec = this.state.recs.get(key);
    if (!rec) return null;
    return buildAgentInspection(rec, {
      client: this.supervisor.client,
      onError: this.onSessionError,
      getCollabState: this.getCollabState,
    });
  }

  getSessionIdForTask(taskId: string): string | undefined {
    return getSessionIdForTask(this, taskId);
  }

  async abortSession(sessionId: string): Promise<boolean> {
    return abortSession(this, sessionId);
  }

  /** Start the managed server and the event stream (idempotent). */
  async start(): Promise<OpenCodeClient> {
    const client = await this.supervisor.ensure();
    if (!this.state.eventAbort) {
      const abort = new AbortController();
      this.state.eventAbort = abort;
      void client.streamEvents((event) => this.onEvent(event), abort.signal);
    }
    return client;
  }

  /** SSE pipeline entrypoint (private; tests exercise it directly). */
  private async onEvent(event: OpenCodeEvent): Promise<void> {
    return handleEvent(this, event);
  }

  async stop(): Promise<void> {
    this.state.eventAbort?.abort();
    this.state.eventAbort = null;
    for (const timer of this.state.arrivedTimers.values()) clearTimeout(timer);
    this.state.arrivedTimers.clear();
    await this.supervisor.stop();
  }

  async summon(input: SummonInput): Promise<SummonResult> {
    return summonHousemate(this, input);
  }

  async evict(key: string): Promise<EvictResult> {
    return evictHousemate(this, key);
  }

  async assignTask(
    key: string,
    prompt: string,
    cwd?: string,
  ): Promise<{ taskId: string; sessionId: string }> {
    return assignTask(this, key, prompt, cwd);
  }

  async call(
    key: string,
    message: string,
    when: "after-turn" | "interrupt",
  ): Promise<void> {
    return callHousemate(this, key, message, when);
  }

  /** Answer a question/permission through the verified opencode reply routes. */
  async answer(
    questionId: string,
    answer: { option?: number; text?: string },
  ): Promise<boolean> {
    return answerQuestion(this, questionId, answer);
  }

  getUsage(key: string): {
    available: boolean;
    cost?: number;
    tokens?: TokenUsage;
  } {
    return getUsage(this, key);
  }

  async dismiss(key: string): Promise<void> {
    return this.dismissCall(key);
  }

  async dismissCall(key: string): Promise<void> {
    return dismissCall(this, key);
  }
}
