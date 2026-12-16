// Application wiring: world state, UI controllers, transport, map boot and the render loop.

import { loadHouseMap } from "../map.js";
import { MapRenderer } from "./canvas/renderer.js";
import { NavGrid } from "../nav.js";
import { HouseLifeManager, type POI } from "../life.js";
import { KuyaLayer } from "../kuya.js";
import { KuyaConsole } from "../console.js";
import { HouseManager } from "./ui/houses.js";
import { DiaryRoom } from "../confession.js";
import { installLayoutEditor } from "../layout-editor.js";
import { reconcile } from "./state/reconcile.js";
import type { Char, CharMeta, Snapshot } from "./state/types.js";
import { calculateAStarPath } from "./world/movement.js";
import { initCamera, selectCamera } from "./world/camera.js";
import { initLoop } from "./world/loop.js";
import { initTestWalk } from "./world/testwalk.js";
import { initCard } from "./ui/card.js";
import { initRoster } from "./ui/roster.js";
import { pixelateHeadings } from "./ui/pixelfont.js";
import { buildLegend, setConnected } from "./ui/hud.js";
import { applySnapshot, connect, getLastSnapshot, hasSnapshot, initTransport } from "./ui/transport.js";

export function boot(): void {
  const chars = new Map<string, Char>();
  const charMeta = new Map<string, CharMeta>();
  const lifeManager = new HouseLifeManager();
  const kuya = new KuyaLayer();
  const kuyaConsole = new KuyaConsole();
  const diary = new DiaryRoom();

  let navGrid: NavGrid | null = null;
  let renderer: MapRenderer | null = null;
  let activeHouseId = "global";

  const houseManager = new HouseManager((houseId) => {
    activeHouseId = houseId;
    const snap = getLastSnapshot();
    // Redraw for the new house, but keep the house list we just fetched (the snapshot's may be older)
    if (snap) applySnapshot({ ...snap, houses: undefined });
  });
  kuyaConsole.setHouseManager(houseManager);

  const getRenderer = (): MapRenderer | null => renderer;

  initTransport({
    houseManager,
    reconcile: (snap: Snapshot, now: number) =>
      reconcile(snap, now, {
        chars,
        charMeta,
        lifeManager,
        kuya,
        getActiveHouseId: () => activeHouseId,
        path: (fromX, fromY, toX, toY) => calculateAStarPath(navGrid, fromX, fromY, toX, toY),
      }),
    getActiveHouseId: () => activeHouseId,
    kuyaConsole,
    diary,
  });

  pixelateHeadings();
  buildLegend();
  setConnected(false);
  initRoster({ chars, charMeta, getRenderer });

  initCamera(getRenderer);
  initCard({
    chars,
    charMeta,
    getRenderer,
    openInspector: (key) => kuyaConsole.openAgentInspector(key),
    openDiaryChat: (sessionId, housemateKey, title) => diary.openChat(sessionId, housemateKey, title),
    selectCamera,
  });
  initTestWalk({
    chars,
    getRenderer,
    path: (fromX, fromY, toX, toY) => calculateAStarPath(navGrid, fromX, fromY, toX, toY),
  });

  // G toggles the furniture/nav debug overlay (footprints, nav grid, POIs, doors, violations)
  window.addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() !== "g" || event.repeat) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
    renderer?.toggleDebugOverlay();
  });

  kuya.initDOM();
  kuya.loadLines();
  void kuyaConsole.init();
  document.getElementById("empty-house-summon")?.addEventListener("click", () => kuyaConsole.openSummon());
  void houseManager.init();
  void diary.init();

  // Load house map & POIs, then initialize renderer, navGrid, and house life
  Promise.all([
    loadHouseMap(),
    fetch("/pois.json")
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []),
  ])
    .then(([map, loadedPois]) => {
      renderer = new MapRenderer(map);
      navGrid = new NavGrid(map.width, map.height, map.collision);
      installLayoutEditor(map, renderer);

      // Ensure all door tiles are explicitly walkable
      for (let i = 0; i < map.doors.length; i++) {
        if (map.doors[i] > 0) {
          navGrid.setWalkable(i % map.width, Math.floor(i / map.width), true);
        }
      }

      // Initialize autonomous life POIs
      const poisList = Array.isArray(loadedPois) && loadedPois.length > 0 ? loadedPois : map.pois;
      lifeManager.setPOIs(poisList as POI[]);

      connect();

      fetch("/state")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!hasSnapshot() && data) applySnapshot(data as Snapshot);
        })
        .catch(() => {
          /* WS is primary */
        });

      initLoop({
        chars,
        lifeManager,
        getRenderer,
        path: (fromX, fromY, toX, toY) => calculateAStarPath(navGrid, fromX, fromY, toX, toY),
        paint: (now) => {
          if (renderer) renderer.render(chars, now);
        },
      });
    })
    .catch((err) => {
      console.error("Failed to initialize Bahay ni Kuya map:", err);
    });
}
