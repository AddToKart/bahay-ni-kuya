// Git worktree isolation. Windows-first, synchronous, no shell.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 20) || "housemate"
  );
}

export function isDirty(root: string): boolean {
  const dirty = spawnSync("git", ["-C", root, "status", "--porcelain"], {
    encoding: "utf8",
  });
  return Boolean((dirty.stdout || "").trim());
}

export function createWorktree(
  root: string,
  key: string,
  name: string,
): {
  worktree?: string;
  branch?: string;
  warnings: string[];
} {
  const warnings: string[] = [];
  const inside = spawnSync("git", ["-C", root, "rev-parse", "--is-inside-work-tree"], {
    encoding: "utf8",
  });
  if (inside.status !== 0)
    throw new Error(
      "project root is not a git repository; refusing to run outside a worktree",
    );
  if (isDirty(root)) warnings.push("main worktree has uncommitted changes");

  const branch = `kuya/${slug(name)}-${key.slice(-4)}`;
  const worktree = join(root, ".kuya-worktrees", key);
  if (existsSync(worktree)) throw new Error(`worktree already exists: ${worktree}`);
  const add = spawnSync("git", ["-C", root, "worktree", "add", "-b", branch, worktree, "HEAD"], {
    encoding: "utf8",
  });
  if (add.status !== 0) {
    throw new Error(`git worktree add failed: ${(add.stderr || add.stdout || "").trim()}`);
  }
  return { worktree, branch, warnings };
}

export function gitDiffStat(worktree: string): string {
  const res = spawnSync("git", ["-C", worktree, "diff", "--stat"], {
    encoding: "utf8",
  });
  return (res.stdout || "").trim();
}
