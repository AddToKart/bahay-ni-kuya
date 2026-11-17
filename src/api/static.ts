// Static file serving with on-demand TypeScript transpile for public/.

import { log } from "../core/log.ts";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const transpiler = new Bun.Transpiler({ loader: "ts" });
const jsCache = new Map<string, { mtime: number; js: string }>();

export async function serveStatic(pathname: string): Promise<Response | null> {
  if (pathname.includes("..") || pathname.includes("\0")) return null;
  const rel = pathname === "/" ? "/index.html" : pathname;
  if (!/^\/[A-Za-z0-9._\-/]+$/.test(rel)) return null;

  if (rel.endsWith(".js")) {
    const tsPath = `public${rel.slice(0, -3)}.ts`;
    const tsFile = Bun.file(tsPath);
    if (await tsFile.exists()) {
      const mtime = tsFile.lastModified;
      const cached = jsCache.get(tsPath);
      if (cached && cached.mtime === mtime) {
        return new Response(cached.js, {
          headers: { "content-type": MIME[".js"], "cache-control": "no-store" },
        });
      }
      try {
        const js = transpiler.transformSync(await tsFile.text());
        jsCache.set(tsPath, { mtime, js });
        return new Response(js, {
          headers: { "content-type": MIME[".js"], "cache-control": "no-store" },
        });
      } catch (err) {
        log("static: transpile failed", { tsPath, error: String(err) });
        return new Response(`console.error(${JSON.stringify(String(err))})`, {
          headers: { "content-type": MIME[".js"] },
        });
      }
    }
  }

  const file = Bun.file(`public${rel}`);
  if (!(await file.exists())) return null;
  const ext = rel.slice(rel.lastIndexOf("."));
  return new Response(file, {
    headers: { "content-type": MIME[ext] ?? "application/octet-stream", "cache-control": "no-store" },
  });
}
