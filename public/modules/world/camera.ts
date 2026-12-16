// CCTV camera buttons and keys, pointer drag and wheel zoom on the scene canvas.

import { MAX_ZOOM, MIN_ZOOM, type MapRenderer } from "../canvas/renderer.js";

let getRenderer: (() => MapRenderer | null) | null = null;
let didMove = false;

function markActive(view: string): void {
  document.querySelectorAll<HTMLButtonElement>(".cam-btn[data-cam]").forEach((b) => {
    b.classList.toggle("active", b.dataset.cam === view);
    b.setAttribute("aria-pressed", String(b.dataset.cam === view));
  });
}

export function selectCamera(camKey: string): void {
  markActive(camKey);
  getRenderer?.()?.setView(camKey);
}

/** Track one housemate with the camera. */
export function followHousemate(key: string, name: string): void {
  markActive("");
  getRenderer?.()?.follow(key, name);
}

/** True when the last pointer gesture on the canvas panned the camera (suppresses click). */
export function didCameraDrag(): boolean {
  return didMove;
}

function release(renderer: MapRenderer): void {
  renderer.camera.view = "free";
  renderer.camera.follow = null;
  renderer.camera.activeCamLabel = "MANUAL CAMERA";
  markActive("");
}

function clampTarget(renderer: MapRenderer): void {
  const cam = renderer.camera;
  cam.targetX = Math.max(0, Math.min(renderer.map.width * 16, cam.targetX));
  cam.targetY = Math.max(0, Math.min(renderer.map.height * 16, cam.targetY));
}

function zoomBy(renderer: MapRenderer, factor: number, clientX?: number, clientY?: number): void {
  const cam = renderer.camera;
  const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.targetZoom * factor));
  if (clientX !== undefined && clientY !== undefined && !cam.follow) {
    // Keep the point under the cursor still while zooming
    const at = renderer.screenToWorld(clientX, clientY);
    cam.targetX = at.x + (cam.x - at.x) * (cam.zoom / next);
    cam.targetY = at.y + (cam.y - at.y) * (cam.zoom / next);
    clampTarget(renderer);
  }
  cam.targetZoom = next;
  if (!cam.follow) release(renderer);
}

export function initCamera(rendererRef: () => MapRenderer | null): void {
  getRenderer = rendererRef;
  const canvas = document.getElementById("scene") as HTMLCanvasElement;

  let drag: { id: number; x: number; y: number; camX: number; camY: number } | null = null;

  canvas.addEventListener("pointerdown", (e) => {
    const renderer = getRenderer?.() ?? null;
    if (e.button !== 0 || !renderer) return;
    didMove = false;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, camX: renderer.camera.x, camY: renderer.camera.y };
  });
  const end = () => {
    drag = null;
    canvas.classList.remove("dragging");
  };
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);

  window.addEventListener("pointermove", (e) => {
    const renderer = getRenderer?.() ?? null;
    if (!drag || !renderer || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!didMove && Math.hypot(dx, dy) <= 4) return;
    didMove = true;
    canvas.classList.add("dragging");
    release(renderer);
    renderer.camera.targetX = drag.camX - dx / renderer.camera.zoom;
    renderer.camera.targetY = drag.camY - dy / renderer.camera.zoom;
    clampTarget(renderer);
    renderer.camera.x = renderer.camera.targetX;
    renderer.camera.y = renderer.camera.targetY;
  });

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const renderer = getRenderer?.() ?? null;
      if (renderer) zoomBy(renderer, e.deltaY < 0 ? 1.18 : 0.85, e.clientX, e.clientY);
    },
    { passive: false },
  );

  document.getElementById("zoom-in")?.addEventListener("click", () => {
    const renderer = getRenderer?.();
    if (renderer) zoomBy(renderer, 1.3);
  });
  document.getElementById("zoom-out")?.addEventListener("click", () => {
    const renderer = getRenderer?.();
    if (renderer) zoomBy(renderer, 1 / 1.3);
  });

  (window as any).selectCamera = selectCamera;

  const buttons = [...document.querySelectorAll<HTMLButtonElement>(".cam-btn[data-cam]")];
  for (const btn of buttons) btn.addEventListener("click", () => selectCamera(btn.dataset.cam || "all"));

  // 0 = whole house, 1-9 = rooms in channel order, +/- zoom
  window.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    if (document.querySelector(".modal-backdrop:not([hidden])")) return;
    const renderer = getRenderer?.() ?? null;
    if (/^[0-9]$/.test(event.key)) {
      const btn = buttons[Number(event.key)];
      if (btn) selectCamera(btn.dataset.cam || "all");
    } else if (renderer && (event.key === "+" || event.key === "=")) zoomBy(renderer, 1.3);
    else if (renderer && event.key === "-") zoomBy(renderer, 1 / 1.3);
  });
}
