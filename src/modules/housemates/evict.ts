// Eviction: abort the session, keep the worktree and branch (Rule 8).
import { gitDiffStat } from "../../core/worktree.ts";
import { audit } from "../../audit.ts";
import type { EvictResult } from "../../types";
import { HARNESS } from "./state.ts";
import type { HousemateContext } from "./types.ts";

export async function evictHousemate(
  ctx: HousemateContext,
  key: string,
): Promise<EvictResult> {
  const { recs, sessionToKey, activeTurns, guestHost, arrivedTimers } = ctx.state;
  const rec = recs.get(key);
  if (!rec) throw new Error(`unknown housemate: ${key}`);
  const client = ctx.supervisor.client;
  if (client)
    await client.abort(rec.sessionId, rec.directory).catch(() => false);

  const diffStat = rec.worktree ? gitDiffStat(rec.worktree) : "";
  ctx.store.ingest({
    harness: HARNESS,
    type: "housemate_evict_started",
    sessionId: rec.sessionId,
    housemateKey: key,
    reason: "kuya_evict",
  });

  // Let the walk-out animation play; the worktree and branch are KEPT (Rule 8).
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 5000);
  await promise;

  ctx.store.ingest({
    harness: HARNESS,
    type: "housemate_evicted",
    sessionId: rec.sessionId,
    housemateKey: key,
  });
  recs.delete(key);
  sessionToKey.delete(rec.sessionId);
  activeTurns.delete(key);
  for (const guest of rec.guests) guestHost.delete(guest);
  const timer = arrivedTimers.get(key);
  clearTimeout(timer);
  arrivedTimers.delete(key);

  audit("kuya", "evict", key, {
    worktree: rec.worktree,
    branch: rec.branch,
    diffStat: diffStat || "(clean)",
  });
  return { worktree: rec.worktree, branch: rec.branch, diffStat };
}
