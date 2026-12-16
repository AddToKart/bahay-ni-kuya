// Session keys, display labels and per-harness instance numbering.

import type { SessionView } from "./types.js";

export function sessionKey(harness: string, sessionId: string): string {
  return `${harness}\u0000${sessionId}`;
}

/** Display label for a session, including the `↳ parent` subagent form. */
export function labelForSession(s: SessionView, parent: SessionView | undefined): string {
  const title = (s.name ?? s.title ?? "").trim();
  const parentName = parent
    ? parent.source === "adapter" && parent.title
      ? parent.title
      : parent.harness
    : s.harness;
  if (parent) return `↳ ${parentName}`;
  if (!title) return s.harness;
  return title.toLowerCase().startsWith(s.harness.toLowerCase()) ? title : `${s.harness} (${title})`;
}

/** Short name shown under a sprite and in the roster. */
export function displayName(s: SessionView, sub: boolean): string {
  const title = (s.name ?? s.title ?? "").trim();
  if (title) return title;
  if (sub) return "subagent";
  return s.housemateKey?.split(/[:/]/).pop() || s.harness;
}

/** Assigns the next 0-based display instance slot for a harness. */
export function nextInstanceIndex(harness: string, instances: Map<string, number>): number {
  const index = instances.get(harness) ?? 0;
  instances.set(harness, index + 1);
  return index;
}
