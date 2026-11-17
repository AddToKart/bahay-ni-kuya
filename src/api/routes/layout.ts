// Dev layout save: furniture layers only, loopback + bearer token enforced.
import { jsonResponse } from "../respond.ts";
import { isAuthenticated } from "../../core/security.ts";
import { saveLayout } from "../../core/layout.ts";
import { log } from "../../core/log.ts";
import type { Route } from "./types.ts";

export const layoutRoute: Route = async (req, url) => {
  if (req.method !== "POST" || url.pathname !== "/api/layout/save") return null;
  if (!isAuthenticated(req)) {
    return jsonResponse({ error: "Unauthorized: invalid or missing bearer token" }, 401);
  }
  const text = await req.text();
  if (text.length > 1_000_000) return jsonResponse({ error: "Payload too large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return jsonResponse({ error: "Bad json" }, 400);
  }
  try {
    const props =
      typeof body === "object" && body !== null ? (body as { props?: unknown }).props : undefined;
    const result = saveLayout(props);
    log(`layout saved: ${result.props} props, backup ${result.backup}`);
    return jsonResponse(result);
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
};
