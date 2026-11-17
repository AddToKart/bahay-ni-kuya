import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { HARNESSES } from "../src/types";

const ROOTS = ["src", "public", "config"];
const SKIP = new Set(["atlas", "vendor", "node_modules", "map"]);
const LEGACY = /\b(codex|hermes|omp)\b|["']pi["']/i;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      if (SKIP.has(name)) continue;
      out.push(...walk(path));
    } else if (/\.(ts|json|html|css)$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

describe("OpenCode exclusivity", () => {
  it("has a single harness literal", () => {
    expect([...HARNESSES]).toEqual(["opencode"]);
  });

  it("keeps legacy harness names out of src, public code and config", () => {
    const offenders: string[] = [];
    for (const root of ROOTS) {
      for (const file of walk(root)) {
        const text = readFileSync(file, "utf8");
        if (LEGACY.test(text)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("has no hermes webhook route and no codex hook re-merger", () => {
    const server = readFileSync(join("src", "server.ts"), "utf8");
    expect(server).not.toContain("/event/hermes");
    expect(server).not.toContain("checkCodexHooks");
    expect(server).not.toContain("mapHermesPayload");
  });

  it("ships only the opencode runner", () => {
    const runners = JSON.parse(readFileSync(join("config", "runners.json"), "utf8")) as {
      runners: Record<string, unknown>;
    };
    expect(Object.keys(runners.runners)).toEqual(["opencode"]);
  });
});
