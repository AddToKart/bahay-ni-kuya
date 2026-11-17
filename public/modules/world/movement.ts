// Path-following movement for a single character.
import type { Action, Facing } from "../../anim.js";
import type { Point } from "../../nav.js";

export const WALK_SPEED = 50; // px/s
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
