# Bahay ni Kuya — OpenCode integration

The house is **OpenCode-exclusive**. There are no per-harness adapters: the server starts and
supervises one headless `opencode serve` process, creates housemate sessions over its HTTP API,
and reads the `/api/event` SSE stream.

Requires **OpenCode 2.x** (verified on 2.5.1). 1.x is not supported. The server is started with a
random `OPENCODE_PASSWORD`, stored in `%USERPROFILE%\.bahay-ni-kuya\opencode-state.json`.

## How events reach the house

```
opencode serve (127.0.0.1:40051)
        │  /api/event (SSE)
        ▼
src/modules/opencode/translate.ts  (2.x events → house events)
        ▼
src/modules/opencode/client.ts  ──►  src/housemates.ts onEvent
        │                                   │
        │                                   ├─ store.ingest(...)  (session/tool/question events)
        │                                   └─ guest mapping (child sessions with parentID)
        ▼
WebSocket /ws  ──►  public/main.ts reconcile  ──►  PixiJS house
```

- `POST /event` remains for the fake demo player and tests. The store accepts only
  `harness: "opencode"`; anything else is `400 unknown harness`.
- The server never creates a child session and never sends `parentID` (Rule 11). Native
  `task`-tool subagents are only observed and rendered as guests.
- Permissions and questions are replied to on **session-scoped** routes
  (`/api/session/{id}/permission/{requestID}/reply`, `/api/session/{id}/form/{formID}/reply`).
  A form with several fields is asked one question at a time and submitted when all are answered.
  Auto-approval replies `once`, so no lasting project rule is saved.

## MCP registration

`bun run install-adapters` registers the stdio MCP server in the global OpenCode config:

```json
{
  "mcp": {
    "servers": {
      "bahay-ni-kuya": {
        "type": "local",
        "command": ["bun", "run", "<repo>/src/mcp.ts"]
      }
    }
  }
}
```

Commands:

```powershell
bun run scripts/install-adapters.ts              # register/update
bun run scripts/install-adapters.ts --dry-run    # plan only
bun run scripts/install-adapters.ts --uninstall  # remove the entry
bun run scripts/install-adapters.ts --cleanup-legacy
```

Every edit is backed up under `%USERPROFILE%\.bahay-ni-kuya\backups\<timestamp>\`.
`--cleanup-legacy` removes adapter files left by older multi-harness installs; it does not edit
other tools' config files.

## Why no OpenCode plugin

Older builds shipped `bahay-opencode.js` as a plugin. The Phase 3 spike proved the plugin context
has no event bus and the plugin cannot see sessions; it was removed. The SSE stream is the only
event source.

## Session lifecycle

- **Summon** → git worktree `kuya/<name>-<id>` (unless disabled) → `POST /api/session` with the
  chosen agent/model/permission rules → walk-in animation.
- **Task** → `POST /api/session/{id}/prompt`; the session already carries its directory.
- **Call** → optional `interrupt` then a chat prompt in the Confession Room.
- **Evict** → `interrupt`, remove the registry entry, **keep** the worktree and branch.
