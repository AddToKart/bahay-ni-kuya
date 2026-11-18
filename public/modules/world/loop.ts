// requestAnimationFrame driver: camera update, autonomous POI life, movement, paint.

import type { HouseLifeManager } from "../../life.js";
import type { MapRenderer } from "../../canvas/renderer.js";
import type { Point } from "../../nav.js";
import type { Char } from "../state/types.js";
import { step } from "./movement.js";

export interface LoopDeps {
  chars: Map<string, Char>;
  lifeManager: HouseLifeManager;
  getRenderer(): MapRenderer | null;
  path(fromX: number, fromY: number, toX: number, toY: number): Point[];
  paint(now: number): void;
}

const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
let reduced = motionQuery.matches;
let lastFrame = performance.now();
let isTabVisible = true;
let animFrameId: number | null = null;
let deps: LoopDeps | null = null;

function frame(now: number): void {
  if (!isTabVisible || !deps) return;

  const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;

  const renderer = deps.getRenderer();
  if (renderer) renderer.update(dt);

  // House life autonomous POI progression for idle housemates
  for (const c of deps.chars.values()) {
    if (c.key === "test:walker") continue;
    const inConfession =
      c.state === "called" ||
      c.state === "in_confession" ||
      c.state === "queued_for_confession" ||
      c.room === "confession";
    const onStandby = c.state === "standby";
    if (!c.working && !onStandby && !c.blocked && !c.sleeping && !c.walking && !inConfession) {
      const state = deps.lifeManager.states.get(c.key);
      if (state && now >= state.activityUntil) {
        const nextPoi = deps.lifeManager.pickIdlePOI(c.key, now);
        if (nextPoi) {
          c.room = nextPoi.room;
          c.poiId = nextPoi.id;
          c.targetX = nextPoi.x * 16 + 8;
          c.targetY = nextPoi.y * 16 + 14;
          c.path = deps.path(c.x, c.y, c.targetX, c.targetY);
          c.action = "walk";
          c.walking = true;
        }
      }
    }
  }

  if (reduced) {
    for (const c of deps.chars.values()) {
      if (c.path.length > 0) {
        c.x = c.targetX;
        c.y = c.targetY;
        c.path = [];
        c.walking = false;
      }
    }
  } else {
    for (const c of deps.chars.values()) step(c, dt, (id) => deps!.lifeManager.getPOI(id) ?? null);
  }

  deps.paint(now);
  animFrameId = requestAnimationFrame(frame);
}

export function initLoop(loopDeps: LoopDeps): void {
  deps = loopDeps;

  motionQuery.addEventListener("change", (event) => {
    reduced = event.matches;
    if (reduced && deps) {
      for (const c of deps.chars.values()) {
        c.x = c.targetX;
        c.y = c.targetY;
        c.path = [];
        c.walking = false;
      }
    }
  });

  // Pause rendering and animation loop when the tab is hidden to reduce CPU to 0%
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      isTabVisible = false;
      if (animFrameId !== null) {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
      }
    } else {
      isTabVisible = true;
      lastFrame = performance.now();
      if (animFrameId === null) {
        animFrameId = requestAnimationFrame(frame);
      }
    }
  });

  animFrameId = requestAnimationFrame(frame);
}
