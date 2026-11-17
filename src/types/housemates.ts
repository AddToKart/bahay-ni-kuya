// Housemate casting and inspection contracts.

import type { Harness } from "./harness.ts";
import type { TokenUsage } from "./events.ts";

export interface SummonInput {
  name: string;
  agent: string;
  model: { providerID: string; modelID: string; variant?: string };
  projectRoot: string;
  persona?: string;
  permissions?: Record<string, "ask" | "allow" | "deny">;
  houseId?: string;
  useWorktree?: boolean;
  autoApprove?: boolean;
}

export interface AgentActivityItem {
  id: string;
  type: "thought" | "tool" | "text" | "patch" | "command";
  title: string;
  detail?: string;
  file?: string;
  ts: number;
}

export interface AgentInspectionData {
  key: string;
  name: string;
  agent: string;
  model: string;
  provider: string;
  state: string;
  directory: string;
  sessionId: string;
  currentAction: string;
  currentThought: string;
  currentTool: string;
  filesEdited: string[];
  recentActivities: AgentActivityItem[];
  messages: any[];
  lastError?: string;
  errorTimestamp?: number;
}

export interface HousemateRec {
  key: string;
  name: string;
  harness: Harness;
  agent: string;
  model: string;
  provider: string;
  variant?: string;
  persona?: string;
  sessionId: string;
  directory: string;
  worktree?: string;
  branch?: string;
  state:
    | "arriving"
    | "idle"
    | "working"
    | "blocked"
    | "in_confession"
    | "called"
    | "evicting"
    | "error";
  guests: string[];
  cost: number;
  tokens?: TokenUsage;
  createdAt: number;
  autoApprove?: boolean;
  permissions?: Record<string, "ask" | "allow" | "deny">;
  currentAction?: string;
  currentThought?: string;
  currentTool?: string;
  filesEdited?: string[];
  recentActivities?: AgentActivityItem[];
  lastError?: string;
  errorTimestamp?: number;
}

export interface SummonResult {
  housemate: HousemateRec;
  warnings: string[];
}

export interface EvictResult {
  worktree?: string;
  branch?: string;
  diffStat: string;
}
