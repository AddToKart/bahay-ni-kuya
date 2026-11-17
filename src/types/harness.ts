// Harness identity. Phase 2 collapses this to the single opencode literal.

export const HARNESSES = ["opencode", "codex", "pi", "omp", "hermes"] as const;
export type Harness = (typeof HARNESSES)[number];
