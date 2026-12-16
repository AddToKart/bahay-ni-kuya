// Bahay ni Kuya MCP installer (OpenCode only).
//
//   bun run scripts/install-adapters.ts              # register the MCP server
//   bun run scripts/install-adapters.ts --uninstall  # remove the MCP entry
//   bun run scripts/install-adapters.ts --dry-run    # show the plan, touch nothing
//   bun run scripts/install-adapters.ts --cleanup-legacy
//   bun run scripts/install-adapters.ts --help
//
// Every file edited is backed up first to
//   %USERPROFILE%/.bahay-ni-kuya/backups/<ISO timestamp>/

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..");
const HOME = homedir().replace(/\\/g, "/");

const at = (...parts: string[]): string => join(HOME, ...parts).replace(/\\/g, "/");
const repo = (...parts: string[]): string => resolve(REPO, ...parts).replace(/\\/g, "/");

const TARGETS = {
  openCodeConfig: at(".config", "opencode", "opencode.json"),
};

/** Legacy adapter files installed by older versions; only touched by --cleanup-legacy. */
const LEGACY_TARGETS = {
  omp: at(".omp", "agent", "extensions", "bahay-omp.ts"),
  pi: at(".pi", "agent", "extensions", "bahay-pi.ts"),
  codexDir: at(".bahay-ni-kuya", "adapters", "codex"),
  hermesFragment: at(".bahay-ni-kuya", "adapters", "hermes"),
};

export function mergeOpenCodeMcp(
  jsonText: string,
  mcpScriptPath: string,
): { text: string; action: "updated" | "unchanged" } {
  const normalizedPath = mcpScriptPath.replace(/\\/g, "/");
  let parsed: any;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { text: jsonText, action: "unchanged" };
  }
  if (typeof parsed !== "object" || parsed === null) return { text: jsonText, action: "unchanged" };

  parsed.mcp = parsed.mcp || {};
  parsed.mcp.servers = parsed.mcp.servers || {};
  const existing = parsed.mcp.servers["bahay-ni-kuya"];
  const currentEntry = { type: "local", command: ["bun", "run", normalizedPath] };

  if (!parsed.mcp["bahay-ni-kuya"] && JSON.stringify(existing) === JSON.stringify(currentEntry)) {
    return { text: jsonText, action: "unchanged" };
  }

  delete parsed.mcp["bahay-ni-kuya"]; // 1.x location
  parsed.mcp.servers["bahay-ni-kuya"] = currentEntry;
  return { text: `${JSON.stringify(parsed, null, 2)}\n`, action: "updated" };
}

export function stripOpenCodeMcp(jsonText: string): { text: string; removed: boolean } {
  let parsed: any;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { text: jsonText, removed: false };
  }
  if (typeof parsed !== "object" || parsed === null || !parsed.mcp) {
    return { text: jsonText, removed: false };
  }

  if (parsed.mcp["bahay-ni-kuya"] || parsed.mcp.servers?.["bahay-ni-kuya"]) {
    delete parsed.mcp["bahay-ni-kuya"];
    delete parsed.mcp.servers?.["bahay-ni-kuya"];
    if (parsed.mcp.servers && Object.keys(parsed.mcp.servers).length === 0) delete parsed.mcp.servers;
    if (Object.keys(parsed.mcp).length === 0) delete parsed.mcp;
    return { text: `${JSON.stringify(parsed, null, 2)}\n`, removed: true };
  }

  return { text: jsonText, removed: false };
}

interface Note {
  action: string;
  path: string;
  detail?: string;
}

let backupRoot = "";
const backups: string[] = [];

function backupFile(abs: string): string | undefined {
  if (!existsSync(abs)) return undefined;
  if (!backupRoot) {
    backupRoot = at(".bahay-ni-kuya", "backups", new Date().toISOString().replace(/[:.]/g, "-"));
    mkdirSync(backupRoot, { recursive: true });
  }
  const relative = abs.replace(/^[A-Za-z]:/, "").replace(/[\\/]+/g, "__");
  const destination = join(backupRoot, relative);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, readFileSync(abs));
  backups.push(destination);
  return destination;
}

function writeTracked(notes: Note[], abs: string, data: Uint8Array, dryRun: boolean): boolean {
  const before = existsSync(abs) ? readFileSync(abs) : undefined;
  const after = Buffer.from(data);
  if (before && before.equals(after)) {
    notes.push({ action: "unchanged", path: abs });
    return false;
  }
  if (dryRun) {
    notes.push({ action: before ? "would-update" : "would-create", path: abs });
    return true;
  }
  const backup = backupFile(abs);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, after);
  notes.push({ action: before ? "updated" : "created", path: abs, detail: backup ? `backup: ${backup}` : undefined });
  return true;
}

function removeTracked(notes: Note[], abs: string, dryRun: boolean): void {
  if (!existsSync(abs)) {
    notes.push({ action: "absent", path: abs });
    return;
  }
  if (dryRun) {
    notes.push({ action: "would-remove", path: abs });
    return;
  }
  const backup = backupFile(abs);
  rmSync(abs, { force: true, recursive: true });
  notes.push({ action: "removed", path: abs, detail: backup ? `backup: ${backup}` : undefined });
}

function installAll(notes: Note[], dryRun: boolean): void {
  if (!existsSync(dirname(TARGETS.openCodeConfig))) {
    notes.push({ action: "skipped", path: TARGETS.openCodeConfig, detail: "opencode config folder not found" });
    return;
  }
  const raw = existsSync(TARGETS.openCodeConfig) ? readFileSync(TARGETS.openCodeConfig, "utf8") : "{}";
  const result = mergeOpenCodeMcp(raw, repo("src", "mcp.ts"));
  if (result.action === "updated") {
    writeTracked(notes, TARGETS.openCodeConfig, Buffer.from(result.text, "utf8"), dryRun);
  } else {
    notes.push({ action: "unchanged", path: TARGETS.openCodeConfig, detail: "bahay-ni-kuya MCP server already configured" });
  }
}

function uninstallAll(notes: Note[], dryRun: boolean): void {
  if (!existsSync(TARGETS.openCodeConfig)) {
    notes.push({ action: "absent", path: TARGETS.openCodeConfig });
    return;
  }
  const raw = readFileSync(TARGETS.openCodeConfig, "utf8");
  const result = stripOpenCodeMcp(raw);
  if (result.removed) {
    writeTracked(notes, TARGETS.openCodeConfig, Buffer.from(result.text, "utf8"), dryRun);
  } else {
    notes.push({ action: "unchanged", path: TARGETS.openCodeConfig, detail: "no bahay-ni-kuya MCP server" });
  }
}

function cleanupLegacy(notes: Note[], dryRun: boolean): void {
  removeTracked(notes, LEGACY_TARGETS.omp, dryRun);
  removeTracked(notes, LEGACY_TARGETS.pi, dryRun);
  removeTracked(notes, LEGACY_TARGETS.codexDir, dryRun);
  removeTracked(notes, LEGACY_TARGETS.hermesFragment, dryRun);
}

function printNotes(notes: Note[]): void {
  for (const note of notes) {
    const line = `  ${note.action.padEnd(12)} ${note.path}${note.detail ? `  (${note.detail})` : ""}`;
    console.log(line);
  }
  if (backups.length > 0) {
    console.log("\nBackups:");
    for (const backup of backups) console.log(`  ${backup}`);
  }
  const touched = notes.filter((note) => !["unchanged", "absent", "skipped"].includes(note.action)).length;
  console.log(`\n${touched} path(s) changed${backupRoot ? `, backups in ${backupRoot}` : ""}.`);
}

function printHelp(): void {
  console.log(`Bahay ni Kuya MCP installer (OpenCode only)

Usage:
  bun run scripts/install-adapters.ts [options]

Options:
  --uninstall        remove the bahay-ni-kuya MCP entry
  --dry-run          print the plan without writing or backing up anything
  --cleanup-legacy   remove adapter files left by older multi-harness installs
  --help, -h         show this help

Target:
  ${TARGETS.openCodeConfig}

Backups: ${HOME}/.bahay-ni-kuya/backups/<ISO timestamp>/
`);
}

async function main(argv: string[]): Promise<void> {
  const flags = new Set(argv);
  if (flags.has("--help") || flags.has("-h")) {
    printHelp();
    return;
  }
  const dryRun = flags.has("--dry-run");
  const uninstall = flags.has("--uninstall");
  const cleanup = flags.has("--cleanup-legacy");
  const notes: Note[] = [];
  console.log(`Bahay ni Kuya MCP — ${uninstall ? "uninstall" : "install"}${dryRun ? " (dry run)" : ""}\n`);
  if (uninstall) uninstallAll(notes, dryRun);
  else installAll(notes, dryRun);
  if (cleanup) cleanupLegacy(notes, dryRun);
  printNotes(notes);
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`install-adapters failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
