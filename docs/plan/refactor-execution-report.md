# Refactor execution report (2026-11-18)

Executed from `plan/CODE_SPLIT_AND_OPENCODE_REFACTOR_PLAN.md` on the phase branches. No push.
Baseline before execution: 65 tests, `bun run guard` OK, structure lock `1c033b45…`, bundle 182 KB.

## Result

| Metric | Before | After |
| --- | --- | --- |
| `src/server.ts` | 966 | **259** |
| `src/housemates.ts` | 1269 | **1050** |
| `src/collab.ts` | 1348 | **1148** |
| `public/console.ts` | 2079 | **1758** |
| `public/main.ts` | 1302 | **1232** |
| `src/opencode-db.ts` | 178 (dead) | deleted |
| `adapters/` | 5 harness dirs | deleted |
| `bun test` | 65 pass | **67 pass** (15 files, 1326 expectations) |
| `bun run guard` | OK | OK |
| `bun run structure-lock` | OK | OK (`1c033b45…`) |
| client bundle | 182 KB | 181 KB |

Commits on `refactor-1-types` / `refactor-2-opencode-only`:
`70a9843`, `45a49fe`, `3cc83de`, `3815e9f`, `537b471`, `12c6ecf`, `7757db2`, `0b2c79a`,
`2d7e8df`, `2a86662`, `5be1b1c`, `699a6d2`.

## Phase 1 — types & pure utilities (complete)

- `src/types/` split into `harness`, `events`, `questions`, `session`, `collab`, `housemates`;
  `src/types.ts` is a barrel.
- `src/core/` now holds `audit`, `log`, `ratelimit`, `procutil`, `questions`, `security`,
  `structure`, `layout`; top-level files re-export.
- `src/core/worktree.ts` owns `createWorktree`, `gitDiffStat`, `isDirty`, `slug`.
- `src/modules/broadcast/hub.ts` owns WS clients, snapshot diffing and the 60 ms debounce.
- `src/api/static.ts` + `src/api/respond.ts` own the TS transpile cache and JSON responses.
- Deleted the dead `src/opencode-db.ts`.

## Phase 2 — OpenCode-exclusive (complete)

- `HARNESSES = ["opencode"]`; scanner, store, dispatcher, MCP, server and client tables collapsed.
- Removed the hermes webhook mapper/route and the codex hook re-merger.
- Removed `adapters/{codex,pi,omp,hermes}` and their runner configs.
- `scripts/install-adapters.ts` 619 → 198 lines: OpenCode MCP registration plus
  `--cleanup-legacy`.
- Client: one species/accent map, no hermes branches, trimmed `kuya-lines` (both copies),
  single-harness legend, `fake-events` + `render-scene` use OpenCode instance variants.
- Tests updated for one harness; new `test/opencode-exclusive.test.ts` guards the invariant.
- Live smoke: `/state` reports one harness, `/event/hermes` 404, legacy `/event` 400,
  `/main.js` 200.

**Deviation:** the OpenCode CLI runner is kept in `Dispatcher.submitTask` (now the only runner).
The plan proposed deleting the generic spawn path; keeping it preserves `/api/tasks` without a
`housemateKey` and the MCP `kuya_assign_task` behavior. No legacy harness code remains.

## Phase 3 — backend modularization (substantial)

Done:
- `modules/opencode/{supervisor,client,activity}.ts`, `modules/tasks/dispatcher.ts`,
  `modules/houses/houses.ts`; top-level barrels.
- `src/server.ts` is a thin entry with an `ApiContext` + route table.
- `api/routes/`: `ingest`, `houses`, `housemates`, `opencode`, `audit`, `layout`, `confession`,
  `simulate`, `tasks`, `collab` (all ≤192 lines).
- `modules/collab/{report,kuya}.ts`: turn reader and Kuya decomposition.
- `housemates.getAgentInspection` moved to `modules/opencode/activity.ts`.

Remaining (documented in the plan):
- `housemates.ts` 1050: the 490-line SSE `onEvent` switch and the prompt queue are still in the
  class facade.
- `collab.ts` 1148: the FSM (`handleSessionIdle`) and recovery (retry/approve/followup) remain in
  the engine; `rush`/`prompts` were not split.
- `modules/tasks/dispatcher.ts` 369 is still above the 300-line target.

## Phase 4 — frontend modularization (partial)

Done:
- `public/modules/ui/houses.ts` owns `HouseManager`, `HouseRecord` and `promptKuyaCall`.
- `public/modules/world/movement.ts` owns `WALK_SPEED`, `ARRIVE` and `step()`.
- `public/console.ts` re-exports the moved UI symbols; `main.ts` imports movement.

Remaining:
- `public/console.ts` 1758: summon/task/collab/Hamon/inspector panels still in `KuyaConsole`.
- `public/main.ts` 1232: reconcile, hover card, camera, CCTV and boot are not yet split.
- `public/renderer.ts` 980: scene/characters/lighting/debug split not started.

## Verification run

- `bun test` — 67 pass / 0 fail, 1326 expectations.
- `bun run guard` — OK.
- `bun run structure-lock` — OK.
- `bun build src/server.ts` and `bun build public/main.ts` — OK.
- Live route smoke on port 4795: healthz/state/static 200, auth 401→200, houses/tasks/collab 200,
  simulate 202, unknown 404.
- `bun run install-adapters --dry-run` — one path planned, no duplicate notes.

## Known risks / follow-ups

1. The SSE mapper and collab FSM were **not** split; extract them only with the golden-event
   fixture proposed in the plan (R1).
2. `src/modules/tasks/dispatcher.ts` keeps the worktree/runner logic; split if it grows.
3. Atlas still ships the legacy staff variants as data; no code references them.
4. Docs beyond `CONTRACT.md`, `README.md`, `PRODUCT.md`, `DESIGN.md`, `docs/adapters.md` still
   mention legacy harnesses (historical plan/audit files intentionally untouched).
