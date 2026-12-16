# Bahay ni Kuya — design contract

Mode: **Operate** (glanceable status, not a game to play). Expression lives in the scene, not
in chrome. One idea per form: the house is the status; the header is the caption.

## World

A cozy pixel-art house seen from a 3/4 top-down view, drawn flat — think early-90s VGA adventure
interiors, not neon cyberpunk and not corporate dashboard. The rooms (bedroom, living room, office,
kitchen, game room, gym and garden, confession room) connect through a hallway; see the diagram in
`README.md`. `public/map/house.json` is the source of truth for the layout.

Evening light, warm interior, dusk sky through windows. Furniture is rectilinear, 1px dark
outlines, no gradients, no blur, no glassmorphism. Pixel grid: integer coordinates, no
anti-aliased shapes (text and emoji excepted).

## Palette (tokens; canvas mirrors CSS vars)

| Token        | Hex       | Use                                  |
| ------------ | --------- | ------------------------------------ |
| `--page`     | `#12141c` | page background outside the house    |
| `--frame`    | `#2b2119` | house outline, furniture outlines    |
| `--wall-bed` | `#a9bcce` | bedroom wallpaper (cool, night)      |
| `--wall-liv` | `#e7d3ac` | living room wallpaper (warm)         |
| `--wall-off` | `#c9d3ae` | office wallpaper (sage)              |
| `--floor`    | `#a06a45` | main wood floor                      |
| `--floor-2`  | `#8a5a3b` | corridor planks / shadow rows        |
| `--ink`      | `#2b2119` | labels, outlines                     |
| `--muted`    | `#8b8171` | secondary text                       |
| `--working`  | `#f0a33a` | amber: actively working              |
| `--idle`     | `#7fb069` | green: idle / waiting                |
| `--sleeping` | `#6f7f95` | slate: not running                   |

Harness accent (ring around sprite + legend chip): opencode `#e07a5f`. Multiple concurrent
housemates use palette variants with their own accents.

Bans: purple-blue gradients, glow/neon, translucent cards, emoji as UI chrome, three-column
marketing layout, "AI slop" sparkle iconography, text baked into background images.

## Typography

- One family: `ui-monospace, "Cascadia Mono", Consolas, monospace`.
- Title `Bahay ni Kuya` 18px, 700, letter-spacing .18em, uppercase.
- Subtitle/caption 12px, `--muted`.
- Canvas labels: 11px monospace, `--ink`, single line, truncated with `…`.
- No display fonts, no italics.

## Layout / chrome

The house canvas is the interface. Around it: a header with status and connection state, house
tabs, and the console panels and dialogs for summoning, tasks, collaboration and confession.

## Motion

- Walk speed 40px/s on a waypoint path: room floor → doorway → corridor → doorway → target
  slot. No diagonal wall clipping.
- Walk bob at 6fps, 2px, snapped to integers; flip sprite by direction.
- Working: 2px bob + a dotted "…" typing bubble; tool name in a speech bubble for 4s.
- Sleeping: floating `z z z` above the sprite, slow.
- Idle: still, occasional single blink is allowed but not required.
- `prefers-reduced-motion`: snap to target, no bob, no floating letters.

## Components

- Character: pixel sprite with a name label; guests (child sessions) follow their host.
- Speech bubble: cream rect, 1px ink outline, 11px mono text.
- Disconnected banner: thin amber strip, "server offline — retrying".

## Copy rules

Sentence case for body, uppercase only for room labels and title. Room labels: `BEDROOM`,
`LIVING ROOM`, `OFFICE`. No exclamation marks, no fake enthusiasm.
