// 3/4 top-down PixiJS pixel renderer host for Bahay ni Kuya.
// Scene building, characters, lighting and debug overlay live in sibling modules.

import type { HouseMap, MapProp } from "../../map.js";
import { buildScene } from "./scene.js";
import { addFloorRugs, addWallProps, buildProps } from "./scene.js";
import { buildCctvOverlay, renderCctvHud, updateCctvLayout } from "./lighting.js";
import { syncCharacters, type CharacterRenderState } from "./characters.js";
import { refreshDebugOverlay, toggleDebugOverlay } from "./debug.js";

declare const PIXI: any;

export type { CharacterRenderState } from "./characters.js";

export interface Camera {
  x: number; // scene center x in world pixels
  y: number; // scene center y in world pixels
  zoom: number; // target zoom
  targetX: number;
  targetY: number;
  targetZoom: number;
  activeCamLabel: string;
}

export class MapRenderer {
  canvas: HTMLCanvasElement;
  map: HouseMap;
  app: any = null;
  spritesheet: any = null;
  meta: any = null;
  ready = false;

  camera: Camera = {
    x: 336,
    y: 216,
    zoom: 1.1,
    targetX: 336,
    targetY: 216,
    targetZoom: 1.1,
    activeCamLabel: "CAM 4 - ALL HOUSE FEEDS",
  };

  // Scene graph containers
  stageContainer: any = null;
  groundContainer: any = null;
  floorContainer: any = null;
  wallContainer: any = null;
  ysortContainer: any = null;
  lightingContainer: any = null;
  cctvContainer: any = null;

  // Static prop sprites
  staticProps: any[] = [];

  // Dynamic character display object pool
  charNodes = new Map<string, {
    container: any;
    body: any;
    shadow: any;
    emote: any;
    bubble: any;
    bubbleText: any;
    bubbleBg: any;
    tether: any;
    carrySprite: any;
    badgeSprite: any;
    guestTag: any;
  }>();

  onairSprite: any = null;

  // CCTV elements
  cctvGraphics: any = null;
  cctvRecText: any = null;
  cctvRecDot: any = null;
  cctvCamText: any = null;
  cctvTimeText: any = null;
  cctvVignette: any = null;

  sceneW = 672;
  sceneH = 432;

  // G-key debug overlay (footprints, nav grid, POIs, doors, furniture violations)
  debugOverlay = false;
  debugContainer: any = null;

  // Layout editor: tracked prop sprites and the selected prop's drawn rect (tiles)
  propSprites = new Map<string, any[]>();
  selection: { x: number; y: number; w: number; h: number } | null = null;

  constructor(map: HouseMap) {
    this.map = map;
    this.canvas = document.getElementById("scene") as HTMLCanvasElement;
    this.initPixi().catch((err) => {
      console.error("PixiJS initialization failed:", err);
    });
  }

  async initPixi(): Promise<void> {
    if (typeof PIXI === "undefined") {
      console.warn("PixiJS not loaded, retrying...");
      setTimeout(() => this.initPixi(), 100);
      return;
    }

    // Force nearest-neighbor sampling for crisp pixel art
    PIXI.TextureStyle.defaultOptions.scaleMode = "nearest";

    this.app = new PIXI.Application();
    await this.app.init({
      canvas: this.canvas,
      width: 960,
      height: 580,
      autoDensity: true,
      resolution: window.devicePixelRatio || 1,
      backgroundColor: 0x0c0e14,
      roundPixels: true,
    });

    // Pause rendering when tab is hidden to save battery & GPU
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.app?.stop();
      } else {
        this.app?.start();
      }
    });

    // Load texture atlas & metadata
    const texture = await PIXI.Assets.load("/atlas/atlas.png");
    texture.source.scaleMode = "nearest";

    const [atlasData, metaData] = await Promise.all([
      fetch("/atlas/atlas.json").then((r) => r.json()),
      fetch("/atlas/meta.json").then((r) => r.json()),
    ]);

    this.meta = metaData;
    this.spritesheet = new PIXI.Spritesheet(texture, atlasData);
    await this.spritesheet.parse();

    buildScene(this);
    this.ready = true;
  }

  getTexture(key: string): any {
    if (!this.spritesheet) return null;
    return (
      this.spritesheet.textures[key] ||
      this.spritesheet.textures[`${key}/default`] ||
      this.spritesheet.textures[`${key}/0`] ||
      null
    );
  }

  buildScene(): void {
    buildScene(this);
  }

  buildCctvOverlay(): void {
    buildCctvOverlay(this);
  }

  /** Screen (client) coordinates -> world pixels, using the live camera transform. */
  screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const cssW = this.canvas.width / dpr;
    const cssH = this.canvas.height / dpr;
    const px = (clientX - rect.left) * (cssW / rect.width);
    const py = (clientY - rect.top) * (cssH / rect.height);
    const zoom = this.camera.zoom;
    return { x: (px - cssW / 2) / zoom + this.camera.x, y: (py - cssH / 2) / zoom + this.camera.y };
  }

  /** Topmost prop whose drawn rect contains the world point. */
  propAt(worldX: number, worldY: number): MapProp | null {
    const props = this.map.props ?? [];
    const metaSprites = (this.meta?.sprites ?? {}) as Record<string, { width: number; height: number }>;
    for (let i = props.length - 1; i >= 0; i--) {
      const p = props[i];
      const m = metaSprites[p.sprite];
      if (!m) continue;
      if (worldX >= p.x * 16 && worldX < p.x * 16 + m.width && worldY >= p.y * 16 && worldY < p.y * 16 + m.height) return p;
    }
    return null;
  }

  setSelection(rect: { x: number; y: number; w: number; h: number } | null): void {
    this.selection = rect;
    if (this.debugOverlay) refreshDebugOverlay(this);
  }

  /** Re-create every prop sprite from the (mutated) map data — used by the layout editor. */
  refreshProps(): void {
    for (const sprites of this.propSprites.values()) {
      for (const spr of sprites) {
        if (spr.parent) spr.parent.removeChild(spr);
        spr.destroy();
      }
    }
    this.propSprites.clear();
    this.staticProps = [];
    if (!this.ready) return;
    addFloorRugs(this);
    addWallProps(this);
    buildProps(this);
  }

  resize(): void {
    if (!this.app || !this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    this.app.renderer.resize(w, h);
    updateCctvLayout(this, w, h);
  }

  update(dt: number): void {
    // Smooth camera lerp
    const lerpSpeed = Math.min(1, dt * 8);
    this.camera.x += (this.camera.targetX - this.camera.x) * lerpSpeed;
    this.camera.y += (this.camera.targetY - this.camera.y) * lerpSpeed;
    this.camera.zoom += (this.camera.targetZoom - this.camera.zoom) * lerpSpeed;
  }

  render(chars: Map<string, CharacterRenderState>, now: number): void {
    if (!this.ready || !this.app) return;

    // 1. Apply camera transform to stageContainer
    const viewW = this.canvas.width / (window.devicePixelRatio || 1);
    const viewH = this.canvas.height / (window.devicePixelRatio || 1);
    const zoom = this.camera.zoom;

    this.stageContainer.scale.set(zoom, zoom);
    this.stageContainer.position.set(
      viewW / 2 - this.camera.x * zoom,
      viewH / 2 - this.camera.y * zoom
    );

    // 2. Synchronize character nodes
    syncCharacters(this, chars, now);

    // 3. Y-Sort all entities in ysortContainer
    this.ysortContainer.children.sort((a: any, b: any) => {
      const ya = a.footY ?? a.position?.y ?? 0;
      const yb = b.footY ?? b.position?.y ?? 0;
      return ya - yb;
    });

    // 4. Update CCTV HUD
    renderCctvHud(this, now);

    // 5. G-key debug overlay (footprints, nav grid, POIs, doors, furniture violations)
    if (this.debugOverlay) refreshDebugOverlay(this);
  }

  toggleDebugOverlay(force?: boolean): void {
    toggleDebugOverlay(this, force);
  }
}
