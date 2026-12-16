// Screen-space text: room plates, name tags and speech bubbles.

import type { MapRenderer } from "./renderer.js";

declare const PIXI: any;

export const FONT = '"Cascadia Mono", Consolas, ui-monospace, monospace';

/** A small framed label: ink border, flat fill, centred text. */
export function makePlate(fill: number, border: number, textColor: string, size = 11): any {
  const box = new PIXI.Container();
  const bg = new PIXI.Graphics();
  const text = new PIXI.Text({
    text: "",
    style: new PIXI.TextStyle({ fontFamily: FONT, fontSize: size, fill: textColor, fontWeight: "bold" }),
    resolution: window.devicePixelRatio || 1,
  });
  text.anchor.set(0.5, 0.5);
  box.addChild(bg, text);
  (box as any).set = (value: string, color = fill) => {
    const key = `${value}|${color}`;
    if ((box as any).key === key) return;
    (box as any).key = key;
    text.text = value;
    const w = Math.ceil(text.width / 2) * 2 + 10;
    const h = size + 6;
    bg.clear();
    bg.rect(-w / 2 - 2, -h / 2 - 2, w + 4, h + 4).fill({ color: border });
    bg.rect(-w / 2, -h / 2, w, h).fill({ color });
    (box as any).boxW = w + 4;
    (box as any).boxH = h + 4;
  };
  return box;
}

export function buildRoomPlates(r: MapRenderer): void {
  for (const [id, room] of Object.entries(r.map.rooms)) {
    if (id === "hallway") continue;
    const plate = makePlate(0x2b2119, 0x1c1727, "#f4ead8", 10);
    plate.set(room.label);
    r.roomPlates.set(id, plate);
    r.labelContainer.addChild(plate);
  }
}

/** Plates sit on the wall above each room; hidden when the house is too small to read them. */
export function updateRoomPlates(r: MapRenderer): void {
  const zoom = r.camera.zoom;
  for (const [id, plate] of r.roomPlates) {
    const room = (r.map.rooms as Record<string, { x: number; y: number; w: number }>)[id];
    // Outdoor areas carry their sign on the lawn; rooms carry it on the wall above
    const y = room.y >= 27 ? 27 * 16 + 9 : (room.y === 1 ? 0.5 : room.y - 1) * 16;
    const at = r.worldToScreen((room.x + room.w / 2) * 16, y);
    plate.position.set(Math.round(at.x), Math.round(at.y));
    plate.visible = zoom >= 0.6 && plate.boxW <= room.w * 16 * zoom;
  }
}
