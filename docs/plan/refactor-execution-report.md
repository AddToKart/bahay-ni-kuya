# Refactor execution report (2026-11-19, final)

Executed from `plan/CODE_SPLIT_AND_OPENCODE_REFACTOR_PLAN.md`. No push.
Baseline before the refactor: 65 tests, guard OK, structure lock `1c033b45…`, bundle 182 KB.

## Final metrics

| File | Before | Target | Final |
| --- | ---: | ---: | ---: |
| `src/server.ts` | 966 | ≤300 | **259** |
| `src/housemates.ts` | 1269 | ≤250 | **17** (barrel) |
| `src/collab.ts` | 1348 | ≤420 | **14** (barrel) |
| `public/console.ts` | 2079 | ≤320 | **204** |
| `public/main.ts` | 1302 | ≤300 | **4** (boot loader) |
| `public/renderer.ts` | 980 | ~4 files | **3** (re-export) |
| `src/opencode-db.ts` | 178 (dead) | delete | **deleted** |
| `adapters/` | 5 dirs | delete | **deleted** |
| `bun test` | 65 | no regressions | **67 pass / 0 fail** |
| client bundle | 182 KB | — | 186 KB (34 modules) |

## Backend modules

- `src/modules/housemates/`: `types` 48, `state` 32, `cast` 132, `evict` 53, `dispatch` 186,
  `turns` 85, `events` 532, `facade` 135.
- `src/modules/collab/`: `engine` 679 (FSM + startTask + getters), `recovery` 396, `rush` 153,
  `report` 63, `kuya` 138.
- `src/housemates.ts` and `src/collab.ts` are thin barrels; public signatures and callback fields
  are unchanged.
- `src/modules/opencode/`: `client` 274, `supervisor` 173, `activity` 117.
- `src/api/routes/`: 10 route modules, all ≤192 lines; `server.ts` is wiring + route table.

Residual: `events.ts` (532) and `engine.ts` (679) exceed the aspirational per-file cap but each
is a single responsibility (SSE pipeline / Hamon FSM). They can be split later without changing
the facade.

## Frontend modules

- `public/modules/canvas/`: `renderer` 261, `scene` 245, `characters` 305, `lighting` 142,
  `debug` 105.
- `public/modules/state/`: `reconcile` 343, `types` 128, `labels` 27.
- `public/modules/world/`: `movement`, `camera` 121, `loop` 109, `testwalk` 80.
- `public/modules/ui/`: `api`, `transport`, `hud`, `card`, `houses`, `summon`, `tasks`, `collab`,
  `hamon`, `inspector` (79–489 each).
- `public/modules/boot.ts` 141 wires state/canvas/UI. `public/main.ts` only calls `boot()`.
- `public/renderer.ts` is a compatibility re-export; `layout-editor.ts` unchanged.

## Verification

- `bun test` — 67 pass, 0 fail, 1326 expectations.
- `bun run guard` — OK.
- `bun run structure-lock` — OK (`1c033b45783ebb0b`).
- `bun build src/server.ts` — 61 modules, 172.57 KB.
- `bun build public/main.ts` — 34 modules, 185.96 KB.
- Client module-graph crawl against a live server: 34/34 modules HTTP 200; every
  `getElementById` id exists in `index.html`.
- Live API smoke: auth 401→200, `/state` one harness, houses/tasks/collab 200, simulate 202,
  404 fallback, `/event/hermes` 404, legacy `/event` 400.
- Live PBB smoke: summon → arrived → evict, worktree/branch kept.
- Visual capture was **not possible**: the shared browser daemon is unavailable and Edge
  headless timed out. The module graph + DOM-id audit is the visual limit of this run; open
  `http://127.0.0.1:4777` for a human visual pass.

## Behavior notes

- One latent bug fixed in the moved SSE handler: `session.error` called `log()` without an import;
  `events.ts` now imports it.
- Dead helpers removed (`typingDots`, duplicate `drawParentLink`/`drawBubble`, unused `perHarness`,
  dead `pollTasks` calls).
- `Dispatcher` keeps the OpenCode CLI runner (the only runner) so `/api/tasks` without a
  `housemateKey` and MCP `kuya_assign_task` keep working.
- Rule 11 held: no `parentID` on session create; the guard allowlist still names only the
  supervisor and housemate wiring.
