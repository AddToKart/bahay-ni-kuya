// CCTV camera presets plus pointer drag and wheel zoom on the scene canvas.

import type { MapRenderer } from "../../canvas/renderer.js";

export const SCENE_W = 672;
export const SCENE_H = 432;

const CAM_CONFIGS: Record<string, { x: number; y: number; zoom: number; label: string }> = {
  all: { x: 336, y: 216, zoom: 1.15, label: "CAM ALL - BAHAY NI KUYA" },
  office: { x: 512, y: 88, zoom: 2.2, label: "CAM 3 - OFFICE" },
  living: { x: 288, y: 88, zoom: 2.2, label: "CAM 2 - LIVING ROOM" },
  bedroom: { x: 96, y: 88, zoom: 2.2, label: "CAM 1 - BEDROOM" },
  kitchen: { x: 256, y: 320, zoom: 2.2, label: "CAM 4 - KITCHEN" },
  gameroom: { x: 464, y: 320, zoom: 2.2, label: "CAM 5 - GAME ROOM" },
  confession: { x: 72, y: 330, zoom: 2.4, label: "CAM 6 - CONFESSION ROOM" },
};

let getRenderer: (() => MapRenderer | null) | null = null;
let didMove = false;

export function selectCamera(camKey: string): void {
  document.querySelectorAll(".cam-btn").forEach((b) => b.classList.remove("active"));
  const btn = document.querySelector<HTMLButtonElement>(`.cam-btn[data-cam="${camKey}"]`);
  btn?.classList.add("active");
  const cfg = CAM_CONFIGS[camKey] || CAM_CONFIGS.all;
  const renderer = getRenderer?.() ?? null;
  if (renderer) {
    renderer.camera.targetX = cfg.x;
    renderer.camera.targetY = cfg.y;
    renderer.camera.targetZoom = cfg.zoom;
    renderer.camera.activeCamLabel = cfg.label;
  }
}

/** True when the last pointer gesture on the canvas panned the camera (suppresses click). */
export function didCameraDrag(): boolean {
  return didMove;
}

export function initCamera(rendererRef: () => MapRenderer | null): void {
  getRenderer = rendererRef;
  const canvas = document.getElementById("scene") as HTMLCanvasElement;

  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragCamStartX = 0;
  let dragCamStartY = 0;

  canvas.addEventListener("mousedown", (e) => {
    if (e.button === 0) {
      isDragging = true;
      didMove = false;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      const renderer = getRenderer?.() ?? null;
      if (renderer) {
        dragCamStartX = renderer.camera.targetX;
        dragCamStartY = renderer.camera.targetY;
      }
    }
  });

  window.addEventListener("mouseup", () => {
    isDragging = false;
  });

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const renderer = getRenderer?.() ?? null;
      if (!renderer) return;
      const zoomFactor = e.deltaY < 0 ? 1.15 : 0.87;
      const newZoom = Math.max(1.0, Math.min(3.5, renderer.camera.targetZoom * zoomFactor));
      renderer.camera.targetZoom = Math.round(newZoom * 100) / 100;
    },
    { passive: false },
  );

  canvas.addEventListener("mousemove", (e) => {
    const renderer = getRenderer?.() ?? null;
    if (isDragging && renderer) {
      const dx = e.clientX - dragStartX;
      const dy = e.clientY - dragStartY;
      if (Math.hypot(dx, dy) > 4) {
        didMove = true;
        const rect = canvas.getBoundingClientRect();
        const worldDx = (dx * (SCENE_W / rect.width)) / renderer.camera.zoom;
        const worldDy = (dy * (SCENE_H / rect.height)) / renderer.camera.zoom;
        renderer.camera.targetX = Math.max(50, Math.min(620, dragCamStartX - worldDx));
        renderer.camera.targetY = Math.max(40, Math.min(390, dragCamStartY - worldDy));
        renderer.camera.x = renderer.camera.targetX;
        renderer.camera.y = renderer.camera.targetY;
      }
    }
  });

  canvas.addEventListener("mouseleave", () => {
    isDragging = false;
  });

  (window as any).selectCamera = selectCamera;

  document.querySelectorAll<HTMLButtonElement>(".cam-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectCamera(btn.dataset.cam || "all");
    });
  });
}

export function clientToWorld(clientX: number, clientY: number, renderer: MapRenderer | null): { x: number; y: number } {
  if (!renderer) return { x: 0, y: 0 };
  const canvas = document.getElementById("scene") as HTMLCanvasElement;
  const rect = canvas.getBoundingClientRect();
  const screenX = (clientX - rect.left) * (SCENE_W / rect.width);
  const screenY = (clientY - rect.top) * (SCENE_H / rect.height);
  const worldX = (screenX - SCENE_W / 2) / renderer.camera.zoom + renderer.camera.x;
  const worldY = (screenY - SCENE_H / 2) / renderer.camera.zoom + renderer.camera.y;
  return { x: worldX, y: worldY };
}
