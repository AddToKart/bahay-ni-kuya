// G-key debug overlay: nav grid, prop footprints, doors, POIs, furniture violations, selection.

import type { MapRenderer } from "./renderer.js";
import { validateFurniture, type Violation } from "../../furniture-validate.js";

declare const PIXI: any;

export function toggleDebugOverlay(r: MapRenderer, force?: boolean): void {
  r.debugOverlay = force ?? !r.debugOverlay;
  if (!r.debugOverlay && r.debugContainer) {
    r.debugContainer.destroy({ children: true });
    r.debugContainer = null;
  }
  if (r.debugOverlay) refreshDebugOverlay(r);
}

export function refreshDebugOverlay(r: MapRenderer): void {
  if (!r.app || !r.stageContainer) return;
  if (!r.debugContainer) {
    r.debugContainer = new PIXI.Container();
    r.stageContainer.addChild(r.debugContainer);
  }
  const g = r.debugContainer as any;
  g.removeChildren();

  const T = 16;
  const W = r.map.width;

  // Nav grid: solid tiles shaded, walkable faintly outlined
  const nav = new PIXI.Graphics();
  for (let ty = 0; ty < r.map.height; ty++) {
    for (let tx = 0; tx < W; tx++) {
      const solid = r.map.collision[ty * W + tx] > 0;
      if (solid) nav.rect(tx * T, ty * T, T, T).fill({ color: 0xff3b30, alpha: 0.22 });
      else nav.rect(tx * T + 7, ty * T + 7, 2, 2).fill({ color: 0x9be36a, alpha: 0.5 });
    }
  }
  g.addChild(nav);

  // Blocking prop footprints: full DRAWN rectangle from the atlas meta
  const feet = new PIXI.Graphics();
  const metaSprites = (r.meta?.sprites ?? {}) as Record<string, { width: number; height: number }>;
  for (const p of r.map.props || []) {
    const m = metaSprites[p.sprite];
    if (!m) continue;
    feet.rect(p.x * T + 1, p.y * T + 1, m.width - 2, m.height - 2).stroke({ color: 0xffd60a, width: 1, alpha: 0.8 });
  }
  g.addChild(feet);

  // Doors
  const doors = new PIXI.Graphics();
  for (let i = 0; i < r.map.doors.length; i++) {
    if (r.map.doors[i] > 0) {
      const tx = i % W;
      const ty = Math.floor(i / W);
      doors.rect(tx * T, ty * T, T, T).stroke({ color: 0x64d2ff, width: 1.5, alpha: 0.9 });
    }
  }
  g.addChild(doors);

  // POIs: dot + id label (map.pois already carries tile coords)
  const pois = new PIXI.Graphics();
  const labels = new PIXI.Container();
  for (const poi of r.map.pois ?? []) {
    pois.circle(poi.x * T + 8, poi.y * T + 8, 3).fill({ color: 0x30d158, alpha: 0.9 });
    const tag = new PIXI.Text({
      text: poi.id,
      style: new PIXI.TextStyle({ fontFamily: "ui-monospace, monospace", fontSize: 7, fill: "#30d158" }),
    });
    tag.position.set(poi.x * T + 1, poi.y * T - 3);
    labels.addChild(tag);
  }
  g.addChild(pois);
  g.addChild(labels);

  // Violations from the validator, in red
  let violations: Violation[] = [];
  try {
    violations = validateFurniture(r.map, (r.meta?.sprites ?? {}) as Record<string, { width: number; height: number; footprint: [number, number]; walkable: boolean; layer?: string }>);
  } catch {
    // validator failure keeps the rest of the overlay alive
  }
  if (violations.length > 0) {
    const bad = new PIXI.Graphics();
    const vLabels = new PIXI.Container();
    for (const v of violations) {
      bad.rect(v.tile[0] * T, v.tile[1] * T, T, T).stroke({ color: 0xff453a, width: 2 });
      const tag = new PIXI.Text({
        text: `${v.rule}: ${v.prop}`,
        style: new PIXI.TextStyle({ fontFamily: "ui-monospace, monospace", fontSize: 8, fill: "#ff6961", fontWeight: "bold" }),
      });
      tag.position.set(v.tile[0] * T, v.tile[1] * T - 10);
      vLabels.addChild(tag);
    }
    g.addChild(bad);
    g.addChild(vLabels);
  }

  if (r.selection) {
    const sel = new PIXI.Graphics();
    sel.rect(r.selection.x * T, r.selection.y * T, r.selection.w * T, r.selection.h * T);
    sel.stroke({ color: 0x64d2ff, width: 2, alpha: 1 });
    g.addChild(sel);
  }
}
