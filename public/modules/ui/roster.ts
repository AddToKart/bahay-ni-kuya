// Housemate list beside the house (portrait, state, current activity, click to follow)
// and the camera label and clock drawn over the screen.

import { resolveCharacterFrame } from "../../anim.js";
import type { MapRenderer } from "../canvas/renderer.js";
import type { Char, CharMeta } from "../state/types.js";
import { followHousemate, selectCamera } from "../world/camera.js";

export interface RosterDeps {
  chars: Map<string, Char>;
  charMeta: Map<string, CharMeta>;
  getRenderer(): MapRenderer | null;
}

interface Row {
  item: HTMLLIElement;
  button: HTMLButtonElement;
  portrait: HTMLCanvasElement;
  name: HTMLElement;
  doing: HTMLElement;
  pill: HTMLElement;
  portraitKey: string;
}

type Frames = Record<string, { frame: { x: number; y: number; w: number; h: number } }>;

const atlas = new Image();
let frames: Frames | null = null;

export function stateOf(c: Char): string {
  if (c.sleeping) return "sleeping";
  if (c.errorState) return "error";
  if (c.state === "called") return "called";
  if (c.blocked || c.state === "in_confession" || c.state === "queued_for_confession") return "waiting";
  if (c.working) return "working";
  return c.state === "standby" ? "standby" : "idle";
}

function doingText(c: Char, room: string): string {
  if (c.state === "called") return "Talking with Kuya";
  if (stateOf(c) === "waiting") return "Waiting for your answer";
  if (c.errorState) return "Hit an error";
  if (c.working) return c.tool ? `Using ${c.tool}` : c.currentAction || "Thinking";
  return `In the ${room.toLowerCase()}`;
}

function drawPortrait(row: Row, c: Char): void {
  const { frameKey } = resolveCharacterFrame(c.harness, "down", "idle", c.instanceIndex, 0);
  if (row.portraitKey === frameKey || !frames || !atlas.complete) return;
  const frame = frames[frameKey]?.frame;
  const ctx = row.portrait.getContext("2d");
  if (!frame || !ctx) return;
  row.portraitKey = frameKey;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, 22, 22);
  // Head and shoulders of the 16x32 staff sprite
  ctx.drawImage(atlas, frame.x, frame.y + 4, frame.w, 21, 3, 1, frame.w, 21);
}

function createRow(deps: RosterDeps, key: string): Row {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mate";
  const portrait = document.createElement("canvas");
  portrait.width = 22;
  portrait.height = 22;
  const text = document.createElement("span");
  text.style.minWidth = "0";
  const name = document.createElement("span");
  name.className = "mate-name";
  const doing = document.createElement("span");
  doing.className = "mate-doing";
  text.append(name, doing);
  const pill = document.createElement("span");
  pill.className = "state-pill";
  button.append(portrait, text, pill);
  item.appendChild(button);

  button.addEventListener("click", () => {
    const renderer = deps.getRenderer();
    if (renderer?.camera.follow === key) return selectCamera("all");
    const c = deps.chars.get(key);
    if (!c) return;
    followHousemate(key, c.name || c.harness);
    // Pre-pick the same housemate in the console selectors
    const housemateKey = deps.charMeta.get(key)?.housemateKey;
    if (!housemateKey) return;
    for (const id of ["task-harness", "housemate-key"]) {
      const select = document.getElementById(id) as HTMLSelectElement | null;
      if (select && [...select.options].some((o) => o.value === housemateKey)) select.value = housemateKey;
    }
  });

  return { item, button, portrait, name, doing, pill, portraitKey: "" };
}

export function initRoster(deps: RosterDeps): void {
  const list = document.getElementById("roster");
  const count = document.getElementById("roster-count");
  const cam = document.getElementById("hud-cam");
  const clock = document.getElementById("hud-clock");
  if (!list) return;

  const rows = new Map<string, Row>();
  const empty = document.createElement("li");
  empty.className = "roster-empty";
  empty.textContent = "Nobody is home. Summon a housemate, or start an OpenCode session.";

  atlas.src = "/atlas/atlas.png";
  void fetch("/atlas/atlas.json")
    .then((r) => r.json())
    .then((data) => {
      frames = data.frames as Frames;
    })
    .catch(() => {});

  const refresh = () => {
    const renderer = deps.getRenderer();
    if (cam && renderer) cam.textContent = renderer.camera.activeCamLabel;
    if (clock) clock.textContent = new Date().toLocaleTimeString("en-GB");

    // Roots first, each followed by its subagents
    const all = [...deps.chars.values()].sort((a, b) => a.key.localeCompare(b.key));
    const roots = all.filter((c) => !c.parentKey || !deps.chars.has(c.parentKey));
    const ordered = roots.flatMap((root) => [root, ...all.filter((c) => c.parentKey === root.key)]);

    for (const [key, row] of rows) {
      if (deps.chars.has(key)) continue;
      row.item.remove();
      rows.delete(key);
    }

    if (count) count.textContent = String(ordered.length);
    if (ordered.length === 0) {
      if (!empty.isConnected) list.replaceChildren(empty);
      return;
    }
    empty.remove();

    ordered.forEach((c, index) => {
      let row = rows.get(c.key);
      if (!row) {
        row = createRow(deps, c.key);
        rows.set(c.key, row);
      }
      if (list.children[index] !== row.item) list.insertBefore(row.item, list.children[index] ?? null);

      const state = stateOf(c);
      const room = renderer?.map.rooms[c.room]?.label ?? c.room;
      const name = c.name || c.harness;
      const doing = doingText(c, room);
      if (row.name.textContent !== name) row.name.textContent = name;
      if (row.doing.textContent !== doing) row.doing.textContent = doing;
      row.doing.title = doing;
      row.pill.textContent = state;
      row.pill.dataset.state = state;
      row.button.classList.toggle("is-sub", c.sub);
      row.button.setAttribute("aria-pressed", String(renderer?.camera.follow === c.key));
      drawPortrait(row, c);
    });
  };

  refresh();
  setInterval(refresh, 400);
}
