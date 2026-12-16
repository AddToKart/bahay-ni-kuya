// Time-of-day wash, stepped lamp light, string lights and the Confession Room set.

import type { MapRenderer } from "./renderer.js";

declare const PIXI: any;

const T = 16;

/** 0 = broad daylight, 1 = night, from the viewer's local clock. */
export function nightLevel(date = new Date()): number {
  const h = date.getHours() + date.getMinutes() / 60;
  if (h >= 7 && h < 17) return 0;
  if (h >= 19.5 || h < 5) return 1;
  return h < 7 ? (7 - h) / 2 : (h - 17) / 2.5;
}

const LAMPS: Record<string, { dy: number; radius: number }> = {
  "desk-lamp": { dy: 8, radius: 26 },
  "floor-lamp": { dy: 12, radius: 42 },
  "street-sconce": { dy: 14, radius: 20 },
  "library-fireplace": { dy: 34, radius: 26 },
  "bbq-grill": { dy: 8, radius: 22 },
  "arcade-cabinet": { dy: 12, radius: 18 },
  "break-vending": { dy: 24, radius: 30 },
};

/** Stepped pool of light: flat rings, no gradient, to stay on-style. */
function lightPool(g: any, x: number, y: number, radius: number, color: number, alpha: number): void {
  for (const k of [1, 0.7, 0.42]) g.ellipse(x, y, radius * k, radius * k * 0.75).fill({ color, alpha });
}

export function buildLighting(r: MapRenderer): void {
  r.lightingContainer = new PIXI.Container();
  r.stageContainer.addChild(r.lightingContainer);

  // The set sits on the floor, under the chair and housemates
  r.floorContainer.addChild(buildConfessionSet());

  const night = new PIXI.Graphics();
  night.rect(-40 * T, -30 * T, (r.map.width + 80) * T, (r.map.height + 60) * T).fill({ color: 0x141a46 });
  r.lightingContainer.addChild(night);

  const lamps = new PIXI.Graphics();
  for (const p of r.map.props || []) {
    const lamp = LAMPS[p.sprite];
    if (lamp) lightPool(lamps, p.x * T + 8, p.y * T + lamp.dy, lamp.radius, 0xffc56b, 0.055);
  }
  for (const x of [-23, -12, -1, 10, 21, 32, 43, 54, 65, 76]) lightPool(lamps, x * T + 8, (r.map.height + 1) * T, 34, 0xffd27a, 0.06);
  lightPool(lamps, 11.5 * T, 31.5 * T, 130, 0x6fe8ff, 0.035);
  lamps.blendMode = "add";
  r.lightingContainer.addChild(lamps);

  // String lights over the lanai
  const wire = new PIXI.Graphics();
  const bulbs = new PIXI.Graphics();
  const colors = [0xf4c455, 0xe48f5f, 0x8fe0a0, 0x9fd4ff];
  let i = 0;
  for (let x = 29 * T; x < 52 * T; x += 12, i++) {
    const sag = Math.round(Math.sin((((x - 29 * T) % 96) / 96) * Math.PI) * 6);
    const y = 27 * T + 3 + sag;
    wire.rect(x, y, 12, 1).fill({ color: 0x1c1727, alpha: 0.7 });
    bulbs.rect(x + 4, y + 1, 3, 4).fill({ color: colors[i % colors.length] });
  }
  r.lightingContainer.addChild(wire, bulbs);

  (r as any).light = { night, lamps, minute: -1 };
}

export function updateLighting(r: MapRenderer): void {
  const light = (r as any).light;
  if (!light) return;
  const minute = new Date().getMinutes();
  if (light.minute === minute) return;
  light.minute = minute;
  const level = nightLevel();
  light.night.alpha = level * 0.34;
  light.lamps.alpha = 0.25 + level * 0.75;
}

/** Curtains, round rug and spotlight for the Confession Room. */
function buildConfessionSet(): any {
  const g = new PIXI.Graphics();
  const left = 1 * T;
  const top = 17 * T;
  const width = 8 * T;
  const bottom = 26 * T;
  g.rect(left, top, width, bottom - top).fill({ color: 0x100814, alpha: 0.5 });
  // Velvet drapes down both sides
  for (const [x0, dir] of [[left, 1], [left + width, -1]]) {
    for (let i = 0; i < 5; i++) {
      const x = dir > 0 ? x0 + i * 4 : x0 - (i + 1) * 4;
      const drop = bottom - top - i * 7;
      g.rect(x, top, 4, drop).fill({ color: i % 2 === 0 ? 0x7e2233 : 0xa83244 });
      g.rect(x, top + drop - 3, 4, 3).fill({ color: 0xf4c455 });
    }
  }
  const cx = 72;
  const cy = 332;
  g.ellipse(cx, cy, 40, 24).fill({ color: 0x8d2f3c, alpha: 0.55 });
  g.ellipse(cx, cy, 34, 20).stroke({ color: 0xf4c455, width: 2, alpha: 0.7 });
  g.poly([cx - 4, top - 4, cx + 4, top - 4, cx + 30, cy + 6, cx - 30, cy + 6]).fill({ color: 0xfff6d8, alpha: 0.1 });
  g.ellipse(cx, cy, 26, 14).fill({ color: 0xfff6d8, alpha: 0.12 }).ellipse(cx, cy, 16, 9).fill({ color: 0xfff6d8, alpha: 0.16 });
  return g;
}
