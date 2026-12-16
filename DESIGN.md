# Bahay ni Kuya — design contract

Mode: **Operate** (glanceable status, not a game to play). Expression lives in the scene, not
in chrome. One idea per form: the house is the status; the header is the caption.

## World

A cozy pixel-art house seen from a 3/4 top-down view, drawn flat — think early-90s VGA adventure
interiors, not neon cyberpunk and not corporate dashboard. The house (bedroom, living room, office,
Head of House suite, kitchen, game room, gym and garden, activity area, confession room) connects
through one hallway, with a fenced front yard (pool, garden, gate and street). `public/map/house.json`
is the source of truth for the layout; `scripts/generate-map.ts` produces it and `pois.json`.

The light follows the viewer's clock: clear by day, a navy wash and stepped lamp pools at night.
Furniture is rectilinear with 1px dark outlines; no gradients, no blur, no glassmorphism.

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

- Body: `"Cascadia Mono", Consolas, ui-monospace, monospace`, 12px.
- Headings: an original 5x7 bitmap alphabet (`public/modules/ui/pixelfont.ts`), no web fonts.
- Canvas name tags and bubbles are drawn in screen space so they stay sharp at any zoom.

## Layout / chrome

The house fills the screen. The top bar carries house tabs and status; the sidebar holds the
housemate roster (click to follow with the camera), the Kuya console and tasks; camera channels
sit under the house. Panels are flat "wood" with 2px ink borders and offset shadows. Under 920px
the layout becomes one column.

Controls: drag to pan, wheel or `+`/`-` to zoom, `0`–`9` for camera channels, `G` debug overlay,
`E` layout editor, `T` demo walk.

## Motion

- Walk speed 85px/s on a waypoint path: room floor → doorway → corridor → doorway → target
  slot. No diagonal wall clipping.
- Walk bob at 6fps, 2px, snapped to integers; flip sprite by direction.
- Working: 2px bob + a dotted "…" typing bubble; tool name in a speech bubble for 4s.
- Sleeping: floating `z z z` above the sprite, slow.
- Idle: still, occasional single blink is allowed but not required.
- `prefers-reduced-motion`: snap to target, no bob, no floating letters.

## Components

- Character: pixel sprite with a name tag; in the pool only head and shoulders show; guests (child sessions) follow their host.
- Speech bubble: cream rect, 1px ink outline, 11px mono text.
- Disconnected banner: thin amber strip, "server offline — retrying".

## Copy rules

Sentence case for body, uppercase only for room labels and title. Room labels: `BEDROOM`,
`LIVING ROOM`, `OFFICE`. No exclamation marks, no fake enthusiasm.
