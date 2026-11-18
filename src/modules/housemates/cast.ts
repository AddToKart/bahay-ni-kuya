// Summoning: worktree creation, opencode session creation, arrival timer.
import { createWorktree, slug } from "../../core/worktree.ts";
import { audit } from "../../audit.ts";
import { validateCwd } from "../../security.ts";
import type { HousemateRec, SummonInput, SummonResult } from "../../types";
import { CAP, HARNESS } from "./state.ts";
import type { HousemateContext } from "./types.ts";

export async function summonHousemate(
  ctx: HousemateContext,
  input: SummonInput,
): Promise<SummonResult> {
  const { recs, sessionToKey, arrivedTimers, callActive } = ctx.state;
  if (recs.size >= CAP) throw new Error(`housemate cap reached (${CAP})`);
  const name = input.name.trim();
  const agent = input.agent.trim();
  if (!name) throw new Error("name required");
  if (!agent) throw new Error("agent required");
  if (!input.model?.modelID || !input.model.providerID)
    throw new Error("model required");

  const cwd = validateCwd(
    input.projectRoot?.trim() ? input.projectRoot : process.cwd(),
  );
  if (!cwd.ok || !cwd.path)
    throw new Error(cwd.error ?? "project root is not allowlisted");

  const client = await ctx.start();
  const key = `hm_${slug(name)}_${Date.now().toString(36).slice(-4)}`;
  const useWorktree = input.useWorktree !== false;
  let created: { worktree?: string; branch?: string; warnings: string[] } = {
    warnings: [],
  };
  if (useWorktree) {
    created = createWorktree(cwd.path, key, name);
  }
  const directory = created.worktree ?? cwd.path;

  const autoApprove =
    input.autoApprove ??
    (input.permissions?.bash === "allow" ||
      input.permissions?.["*"] === "allow" ||
      true);
  const permissions: Record<string, "ask" | "allow" | "deny"> =
    input.permissions ??
    (autoApprove
      ? {
          "*": "allow",
          bash: "allow",
          edit: "allow",
          read: "allow",
          glob: "allow",
        }
      : { bash: "ask", edit: "ask" });

  const session = await client.createSession({
    directory,
    title: name,
    agent,
    model: {
      id: input.model.modelID,
      providerID: input.model.providerID,
      ...(input.model.variant ? { variant: input.model.variant } : {}),
    },
    permission: Object.entries(permissions).map(([permission, action]) => ({
      permission,
      pattern: "*",
      action,
    })),
  });

  const rec: HousemateRec = {
    key,
    name,
    harness: HARNESS,
    agent,
    model: input.model.modelID,
    provider: input.model.providerID,
    variant: input.model.variant,
    persona: input.persona,
    sessionId: session.id,
    directory,
    worktree: created.worktree,
    branch: created.branch,
    state: "arriving",
    guests: [],
    cost: session.cost ?? 0,
    tokens: session.tokens,
    createdAt: Date.now(),
    autoApprove,
    permissions,
    filesEdited: [],
    recentActivities: [],
  };
  recs.set(key, rec);
  sessionToKey.set(session.id, key);

  ctx.store.ingest({
    harness: HARNESS,
    type: "housemate_summoned",
    sessionId: session.id,
    housemateKey: key,
    name,
    agent,
    model: `${rec.provider}/${rec.model}`,
    directory,
    houseId: input.houseId,
  });

  const timer = setTimeout(() => {
    if (rec.state !== "called" && !callActive.has(key)) {
      rec.state = "idle";
      ctx.store.ingest({
        harness: HARNESS,
        type: "housemate_arrived",
        sessionId: session.id,
        housemateKey: key,
      });
    }
    arrivedTimers.delete(key);
  }, 8000);
  arrivedTimers.set(key, timer);

  audit("kuya", "summon", key, {
    agent,
    model: `${rec.provider}/${rec.model}`,
    directory,
    worktree: created.worktree,
    branch: created.branch,
  });
  return { housemate: rec, warnings: created.warnings };
}
