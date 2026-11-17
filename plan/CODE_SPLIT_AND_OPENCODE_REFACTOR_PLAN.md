# Bahay ni Kuya — Code-Split & OpenCode-Exclusive Refactoring Plan

Status: **EXECUTED THROUGH PHASE 3; PHASE 4 PARTIAL.** Written 2026-11-18 on branch
`opencode-housemates` at commit `e06da237e9` ("docs(phase-4): explore subagent now inherits the
parent model").

> Execution status (2026-11-18): Phases 1 and 2 are complete; Phase 3 is substantially complete
> (HTTP routes, module moves, collab helpers); Phase 4 is partial (house UI + movement). See
> `docs/plan/refactor-execution-report.md` for the exact commits, metrics and remaining slices.

Author's note: every file, class, function, route, event name and line range below was read out of
the repository on 2026-11-18 (see the per-section evidence anchors like `src/collab.ts:79`).
Nothing is speculative: where a claim could not be verified by reading code, it is marked
`[UNVERIFIED]` with the verification step that will retire it.

---

## 0. Executive summary & refactoring goals

### 0.1 Why now

The house works end to end (real opencode sessions, confession-room permissions, worktree-evict,
native subagent guests, Kuya-meta collab) but five files have become load-bearing monoliths that
conflate 3–6 responsibilities each:

| File | Lines (measured) | Responsibilities conflated |
| --- | --- | --- |
| `public/console.ts` | 2079 | house tabs + new-house modal, summon dialog, model filters (2 instances), task dispatch, collab/Hamon create + live details view + approve/retry/followup, agent inspector (3 tabs), task list rendering |
| `public/main.ts` | 1302 | snapshot reconciliation + POI/life planning, Kuya banners, movement physics, hover card DOM, camera drag, CCTV buttons, card API actions, WS transport, RAF loop, boot |
| `src/housemates.ts` | 1269 | summon/worktree, evict, task/call/answer, SSE event pipeline (513 lines), inspection builder, prompt queue/turn gating, guest lifecycle |
| `src/collab.ts` | 1348 | Hamon task state machine, Kuya meta-decomposition (LLM JSON + heuristic), Rush mode parallel dispatch, builder→verifier relay, self-healing retry, circuit breaker, response scraping |
| `src/server.ts` | 966 | single 500-line route if-chain, WS hub + diff broadcast, static TS-on-demand transpiler, hermes webhook mapping, codex hook re-merger, scan/installed timers, boot/shutdown |

Meanwhile the product is **opencode-exclusive by decision** (2026-11-18: "make the project 100%
opencode-exclusive"), yet `HARNESSES` still carries 5 harnesses through the type system, the
process scanner, the store, the snapshot wire format, the installer, 4 sprite variants, 4 adapters,
MCP tool schemas and 3 config files.

### 0.2 Goals

1. **Module caps.** Every new module ≤ ~300 lines; no file in the tree regresses above 700
   (`renderer.ts` may stay 980 during Phase 3 and is split in Phase 4). Every module has one
   reason to change.
2. **Dependency direction is one-way:** `api → modules → core`; `core` imports nothing from
   `modules`/`api`; `public` imports only `src/types` (and, after Phase 4, its own modules).
3. **OpenCode-exclusivity as a type-level guarantee:** `Harness` collapses to the single literal
   `"opencode"`; `HARNESSES` disappears; multi-harness code paths are deleted, not guarded.
4. **Zero behavior change:** same wire protocol (`CONTRACT.md`), same `/state` snapshot shape
   (minus harness rows), same SSE→store event mapping, same endpoints and status codes,
   `bun test` stays green throughout (65 pass / 1352 expectations today).
5. **Rule 11 preserved and strengthened:** no module may pass `parentID` to `createSession`, and
   the `guard` script keeps failing if any source outside the allowlist does.

### 0.3 Before/after metrics (measured 2026-11-18)

| Metric | Before | After (target) |
| --- | --- | --- |
| Largest backend file | `src/collab.ts` 1348 | `src/modules/collab/engine.ts` ≤ ~420 (state machine only); all others ≤ 300 |
| Largest frontend file | `public/console.ts` 2079 | `public/modules/ui/*` ≤ ~320 each |
| `Harness` type width | 5 literals | 1 literal (`"opencode"`) |
| Files mentioning `codex|pi|omp|hermes` in `src/` | 6 (`types, scan, store, server, mcp, housemates`) | 0 |
| Files mentioning legacy harnesses in `public/` | 6 (`anim, sprites, kuya, main, index.html, style.css`) | 0 |
| Route handling in `server.ts` | 1 `fetch` with ~50 `pathname` checks | `server/http/router.ts` dispatch table + 8 route modules |
| SSE event mapping in one function | `housemates.onEvent` 513 lines | 7 mappers ≤ ~120 lines each |
| Guard failures (`bun run guard`) | 0 (baseline green) | 0 |
| `bun test` | 65 pass / 1352 expectations | 65 pass / ≥1352 (new tests allowed, none deleted) |
| `bun run structure-lock` | OK `1c03b3…` | unchanged (map untouched) |

### 0.4 Non-goals

- No change to the house structure, map, POIs, sprites, camera framing (`bun run structure-lock`
  must keep passing; the plan never touches `public/map/house.json`).
- No protocol change: `POST /event` body shape, v2 event names, `/state` JSON keys and WS
  snapshot shape stay exactly as `CONTRACT.md` §Event documents, except the mechanical removal of
  non-opencode harness rows (§4.6 documents the exact JSON deltas).
- No feature work; Phase-5 squad-jobs planning (`docs/plan/phase-5-squad-jobs.md`) is out of scope,
  but the Phase 3 split deliberately prepares `src/modules/collab/` for it.
- No new runtime dependencies; no build step beyond today's server-side TS transpile.

---

## 1. Current state inventory (evidence)

### 1.1 Backend modules

| Module | Lines | Public surface (verified) |
| --- | --- | --- |
| `src/server.ts` | 966 | none (entry). Owns `store, dispatcher, supervisor, housemates, collab, houses, limiter`, WS set, transpiler+jsCache, route chain, timers, shutdown |
| `src/housemates.ts` | 1269 | `SummonInput, AgentActivityItem, AgentInspectionData, HousemateRec, SummonResult, EvictResult, Housemates` + 5 mountable callbacks (`onTaskCompleted`, `onSessionIdle`, `onSessionError`, `isSessionInCollab`, `getCollabState` — set from `server.ts:119-126` and `collab.ts:89`) |
| `src/collab.ts` | 1348 | `isVerifierAgent, CollabMemberInput, CollabMember, CollabSubtask, KuyaConfig, CollabTask, CollabManager` (`onAnnounce` hook) |
| `src/store.ts` | 593 | `SessionRec, Store(ingest, snapshot, applyScan, sweep, answerQuestion, skipQuestion, updateSessionMeta, setInstalled)` |
| `src/dispatcher.ts` | 369 | `TaskRecord, Dispatcher` — spawns harness CLI runners per `config/runners.json`, creates/removes its own worktrees (`dispatcher.ts:151-208`) |
| `src/scan.ts` | 199 | `ProcInfo, matchHarness, scanProcesses, checkInstalled` — 5-harness PS scanner (`scan.ts:20-55`), `startBackgroundScanner` auto-starts at import (`scan.ts:150`) |
| `src/opencode-supervisor.ts` | 173 | `OpenCodeSupervisor(ensure, stop, getLogs, client)` |
| `src/opencode-client.ts` | 274 | `OpenCodeTokens/Session/ModelOption/Event/PromptInput/OpenCodeClient` (13 methods incl. `streamEvents`) |
| `src/opencode-db.ts` | 178 | `startOpenCodeWatcher(store)` — **dead today: zero callers** (grep `startOpenCodeWatcher` → definition only) |
| `src/mcp.ts` | 290 | `createMcpServer, getBaseUrl, getToken` — 4 tools, `harness` enum lists 5 harnesses (`mcp.ts:98`), reads `/state.sessions` **as a dict keyed by harness** (`mcp.ts:57-66`) which no longer matches the array-shaped snapshot → already drift-broken |
| `src/{audit,log,procutil,ratelimit,questions,security,structure,layout,houses,types}.ts` | 55/22/26/31/134/95/75/181/109/163 | small, mostly clean; move verbatim in Phase 1 |

### 1.2 Frontend modules

| Module | Lines | Notes |
| --- | --- | --- |
| `public/console.ts` | 2079 | 2 classes (`HouseManager` 22-344, `KuyaConsole` 346-2079) + `promptKuyaCall` (266) |
| `public/main.ts` | 1302 | snapshot types dup (21-59), `reconcile` (186-545), movement (546-604), draw helpers (604-662), hover card + camera + CCTV (662-1037), canvas/legend/header (1037-1084), WS (1084-1161), RAF loop (1161-1250), boot (1250-1302) |
| `public/renderer.ts` | 980 | `MapRenderer`: scene build (180-463), lighting/CCTV (463-592), char nodes+render (601-882), debug overlay (882-980) |
| `public/{rooms,map,nav,life,anim,sprites,kuya,confession,layout-editor,furniture-validate}.ts` | 514/111/147/232/208/289/156/376/335/240 | mostly cohesive already; split only where a file mixes UI+state |

### 1.3 Config & data

- `config/house.json` (opencode-only values: cap 6, turns 3, rate limits, entrance),
  `config/housemates.json` (already opencode-only presets), `config/guests.json` (caps),
  `config/pois.json`, `config/kuya-lines.json` (has a `hermes_research` block),
  `config/runners.json` (**5 harness runners; opencode entry is even wrong-shaped** — it lists
  CLI `args` but the opencode flow goes through the supervisor, see §4.4).
- `adapters/{codex,pi,omp,hermes}/` adapter payloads + `adapters/opencode/` (empty since the
  dead plugin was removed in P4).
- `scripts/install-adapters.ts` (619): codex hooks+MCP toml merge, hermes yaml blocks, omp/pi
  extension copies; also exports `mergeOpenCodeMcp/stripOpenCodeMcp` (the only opencode bits).
- `scripts/fake-events.ts` (192): demo player with 5 harness session constants.
- `scripts/render-scene.ts` (348): paints opencode+codex+pi+omp+hermes staff variants.
- `scripts/guard-no-custom-subagents.ts` (99): `HARNESS_BINS` 5 harnesses; SPAWN_ALLOWED lists
  `src/{opencode-supervisor,housemates,procutil}.ts` paths that Phase 3 renames.

### 1.4 Tests pinning legacy behavior (must be co-updated)

- `test/milestone1.test.ts` — dedup/instance logic asserted for **omp+codex** process fixtures.
- `test/milestone3.test.ts:56-65` — `HARNESS_SPECIES[codex|pi|omp|hermes]` must exist.
- `test/milestone9.test.ts:47+` — perf loop seeds 20 chars across **all 5** `HARNESSES`.
- `test/milestone8.test.ts:95+` — installer merge/strip for codex toml + hermes yaml.
- `test/collab.test.ts` (948) — 9 scenarios, stubs `{ensure, stop, client}` supervisor shape and
  asserts `promptAsync` call texts (protocol seam we must preserve).
- `test/phase2.test.ts`, `milestone5/7` — Store/Housemates ingest contracts (opencode-only
  already).

---

## 2. Target architecture

### 2.1 Target directory tree

```
pixel-office/
├── src/
│   ├── types/                       # shared contracts (client + server) — Phase 1
│   │   ├── harness.ts               #   "opencode" literal, H = "opencode" alias
│   │   ├── events.ts                #   SessionState, EventType, IngestEvent, ChatLine
│   │   ├── questions.ts             #   QuestionKind/Status/View
│   │   ├── session.ts               #   SessionView, TokenUsage, HarnessView*, Snapshot
│   │   ├── collab.ts                #   CollabMember/Subtask/Task/KuyaConfig (moved from collab.ts:25-77)
│   │   ├── housemates.ts            #   SummonInput/Result, HousemateRec, AgentInspection*
│   │   └── index.ts                 #   barrel re-export (type-only)
│   ├── core/                        # pure utilities & domain primitives — Phase 1
│   │   ├── audit.ts  log.ts  ratelimit.ts  procutil.ts
│   │   ├── questions.ts             #   ConfessionQueue (from src/questions.ts)
│   │   ├── security.ts  structure.ts  layout.ts
│   │   └── worktree.ts              #   createWorktree/diffStat/isDirty (from housemates.ts:705-757)
│   ├── modules/
│   │   ├── opencode/                # the only harness engine — Phase 2/3
│   │   │   ├── client.ts            #   ← src/opencode-client.ts (split §3.6)
│   │   │   ├── client-sessions.ts   #   session/abort/messages/children (≤120)
│   │   │   ├── client-prompts.ts    #   prompt/promptAsync/replies (≤120)
│   │   │   ├── client-events.ts     #   streamEvents (≤100)
│   │   │   ├── client-catalog.ts    #   health/agents/models (≤80)
│   │   │   ├── supervisor.ts        #   ← src/opencode-supervisor.ts (≤200)
│   │   │   ├── events.ts            #   SSE→IngestEvent mappers (§3.4, 7 files ≤130 each)
│   │   │   └── activity.ts          #   activity feed builder + inspection assembler (≤260)
│   │   ├── housemates/              # casting/lifecycle — Phase 3
│   │   │   ├── cast.ts              #   summon (≤230)
│   │   │   ├── evict.ts             #   evict/dismiss (≤160)
│   │   │   ├── dispatch.ts          #   assignTask/call/answer/usage (≤260)
│   │   │   ├── turns.ts             #   activeTurns gate + prompt queue + sendMessage (≤200)
│   │   │   ├── registry.ts          #   recs/sessionToKey/sessionToTaskId maps + list/get (≤150)
│   │   │   └── guests.ts            #   guest observe/leave (≤140)
│   │   ├── collab/                  # Hamon engine — Phase 3
│   │   │   ├── engine.ts            #   CollabManager state machine + handleSessionIdle (≤420)
│   │   │   ├── kuya.ts              #   Kuya meta-decomposer (LLM+heuristic) (≤230)
│   │   │   ├── rush.ts              #   Rush dispatch/relay resumption (≤200)
│   │   │   ├── recovery.ts          #   retry/approve/followup/circuit breaker (≤260)
│   │   │   └── report.ts            #   turn response scraping + last assistant msg (≤120)
│   │   ├── tasks/                   # headless dispatcher — Phase 3
│   │   │   └── dispatcher.ts        #   opencode-only runner (≤300)
│   │   ├── scanner/                 # process table — Phase 2
│   │   │   └── scanner.ts           #   opencode-only scan (≤170)
│   │   ├── houses/                  #   ← src/houses.ts verbatim (≤120)
│   │   └── broadcast/               #   WS hub + snapshot diffing (§3.3) (≤120)
│   ├── api/                         # HTTP surface — Phase 3
│   │   ├── context.ts               #   AppContext{store,housemates,collab,dispatcher,supervisor,houses,limiter}
│   │   ├── respond.ts               #   jsonResponse, auth+limiter+host guards (≤120)
│   │   ├── static.ts                #   serveStatic + TS transpile cache (≤130)
│   │   └── routes/                  #   one file per route family (each ≤200)
│   │       ├── ingest.ts            #   POST /event (+ /debug, /healthz, /state)
│   │       ├── houses.ts  housemates.ts  opencode.ts  confession.ts
│   │       ├── tasks.ts  collab.ts  simulate.ts  layout.ts  audit.ts
│   │   └── server.ts                #   thin entry: wiring + Bun.serve + timers + shutdown (≤180)
│   ├── store.ts                     #   stays (core-ish); session/table refactor only where needed
│   └── mcp.ts                       #   opencode-only MCP (≤220)
├── public/
│   ├── modules/
│   │   ├── state/                   # client-side pure state — Phase 4
│   │   │   ├── snapshot.ts          #   shared snapshot types re-export + apply helpers
│   │   │   ├── reconcile.ts         #   desired-map builder from SessionView (≤260)
│   │   │   ├── rooms.ts             #   room assignment incl. POI planning (≤260)
│   │   │   └── labels.ts            #   instance/label/subagent counting (≤120)
│   │   ├── canvas/                  # pixi rendering — Phase 4
│   │   │   ├── renderer.ts          #   MapRenderer core (≤420)
│   │   │   ├── scene.ts             #   static scene build (map/walls/props) (≤300)
│   │   │   ├── characters.ts        #   char node create/update + tether/badge (≤300)
│   │   │   ├── lighting.ts          #   room tints + spotlight + CCTV overlay (≤180)
│   │   │   └── debug.ts             #   debug overlay (≤90)
│   │   ├── world/                   # sim — Phase 4
│   │   │   ├── movement.ts          #   step()/paths (≤120)
│   │   │   ├── loop.ts              #   RAF frame driver (≤140)
│   │   │   └── camera.ts            #   CCTV presets + drag (≤160)
│   │   ├── ui/                      # DOM — Phase 4
│   │   │   ├── console/             #   KuyaConsole host (≤180)
│   │   │   │   └── …
│   │   │   ├── summon.ts  tasks.ts  collab.ts  inspector.ts
│   │   │   ├── houses.ts  card.ts   transport.ts  ws.ts
│   │   │   └── kuya.ts  diary.ts (moved as-is)
│   │   └── boot.ts                  #   wiring of state/canvas/ui (≤160)
│   ├── main.ts                      #   becomes a 15-line loader of modules/boot.ts
│   ├── anim.ts  map.ts  nav.ts  life.ts  furniture-validate.ts  layout-editor.ts  sprites.ts (trimmed)
│   └── index.html  style.css        #   harness pills trimmed to opencode (§4.7)
├── config/                          #   runners.json collapses (§4.4); others trimmed (§4.8)
├── scripts/                         #   installer shrinks to opencode MCP only (§4.5)
└── plan/                            #   this document
```

> The user-facing prompt suggested `src/api`, `src/core`, `src/modules/{collab,housemates,opencode}`
> and `public/modules/{canvas,ui,state}`; the tree above matches that intent, with two pragmatic
> deviations: `src/api/` (not `src/api/` under server logic) holds the HTTP layer and `modules/`
> keeps `opencode` first-class since it is the *engine*, not just an adapter. Legacy top-level
> files that are already cohesive (`store.ts`, `houses.ts`, small utils) either stay put or move
> verbatim — mass file moves are not free, so Phase 1 moves only what reduces import churn.

### 2.2 Boundary rules (enforced by review + `guard`)

| Layer | May import | Must never import |
| --- | --- | --- |
| `src/types/` | nothing | anything |
| `src/core/` | `src/types/`, node/bun std | `modules`, `api`, `store` |
| `src/modules/*` | `types`, `core`, sibling modules via injected context | `api` |
| `src/api/*` | everything | — (thin adapter only) |
| `public/*` | `public/*`, `src/types/*` (type-only) | `src/**` runtime code |

`src/store.ts` sits in a special place: it is state, not transport; modules receive the `Store`
instance via `AppContext` (constructor injection), keeping the store testable and the modules
framework-free.

### 2.3 Shared contracts (`src/types/`)

- `harness.ts`: `export const HARNESS = "opencode" as const; export type Harness = typeof HARNESS;`
  plus a compile-time error helper `assertNeverHarness`.
- `events.ts` keeps every current `EventType` literal except… none: v1/v2/v3 names stay, only the
  `harness` *field semantics* change (always `"opencode"`).
- `session.ts`: `SessionView.harness: Harness` (still present, single-valued, so old WS consumers
  and tests keep compiling); `Snapshot.harnesses: HarnessView[]` stays a one-element array for one
  release then shrinks in Phase 5 (documented migration §4.6).
- `collab.ts`/`housemates.ts` types move **verbatim** from `collab.ts:25-77` and
  `housemates.ts:25-134` — no field renames, so `test/collab.test.ts` assertions on
  `member.agent`, `subtasks[i].completed` etc. keep passing untouched.

---

## 3. File-by-file decomposition mapping

### 3.1 `src/server.ts` (966 → ~1,100 across 14 files)

Current regions → targets:

| Region (verified lines) | Contents | Target |
| --- | --- | --- |
| 1-31 | imports, PORT/HOST consts | `api/server.ts` (consts) + `api/context.ts` |
| 32-53 | `isIngestEvent`, `asString` | `api/routes/ingest.ts` (private fns) |
| 54-147 | `mapHermesPayload` (99 lines) | **deleted** with the hermes webhook route (§4.2) |
| 149-196 | `jsonResponse`, `serveStatic`, MIME, transpiler cache | `api/respond.ts` + `api/static.ts` |
| 197-233 | `fullSnapshot`, `broadcast`, diff signature, `scheduleBroadcast` | `modules/broadcast/hub.ts` |
| 234-258 | `scanTick`, `installedTick` | `api/server.ts` (timers) calling `modules/scanner/scanner.ts` |
| 259-273 | `reportPortOwner` | `api/server.ts` |
| 274-294 | `checkCodexHooks` + immediate call | **deleted** (§4.2); `mergeCodexHooks` import goes with it |
| 296-345 | `Bun.serve` open, `/ws` upgrade, `POST /event` (312), `/event/hermes` (324), `/healthz`, `/state`, `/debug`, favicon | `api/server.ts` + `api/routes/ingest.ts` |
| 343-375 | API gate: Host/Origin, token bootstrap, roots, rate limiter | `api/respond.ts` (`apiGate(req, ctx)`) |
| 374-423 | houses routes (50) | `api/routes/houses.ts` |
| 423-596 | housemates routes (174): list/summon/inspect/evict/task/call/dismiss/answer/usage | `api/routes/housemates.ts` |
| 596-616 | `/api/opencode/agents|models` | `api/routes/opencode.ts` |
| 616-686 | audit (616), layout/save (623), confession answer/skip (644+) | `api/routes/{audit,layout,confession}.ts` |
| 686-735 | `/api/simulate` | `api/routes/simulate.ts` (kept — Phase-2 demo player still uses it; flagged for deletion in Phase 5 if `bun run fake` is retired) |
| 729-806 | `/api/tasks` CRUD + dispatcher bridge (POST at 736) | `api/routes/tasks.ts` |
| 806-900 | `/api/collab` 6 routes (comment at 806, routes from 813) | `api/routes/collab.ts` |
| 902-966 | static fallback (902), WS handlers, timers, shutdown, boot log | `api/server.ts` |

**Context injection.** `api/context.ts` builds one `AppContext` object:

```ts
export interface AppContext {
  store: Store;
  houses: Houses;
  supervisor: OpenCodeSupervisor;
  housemates: Housemates;      // new facade over modules/housemates/*
  collab: CollabManager;
  dispatcher: Dispatcher;      // opencode-only runner
  limiter: RateLimiter;
  ws: WsHub;                   // modules/broadcast/hub.ts
}
```

`server.ts`'s mutable wiring (`collab.onAnnounce = …; housemates.isSessionInCollab = …` at
`server.ts:110-131`) becomes explicit wiring inside `modules/collab/engine.ts`'s factory
`createCollabManager(ctx, hooks)` and `createHousemateFacade(ctx, hooks)`, so the callback
mounting lives next to the code that needs it instead of inside the HTTP entrypoint.

**Router shape.** `api/routes/*` export matchers, e.g.

```ts
export function housematesRoutes(ctx: AppContext): RouteHandler[] {
  return [
    { method: "POST", pattern: /^\/api\/housemates$/, handle: (req, m) => summon(req, ctx) },
    { method: "DELETE", pattern: /^\/api\/housemates\/([^/]+)$/, handle: (req, m) => evict(ctx, m[1]) },
    // … exact same paths/status codes as today (server.ts:423-596)
  ];
}
```

`api/server.ts` folds them into a dispatch table; the auth gate and rate limiter wrap the table
once (`api/respond.ts`) so the per-route code shrinks to request parsing + service calls.

### 3.2 `src/housemates.ts` (1269 → facade + 7 modules)

| Region (lines) | Contents | Target |
| --- | --- | --- |
| 1-21 | header/imports/HARNESS consts | `modules/housemates/*` headers |
| 22-134 | `SummonInput…EvictResult, QuestionRoute, slug, modelString` | `src/types/housemates.ts` (interfaces) + `modules/housemates/registry.ts` (helpers) |
| 137-166 | class fields: recs, sessionToKey, questions, guestHost, activeTurns, promptQueue, eventAbort, arrivedTimers, callActive, sessionToTaskId, 5 callbacks | `registry.ts` (maps) + `turns.ts` (queue/turns) + `guests.ts` (guest maps) |
| 159-166 | `list/get` | `registry.ts` |
| 167-264 | `getAgentInspection` (98: client.messages + readdir file discovery + activity merge) | `modules/opencode/activity.ts` |
| 265-280 | `getSessionIdForTask`, `abortSession` | `dispatch.ts` / `turns.ts` |
| 281-298 | `start/stop` (SSE subscribe) | `facade.ts` wiring `modules/opencode/events.ts` |
| 299-420 | `summon` (122: validation, worktree, createSession, register, timers, ingest) | `cast.ts` |
| 421-464 | `evict` (44: abort, keep worktree, diffstat, ingest) | `evict.ts` |
| 465-518 | `assignTask` | `dispatch.ts` |
| 519-544 | `call` | `dispatch.ts` |
| 545-592 | `answer` (permission/question reply routing) | `dispatch.ts` (uses `client-prompts.ts`) |
| 593-625 | `getUsage/dismiss/dismissCall` | `dispatch.ts` |
| 626-704 | `sendMessage` (79) + `drainQueue` | `turns.ts` |
| 705-757 | `createWorktree`, `gitDiffStat` | `core/worktree.ts` |
| 758-1249 | `onEvent` (492: 10 SSE cases) | `modules/opencode/events.ts` per-table below |
| 1249-1269 | `scheduleGuestLeft` | `guests.ts` |

**`onEvent` split (the crown jewel — 513 → 7 mappers):**

| SSE case (housemates.ts:758-1249) | Mapper file | Notes |
| --- | --- | --- |
| `session.created` | `events/session-created.ts` | guest branch (`parentID`) only observes; host registry lookup |
| `session.updated` | `events/session-updated.ts` | cost/token meta sync |
| `session.status` | `events/session-status.ts` | busy/idle/retry + call-state branch + guest leave |
| `session.idle` | `events/session-idle.ts` | turn completion, collab hook, drain, guest leave |
| `session.error` | `events/session-error.ts` | hard error classification + callback |
| `session.deleted` | `events/session-deleted.ts` | session_end + cleanup |
| `message.part.updated` | `events/message-part.ts` | thought/tool/patch/text → `rec.current*` + activity feed + `store.ingest` |
| `permission.asked / question.asked / *.replied` | `events/questions.ts` | maps to `question_asked/answered` |

Each mapper is a pure-ish function `(ctx: EventCtx, p: Record<string, unknown>) => void` where
`EventCtx = { store, recs: Registry, turns: TurnGate, guests: GuestTracker, hooks: HousemateHooks }`.
`facade.ts` keeps the public `Housemates` class as a thin delegator so `server.ts`, `collab.ts` and
every test that does `new Housemates(store, supervisor)` (collab.test.ts:26,
phase2.test.ts:4) keep compiling **unchanged**.

### 3.3 `src/collab.ts` (1348 → 5 modules)

| Region (lines) | Contents | Target |
| --- | --- | --- |
| 13-18 | `isVerifierAgent` | `modules/collab/engine.ts` (exported) |
| 25-77 | interfaces | `src/types/collab.ts` |
| 79-126 | fields, ctor (mounts `housemates.onSessionError`), `getActiveTask/getTasks/getTask/isSessionInCollab/getMemberCollabState` | `engine.ts` |
| 127-261 | `startTask` (135: member resolution, states, announce, ingest, decompose, dispatch) | `engine.ts` |
| 261-352 | `decomposeWithKuya` (91: LLM JSON prompt+parse, race, fallback) | `kuya.ts` |
| 352-390 | `heuristicDecomposition` | `kuya.ts` |
| 390-440 | `promptRushBuilder` | `rush.ts` |
| 440-457 | `announce` | `engine.ts` (uses store + `onAnnounce`) |
| 457-517 | `getCompletedTurnResponse`, `getLastAssistantMessage` | `report.ts` |
| 517-500 | `promptActiveMember` (builder/verifier prompt text builders) | `rush.ts` (prompt texts → `prompts.ts` ≤160) |
| 500-862 | `handleSessionIdle` (362: the state machine — relay, verify, rush join, done/blocked) | `engine.ts` (kept whole; it is the FSM) |
| 862-932 | `cancelTask`, `approveTask` | `recovery.ts` |
| 932-1096 | `handleSessionError` (164: 429/quota/circuit breaker) | `recovery.ts` |
| 1096-1188 | `retryTask` | `recovery.ts` |
| 1188-1348 | `followupTask` (161) | `recovery.ts` |

The FSM itself (`handleSessionIdle`) stays in one file even though it is ~360 lines: splitting a
state machine across files trades line count for correctness. Everything *around* it moves.
`engine.ts` target ≈ 420 lines, under the 700 cap and well under today's 1348.

### 3.4 `src/opencode-client.ts` (274 → 5 files) & `opencode-supervisor.ts` (173 → 1)

Already cohesive; split only `client.ts` into the 4 method-group files listed in §2.1 to satisfy
the ≤300 cap and to make the SSE re-connect loop independently testable. `supervisor.ts` moves
verbatim to `modules/opencode/supervisor.ts` (rename only). `src/opencode-db.ts` is **deleted** in
Phase 2 (zero callers; superseded by the SSE stream).

### 3.5 `public/console.ts` (2079 → 7 UI modules)

| Region (lines) | Contents | Target |
| --- | --- | --- |
| 1-21 | `TaskItem`, `HouseRecord` types | `src/types/` (`house.ts`) + `ui/types.ts` |
| 22-344 | `HouseManager` class (322: tabs, new-house modal, fetch/create/close) | `ui/houses.ts` |
| 266-344 | `promptKuyaCall` + modal helper | `ui/modals.ts` (shared `openModal/backdrop/Escape` helpers, reused by all 4 modals today) |
| 346-401 | `KuyaConsole` fields | `ui/console.ts` |
| 401-577 | `init` (177: DOM refs + 25 event listeners) | split per-feature `init()` in each `ui/*` module; console keeps a composition root |
| 577-745 | `api/fetchToken/fetchRoots`, collab rush/kuya filters, `loadOpenCodeOptions` | `ui/api.ts` (fetch/token/roots) + `ui/catalog.ts` (agents/models + 2 model-filter instances → 1 shared `ModelPicker` class) |
| 728-765 | summon modal open/close/error/filter | `ui/summon.ts` |
| 765-905 | `summonHousemate/evictHousemate/callHousemate(+ByKey)/refreshHousemates` | `ui/summon.ts` + `ui/console.ts` |
| 905-972 | `fetchToken/fetchRoots/updateHarnessOptions/updateCwdOptions` | `ui/api.ts` |
| 973-1016 | `submitTask` | `ui/tasks.ts` |
| 1016-1187 | `openCollab/closeCollab/submitCollab/cancelCollabTask` | `ui/collab.ts` |
| 1187-1211 | `cancelTask` | `ui/tasks.ts` |
| 1211-1390 | `refreshTasks` + task list DOM builder (180) | `ui/tasks.ts` |
| 1390-1723 | Hamon details modal (334: open/close/poll/renderHamonDetails/approve/retry/followup) | `ui/hamon-details.ts` |
| 1723-1773 | approve/retry/followup API calls | `ui/hamon-actions.ts` (merged into `hamon-details.ts` if under cap) |
| 1773-2079 | agent inspector (307: open/close/poll/3-tab render/switchInspectorTab/feed autoscroll) | `ui/inspector.ts` |

`ui/transport.ts` gets one `apiFetch(path, init)` used by every module (today there are 4 private
`fetchToken` implementations — console.ts:64, 905; main.ts cardApi 871; confession.ts 152 path).

### 3.6 `public/main.ts` (1302 → boot + 8 modules)

| Region (lines) | Contents | Target |
| --- | --- | --- |
| 21-59 | snapshot/TaskItem duplicate types | delete; import from `src/types` |
| 101-124 | `chars`, `charMeta`, module singletons, `sessionKey`, `calculateAStarPath` | `world/*` + `state/*`; A* already exists in `nav.ts` — **dead duplicate?** `[UNVERIFIED-1]`: `calculateAStarPath` (main.ts:125) may duplicate `NavGrid` logic; verify and delete if so |
| 146-186 | `Desired`, `activeHouseId`, houseManager wiring | `state/reconcile.ts` + `ui/houses.ts` |
| 186-545 | `reconcile` (360: filter, desired map, POI planning, Kuya banners, spawn/move, subagent counts) | `state/reconcile.ts` (data) + `state/rooms.ts` (POI/life planning ≤260) + `ui/kuya.ts` (banners already live in kuya.ts — move the 6 `kuya.announce` call sites to a `banners.ts` strategy map ≤120) |
| 546-604 | `step` movement physics | `world/movement.ts` |
| 604-662 | `typingDots`, `drawParentLink` (duplicate of `sprites.ts:253`!), `drawBubble`, `paint` | delete dup; `world/paint.ts` ≤80 |
| 662-931 | hover card (94), `cardApi` (60), camera drag (110) | `ui/card.ts` + `world/camera.ts` |
| 931-1037 | CCTV presets + debug walk button | `world/camera.ts` |
| 1037-1084 | canvas sizing, legend, connected pill, empty overlay, header | `ui/hud.ts` |
| 1084-1161 | `applySnapshot`, reconnect, WS connect | `ui/transport.ts` |
| 1161-1250 | RAF `frame` (90) | `world/loop.ts` |
| 1250-1302 | boot | `modules/boot.ts` ≤160 |

### 3.7 `public/renderer.ts` (980 → 4 files, Phase 4)

| Region | Target |
| --- | --- |
| 23-179 (types, camera, textures) | `canvas/renderer.ts` |
| 180-463 (scene: floors/walls/props/outdoor) | `canvas/scene.ts` |
| 463-592 (lighting, CCTV overlay, resize) | `canvas/lighting.ts` |
| 592-882 (char nodes, tether/badge, render loop, ysort) | `canvas/characters.ts` |
| 882-980 (debug overlay) | `canvas/debug.ts` |

### 3.8 New public interfaces (the seams)

```ts
// api/context.ts
export interface AppContext { /* §3.1 */ }
export function buildContext(): AppContext;

// modules/housemates/facade.ts — same public class name & constructor as today
export class Housemates {
  constructor(store: Store, supervisor: OpenCodeSupervisor);
  list/get/getAgentInspection/getSessionIdForTask/abortSession/start/stop
  summon/evict/assignTask/call/answer/getUsage/dismiss/dismissCall
  // callback fields unchanged: onTaskCompleted/onSessionIdle/onSessionError/isSessionInCollab/getCollabState
}

// modules/collab/engine.ts
export class CollabManager { /* same ctor(store, housemates, supervisor) + onAnnounce */ }

// modules/broadcast/hub.ts
export class WsHub {
  add(ws: WsLike): void; remove(ws: WsLike): void;
  broadcast(snapshot: unknown, force?: boolean): void; // keeps 60ms debounce + diff signature
}

// public/ui/transport.ts
export async function apiFetch(path: string, init?: RequestInit): Promise<Response>;
```

Injection style stays constructor-based (matches the existing tests' stub shape
`{ensure, stop, client}` — collab.test.ts:23-25) rather than introducing a DI container: boring,
typed, zero new deps.

---

## 4. OpenCode-exclusive purification plan

> Outcome invariant: after Phase 2, `grep -ri "codex|hermes|\bomp\b|\"pi\"" src public config scripts`
> returns only: `(a) docs/, (b) plan/, (c) this file, (d) sprite-variant names retained as data
> (see 4.7.4), (e) `not-found` fallbacks that never list old harnesses.

### 4.1 Type system (`src/types.ts` → `src/types/`)

| # | Step | Evidence | Risk |
| --- | --- | --- | --- |
| 4.1.1 | `HARNESSES` const deleted; `Harness = "opencode"`. Every `for (const harness of HARNESSES)` loop (store.ts:79,91; scan.ts:55,180) is rewritten as a single opencode path. | types.ts:1; store.ts:79-92 | TS errors guide the work — compile is the checklist |
| 4.1.2 | `SessionView.harness` stays (`"opencode"` literal) — keeps `sessionKey(s.harness, s.sessionId)` and every test's `snap.harnesses` shape compiling | types.ts:117 | none |
| 4.1.3 | `HarnessView` kept but always single-row; mark `@deprecated` for Phase 5 removal | types.ts:153 | none |
| 4.1.4 | `IngestEvent.harness: string` narrows to `Harness`; `store.ingest`'s `unknown harness` rejection (store.ts:140) becomes the type system's job | store.ts:139-141 | audit logs that echo harness stay valid |

### 4.2 `src/server.ts`

| # | Step | Evidence |
| --- | --- | --- |
| 4.2.1 | Delete `mapHermesPayload` (54-147) and route `POST /event/hermes` (324-335). `CONTRACT.md` §Server drops the hermes bullet. | server.ts:49-147,324 |
| 4.2.2 | Delete `checkCodexHooks()` + immediate call + `mergeCodexHooks` import (8, 274-294). | server.ts:8,274 |
| 4.2.3 | `checkInstalled` now answers only opencode; boot log prints `installed harnesses: opencode` unconditionally or omits the line | server.ts:252, 295, 966 |
| 4.2.4 | `POST /api/tasks` harness check becomes `if (harness !== HARNESS) 400` (message text changes; check the MCP tool for the same message) | server.ts:746-748 |

### 4.3 `src/scan.ts` → `modules/scanner/scanner.ts`

| # | Step | Evidence |
| --- | --- | --- |
| 4.3.1 | `MATCHERS`/`BIN` collapse to opencode-only (regex kept verbatim — it is verified against the real PS table) | scan.ts:20-55 |
| 4.3.2 | `matchHarness` returns `"opencode" \| null`; `store.applyScan` keeps its per-harness loop shape (works with a single row) | scan.ts:52-55; store.ts:380+ |
| 4.3.3 | `checkInstalled` returns `Record<Harness, boolean>` → `{ opencode: bool }` via one `where.exe opencode` probe | scan.ts:175-198 |
| 4.3.4 | Import-time side effect `startBackgroundScanner()` (scan.ts:150) becomes an explicit `startScanner()` called from `api/server.ts` boot — kills a hidden global for tests | scan.ts:150 |

### 4.4 `src/dispatcher.ts` + `config/runners.json`

| # | Step | Evidence |
| --- | --- | --- |
| 4.4.1 | `config/runners.json` reduced to `{ "opencode": { "mode": "supervisor" } }`. The opencode entry is **not** a spawnable CLI today (server routes it to `housemates.assignTask`, server.ts:756-766); the RunnerConfig spawn path is codex/pi/omp/hermes-only. | runners.json:1-24; server.ts:760 |
| 4.4.2 | `Dispatcher` keeps `recordExternalTask/completeExternalTask/cancelTask/getTask(s)` (the bookkeeping the server + housemates use) and **drops** `submitTask`'s generic spawn runner + its worktree creation (`dispatcher.ts:151-208`). Rule 8 worktree logic for opencode already lives in `core/worktree.ts`. | dispatcher.ts:43-48,151-208 |
| 4.4.3 | `TaskRecord.harness` narrows to `Harness` | dispatcher.ts:14 |
| 4.4.4 | Delegation-loop guard (`depth`/`callerHarness`) stays — it is opencode-agnostic logic used by MCP + server | dispatcher.ts:93-95 |

### 4.5 `scripts/install-adapters.ts` (619 → ~180) & `adapters/`

| # | Step | Evidence |
| --- | --- | --- |
| 4.5.1 | Delete TARGETS/SOURCES for `omp`, `pi`, `codexDir/cmd/ps1/hooksJson/configToml`, `hermesConfig` (25-43) and their write/remove/merge bodies (402-416, 494-504, plus `mergeCodexHooks/stripCodexHooks/upsertHermesBlock/removeHermesBlock/mergeCodexMcp/stripCodexMcp/mergeHermesMcp/stripHermesMcp`, 83-330). Keep `mergeOpenCodeMcp/stripOpenCodeMcp` + the opencode MCP install path. | installer grep table |
| 4.5.2 | Keep an `uninstall` that still removes previously-installed legacy adapter files if found (one-time cleanup for this machine: `~/.omp/agent/extensions/bahay-omp.ts`, `~/.pi/agent/extensions/bahay-pi.ts`, `~/.codex/hooks.json` bahay-codex entries, `AppData/Local/hermes/config.yaml` bahay block). Print what it removes; never touch unrelated user config. | installer notes text |
| 4.5.3 | `adapters/{codex,pi,omp,hermes}/` payloads deleted; `adapters/opencode/` (empty) removed from git. `docs/adapters.md` rewritten for the DB-watcher+SSE architecture. | adapters/ listing |
| 4.5.4 | `scripts/guard-no-custom-subagents.ts`: `HARNESS_BINS = ["opencode"]`; `SPAWN_ALLOWED` paths updated to the Phase-3 names (`modules/opencode/supervisor.ts`, `modules/housemates/*`, `core/procutil.ts`) — the scan is path-based so renames must be co-applied **in the same commit** | guard.ts:19-22 |
| 4.5.5 | `package.json` scripts: drop `install-adapters`/`uninstall-adapters` **only if** the machine cleanup is done; otherwise keep the slim installer as `install-adapters` (opencode MCP only). | package.json:7-8 |

### 4.6 Wire-protocol deltas (the only allowed observable changes)

`GET /state` + WS snapshot:

```jsonc
{
  "harnesses": [ { "name": "opencode", "installed": true, "running": true, "procs": 2 } ], // was 5 rows
  "sessions": [ /* unchanged; harness field always "opencode" */ ],
  // questions/chat/houses/collabTasks/activeCollab unchanged
}
```

Deleted HTTP routes (consumers updated same commit):
- `POST /event/hermes` (contract + `docs/events-verified.md` mention).
- Nothing else. `POST /event` keeps accepting `harness` strings but the store rejects non-opencode
  (400 `unknown harness`) — same as today for unknown values.

`config/kuya-lines.json`: `hermes_research` block removed; `KuyaLines` type updated
(kuya.ts:5,23) and the two `main.ts` call sites (417,470) replaced with the generic
`task_call`/`research_call` line. `config/kuya-lines.json` (repo) and `public/kuya-lines.json`
(client copy) both updated — **check they stay in sync** `[UNVERIFIED-2]`: whether the client
file is still read at runtime (`kuya.loadLines()` reads which file? verify during Phase 2).

### 4.7 Frontend purification

| # | Step | Evidence |
| --- | --- | --- |
| 4.7.1 | `public/sprites.ts`: `HARNESS_ORDER/HARNESS_EMOJI/HARNESS_ACCENT` → single-entry objects `{ opencode: … }`; `drawCharacter`/`accentFor` keep working; `rooms.ts:513 legendAccent` and `main.ts:1050` keep compiling | sprites.ts:21-43; rooms.ts:512 |
| 4.7.2 | `public/anim.ts`: `HARNESS_SPECIES` → `{ opencode: "🦫" }`; `INSTANCE_VARIANTS` (striped, white-tee, …) stay — they are the multi-instance disguise, not harnesses | anim.ts:41-64 |
| 4.7.3 | `public/kuya.ts`: `hermes_research` removed from `KuyaLines` + `DEFAULT_LINES`; both kuya-lines.json files updated | kuya.ts:5,23 |
| 4.7.4 | **Sprite variants stay.** `staff@{opencode,codex,pi,omp,hermes,striped,…}` are compiled atlas variants (atlas.json `staff@*`, meta.json `sprites.staff.variants`, source `assets/third-party/oddboro/src/characters/staff.px` variant lines 22-30). They are *data*, not code paths. Keep `staff@opencode` + the 8 instance variants; optionally drop `staff@{codex,pi,omp,hermes}` frames from the atlas in a later art pass (`bun run structure-lock` unaffected; `milestone9` manifest expectations updated then). Decision needed: dropping them shrinks atlas.png; keeping them costs nothing at runtime. **Recommendation: keep the compiled variants, stop *referencing* them, and mark `scripts/render-scene.ts` legacy shots to opencode-only when next regenerated.** | atlas.json; meta.json; staff.px:22-30 |
| 4.7.5 | `public/index.html`: `#card-harness` default text "omp" → "opencode"; task harness select label text ("Select Housemate to assign...") unchanged | index.html:65 |
| 4.7.6 | `public/style.css`: `--codex/--pi/--omp/--hermes` vars deleted (grep shows zero `var(--*)` consumers) | style.css:15-18 |
| 4.7.7 | `public/main.ts`: the 7 `harness === "hermes"` branches (256, 319-322, 416-417, 469-470, 589) deleted — opencode path becomes the only path; the hermes research-POI rule (`living_bookshelf`, main.ts:319-322) is **removed with the hermes branch** (documented behavior change: research nook assignment was hermes-only) | main.ts grep |
| 4.7.8 | `scripts/fake-events.ts`: demo becomes opencode-only — delete SES_CODEX/SES_PI/SES_OMP/SES_HERMES constants (49-52) + every step referencing them (58-61, 69-70, plus later scattered entries; grep `SES_CODEX\|SES_PI\|SES_OMP\|SES_HERMES` catches all); keep SES_SUBAGENT guest steps | fake-events.ts:49-61+ |
| 4.7.9 | `scripts/render-scene.ts`: `getFrameImg("staff", …, "codex|pi|omp|hermes")` shots removed; the renderer script regenerates the scene screenshot with opencode + instance variants only | render-scene.ts:225-262 |
| 4.7.10 | `src/mcp.ts`: header comment, `kuya_list_housemates` reading `sessions[harness]` **fixed to array filtering** (it is currently drifted/broken for the array snapshot — mcp.ts:57-66 vs types.ts:150), `harness` enum → single opencode, `caller_harness` doc text updated | mcp.ts:2,57-66,98 |

### 4.8 Config & data files

| File | Action |
| --- | --- |
| `config/runners.json` | → opencode-only stub (§4.4.1) |
| `config/kuya-lines.json` | remove `hermes_research`; keep every other key (they are persona lines, harness tokens inside strings get `{harness:"opencode"}` interpolation already) |
| `config/housemates.json` | already opencode-only — verify each entry's `agent` exists in the live opencode agent list |
| `config/house.json`, `guests.json`, `pois.json` | untouched |
| `assets/MANIFEST.md` | rewrite §"Harness Motifs" to document `opencode` + instance variants; keep `No Trademarked Assets` + CC0 notes. `test/milestone9.test.ts:17-23` expectations updated in the same commit (Octopus/Hamster/Raccoon/Owl expectations removed) |
| `README.md`, `CONTRACT.md`, `DESIGN.md`, `PRODUCT.md`, `docs/{adapters,dispatch-security,events-verified,runners-verified,STATE,master-plan}.md` | doc sync pass in Phase 5 (one PR; no functional risk) |

### 4.9 Test co-updates (the "without breaking tests" contract)

| Test file | Change |
| --- | --- |
| `test/milestone1.test.ts` | rewrite fixtures opencode-only; the dedup/instance logic assertions stay (they are harness-agnostic) |
| `test/milestone3.test.ts` | species list → `["opencode"]` (assert `HARNESS_SPECIES.opencode` exists); keep emote assertions |
| `test/milestone9.test.ts` | perf loop seeds 20 opencode instance variants instead of 5×4 harnesses (same count, same timing budget) |
| `test/milestone8.test.ts` | installer section reduces to `mergeOpenCodeMcp/stripOpenCodeMcp`; MCP tool tests keep passing after the enum collapse + the `kuya_list_housemates` array fix |
| `test/collab.test.ts`, `phase2.test.ts`, `milestone5/7`, `houses`, `furniture`, `guard` | unchanged (they are already opencode-shaped or harness-agnostic) |
| new | `test/opencode-exclusive.test.ts` — greps `src/ public/ config/` for `codex|hermes|\bomp\b` (excluding this plan + docs + sprite variant *data* file list) and fails on any hit; the living version of §4's invariant |

---

## 5. Phased execution roadmap

Each phase = one branch named below, from the latest green state; one commit per step;
`bun test && bun run guard && bun run structure-lock` green before every commit; no push.

### Phase 1 — Types & pure utilities (branch `refactor-1-types`, size S)

| Step | Work | Verify |
| --- | --- | --- |
| 1.1 | Create `src/types/` (harness, events, questions, session, collab, housemates, index). `src/types.ts` becomes a re-export barrel → zero import churn. | `bun test` |
| 1.2 | Move `audit/log/ratelimit/procutil/questions/security/structure/layout` → `src/core/*` with `src/{audit,…}.ts` barrel re-exports. | `bun test` |
| 1.3 | Extract `core/worktree.ts` from `housemates.ts:705-757` (createWorktree, gitDiffStat, plus a new `isDirty(root)` used by summon warnings). | `bun test` + one live summon |
| 1.4 | Extract `modules/broadcast/hub.ts` from server.ts:197-233 (mechanical move, server still calls it). | `bun test` + WS smoke (open page, watch live updates) |
| 1.5 | Extract `api/static.ts` (serveStatic + transpile cache) and `api/respond.ts` (jsonResponse + gate helpers) behind server.ts re-export. | manual page load `/`, `/main.js` 200 |
| 1.6 | Delete `src/opencode-db.ts` (dead). | `bun test` still 65 pass |

Stop gate: diff is pure moves (no logic edits), review with `git diff --stat`.

### Phase 2 — OpenCode purification (branch `refactor-2-opencode-only`, size M)

| Step | Work | Verify |
| --- | --- | --- |
| 2.1 | Type collapse (§4.1) + `store.ts`/`scan.ts`/`server.ts`/`dispatcher.ts` compile fixes. Scanner side-effect → explicit `startScanner()` (§4.3.4). | `bun test` (milestone1 rewritten here) |
| 2.2 | Delete hermes webhook + codex hook re-merger (§4.2). | `bun test`; `bun run guard` |
| 2.3 | Dispatcher opencode-only + runners.json stub (§4.4). | `bun test` (milestone7 worktree tests re-aimed at `core/worktree.ts`) |
| 2.4 | Installer slim + uninstaller cleanup (§4.5) + adapters dir removal + docs/adapters.md rewrite. Run the uninstall once on this machine. | `bun test` (milestone8 reduced); manual `bun run install-adapters --dry-run` |
| 2.5 | MCP fix + enum collapse (§4.7.10). | `bun test` (milestone8) |
| 2.6 | Frontend purge (§4.7.1-4.7.9): sprites/anim/kuya/index.html/style.css/main.ts hermes branches/fake-events/render-scene + kuya-lines configs. | `bun test`; visual smoke: house renders, legends show 1 chip |
| 2.7 | Add `test/opencode-exclusive.test.ts` (§4.9). | `bun run guard` + new test |
| 2.8 | Update `test/milestone9.test.ts` perf seeding + `test/milestone3.test.ts` species list + `assets/MANIFEST.md`. | `bun test` 65+ pass |

Stop gate: `grep -ri` checklist (§4) output pasted into the phase report; live PBB smoke: summon →
call → permission → evict on port 4792.

### Phase 3 — Backend modularization (branch `refactor-3-backend`, size L)

Order matters; each step keeps the public class signatures from §3.8.

| Step | Work | Verify |
| --- | --- | --- |
| 3.1 | `api/context.ts` + `api/server.ts` thin entry + router table; move route families one per commit: ingest → houses → housemates → opencode → confession → simulate → tasks → collab → layout/audit. **Behavior lock:** diff of route table vs server.ts:311-900 reviewed line-by-line. | `bun test`; curl smoke of every route (script `scripts/smoke-routes.ts` new, 25 asserts) |
| 3.2 | `modules/opencode/*`: split client (5 files), move supervisor, build `events.ts` mappers from `housemates.onEvent` (7 commits, one mapper each), `activity.ts` from `getAgentInspection`. | after each mapper: `bun test` + one live summon to exercise SSE |
| 3.3 | `modules/housemates/*` (registry/cast/evict/dispatch/turns/guests) + facade. Callbacks move from mutable fields to a `hooks` object *inside* the facade (constructor args stay compatible). | `bun test` (collab+phase2 suites are the contract here) |
| 3.4 | `modules/collab/*` split (engine/kuya/rush/recovery/report). `collab.test.ts` must pass unchanged — it is the FSM spec. | `bun test` |
| 3.5 | `modules/tasks/dispatcher.ts` opencode-only (from Phase 2's narrowed file, now relocated). | `bun test` |
| 3.6 | Delete old top-level files (`src/server.ts`, `housemates.ts`, `collab.ts`, `opencode-client.ts`, `opencode-supervisor.ts`, `dispatcher.ts`, `scan.ts`) → re-export barrels first, then delete barrels in the same phase's final commit. `package.json` scripts (`start`, `dev`, `mcp`) repointed. | `bun test`; `bun run start` boots; guard updated paths |

Stop gate: full live regression script (summon ×2, collab rush task on throwaway repo, guest via
task tool, permission cycle, evict, `/state` diff vs pre-refactor snapshot saved as fixture).

### Phase 4 — Frontend modularization (branch `refactor-4-frontend`, size L)

| Step | Work | Verify |
| --- | --- | --- |
| 4.1 | `public/modules/state/*`: move snapshot types + `reconcile` + POI planning out of main.ts; `applySnapshot` keeps calling into them. | visual: 1:1 same behavior; screenshot diff before/after (`docs/screenshots/refactor-4/`) |
| 4.2 | `ui/transport.ts` single fetch/token helper; delete the 4 private impls. | manual: summon/evict/call/inspector/house tabs |
| 4.3 | `ui/houses.ts` (HouseManager verbatim move), `ui/summon.ts`, `ui/tasks.ts`, `ui/collab.ts` (incl. rush/kuya picker), `ui/hamon-details.ts`, `ui/inspector.ts`, `ui/card.ts`, `ui/hud.ts` — one commit each, DOM ids untouched. | `bun test` (client-side tests import `public/kuya`, `public/life`, `public/nav` — untouched) |
| 4.4 | `canvas/*` split of renderer.ts; `world/{movement,loop,camera,paint}.ts` from main.ts. PixiJS risk window — keep the render loop's call order identical (update → life → step → paint). | screenshots + `test/milestone9` perf unchanged |
| 4.5 | `modules/boot.ts` + `main.ts` loader; delete duplicate `drawParentLink`; resolve `[UNVERIFIED-1]` (A* duplication). | page loads; WS reconnect; camera buttons |

Stop gate: manual QA checklist (console flows ×6, inspector ×3 tabs, hamon details, house tabs,
diary queue, hover card, CCTV, reduced-motion path), plus screenshot set committed.

### Phase 5 — Verification, harness alignment, benchmarks (branch `refactor-5-verify`, size M)

| Step | Work |
| --- | --- |
| 5.1 | `bun test` full green; add `test/phase-routes.test.ts` hitting every route via `Bun.serve` fetch handler in-process (the router becomes directly testable — first time the HTTP surface has coverage) |
| 5.2 | Benchmarks: startup time, `/state` snapshot size (now 1 harness row), SSE mapper throughput (10k events), PixiJS tick with 20 chars (existing milestone9 budget 5 ms) |
| 5.3 | Doc sweep: CONTRACT.md (hermes route bullet removed, harness list collapsed), README/PRODUCT/DESIGN, docs/{adapters,dispatch-security,events-verified,runners-verified}.md |
| 5.4 | Optional cleanup commit: delete `Snapshot.harnesses` array + `HarnessView` (Phase-6 breaking change), delete `/api/simulate` if `bun run fake` is retired — both flagged for explicit human approval, not bundled silently |

### Timeline & sizing

| Phase | Size | New files | Net LOC moved | Hardest risk |
| --- | --- | --- | --- | --- |
| 1 | S | 14 | ~500 | none (pure moves) |
| 2 | M | 3 (scanner, exclusive test, slim installer) | −~1,400 deleted | milestone1/8 rewrites |
| 3 | L | 27 | ~3,200 moved | SSE mapper behavior drift |
| 4 | L | 16 | ~4,300 moved | PixiJS render-loop order |
| 5 | M | 2 | ~0 | doc sweep breadth |

---

## 6. Risk analysis & rollback strategy

| # | Risk | Likelihood | Impact | Prevention | Rollback |
| --- | --- | --- | --- | --- | --- |
| R1 | **SSE mapper drift** — the 513-line `onEvent` is the product's nervous system; a rewritten mapper with subtly different ingest calls breaks state/usage/questions silently | med | high | each mapper extracted as a *mechanical* move; before/after `store.snapshot()` JSON compared by a fixture test (`test/event-mapping-golden.test.ts`, new in 3.2, replays captured `/global/event` payload samples from P3/P4 evidence into both old and new paths and diffs the ingests) | mapper-level `git revert`; facade keeps old switch as `events-legacy.ts` behind a flag until golden tests pass |
| R2 | **Callback wiring breakage** — `housemates.onSessionError/onSessionIdle/isSessionInCollab/getCollabState/onTaskCompleted` are assigned *from two different modules* today (server.ts:110-131, collab.ts:89). If the new hooks object assigns them once in the wrong order (collab's handler overwriting server's), collab silently stops | med | high | keep the two assignment sites explicit and ordered in one wiring function with comments; `test/hooks-wiring.test.ts` asserts both callbacks are set after `buildContext()` | single-commit revert of the wiring file |
| R3 | **Route behavior drift** — 50 `pathname` checks → table; a lost status code or missing `scheduleBroadcast()` shows as a stale UI | med | med | per-route-family commits; `scripts/smoke-routes.ts` (25 curl asserts incl. 401/403/404/429) run before each commit; golden `/state` fixture | revert the route file |
| R4 | **PixiJS tick desync** — splitting `renderer.ts`/main.ts risks changing the `update → life POIs → step → paint` order or the ysort container addition order (z-fighting) | med | med | Phase 4 does *file moves only* first (render loop unchanged), screenshot-diff against pre-refactor captures at 3 cameras; only then micro-cleanup commits | per-file revert; `canvas-legacy.ts` fallback |
| R5 | **Test-suite rewrite over-reach** — rewriting milestone1/3/8/9 could mask real regressions | med | med | rewrite rule: change only harness fixtures/counts; every assertion that isn't harness-specific stays byte-identical; reviewer diffs assertion counts | revert the test commit, redo smaller |
| R6 | **Guard path allowlist breaks mid-rename** — `guard-no-custom-subagents.ts` scans `SPAWN_ALLOWED` by literal path; a Phase-3 rename commit that forgets the guard edit fails CI (good) or, worse, if edited too early, *disables* the guard (bad) | low | high | guard edit and rename in the **same commit**; the new `opencode-exclusive` test re-asserts `HARNESS_BINS` == `["opencode"]` | revert rename |
| R7 | **Config drift** — `runners.json`/`kuya-lines.json` shape changes break untyped `JSON.parse` consumers | low | med | grep every importer of each config before editing (runners.json: dispatcher only; kuya-lines: kuya.ts both copies); keep JSON keys stable where possible | restore file |
| R8 | **MCP drift persists** — `kuya_list_housemates` already mis-reads the array snapshot; fixing it changes MCP output (behavior change, but a bugfix) | certain (already broken) | low | fix is isolated to mcp.ts + milestone8 doc assertions | none needed |
| R9 | **Worktree/branch naming** — dispatcher's legacy worktree path `kuya/{harness}-{id}` disappears with the spawn runner; housemate path `kuya/<name>-<id>` (housemates.ts:734) unchanged | low | med | §4.4.2 keeps `recordExternalTask` bookkeeping only; `test/milestone7` asserts the housemate naming, untouched | n/a |
| R10 | **Rule 11 regression** during housemates module split | low | critical | `bun run guard` in every commit; new test asserting `client.createSession` receives no `parentID` in any code path (collab.test.ts already stubs this shape; extend it to fail on the field) | revert |

Global rollback policy: every phase branch is `git revert`-able as a unit; the facade/barrel
re-exports (Phases 1-3) mean old import paths keep working until the final delete-commit, so any
phase can be abandoned without touching consumers.

---

## 7. Acceptance criteria (definition of done)

1. `bun test` ≥ 65 pass, 0 fail, including 9 collab FSM scenarios byte-compatible in intent.
2. `bun run guard`, `bun run structure-lock` green.
3. `grep -ri "codex|hermes|\bomp\b" src public config scripts` → only allowed hits per §4 preamble;
   `test/opencode-exclusive.test.ts` proves it continuously.
4. No file > 700 lines; no module > 1 responsibility; import graph matches §2.2 (checked by a
   20-line dependency-direction test that fails on `core` importing `modules`, `types` importing
   anything, or `public` importing `src` runtime code).
5. Full manual PBB regression (Phase 3/5 stop gates) recorded with screenshots in
   `docs/screenshots/refactor-*/` and a phase report appended to this document.
6. `bun run start` boots to a working house with one command; WS live updates within 1 s;
   `/state` snapshot ≤ current size −4 harness rows.

---

## 8. Immediate open questions for the human (blocking nothing)

1. **Atlas variants:** keep or recompile-out the 4 legacy staff variants (`staff@codex|pi|omp|hermes`)
   now that nothing references them? Recommendation: keep for now, drop in the next art pass
   (§4.7.4).
2. **`/api/simulate` + `bun run fake`:** keep the demo player (it is Phase-2's teaching tool) or
   retire it in Phase 5? Recommendation: keep until P5 squad-jobs has its own demo path.
3. **`Snapshot.harnesses` array:** collapse to a single `opencode` object in Phase 5, or keep the
   one-row array indefinitely for older consumers? Recommendation: one more release with the row,
   then collapse.
4. **`bun run install-adapters`:** after the machine cleanup runs once, remove the script entirely,
   or keep the slim opencode-MCP installer? Recommendation: keep the slim installer — a second
   machine will need it.
