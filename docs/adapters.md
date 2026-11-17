# Bahay ni Kuya — OpenCode integration

The house is **OpenCode-exclusive**. There are no per-harness adapters: the server starts and
supervises one headless `opencode serve` process, creates housemate sessions over its HTTP API,
and reads the `/global/event` SSE stream.

## How events reach the house

```
opencode serve (127.0.0.1:40051)
        │  /global/event (SSE)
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
- Permissions and questions are replied to on the **worktree-scoped** routes
  (`/permission/{id}/reply?directory=…`, `/question/{id}/reply?directory=…`).

## MCP registration

`bun run install-adapters` registers the stdio MCP server in the global OpenCode config:

```json
{
  "mcp": {
    "bahay-ni-kuya": {
      "type": "stdio",
      "command": "bun",
      "args": ["run", "<repo>/src/mcp.ts"]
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

- **Summon** → git worktree `kuya/<name>-<id>` (unless disabled) → `POST /session` with the
  chosen agent/model/permission rules → walk-in animation.
- **Task** → `prompt_async` in the housemate's directory.
- **Call** → optional `abort` then a chat prompt in the Confession Room.
- **Evict** → `abort`, remove the registry entry, **keep** the worktree and branch.
