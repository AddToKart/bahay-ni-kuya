// Canvas sizing, legend, connection banner, empty-house overlay and status header.

import { accentFor } from "../../sprites.js";
import type { MapRenderer } from "../../canvas/renderer.js";
import type { SessionView } from "../state/types.js";

export function fitCanvas(renderer: MapRenderer | null): void {
  if (renderer) renderer.resize();
}

export function buildLegend(): void {
  const legendEl = document.getElementById("legend") as HTMLElement;
  legendEl.textContent = "";
  const chip1 = document.createElement("span");
  chip1.className = "chip";
  const dot1 = document.createElement("i");
  dot1.style.background = accentFor("opencode");
  chip1.append(dot1, document.createTextNode("OpenCode Housemate"));
  legendEl.append(chip1);

  const chip2 = document.createElement("span");
  chip2.className = "chip";
  const dot2 = document.createElement("i");
  dot2.style.background = "#58a6ff";
  chip2.append(dot2, document.createTextNode("↳ Subagent"));
  legendEl.append(chip2);
}

export function setConnected(connected: boolean): void {
  const connEl = document.getElementById("conn") as HTMLElement;
  const bannerEl = document.getElementById("banner") as HTMLElement;
  connEl.dataset.state = connected ? "on" : "off";
  connEl.setAttribute("aria-label", connected ? "connected" : "disconnected");
  bannerEl.hidden = connected;
}

export function updateEmptyOverlay(visibleCount: number, activeHouseId: string): void {
  const overlay = document.getElementById("empty-house-overlay");
  if (!overlay) return;
  if (activeHouseId === "global") {
    overlay.hidden = true;
    return;
  }
  overlay.hidden = visibleCount > 0;
}

export function updateHeader(sessions: SessionView[], sleeping: number): void {
  const statusEl = document.getElementById("status") as HTMLElement;
  const working = sessions.filter(
    (s) =>
      s.state === "working" ||
      Boolean(s.tool) ||
      (typeof s.currentThought === "string" && s.currentThought.trim().length > 0) ||
      (typeof s.currentAction === "string" &&
        /thinking|tool|patch|run|execut|analyz|work/i.test(s.currentAction)),
  ).length;
  const idle = Math.max(0, sessions.length - working - sleeping);
  statusEl.textContent = `${working} working · ${idle} idle · ${sleeping} sleeping`;
}
