// Room ambient tints, confession spotlight and the screen-space CCTV overlay.

import type { MapRenderer } from "./renderer.js";

declare const PIXI: any;

export function buildLighting(r: MapRenderer): void {
  // 1. Confession Room dark moody atmosphere
  const darkMask = new PIXI.Graphics();
  darkMask.rect(16, 256, 128, 160);
  darkMask.fill({ color: 0x060810, alpha: 0.65 });
  r.lightingContainer.addChild(darkMask);

  // Conical spotlight beam from ceiling down to chair
  const cone = new PIXI.Graphics();
  cone.moveTo(68, 288);
  cone.lineTo(76, 288);
  cone.lineTo(94, 332);
  cone.lineTo(50, 332);
  cone.closePath();
  cone.fill({ color: 0xfffcf0, alpha: 0.15 });
  r.lightingContainer.addChild(cone);

  // Concentric soft spotlight pools centered on chair at (72, 328)
  const beam = new PIXI.Graphics();
  beam.circle(72, 328, 38);
  beam.fill({ color: 0xfffae6, alpha: 0.08 });
  beam.circle(72, 328, 28);
  beam.fill({ color: 0xfffae6, alpha: 0.14 });
  beam.circle(72, 328, 18);
  beam.fill({ color: 0xfffdf5, alpha: 0.22 });
  beam.circle(72, 328, 10);
  beam.fill({ color: 0xffffff, alpha: 0.35 });
  beam.circle(72, 328, 30);
  beam.stroke({ color: 0xffffff, alpha: 0.25, width: 1.5 });
  r.lightingContainer.addChild(beam);

  // 2. Room ambient tints
  const ambient = new PIXI.Graphics();
  // Office (warm daylight tint)
  ambient.rect(25 * 16, 1 * 16, 16 * 16, 10 * 16);
  ambient.fill({ color: 0x64b5f6, alpha: 0.03 });
  // Living room (cozy warm amber)
  ambient.rect(13 * 16, 1 * 16, 11 * 16, 10 * 16);
  ambient.fill({ color: 0xffb74d, alpha: 0.04 });
  // Bedroom (slate moonlight)
  ambient.rect(1 * 16, 1 * 16, 11 * 16, 10 * 16);
  ambient.fill({ color: 0x3f51b5, alpha: 0.06 });
  // Game room (mauve lounge)
  ambient.rect(24 * 16, 16 * 16, 11 * 16, 10 * 16);
  ambient.fill({ color: 0xba68c8, alpha: 0.04 });
  r.lightingContainer.addChild(ambient);
}

export function buildCctvOverlay(r: MapRenderer): void {
  const W = r.canvas.width / (window.devicePixelRatio || 1);
  const H = r.canvas.height / (window.devicePixelRatio || 1);

  r.cctvGraphics = new PIXI.Graphics();
  r.cctvContainer.addChild(r.cctvGraphics);

  // REC dot
  r.cctvRecDot = new PIXI.Graphics();
  r.cctvRecDot.circle(28, 24, 4);
  r.cctvRecDot.fill({ color: 0xff3b30 });
  r.cctvContainer.addChild(r.cctvRecDot);

  // Text elements
  const style = new PIXI.TextStyle({
    fontFamily: "ui-monospace, monospace",
    fontSize: 11,
    fill: "#e5e7eb",
    fontWeight: "bold",
    letterSpacing: 1,
  });

  r.cctvRecText = new PIXI.Text({ text: "REC", style });
  r.cctvRecText.position.set(38, 18);
  r.cctvContainer.addChild(r.cctvRecText);

  r.cctvCamText = new PIXI.Text({
    text: r.camera.activeCamLabel,
    style: new PIXI.TextStyle({ ...style, fill: "#38bdf8" }),
  });
  r.cctvCamText.position.set(90, 18);
  r.cctvContainer.addChild(r.cctvCamText);

  r.cctvTimeText = new PIXI.Text({
    text: "",
    style: new PIXI.TextStyle({ ...style, fill: "#9ca3af" }),
  });
  r.cctvTimeText.position.set(W - 220, 18);
  r.cctvContainer.addChild(r.cctvTimeText);

  updateCctvLayout(r, W, H);
}

export function updateCctvLayout(r: MapRenderer, w: number, h: number): void {
  if (!r.cctvGraphics) return;

  r.cctvGraphics.clear();

  // 4 Corner brackets
  const arm = 18;
  const pad = 14;
  r.cctvGraphics.stroke({ color: 0xffffff, alpha: 0.65, width: 2 });

  // Top-left
  r.cctvGraphics.moveTo(pad, pad + arm).lineTo(pad, pad).lineTo(pad + arm, pad);
  // Top-right
  r.cctvGraphics.moveTo(w - pad - arm, pad).lineTo(w - pad, pad).lineTo(w - pad, pad + arm);
  // Bottom-left
  r.cctvGraphics.moveTo(pad, h - pad - arm).lineTo(pad, h - pad).lineTo(pad + arm, h - pad);
  // Bottom-right
  r.cctvGraphics.moveTo(w - pad - arm, h - pad).lineTo(w - pad, h - pad).lineTo(w - pad, h - pad - arm);

  // Subtle dark vignette along screen border
  r.cctvGraphics.rect(0, 0, w, 6);
  r.cctvGraphics.fill({ color: 0x000000, alpha: 0.4 });
  r.cctvGraphics.rect(0, h - 6, w, 6);
  r.cctvGraphics.fill({ color: 0x000000, alpha: 0.4 });

  if (r.cctvTimeText) {
    r.cctvTimeText.position.set(w - 200, 18);
  }
}

/** Screen-space CCTV HUD (REC blink, camera label, timestamp). */
export function renderCctvHud(r: MapRenderer, now: number): void {
  if (r.cctvRecDot) {
    // Blink REC dot every 1s (500ms on, 500ms off)
    r.cctvRecDot.visible = now % 1000 < 600;
  }
  if (r.cctvCamText) {
    r.cctvCamText.text = r.camera.activeCamLabel;
  }
  if (r.cctvTimeText) {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    r.cctvTimeText.text = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
}
