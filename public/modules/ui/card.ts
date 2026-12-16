// Hover/pinned character card and its inspect/call/evict actions.

import type { MapRenderer } from "../canvas/renderer.js";
import type { Char, CharMeta } from "../state/types.js";
import { didCameraDrag } from "../world/camera.js";
import { stateOf } from "./roster.js";
import { promptKuyaCall } from "./houses.js";

export interface CardDeps {
  chars: Map<string, Char>;
  charMeta: Map<string, CharMeta>;
  getRenderer(): MapRenderer | null;
  openInspector(key: string): void;
  openDiaryChat(sessionId: string, housemateKey?: string, title?: string): void;
  selectCamera(camKey: string): void;
}

let deps: CardDeps;
let hoveredKey: string | null = null;
let pinnedKey: string | null = null;
let cardHousemateKey: string | null = null;
let cardCharKey: string | null = null;

async function cardApi(path: string, init: RequestInit = {}): Promise<Response | null> {
  try {
    const tokenRes = await fetch("/api/auth/token");
    if (!tokenRes.ok) return null;
    const { token } = (await tokenRes.json()) as { token?: string };
    if (!token) return null;
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    return fetch(path, { ...init, headers });
  } catch {
    return null;
  }
}

function updateCard(c: Char): void {
  const renderer = deps.getRenderer();
  const cardEl = document.getElementById("char-card");
  if (!cardEl || !renderer) return;
  const cardIconEl = document.getElementById("card-icon");
  const cardHarnessEl = document.getElementById("card-harness");
  const cardBadgeEl = document.getElementById("card-badge");
  const cardProjectEl = document.getElementById("card-project");
  const cardAgentEl = document.getElementById("card-agent");
  const cardModelEl = document.getElementById("card-model");
  const cardActionEl = document.getElementById("card-action");
  const cardThoughtEl = document.getElementById("card-thought");
  const cardActionsEl = document.getElementById("card-actions");
  const cardToolEl = document.getElementById("card-tool");
  const cardSubagentsEl = document.getElementById("card-subagents");
  const cardPidEl = document.getElementById("card-pid");
  const cardCloseEl = document.getElementById("card-close") as HTMLButtonElement | null;

  const project = c.directory ? c.directory.split(/[\\/]/).filter(Boolean).pop() || "—" : "—";
  const stateStr = stateOf(c);

  if (cardIconEl) cardIconEl.textContent = c.sub ? "↳" : "";
  if (cardHarnessEl) {
    const base = c.name || (c.sub ? "Subagent" : "Housemate");
    cardHarnessEl.textContent = c.nominated ? `${base} [NOMINATED]` : base;
  }
  if (cardBadgeEl) {
    cardBadgeEl.textContent = stateStr;
    cardBadgeEl.className = `char-card-badge state-${stateStr}`;
  }
  if (cardProjectEl) cardProjectEl.textContent = project;
  const meta = deps.charMeta.get(c.key);
  if (cardAgentEl) cardAgentEl.textContent = meta?.agent || "—";
  if (cardModelEl) cardModelEl.textContent = meta?.model || "—";
  cardHousemateKey = meta?.housemateKey ?? null;
  cardCharKey = c.key;
  if (cardActionsEl) cardActionsEl.hidden = !cardHousemateKey;
  if (cardToolEl) cardToolEl.textContent = c.tool || (c.working ? "thinking" : c.blocked ? "waiting approval" : "—");
  if (cardActionEl) cardActionEl.textContent = stateStr === "called" || stateStr === "waiting" ? stateStr : c.currentAction || (c.working ? "Working on task" : stateStr);
  if (cardThoughtEl) cardThoughtEl.textContent = c.currentThought || "—";
  if (cardSubagentsEl) cardSubagentsEl.textContent = String(c.subagentCount);
  if (cardPidEl) {
    const pidVal = c.pid ?? (c.key.includes("scan:") ? c.key.split("scan:")[1] : null);
    cardPidEl.textContent = pidVal ? `PID ${pidVal}` : c.sleeping ? "offline" : "PID —";
  }

  cardEl.hidden = false;
  const { w, h } = renderer.viewport();
  const at = renderer.worldToScreen(c.x, c.y);
  // Above the sprite when there is room, otherwise below it
  const above = at.y - 36 * renderer.camera.zoom - cardEl.offsetHeight - 12;
  cardEl.style.left = `${Math.max(8, Math.min(w - cardEl.offsetWidth - 8, at.x - cardEl.offsetWidth / 2))}px`;
  cardEl.style.top = `${Math.max(8, Math.min(h - cardEl.offsetHeight - 8, above >= 8 ? above : at.y + 24))}px`;
  if (cardCloseEl) cardCloseEl.hidden = !pinnedKey;
}

function hideCard(): void {
  if (pinnedKey) return;
  const cardEl = document.getElementById("char-card");
  if (cardEl) cardEl.hidden = true;
  hoveredKey = null;
}

function characterAt(clientX: number, clientY: number): Char | null {
  const renderer = deps.getRenderer();
  if (!renderer) return null;
  const { x: mx, y: my } = renderer.screenToWorld(clientX, clientY);
  for (const c of deps.chars.values()) {
    const size = c.sub ? 22 : 34;
    const dist = Math.hypot(c.x - mx, c.y - size / 2 - my);
    if (dist <= size * 0.75) return c;
  }
  return null;
}

export function initCard(cardDeps: CardDeps): void {
  deps = cardDeps;
  const canvas = document.getElementById("scene") as HTMLCanvasElement;

  canvas.addEventListener("mousemove", (e) => {
    const found = characterAt(e.clientX, e.clientY);
    canvas.classList.toggle("over-housemate", Boolean(found));
    if (found) {
      hoveredKey = found.key;
      if (!pinnedKey) updateCard(found);
    } else {
      hoveredKey = null;
      if (!pinnedKey) hideCard();
    }
  });

  canvas.addEventListener("mouseleave", () => {
    hoveredKey = null;
    if (!pinnedKey) hideCard();
  });

  canvas.addEventListener("click", (e) => {
    if (didCameraDrag()) return;
    const found = characterAt(e.clientX, e.clientY);
    if (found) {
      if (pinnedKey === found.key) {
        pinnedKey = null;
        hideCard();
      } else {
        pinnedKey = found.key;
        updateCard(found);
      }
    } else {
      pinnedKey = null;
      hideCard();
    }
  });

  const cardCloseEl = document.getElementById("card-close") as HTMLButtonElement | null;
  if (cardCloseEl) {
    cardCloseEl.addEventListener("click", (e) => {
      e.stopPropagation();
      pinnedKey = null;
      hideCard();
    });
  }

  const cardInspectEl = document.getElementById("card-inspect") as HTMLButtonElement | null;
  cardInspectEl?.addEventListener("click", (event) => {
    event.stopPropagation();
    const key = cardHousemateKey;
    if (!key) return;
    pinnedKey = null;
    hideCard();
    deps.openInspector(key);
  });

  const cardCallEl = document.getElementById("card-call") as HTMLButtonElement | null;
  cardCallEl?.addEventListener("click", async (event) => {
    event.stopPropagation();
    const key = cardHousemateKey;
    if (!key) return;
    const message = await promptKuyaCall(key, deps.chars.get(cardCharKey ?? "")?.name);
    if (!message?.trim()) return;
    const res = await cardApi(`/api/housemates/${encodeURIComponent(key)}/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: message.trim(), when: "interrupt" }),
    });
    if (!res?.ok) {
      const data = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : {};
      alert(`Call failed: ${data.error ?? "no token"}`);
      return;
    }
    pinnedKey = null;
    hideCard();
    deps.selectCamera("confession");
    deps.openDiaryChat("", key);
  });

  const cardEvictEl = document.getElementById("card-evict") as HTMLButtonElement | null;
  cardEvictEl?.addEventListener("click", async (event) => {
    event.stopPropagation();
    const key = cardHousemateKey;
    if (!key) return;
    if (!confirm(`Evict ${deps.chars.get(cardCharKey ?? "")?.name ?? key}? The worktree and branch are kept.`)) return;
    const res = await cardApi(`/api/housemates/${encodeURIComponent(key)}`, { method: "DELETE" });
    if (!res?.ok) {
      const data = res ? ((await res.json().catch(() => ({}))) as { error?: string }) : {};
      alert(`Evict failed: ${data.error ?? "no token"}`);
      return;
    }
    pinnedKey = null;
    hideCard();
  });
}
