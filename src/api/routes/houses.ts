// House tabs: list, create, close.
import { jsonResponse } from "../respond.ts";
import { isAuthenticated, validateCwd } from "../../core/security.ts";
import type { Route } from "./types.ts";

export const housesRoute: Route = async (req, url, ctx) => {
  if (url.pathname !== "/api/houses" && !url.pathname.startsWith("/api/houses/")) return null;

  if (req.method === "GET" && url.pathname === "/api/houses") {
    return jsonResponse({ houses: ctx.houses.list() });
  }
  if (!isAuthenticated(req)) {
    return jsonResponse({ error: "Unauthorized: invalid or missing bearer token" }, 401);
  }
  if (req.method === "POST" && url.pathname === "/api/houses") {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Bad json" }, 400);
    }
    const root = typeof body.root === "string" ? body.root.trim() : "";
    if (!root) return jsonResponse({ error: "root is required" }, 400);
    const cwdCheck = validateCwd(root);
    if (!cwdCheck.ok) return jsonResponse({ error: cwdCheck.error }, 400);
    try {
      const house = ctx.houses.create(cwdCheck.path!);
      const payload = JSON.stringify({
        type: "house_opened",
        houseId: house.id,
        label: house.label,
      });
      ctx.sendRaw(payload);
      ctx.scheduleBroadcast();
      return jsonResponse({ house }, 201);
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  }
  const houseDeleteMatch = url.pathname.match(/^\/api\/houses\/([^/]+)$/);
  if (req.method === "DELETE" && houseDeleteMatch) {
    const houseId = decodeURIComponent(houseDeleteMatch[1]);
    const house = ctx.houses.get(houseId);
    if (!house) return jsonResponse({ error: "house not found" }, 404);
    const closed = ctx.houses.close(houseId);
    if (!closed) return jsonResponse({ error: "house not found" }, 404);
    const payload = JSON.stringify({
      type: "house_closed",
      houseId,
      label: house.label,
    });
    ctx.sendRaw(payload);
    ctx.scheduleBroadcast();
    return jsonResponse({ ok: true });
  }
  return jsonResponse({ error: "not found" }, 404);
};
