// OpenCode catalog: agents and models from the managed server.
import { jsonResponse } from "../respond.ts";
import { isAuthenticated } from "../../core/security.ts";
import type { Route } from "./types.ts";

export const opencodeRoute: Route = async (req, url, ctx) => {
  if (req.method === "GET" && url.pathname === "/api/opencode/agents") {
    if (!isAuthenticated(req)) {
      return jsonResponse({ error: "Unauthorized: invalid or missing bearer token" }, 401);
    }
    try {
      const client = await ctx.supervisor.ensure();
      return jsonResponse({ agents: await client.agents() });
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 502);
    }
  }
  if (req.method === "GET" && url.pathname === "/api/opencode/models") {
    if (!isAuthenticated(req)) {
      return jsonResponse({ error: "Unauthorized: invalid or missing bearer token" }, 401);
    }
    try {
      const client = await ctx.supervisor.ensure();
      return jsonResponse({ models: await client.models() });
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 502);
    }
  }
  return null;
};
