// Snapshot wire shape served by GET /state and the WebSocket.

import type { Harness } from "./harness.ts";
import type { ChatLine, SessionState, TokenUsage } from "./events.ts";
import type { QuestionView } from "./questions.ts";

export interface SessionView {
  name?: string;
  harness: Harness;
  sessionId: string;
  parentId: string | null;
  state: SessionState;
  title?: string;
  tool?: string;
  directory?: string;
  pid?: number;
  since: number;
  lastEventTs: number;
  source: "adapter" | "scan";
  errorCount?: number;
  nominated?: boolean;
  housemateKey?: string;
  guest?: boolean;
  agent?: string;
  model?: string;
  cost?: number;
  tokens?: TokenUsage;
  currentAction?: string;
  currentThought?: string;
  houseId?: string;
  lastError?: string;
  errorTimestamp?: number;
}

export interface HarnessView {
  name: Harness;
  installed: boolean;
  running: boolean;
  procs: number;
}

export interface Snapshot {
  type: "snapshot";
  ts: number;
  harnesses: HarnessView[];
  sessions: SessionView[];
  questions: QuestionView[];
  chat: ChatLine[];
}
