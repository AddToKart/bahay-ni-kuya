// Housemate module constants and the mutable registry factory.
import houseConfig from "../../../config/house.json";
import type { OpenCodeSession } from "../../opencode-client";
import type { Harness } from "../../types";
import type { HousemateState } from "./types.ts";

export const HARNESS: Harness = "opencode";
export const CAP = houseConfig.housemateCap ?? 6;
export const MAX_CONCURRENT_TURNS = houseConfig.maxConcurrentTurns ?? 3;
export const MIN_GUEST_VISIBLE_MS = 3000;
export const HOLD = Number.MAX_SAFE_INTEGER;

export const modelString = (session: OpenCodeSession): string | undefined => {
  const m = session.model;
  if (!m) return undefined;
  return `${m.providerID}/${m.id}${m.variant ? `@${m.variant}` : ""}`;
};

export function createState(): HousemateState {
  return {
    recs: new Map(),
    sessionToKey: new Map(),
    questions: new Map(),
    guestHost: new Map(),
    activeTurns: new Set(),
    promptQueue: [],
    eventAbort: null,
    arrivedTimers: new Map(),
    callActive: new Map(),
    sessionToTaskId: new Map(),
  };
}
