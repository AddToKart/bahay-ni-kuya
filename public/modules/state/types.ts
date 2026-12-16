// Shared client-side snapshot and world-state types.

import type { ChatLine, QuestionView, SessionState } from "../../../src/types.js";
import type { HouseRecord } from "../ui/houses.js";
import type { Action, Emote, Facing } from "../../anim.js";
import type { RoomId } from "../../map.js";
import type { Point } from "../../nav.js";

export interface HarnessView {
  name: string;
  installed: boolean;
  running: boolean;
  procs: number;
}

export interface SessionView {
  name?: string;
  harness: string;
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
  agent?: string;
  model?: string;
  guest?: boolean;
  houseId?: string;
  currentAction?: string;
  currentThought?: string;
}

export interface Snapshot {
  type: "snapshot";
  ts: number;
  harnesses: HarnessView[];
  sessions: SessionView[];
  questions?: QuestionView[];
  chat?: ChatLine[];
  houses?: HouseRecord[];
}

export interface Char {
  key: string;
  harness: string;
  parentKey: string | null;
  sub: boolean;
  sleeping: boolean;
  room: RoomId;
  label: string;
  /** Short display name for tags and the roster. */
  name?: string;
  state: SessionState;
  working: boolean;
  blocked: boolean;
  errorState: boolean;
  errorCount: number;
  nominated: boolean;
  tool: string | null;
  lastTool: string | null;
  bubbleUntil: number;
  directory?: string;
  pid?: number;
  instanceIndex: number;
  subagentCount: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  path: Point[];
  facing: Facing;
  action: Action;
  emote: Emote;
  emoteUntil?: number;
  walking: boolean;
  poiId: string | null;
  guest: boolean;
  carry: "bag" | "suitcase" | "folder" | null;
  currentAction?: string;
  currentThought?: string;
}

export interface CharMeta {
  agent?: string;
  model?: string;
  housemateKey?: string;
  currentAction?: string;
  currentThought?: string;
}

export interface Desired {
  key: string;
  harness: string;
  parentKey: string | null;
  sub: boolean;
  sleeping: boolean;
  state: SessionState;
  room: RoomId;
  label: string;
  working: boolean;
  standby: boolean;
  blocked: boolean;
  errorState: boolean;
  errorCount: number;
  nominated: boolean;
  tool: string | null;
  directory?: string;
  pid?: number;
  instanceIndex: number;
  arriving: boolean;
  evicting: boolean;
  confession: boolean;
  queued: boolean;
  called: boolean;
  guest: boolean;
  currentAction?: string;
  currentThought?: string;
}

/** Sessions visible under the active house filter (Global sees everything). */
export function visibleSessions(sessions: SessionView[], activeHouseId: string): SessionView[] {
  if (activeHouseId === "global") return sessions;
  return sessions.filter((s) => s.houseId === activeHouseId);
}
