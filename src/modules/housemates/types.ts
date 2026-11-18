// Internal contracts shared by the housemate lifecycle modules.
//
// `HousemateContext` is implemented by the `Housemates` facade; modules receive it instead of
// reaching back into the class, which keeps the dependency direction one-way.
import type { OpenCodeClient } from "../../opencode-client";
import type { OpenCodeSupervisor } from "../../opencode-supervisor";
import type { Store } from "../../store";
import type { HousemateRec, SessionState } from "../../types";

/** A pending question/permission route resolved through the verified opencode reply routes. */
export interface QuestionRoute {
  kind: "permission" | "question";
  requestId: string;
  sessionId: string;
  directory: string;
  options?: string[];
}

/** Mutable registry owned by one Housemates instance. */
export interface HousemateState {
  recs: Map<string, HousemateRec>;
  sessionToKey: Map<string, string>;
  questions: Map<string, QuestionRoute>;
  guestHost: Map<string, string>;
  activeTurns: Set<string>;
  promptQueue: Array<{ key: string; message: string }>;
  eventAbort: AbortController | null;
  arrivedTimers: Map<string, ReturnType<typeof setTimeout>>;
  callActive: Map<string, number>;
  sessionToTaskId: Map<string, string>;
}

/** Callback fields mounted by `server.ts` and `CollabManager`. */
export interface HousemateHooks {
  onTaskCompleted?: (taskId: string, exitCode: number) => void;
  onSessionIdle?: (sessionId: string) => Promise<boolean>;
  onSessionError?: (sessionId: string, error: string) => Promise<boolean> | void;
  isSessionInCollab?: (sessionId: string) => boolean;
  getCollabState?: (sessionId: string) => SessionState | null;
}

/** Everything a housemate module needs from the facade. */
export interface HousemateContext extends HousemateHooks {
  store: Store;
  supervisor: OpenCodeSupervisor;
  state: HousemateState;
  start(): Promise<OpenCodeClient>;
}
