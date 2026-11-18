// Static scene construction for MapRenderer: containers, outside perimeter,
// floors/rugs, walls, and furniture props.

import type { MapRenderer } from "./renderer.js";
import { buildLighting } from "./lighting.js";
import { buildCctvOverlay } from "./lighting.js";

declare const PIXI: any;

export function buildScene(r: MapRenderer): void {
  // 1. Stage container (controlled by camera)
  r.stageContainer = new PIXI.Container();
  r.app.stage.addChild(r.stageContainer);

  // 2. Ground container (outdoor framing)
  r.groundContainer = new PIXI.Container();
  r.stageContainer.addChild(r.groundContainer);
  buildOutdoorPerimeter(r);

  // 3. Floor container (static floor tiles & rugs)
  r.floorContainer = new PIXI.Container();
  r.stageContainer.addChild(r.floorContainer);
  buildFloors(r);

  // 4. Wall container (faces, windows, caps, wall sconces, signs)
  r.wallContainer = new PIXI.Container();
  r.stageContainer.addChild(r.wallContainer);
  buildWalls(r);

  // 5. Y-sort container (furniture, props, characters)
  r.ysortContainer = new PIXI.Container();
  r.stageContainer.addChild(r.ysortContainer);
  buildProps(r);

  // 6. Lighting container (atmospheric room tints & confession spotlight)
  r.lightingContainer = new PIXI.Container();
  r.stageContainer.addChild(r.lightingContainer);
  buildLighting(r);

  // 7. CCTV overlay (screen-space frame, brackets, REC dot, camera label)
  r.cctvContainer = new PIXI.Container();
  r.app.stage.addChild(r.cctvContainer);
  buildCctvOverlay(r);
}

export function buildOutdoorPerimeter(r: MapRenderer): void {
  // Build grass and stone paths beyond the house perimeter
  const W = r.map.width;
  const H = r.map.height;

  for (let ty = -3; ty < H + 3; ty++) {
    for (let tx = -4; tx < W + 4; tx++) {
      // Outside the building walls
      const inside = tx >= 0 && tx < W && ty >= 0 && ty < H;
      if (!inside) {
        let texKey = "floor-grass/0";
        if (ty >= H) {
          // Outdoor sidewalk / street along bottom
          texKey = (tx + ty) % 2 === 0 ? "floor-sidewalk/0" : "floor-sidewalk/1";
        } else {
          // Seeded grass variety
          const hash = Math.abs(Math.sin(tx * 12.9898 + ty * 78.233) * 43758.5453) % 1;
          const variant = Math.floor(hash * 6);
          texKey = `floor-grass/${variant}`;
        }

        const tex = r.getTexture(texKey);
        if (tex) {
          const spr = new PIXI.Sprite(tex);
          spr.position.set(tx * 16, ty * 16);
          r.groundContainer.addChild(spr);
        }
      }
    }
  }
}

export function buildFloors(r: MapRenderer): void {
  const W = r.map.width;
  const H = r.map.height;
  const floors = r.map.floor;

  for (let ty = 0; ty < H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      const gid = floors[ty * W + tx];
      if (gid === 0) continue;

      let texKey = "floor-oak/0";
      switch (gid) {
        case 1: // Bedroom: slate wood planks
          texKey = `floor-oak/${(tx + ty) % 3}`;
          break;
        case 2: // Living Room: carpet & warm tiles
          texKey = `floor-carpet/${(tx + ty) % 3}`;
          break;
        case 3: // Office: parquet oak wood
          texKey = `floor-oak/${(tx + ty) % 4}`;
          break;
        case 4: // Kitchen: ceramic tiles
          texKey = `floor-tile/${(tx + ty) % 4}`;
          break;
        case 5: // Game Room: mauve carpet
          texKey = `floor-carpet/${(tx + ty) % 2 === 0 ? 1 : 2}`;
          break;
        case 6: // Confession Room: dark obsidian
          texKey = "floor-asphalt/0";
          break;
        case 7: // Hallway: Checkered obsidian
        case 8: // Hallway: Checkered cream
          texKey = (tx + ty) % 2 === 0 ? "floor-checkered/0" : "floor-checkered/1";
          break;
        case 9: // Gym / Garden: grass & rubber
          texKey = tx >= 38 ? "floor-rubber/0" : `floor-grass/${(tx + ty) % 5}`;
          break;
      }

      const tex = r.getTexture(texKey);
      if (tex) {
        const spr = new PIXI.Sprite(tex);
        spr.position.set(tx * 16, ty * 16);
        r.floorContainer.addChild(spr);
      }
    }
  }

  // Add floor-layer rugs from props
  addFloorRugs(r);
}

export function addFloorRugs(r: MapRenderer): void {
  for (const p of r.map.props || []) {
    if (p.layer === "floor") {
      const tex = r.getTexture(p.sprite);
      if (tex) {
        const spr = new PIXI.Sprite(tex);
        spr.position.set(p.x * 16, p.y * 16);
        r.floorContainer.addChild(spr);
        trackProp(r, p.id, spr);
      }
    }
  }
}

export function buildWalls(r: MapRenderer): void {
  const W = r.map.width;
  const H = r.map.height;
  const walls = r.map.walls;

  const isWall = (x: number, y: number): boolean => {
    if (x < 0 || x >= W || y < 0 || y >= H) return true;
    return walls[y * W + x] > 0;
  };

  // 1. Bitmasked wall caps
  for (let ty = 0; ty < H; ty++) {
    for (let tx = 0; tx < W; tx++) {
      if (walls[ty * W + tx] === 0) continue;

      // 4-bit neighbor mask: North (1), East (2), South (4), West (8)
      const north = isWall(tx, ty - 1) ? 1 : 0;
      const east = isWall(tx + 1, ty) ? 2 : 0;
      const south = isWall(tx, ty + 1) ? 4 : 0;
      const west = isWall(tx - 1, ty) ? 8 : 0;
      const mask = north | east | south | west;

      const capTex = r.getTexture(`wall-plaster-cap/m${mask}`);
      if (capTex) {
        const spr = new PIXI.Sprite(capTex);
        spr.position.set(tx * 16, ty * 16);
        r.wallContainer.addChild(spr);
      }
    }
  }

  // 2. North wall interior faces & windows
  // Top rooms: Bedroom (1..11, y=1..2), Living (13..23, y=1..2), Office (25..40, y=1..2)
  const windowCols = new Set([4, 8, 14, 21, 27, 36]);
  for (let tx = 1; tx <= 40; tx++) {
    if (tx === 12 || tx === 24) continue;
    const isWindow = windowCols.has(tx);
    const texKey = isWindow ? "wall-plaster-window/0" : `wall-plaster-face/${tx % 3}`;
    const tex = r.getTexture(texKey);
    if (tex) {
      const spr = new PIXI.Sprite(tex);
      spr.position.set(tx * 16, 16);
      r.wallContainer.addChild(spr);
    }
  }

  // Wall-mounted props (posters, clocks, whiteboard, house sign, sconces)
  addWallProps(r);
}

export function addWallProps(r: MapRenderer): void {
  for (const p of r.map.props || []) {
    if (p.layer === "wall") {
      const tex = r.getTexture(p.sprite);
      if (tex) {
        const spr = new PIXI.Sprite(tex);
        spr.position.set(p.x * 16, p.y * 16);
        r.wallContainer.addChild(spr);
        trackProp(r, p.id, spr);
      }
    }
  }
}

export function trackProp(r: MapRenderer, id: string, sprite: any): void {
  const list = r.propSprites.get(id);
  if (list) list.push(sprite);
  else r.propSprites.set(id, [sprite]);
}

export function buildProps(r: MapRenderer): void {
  // Add all static furniture and objects to ysortContainer
  for (const p of r.map.props || []) {
    if (p.layer === "floor" || p.layer === "wall") continue;

    let texKey = p.sprite;
    if (p.variant) {
      texKey = `${p.sprite}@${p.variant}/default`;
    }
    let tex = r.getTexture(texKey);
    if (!tex) {
      tex = r.getTexture(p.sprite);
    }
    if (!tex) continue;

    const spr = new PIXI.Sprite(tex);
    spr.position.set(p.x * 16, p.y * 16);
    if (p.flip) {
      spr.scale.x = -1;
      spr.anchor.x = 1;
    }

    // Foot Y position for depth sorting
    const spriteMeta = r.meta?.sprites?.[p.sprite];
    const footprintH = spriteMeta?.footprint?.[1] ?? 1;
    (spr as any).footY = p.y * 16 + footprintH * 16 + (p.zbias ?? 0);

    r.ysortContainer.addChild(spr);
    r.staticProps.push(spr);
    trackProp(r, p.id, spr);
  }
}
