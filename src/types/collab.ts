// Lingguhang Hamon (collab) contracts.

export interface CollabMemberInput {
  key: string;
  isVerifier?: boolean;
}

export interface CollabMember {
  key: string;
  name: string;
  agent: string; // The housemate's native OpenCode agent (e.g. "tester", "build", custom agent)
  isVerifier: boolean;
  state: "standby" | "working" | "blocked" | "done" | "error";
  sessionId: string;
  lastError?: string;
}

export interface CollabSubtask {
  memberKey: string;
  memberName: string;
  agent: string;
  title: string;
  instructions: string;
  assignedFiles: string[];
  completed: boolean;
  report?: string;
}

export interface KuyaConfig {
  agent?: string;
  model?: {
    providerID: string;
    modelID: string;
    variant?: string;
  };
}

export interface CollabTask {
  id: string;
  goal: string;
  cwd: string;
  members: CollabMember[];
  currentStep: "building" | "verifying" | "done" | "blocked";
  activeMemberKey: string;
  attempt: number;
  maxAttempts: number;
  lastHandoffReport: string;
  createdAt: number;
  completedAt?: number;
  status: "running" | "done" | "failed" | "blocked" | "canceled";
  log: Array<{ agent: string; name: string; text: string; ts: number }>;
  rushMode?: boolean;
  kuyaConfig?: KuyaConfig;
  subtasks?: CollabSubtask[];
}
