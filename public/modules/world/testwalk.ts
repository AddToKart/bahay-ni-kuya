// Debug "test walk" button: spawns a walker and pans the camera along the route.

import type { MapRenderer } from "../canvas/renderer.js";
import type { Char } from "../state/types.js";

export interface TestWalkDeps {
  chars: Map<string, Char>;
  getRenderer(): MapRenderer | null;
  path(fromX: number, fromY: number, toX: number, toY: number): { x: number; y: number }[];
}

export function initTestWalk(deps: TestWalkDeps): void {
  // T: developer demo walk from the bedroom to the office
  window.addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() !== "t" || event.repeat || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    const startX = 4 * 16 + 8;
    const startY = 5 * 16 + 14;
    const goalX = 26 * 16 + 8;
    const goalY = 4 * 16 + 14;

    let walker = deps.chars.get("test:walker");
    if (!walker) {
      walker = {
        key: "test:walker",
        harness: "opencode",
        parentKey: null,
        sub: false,
        sleeping: false,
        room: "bedroom",
        label: "Kuya Walker",
        state: "working",
        working: false,
        blocked: false,
        errorState: false,
        errorCount: 0,
        nominated: false,
        tool: null,
        lastTool: null,
        bubbleUntil: 0,
        instanceIndex: 0,
        subagentCount: 0,
        x: startX,
        y: startY,
        targetX: goalX,
        targetY: goalY,
        path: [],
        facing: "right",
        action: "walk",
        emote: "exclamation",
        emoteUntil: performance.now() + 2500,
        walking: true,
        poiId: "office_desk_1",
        guest: false,
        carry: null,
      };
      deps.chars.set("test:walker", walker);
    } else {
      walker.x = startX;
      walker.y = startY;
      walker.targetX = goalX;
      walker.targetY = goalY;
      walker.emote = "exclamation";
      walker.emoteUntil = performance.now() + 2500;
    }

    walker.path = deps.path(startX, startY, goalX, goalY);
    walker.walking = true;
    walker.action = "walk";

    // Switch camera to show the journey
    const renderer = deps.getRenderer();
    if (renderer) {
      renderer.setView("all");
      renderer.camera.activeCamLabel = "CAM REC - TEST WALK BEDROOM -> OFFICE";
    }
  });
}
