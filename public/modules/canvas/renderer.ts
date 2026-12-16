// 3/4 top-down PixiJS pixel renderer host for Bahay ni Kuya.
// Scene building, characters, lighting and debug overlay live in sibling modules.

import type { HouseMap, MapProp, RoomId } from "../../map.js";
import { buildScene, addFloorRugs, addWallProps, buildProps, updateScene } from "./scene.js";
import { buildLighting, updateLighting } from "./lighting.js";
import { syncCharacters, type CharacterRenderState } from "./characters.js";
import { buildRoomPlates, updateRoomPlates } from "./labels.js";
import { refreshDebugOverlay, toggleDebugOverlay } from "./debug.js";

declare const PIXI: any;

export type { CharacterRenderState } from "./characters.js";

export interface Camera {
  x: number; // scene center x in world pixels
  y: number; // scene center y in world pixels
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
  activeCamLabel: string;
  /** "all", a room id, or "free" after a manual pan/zoom. */
  view: string;
  /** Housemate key the camera is tracking, if any. */
  follow: string | null;
}

export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 5;

export class MapRenderer {
  canvas: HTMLCanvasElement;
  map: HouseMap;
  app: any = null;
  spritesheet: any = null;
  meta: any = null;
  ready = false;

  camera: Camera;

  // Scene graph containers
  stageContainer: any = null;
  groundContainer: any = null;
  floorContainer: any = null;
  wallContainer: any = null;
  ysortContainer: any = null;
  lightingContainer: any = null;
  /** Screen-space layer: name tags, speech bubbles and room plates stay crisp at any zoom. */
  labelContainer: any = null;

  // Static prop sprites
  staticProps: any[] = [];

  // Dynamic character display object pool
  charNodes = new Map<string, any>();

  onairSprite: any = null;
  roomPlates = new Map<string, any>();

  // G-key debug overlay (footprints, nav grid, POIs, doors, furniture violations)
  debugOverlay = false;
  debugContainer: any = null;

  // Layout editor: tracked prop sprites and the selected prop's drawn rect (tiles)
  propSprites = new Map<string, any[]>();
  selection: { x: number; y: number; w: number; h: number } | null = null;

  constructor(map: HouseMap) {
    this.map = map;
    this.canvas = document.getElementById("scene") as HTMLCanvasElement;
    const x = (map.width * 16) / 2;
    const y = (map.height * 16) / 2;
    this.camera = { x, y, zoom: 1, targetX: x, targetY: y, targetZoom: 1, activeCamLabel: "ALL CAMERAS", view: "all", follow: null };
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

    const box = this.viewport();
    this.app = new PIXI.Application();
    await this.app.init({
      canvas: this.canvas,
      width: box.w,
      height: box.h,
      autoDensity: true,
      resolution: window.devicePixelRatio || 1,
      backgroundColor: 0x476941,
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
    buildLighting(this);
    this.labelContainer = new PIXI.Container();
    this.app.stage.addChild(this.labelContainer);
    buildRoomPlates(this);
    this.ready = true;

    new ResizeObserver(() => this.resize()).observe(this.canvas.parentElement!);
    this.resize();
    this.snap();
  }

  getTexture(key: string): any {
    if (!this.spritesheet) return null;
    return (
      this.spritesheet.textures[key] ||
      this.spritesheet.textures[`${key}/default`] ||
      this.spritesheet.textures[`${key}/0`] ||
      // Animated props have no default frame; use their first one
      this.spritesheet.textures[Object.keys(this.spritesheet.textures).find((k) => k.startsWith(`${key}/`) && !k.includes("~")) ?? ""] ||
      null
    );
  }

  /** Size of the canvas slot in CSS pixels. */
  viewport(): { w: number; h: number } {
    const host = this.canvas.parentElement;
    return { w: Math.max(200, host?.clientWidth ?? 960), h: Math.max(150, host?.clientHeight ?? 580) };
  }

  /** Point the camera at the whole house or one room. */
  setView(view: string): void {
    const cam = this.camera;
    cam.view = view;
    cam.follow = null;
    const room = this.map.rooms[view as RoomId];
    const rect = room
      ? { x: (room.x - 1) * 16, y: (room.y - 1) * 16, w: (room.w + 2) * 16, h: (room.h + 2) * 16 }
      : { x: 0, y: 0, w: this.map.width * 16, h: this.map.height * 16 };
    const { w, h } = this.viewport();
    const fit = Math.min(w / rect.w, h / rect.h);
    // Snap to quarter device pixels so tiles stay even
    const dpr = window.devicePixelRatio || 1;
    const zoom = Math.floor(fit * dpr * 4) / (dpr * 4);
    cam.targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom || fit));
    cam.targetX = rect.x + rect.w / 2;
    cam.targetY = rect.y + rect.h / 2;
    cam.activeCamLabel = room ? room.cam : "ALL CAMERAS";
  }

  /** Track a housemate until the viewer pans, zooms or picks a camera. */
  follow(key: string, name: string): void {
    this.camera.view = "free";
    this.camera.follow = key;
    this.camera.targetZoom = Math.max(this.camera.targetZoom, 2.5);
    this.camera.activeCamLabel = `FOLLOWING ${name.toUpperCase()}`;
  }

  /** Jump to the target without easing. */
  snap(): void {
    this.camera.x = this.camera.targetX;
    this.camera.y = this.camera.targetY;
    this.camera.zoom = this.camera.targetZoom;
  }

  /** Screen (client) coordinates -> world pixels, using the live camera transform. */
  screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const zoom = this.camera.zoom;
    return {
      x: (clientX - rect.left - rect.width / 2) / zoom + this.camera.x,
      y: (clientY - rect.top - rect.height / 2) / zoom + this.camera.y,
    };
  }

  /** World pixels -> CSS pixels relative to the canvas. */
  worldToScreen(x: number, y: number): { x: number; y: number } {
    const { w, h } = this.viewport();
    return { x: (x - this.camera.x) * this.camera.zoom + w / 2, y: (y - this.camera.y) * this.camera.zoom + h / 2 };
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
    if (!this.app) return;
    const { w, h } = this.viewport();
    this.app.renderer.resize(w, h);
    if (this.camera.view !== "free") this.setView(this.camera.view);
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

    const followed = this.camera.follow ? chars.get(this.camera.follow) : null;
    if (followed) {
      this.camera.targetX = followed.x;
      this.camera.targetY = followed.y - 12;
    }

    const { w, h } = this.viewport();
    const zoom = this.camera.zoom;
    this.stageContainer.scale.set(zoom, zoom);
    this.stageContainer.position.set(Math.round(w / 2 - this.camera.x * zoom), Math.round(h / 2 - this.camera.y * zoom));

    updateScene(this, chars, now);
    updateLighting(this);
    syncCharacters(this, chars, now);
    updateRoomPlates(this);

    // Y-Sort all entities in ysortContainer
    this.ysortContainer.children.sort((a: any, b: any) => {
      const ya = a.footY ?? a.position?.y ?? 0;
      const yb = b.footY ?? b.position?.y ?? 0;
      return ya - yb;
    });

    if (this.debugOverlay) refreshDebugOverlay(this);
  }

  toggleDebugOverlay(force?: boolean): void {
    toggleDebugOverlay(this, force);
  }
}
