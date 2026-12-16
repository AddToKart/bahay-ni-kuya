// Static scene construction for MapRenderer: street and lawn, floors/rugs, walls,
// yard fence, pool water and furniture props.

import type { MapRenderer } from "./renderer.js";
import type { CharacterRenderState } from "./characters.js";

declare const PIXI: any;

const T = 16;
/** Rows 0..26 are the building; everything below is the front yard. */
export const HOUSE_H = 27;
const WINDOW_COLS = new Set([4, 8, 14, 21, 27, 36, 44, 50]);

// Wallpaper tint per room, applied to the plaster face sprites
const WALL_TINTS: Record<string, number> = {
  bedroom: 0xc4d8ee,
  living: 0xffe6bc,
  office: 0xdce8c4,
  hoh: 0xf0b4a0,
  hallway: 0xf2dcc0,
  confession: 0x8a3a44,
  kitchen: 0xfff0c8,
  gameroom: 0xdcc4e8,
  gym: 0xcfe8cc,
  activity: 0xb8d4f0,
};

const WATER_FLOOR = 75;

export function isWater(r: MapRenderer, x: number, y: number): boolean {
  return r.map.floor[Math.floor(y / T) * r.map.width + Math.floor(x / T)] === WATER_FLOOR;
}

const noise = (x: number, y: number): number => Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;

function place(r: MapRenderer, parent: any, key: string, x: number, y: number, tint?: number): any {
  const tex = r.getTexture(key);
  if (!tex) return null;
  const spr = new PIXI.Sprite(tex);
  spr.position.set(x, y);
  if (tint !== undefined) spr.tint = tint;
  parent.addChild(spr);
  return spr;
}

export function buildScene(r: MapRenderer): void {
  r.stageContainer = new PIXI.Container();
  r.app.stage.addChild(r.stageContainer);

  r.groundContainer = new PIXI.Container();
  r.floorContainer = new PIXI.Container();
  r.wallContainer = new PIXI.Container();
  r.ysortContainer = new PIXI.Container();
  r.stageContainer.addChild(r.groundContainer, r.floorContainer, r.wallContainer, r.ysortContainer);

  buildOutdoors(r);
  buildFloors(r);
  buildWalls(r);
  buildFence(r);
  buildProps(r);
}

/** Lawn, trees and the street around the lot, far enough out to cover wide screens. */
function buildOutdoors(r: MapRenderer): void {
  const W = r.map.width;
  const H = r.map.height;
  const MX = 34;
  const MY = 22;
  for (let ty = -MY; ty < H + MY; ty++) {
    for (let tx = -MX; tx < W + MX; tx++) {
      if (tx >= 0 && tx < W && ty >= 0 && ty < H) continue;
      let key = `floor-grass/${Math.floor(noise(tx, ty) * 6)}`;
      if (ty === H || ty === H + 1) key = `floor-sidewalk/${(tx + ty) & 1}`;
      else if (ty >= H + 2 && ty <= H + 5) key = "floor-asphalt/0";
      else if (ty === H + 6 || ty === H + 7) key = `floor-sidewalk/${(tx + ty) & 1}`;
      place(r, r.groundContainer, key, tx * T, ty * T);
    }
  }
  const lane = new PIXI.Graphics();
  for (let tx = -MX; tx < W + MX; tx += 4) lane.rect(tx * T, (H + 4) * T - 1, 24, 2).fill({ color: 0xf4c455 });
  r.groundContainer.addChild(lane);

  const trees = ["park-tree", "park-pine", "park-tree", "park-bush-large", "park-pine"];
  for (let ty = -MY; ty < H - 2; ty += 3) {
    for (let tx = -MX; tx < W + MX - 2; tx += 3) {
      // Keep a clear strip of lawn around the lot
      if (tx > -4 && tx < W + 1 && ty > -5 && ty < H) continue;
      const n = noise(tx + 3, ty + 7);
      if (n > 0.55) continue;
      const jitter = Math.floor(noise(tx, ty) * 16) - 8;
      place(r, r.groundContainer, trees[Math.floor(n * 9)], tx * T + jitter, ty * T + jitter);
    }
  }
  for (let tx = -MX; tx < W + MX; tx += 11) place(r, r.groundContainer, "street-lamp", tx * T, (H - 1) * T);
  place(r, r.groundContainer, "street-car", 8 * T, (H + 2) * T - 4);
  place(r, r.groundContainer, "street-bus", 40 * T, (H + 3) * T);
}

function floorKey(gid: number, tx: number, ty: number): { key: string; tint?: number } {
  switch (gid) {
    case 1: return { key: `floor-oak/${(tx + ty) % 3}` };
    case 2: return { key: `floor-carpet/${(tx + ty) % 3}` };
    case 3: return { key: `floor-oak/${(tx + ty) % 4}` };
    case 4: return { key: `floor-tile/${(tx + ty) % 4}` };
    case 5: return { key: `floor-carpet/${(tx + ty) % 2 === 0 ? 1 : 2}`, tint: 0xd8c0e8 };
    case 6: return { key: "floor-asphalt/0", tint: 0x9a8090 };
    case 7:
    case 8: return { key: (tx + ty) % 2 === 0 ? "floor-checkered/0" : "floor-checkered/1" };
    case 9: return tx >= 38 ? { key: "floor-rubber/0" } : { key: `floor-grass/${(tx + ty) % 5}` };
    case 70: return { key: `floor-carpet/${(tx + ty) % 3}`, tint: 0xe89486 };
    case 71: return { key: `floor-carpet/${(tx + ty) % 3}`, tint: 0x9cb8e0 };
    case 73: return { key: "floor-path/0" };
    case 74: return { key: `floor-sidewalk/${(tx + ty) & 1}`, tint: 0xf0cf9c };
    case WATER_FLOOR: return { key: "floor-water/0" };
    default: return { key: `floor-grass/${Math.floor(noise(tx, ty) * 6)}` };
  }
}

export function buildFloors(r: MapRenderer): void {
  const { width: W, height: H, floor } = r.map;
  for (let ty = 0; ty < H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      // Wall and door tiles have no floor of their own; give them a base so nothing shows through
      const gid = floor[ty * W + tx];
      const { key, tint } = gid === 0 ? { key: "floor-oak/0", tint: 0x8a6a58 } : floorKey(gid, tx, ty);
      place(r, r.floorContainer, key, tx * T, ty * T, tint);
    }
  }

  // Pool: tiled coping, shaded north lip and a ladder
  const pool = new PIXI.Graphics();
  const water = (x: number, y: number) => floor[y * W + x] === WATER_FLOOR;
  for (let ty = HOUSE_H; ty < H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      if (!water(tx, ty)) continue;
      const x = tx * T;
      const y = ty * T;
      // Bright tiled basin with deeper water towards the middle
      pool.rect(x, y, T, T).fill({ color: ty >= 30 && ty <= 32 ? 0x2f93bd : 0x45abd0 });
      if ((tx + ty) % 3 === 0) pool.rect(x + 3, y + 6, 7, 1).rect(x + 6, y + 11, 5, 1).fill({ color: 0x86d6ea });
      if (!water(tx, ty - 1)) pool.rect(x, y - 3, T, 3).fill({ color: 0xfbf6ea }).rect(x, y, T, 5).fill({ color: 0x163f58, alpha: 0.55 });
      if (!water(tx, ty + 1)) pool.rect(x, y + T, T, 3).fill({ color: 0xfbf6ea });
      if (!water(tx - 1, ty)) pool.rect(x - 3, y - 3, 3, T + 6).fill({ color: 0xfbf6ea });
      if (!water(tx + 1, ty)) pool.rect(x + T, y - 3, 3, T + 6).fill({ color: 0xfbf6ea });
    }
  }
  for (const x of [17 * T + 4, 17 * T + 11]) pool.rect(x, 29 * T - 6, 2, 18).fill({ color: 0xd0d3d9 });
  for (let i = 0; i < 3; i++) pool.rect(17 * T + 4, 29 * T + i * 4, 9, 1).fill({ color: 0x8f95a3 });
  r.floorContainer.addChild(pool);

  const ripples = new PIXI.Graphics();
  r.floorContainer.addChild(ripples);
  (r as any).ripples = ripples;

  addFloorRugs(r);
}

export function addFloorRugs(r: MapRenderer): void {
  for (const p of r.map.props || []) {
    if (p.layer !== "floor") continue;
    const spr = place(r, r.floorContainer, p.sprite, p.x * T, p.y * T);
    if (spr) trackProp(r, p.id, spr);
  }
}

export function buildWalls(r: MapRenderer): void {
  const W = r.map.width;
  const walls = r.map.walls;
  const doors = r.map.doors;

  const isWall = (x: number, y: number): boolean => {
    if (x < 0 || x >= W || y < 0 || y >= HOUSE_H) return false;
    return walls[y * W + x] > 0 || doors[y * W + x] > 0;
  };

  // Bitmasked wall caps
  for (let ty = 0; ty < HOUSE_H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      if (walls[ty * W + tx] === 0) continue;
      const mask = (isWall(tx, ty - 1) ? 1 : 0) | (isWall(tx + 1, ty) ? 2 : 0) | (isWall(tx, ty + 1) ? 4 : 0) | (isWall(tx - 1, ty) ? 8 : 0);
      place(r, r.wallContainer, `wall-plaster-cap/m${mask}`, tx * T, ty * T);
    }
  }

  // North wall faces for every room, the hallway included
  const shade = new PIXI.Graphics();
  for (const [name, room] of Object.entries(r.map.rooms)) {
    if (room.y >= HOUSE_H) continue;
    const faceRow = room.y === 1 ? 1 : room.y - 1;
    for (let tx = room.x; tx < room.x + room.w; tx++) {
      // Vertical partitions cross the hallway wall
      if (walls[faceRow * W + tx] > 0 && walls[(faceRow - 1) * W + tx] > 0 && walls[(faceRow + 1) * W + tx] > 0) continue;
      if (doors[faceRow * W + tx] > 0) {
        shade.rect(tx * T, faceRow * T, T, 2 * T).fill({ color: 0x1c1727 });
        shade.rect(tx * T, faceRow * T, 2, 2 * T).fill({ color: 0xa3774a }).rect(tx * T + T - 2, faceRow * T, 2, 2 * T).fill({ color: 0xa3774a });
        shade.rect(tx * T, faceRow * T, T, 2).fill({ color: 0xc6955f });
        continue;
      }
      const win = room.y === 1 && WINDOW_COLS.has(tx);
      const spr = place(r, r.wallContainer, win ? "wall-plaster-window/0" : `wall-plaster-face/${tx % 3}`, tx * T, faceRow * T, WALL_TINTS[name]);
      if (spr) shade.rect(tx * T, (faceRow + 2) * T, T, 3).fill({ color: 0x1c1727, alpha: 0.22 });
    }
    // Side shadow cast by the west wall
    shade.rect(room.x * T, (faceRow + 2) * T, 3, (room.y + room.h - faceRow - 2) * T).fill({ color: 0x1c1727, alpha: 0.18 });
  }
  r.wallContainer.addChild(shade);

  addWallProps(r);
}

export function addWallProps(r: MapRenderer): void {
  for (const p of r.map.props || []) {
    if (p.layer !== "wall") continue;
    const spr = place(r, r.wallContainer, p.sprite, p.x * T, p.y * T);
    if (spr) trackProp(r, p.id, spr);
  }
}

/** White picket fence around the front yard with a gate on the walk. */
function buildFence(r: MapRenderer): void {
  const { width: W, height: H } = r.map;
  const sides = new PIXI.Graphics();
  for (const x of [6, W * T - 10]) {
    for (let y = HOUSE_H * T; y < H * T - 4; y += 8) sides.rect(x, y, 4, 10).fill({ color: 0xfbf6ea }).rect(x, y + 8, 4, 2).fill({ color: 0xa08b6d });
  }
  r.floorContainer.addChild(sides);

  const front = new PIXI.Graphics();
  const y = (H - 1) * T;
  for (let x = 6; x < W * T - 8; x += 8) {
    if (x >= 25 * T - 4 && x < 28 * T) continue;
    front.rect(x, y + 2, 5, 14).fill({ color: 0x3d3248 }).rect(x + 1, y + 1, 3, 14).fill({ color: 0xfbf6ea });
  }
  for (const [a, b] of [[6, 25 * T - 2], [28 * T, W * T - 6]]) front.rect(a, y + 6, b - a, 2).fill({ color: 0xcdb99b });
  for (const x of [25 * T - 8, 28 * T]) {
    front.rect(x, y - 8, 8, 24).fill({ color: 0x3d3248 }).rect(x + 1, y - 7, 6, 22).fill({ color: 0x9e6c46 }).rect(x + 1, y - 10, 6, 4).fill({ color: 0xf4c455 });
  }
  (front as any).footY = H * T;
  r.ysortContainer.addChild(front);
}

export function trackProp(r: MapRenderer, id: string, sprite: any): void {
  const list = r.propSprites.get(id);
  if (list) list.push(sprite);
  else r.propSprites.set(id, [sprite]);
}

export function buildProps(r: MapRenderer): void {
  for (const p of r.map.props || []) {
    if (p.layer === "floor" || p.layer === "wall") continue;

    const key = p.variant ? `${p.sprite}@${p.variant}/default` : p.sprite;
    const tex = r.getTexture(key) || r.getTexture(p.sprite);
    if (!tex) continue;

    const spr = new PIXI.Sprite(tex);
    spr.position.set(p.x * T, p.y * T);
    if (p.flip) {
      spr.scale.x = -1;
      spr.anchor.x = 1;
    }

    // Foot Y position for depth sorting
    const footprintH = r.meta?.sprites?.[p.sprite]?.footprint?.[1] ?? 1;
    (spr as any).footY = p.y * T + footprintH * T + (p.zbias ?? 0);

    // Screens (desks, TV, cabinets) stay dark until somebody uses them
    const offTex = r.spritesheet.textures[`${p.sprite}${p.variant ? `@${p.variant}` : ""}/default~off`];
    if (offTex) (spr as any).screen = { on: tex, off: offTex, x: p.x * T + tex.width / 2, y: p.y * T + T + 14, desk: p.sprite === "desk" };

    r.ysortContainer.addChild(spr);
    r.staticProps.push(spr);
    trackProp(r, p.id, spr);
  }
}

/** Per-frame scene changes: screens switching on and water ripples. */
export function updateScene(r: MapRenderer, chars: Map<string, CharacterRenderState>, now: number): void {
  for (const spr of r.staticProps) {
    const screen = spr.screen;
    if (!screen) continue;
    let used = false;
    for (const c of chars.values()) {
      if (c.action === "walk" || c.action === "sleep") continue;
      const near = screen.desk
        ? Math.abs(c.x - (screen.x - 8)) < 10 && Math.abs(c.y - screen.y) < 8
        : Math.abs(c.x - screen.x) < 24 && c.y > screen.y - 24 && c.y < screen.y + 40;
      if (near) {
        used = true;
        break;
      }
    }
    spr.texture = used ? screen.on : screen.off;
  }

  const ripples = (r as any).ripples;
  const step = Math.floor(now / 450);
  if (!ripples || (r as any).rippleStep === step) return;
  (r as any).rippleStep = step;
  ripples.clear();
  for (let ty = 29; ty < 34; ty++) {
    for (let tx = 4; tx < 19; tx++) {
      const n = noise(tx, ty);
      const phase = (step + Math.floor(n * 7)) % 7;
      if (phase > 2) continue;
      ripples.rect(tx * T + Math.floor(n * 9) + phase, ty * T + Math.floor(noise(ty, tx) * 13), 6 - phase, 1).fill({ color: 0xe8ffff, alpha: 0.75 });
    }
  }
}
