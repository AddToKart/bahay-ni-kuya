// Path-following movement for a single character.
import type { Action, Facing } from "../../anim.js";
import type { NavGrid, Point } from "../../nav.js";

/** Convert world coords to tile coords and compute an orthogonal A* path. */
export function calculateAStarPath(
  navGrid: NavGrid | null,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): Point[] {
  if (!navGrid) return [{ x: toX, y: toY }];
  const tileX = (px: number) => Math.min(navGrid.width - 1, Math.max(0, Math.floor(px / 16)));
  const tileY = (px: number) => Math.min(navGrid.height - 1, Math.max(0, Math.floor(px / 16)));
  const startTx = tileX(fromX);
  const startTy = tileY(fromY);
  const goalTx = tileX(toX);
  const goalTy = tileY(toY);

  const tileSteps = navGrid.findPath(startTx, startTy, goalTx, goalTy);
  if (tileSteps.length === 0) return [{ x: toX, y: toY }];

  // Convert tile coords to world pixel waypoints (center of tile, feet at y+14)
  const waypoints = tileSteps.map((p) => ({
    x: p.x * 16 + 8,
    y: p.y * 16 + 14,
  }));

  // Ensure last waypoint is exact target
  waypoints[waypoints.length - 1] = { x: toX, y: toY };
  return waypoints;
}

export const WALK_SPEED = 85; // px/s
export const ARRIVE = 2; // px

export interface MovingChar {
  x: number;
  y: number;
  facing: Facing;
  action: Action;
  walking: boolean;
  sleeping: boolean;
  blocked: boolean;
  working: boolean;
  poiId: string | null;
  path: Point[];
}

export interface PoiFacing {
  action: Action;
  facing: Facing;
}

export function step(
  c: MovingChar,
  dt: number,
  getPoi: (id: string) => PoiFacing | null,
): void {
  let remaining = WALK_SPEED * dt;
  while (remaining > 0 && c.path.length > 0) {
    const wp = c.path[0];
    const dx = wp.x - c.x;
    const dy = wp.y - c.y;

    if (Math.abs(dx) <= ARRIVE && Math.abs(dy) <= ARRIVE) {
      c.x = wp.x;
      c.y = wp.y;
      c.path.shift();
      continue;
    }

    let moved = 0;
    if (Math.abs(dx) > 0.5) {
      const stepX = Math.sign(dx) * Math.min(Math.abs(dx), remaining);
      c.x += stepX;
      moved = Math.abs(stepX);
      c.facing = dx > 0 ? "right" : "left";
    } else if (Math.abs(dy) > 0.5) {
      const stepY = Math.sign(dy) * Math.min(Math.abs(dy), remaining);
      c.y += stepY;
      moved = Math.abs(stepY);
      c.facing = dy > 0 ? "down" : "up";
    }
    if (moved === 0) break;
    remaining -= moved;
  }

  c.walking = c.path.length > 0;
  if (c.walking) {
    c.action = "walk";
  } else {
    if (c.sleeping) {
      c.action = "sleep";
    } else if (c.blocked) {
      c.action = "sit";
      c.facing = "down";
    } else if (c.working) {
      c.action = "type";
      // Face the desk
      const desk = c.poiId ? getPoi(c.poiId) : null;
      if (desk) c.facing = desk.facing;
    } else if (c.poiId) {
      const poi = getPoi(c.poiId);
      if (poi) {
        c.action = poi.action;
        c.facing = poi.facing;
      } else {
        c.action = "sit";
      }
    } else {
      c.action = "sit";
    }
  }
}
