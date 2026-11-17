// Audit log tail.
import { jsonResponse } from "../respond.ts";
import { isAuthenticated } from "../../core/security.ts";
import { auditTail } from "../../core/audit.ts";
import type { Route } from "./types.ts";

export const auditRoute: Route = (req, url) => {
  if (req.method !== "GET" || url.pathname !== "/api/audit") return null;
  if (!isAuthenticated(req)) {
    return jsonResponse({ error: "Unauthorized: invalid or missing bearer token" }, 401);
  }
  const limit = Number(url.searchParams.get("limit") ?? 100);
  return jsonResponse({ lines: auditTail(Number.isFinite(limit) ? limit : 100) });
};
