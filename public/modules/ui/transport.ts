// WebSocket transport, reconnect backoff and snapshot application.

import type { HouseManager } from "./houses.js";
import type { Snapshot } from "../state/types.js";
import { visibleSessions } from "../state/types.js";
import { setConnected, updateEmptyOverlay, updateHeader } from "./hud.js";

export interface TransportDeps {
  houseManager: HouseManager;
  reconcile(snap: Snapshot, now: number): number;
  getActiveHouseId(): string;
  kuyaConsole: {
    updateInstalled(harnesses: { name: string; installed: boolean }[]): void;
    recordDirectory(dir?: string): void;
  };
  diary: {
    update(snap: Snapshot): void;
    openChat(sessionId: string, housemateKey?: string, title?: string): void;
  };
}

let deps: TransportDeps;
let gotSnapshot = false;
let lastSnapshot: Snapshot | null = null;
let socket: WebSocket | null = null;
let retryTimer: number | null = null;

export function initTransport(transportDeps: TransportDeps): void {
  deps = transportDeps;
}

export function hasSnapshot(): boolean {
  return gotSnapshot;
}

export function getLastSnapshot(): Snapshot | null {
  return lastSnapshot;
}

export function applySnapshot(snap: Snapshot): void {
  if (
    !snap ||
    snap.type !== "snapshot" ||
    !Array.isArray(snap.sessions) ||
    !Array.isArray(snap.harnesses)
  ) {
    return;
  }
  gotSnapshot = true;
  lastSnapshot = snap;
  if (snap.houses) {
    deps.houseManager.setHouses(snap.houses);
  }
  const sleeping = deps.reconcile(snap, performance.now());
  const visible = visibleSessions(snap.sessions, deps.getActiveHouseId());
  updateHeader(visible, sleeping);
  updateEmptyOverlay(visible.length, deps.getActiveHouseId());
  deps.kuyaConsole.updateInstalled(snap.harnesses);
  deps.diary.update(snap);
  const called = visible.find((s) => s.state === "called");
  if (called) deps.diary.openChat(called.sessionId, called.housemateKey, called.title);
  for (const s of visible) {
    if (s.directory) deps.kuyaConsole.recordDirectory(s.directory);
  }
}

export function scheduleReconnect(): void {
  if (retryTimer !== null) return;
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    connect();
  }, 2000);
}

export function connect(): void {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  try {
    socket = new WebSocket(`${proto}//${location.host}/ws`);
  } catch {
    setConnected(false);
    scheduleReconnect();
    return;
  }

  socket.onopen = () => setConnected(true);
  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(String(event.data)) as Snapshot;
      applySnapshot(data);
    } catch {
      /* ignore malformed frames */
    }
  };
  socket.onerror = () => {
    try {
      socket?.close();
    } catch {
      /* ignore */
    }
  };
  socket.onclose = () => {
    socket = null;
    setConnected(false);
    scheduleReconnect();
  };
}
