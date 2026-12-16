// Bahay ni Kuya server entry: wiring, WebSocket hub, timers and the route table.
import { Store } from "./store.ts";
import { checkInstalled, scanProcesses, startScanner } from "./scan.ts";
import { log } from "./log.ts";
import { INSTALLED_REFRESH_MS, SCAN_MS } from "./types.ts";
import {
  isAllowedHostAndOrigin,
  isSameOriginRequest,
  isAuthenticated,
  getOrCreateToken,
  getAllowlistedRoots,
} from "./security.ts";
import { Dispatcher } from "./dispatcher.ts";
import { Housemates } from "./housemates.ts";
import { Houses } from "./houses.ts";
import { OpenCodeSupervisor } from "./opencode-supervisor.ts";
import { CollabManager } from "./collab.ts";
import { RateLimiter } from "./ratelimit.ts";
import { WsHub } from "./modules/broadcast/hub.ts";
import { jsonResponse } from "./api/respond.ts";
import { serveStatic } from "./api/static.ts";
import type { ApiContext, Route } from "./api/routes/types.ts";
import { ingestRoute } from "./api/routes/ingest.ts";
import { housesRoute } from "./api/routes/houses.ts";
import { housematesRoute } from "./api/routes/housemates.ts";
import { opencodeRoute } from "./api/routes/opencode.ts";
import { auditRoute } from "./api/routes/audit.ts";
import { layoutRoute } from "./api/routes/layout.ts";
import { confessionRoute } from "./api/routes/confession.ts";
import { simulateRoute } from "./api/routes/simulate.ts";
import { tasksRoute } from "./api/routes/tasks.ts";
import { collabRoute } from "./api/routes/collab.ts";

const PORT = Number(process.env.BAHAY_NI_KUYA_PORT ?? 4777);
const HOST = process.env.BAHAY_NI_KUYA_HOST ?? "127.0.0.1";
if (HOST !== "127.0.0.1" && HOST !== "localhost") {
  log(`refusing to bind ${HOST}: BAHAY_NI_KUYA_HOST must be 127.0.0.1 or localhost`);
  process.exit(1);
}

const store = new Store();
const dispatcher = new Dispatcher(store);
const supervisor = new OpenCodeSupervisor();
const housemates = new Housemates(store, supervisor);
const collab = new CollabManager(store, housemates, supervisor);
const houses = new Houses();
const limiter = new RateLimiter();

function fullSnapshot(): object {
  const snap = store.snapshot(Date.now());
  return {
    ...snap,
    houses: houses.list(),
    collabTasks: collab.getTasks(),
    activeCollab: collab.getActiveTask(),
  };
}

const hub = new WsHub(fullSnapshot);

function broadcast(force = false): void {
  hub.broadcast(force);
}

function scheduleBroadcast(): void {
  hub.schedule();
}

const ctx: ApiContext = {
  store,
  dispatcher,
  supervisor,
  housemates,
  collab,
  houses,
  limiter,
  scheduleBroadcast,
  sendRaw: (payload) => hub.sendRaw(payload),
  snapshot: fullSnapshot,
};

const apiRoutes: Route[] = [
  housesRoute,
  housematesRoute,
  opencodeRoute,
  auditRoute,
  layoutRoute,
  confessionRoute,
  simulateRoute,
  tasksRoute,
  collabRoute,
];

collab.onAnnounce = () => scheduleBroadcast();
housemates.isSessionInCollab = (sid) => collab.isSessionInCollab(sid);
housemates.getCollabState = (sid) => collab.getMemberCollabState(sid);
housemates.onSessionIdle = async (sid) => {
  const handled = await collab.handleSessionIdle(sid, "");
  if (handled) scheduleBroadcast();
  return handled;
};
housemates.onTaskCompleted = (taskId, exitCode) => {
  dispatcher.completeExternalTask(taskId, exitCode);
  scheduleBroadcast();
};
dispatcher.onCancel = (taskId) => {
  const sid = housemates.getSessionIdForTask(taskId);
  if (sid) void housemates.abortSession(sid);
};

function reportPortOwner(): void {
  try {
    const proc = Bun.spawnSync([
      "powershell.exe",
      "-NoProfile",
      "-Command",
      `(Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess)`,
    ]);
    const pid = new TextDecoder().decode(proc.stdout).trim();
    if (pid) log(`port ${PORT} is owned by PID ${pid}. Run 'bun run clean-port' or terminate PID ${pid} to free it.`);
  } catch {
    /* best effort */
  }
}

let scanning = false;

async function scanTick(): Promise<void> {
  if (scanning) return;
  scanning = true;
  try {
    const procs = await scanProcesses();
    if (procs) {
      store.applyScan(procs, Date.now());
      scheduleBroadcast();
    }
  } catch (err) {
    log("scan tick failed", String(err));
  } finally {
    scanning = false;
  }
}

async function installedTick(): Promise<void> {
  try {
    store.setInstalled(await checkInstalled());
    scheduleBroadcast();
  } catch (err) {
    log("installed check failed", String(err));
  }
}

startScanner();
store.setInstalled(await checkInstalled());
await scanTick();

let server: ReturnType<typeof Bun.serve>;
try {
  server = Bun.serve({
    port: PORT,
    hostname: HOST,
    maxRequestBodySize: 64 * 1024,
    async fetch(req, srv) {
      const url = new URL(req.url);

      if (!isAllowedHostAndOrigin(req)) {
        return jsonResponse({ error: "Forbidden: invalid Host or Origin header" }, 403);
      }

      if (url.pathname === "/ws") {
        if (srv.upgrade(req, { data: {} })) return;
        return new Response("websocket upgrade failed", { status: 400 });
      }

      const observed = await ingestRoute(req, url, ctx);
      if (observed) return observed;

      if (url.pathname.startsWith("/api/")) {
        if (req.method === "GET" && url.pathname === "/api/auth/token") {
          if (!isSameOriginRequest(req)) {
            return jsonResponse({ error: "Forbidden: same-origin requests only" }, 403);
          }
          return jsonResponse({ token: getOrCreateToken() });
        }
        if (req.method === "GET" && url.pathname === "/api/roots") {
          return jsonResponse({ roots: getAllowlistedRoots() });
        }
        if (req.method !== "GET") {
          const gate = limiter.take(`${req.method} ${url.pathname}`);
          if (!gate.ok) {
            return new Response(JSON.stringify({ error: "rate limited" }), {
              status: 429,
              headers: {
                "content-type": "application/json",
                "retry-after": String(Math.max(1, Math.ceil(gate.retryAfterMs / 1000))),
              },
            });
          }
        }
        for (const route of apiRoutes) {
          const handled = await route(req, url, ctx);
          if (handled) return handled;
        }
      }

      if (req.method === "GET" || req.method === "HEAD") {
        const staticResponse = await serveStatic(url.pathname);
        if (staticResponse) {
          if (req.method === "HEAD") {
            return new Response(null, {
              headers: staticResponse.headers,
              status: staticResponse.status,
            });
          }
          return staticResponse;
        }
      }
      return new Response("not found", { status: 404 });
    },
    websocket: {
      open(ws) {
        hub.add(ws);
        try {
          ws.send(JSON.stringify(store.snapshot(Date.now())));
        } catch {
          hub.remove(ws);
        }
      },
      message() {},
      close(ws) {
        hub.remove(ws);
      },
    },
  });
} catch (err) {
  log(`could not bind ${HOST}:${PORT}`, String(err));
  reportPortOwner();
  log(`set BAHAY_NI_KUYA_PORT to a free port, or stop the process above`);
  process.exit(1);
}

setInterval(() => {
  store.sweep(Date.now());
  broadcast(false);
}, 500);
setInterval(() => void scanTick(), SCAN_MS);
setInterval(() => void installedTick(), INSTALLED_REFRESH_MS);
setInterval(() => broadcast(true), 10_000);

const shutdown = async () => {
  log("shutting down");
  try {
    await housemates.stop();
  } catch {}
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
process.on("SIGBREAK", () => void shutdown());

const installed = store
  .snapshot()
  .harnesses.filter((h) => h.installed)
  .map((h) => h.name)
  .join(", ");
log(`Bahay ni Kuya listening on http://localhost:${PORT} (${server.port})`);
log(`installed harnesses: ${installed || "none"}`);
