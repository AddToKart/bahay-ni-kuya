// Headless task dispatcher and runner engine for Bahay ni Kuya

import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Harness } from "../../types";
import { Store } from "../../store";
import { killTree } from "../../core/procutil";
import runnersConfig from "../../../config/runners.json";

export type TaskStatus = "queued" | "running" | "done" | "failed" | "canceled";

export interface TaskRecord {
  id: string;
  harness: Harness;
  prompt: string;
  cwd: string;
  worktreeDir?: string;
  branch?: string;
  status: TaskStatus;
  exitCode: number | null;
  tail: string[];
  diffStat?: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  callerHarness?: string;
  depth?: number;
  parentTaskId?: string;
  housemateName?: string;
}

interface RunnerConfig {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export class Dispatcher {
  private tasks = new Map<string, TaskRecord>();
  private activeProcesses = new Map<string, ReturnType<typeof spawn>>();
  private store: Store;
  private taskCounter = 1;
  private runners: Record<string, RunnerConfig>;
  private baseCommits = new Map<string, string>();
  onCancel?: (taskId: string) => void;

  constructor(
    store: Store,
    runners = runnersConfig.runners as Record<string, RunnerConfig>,
  ) {
    this.store = store;
    this.runners = runners;
  }

  getTasks(): TaskRecord[] {
    return Array.from(this.tasks.values()).sort((a, b) => b.createdAt - a.createdAt);
  }

  getTask(id: string): TaskRecord | undefined {
    return this.tasks.get(id);
  }

  recordExternalTask(id: string, harness: Harness, prompt: string, cwd: string, housemateName?: string): TaskRecord {
    const record: TaskRecord = {
      id,
      harness,
      prompt,
      cwd,
      housemateName,
      status: "running",
      exitCode: null,
      tail: [],
      createdAt: Date.now(),
      startedAt: Date.now(),
    };
    this.tasks.set(id, record);
    return record;
  }

  completeExternalTask(id: string, exitCode = 0): void {
    const record = this.tasks.get(id);
    if (!record || record.status === "canceled") return;
    record.status = exitCode === 0 ? "done" : "failed";
    record.exitCode = exitCode;
    record.completedAt = Date.now();
  }

  submitTask(
    harness: Harness,
    prompt: string,
    cwd: string,
    callerHarness?: string,
    depth = 0,
    parentTaskId?: string,
  ): TaskRecord {
    // Guard against delegation loops. The house is OpenCode-only, so OpenCode delegating to
    // OpenCode is expected; depth is what bounds recursion.
    if (depth >= 2) {
      throw new Error("Delegation depth limit reached: maximum allowed delegation depth is 2 levels");
    }

    const id = `task_${Date.now()}_${this.taskCounter++}`;
    const record: TaskRecord = {
      id,
      harness,
      prompt,
      cwd,
      status: "queued",
      exitCode: null,
      tail: [],
      createdAt: Date.now(),
      callerHarness,
      depth,
      parentTaskId,
    };
    this.tasks.set(id, record);

    // Queue transition event
    this.store.ingest({
      harness,
      sessionId: id,
      type: "task_started",
      state: "working",
      title: prompt.slice(0, 80),
      directory: cwd,
    });

    // Schedule task run
    queueMicrotask(() => this.runTask(record));

    return record;
  }

  private async git(dir: string, args: string[]): Promise<{ ok: boolean; out: string; err: string }> {
    try {
      const proc = Bun.spawn(["git", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
      const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { ok: code === 0, out: out.trim(), err: err.trim() };
    } catch (error) {
      return { ok: false, out: "", err: String(error) };
    }
  }

  /** Isolate the task in a worktree. Throws rather than running in the main tree of a git repo. */
  private async setupWorktree(record: TaskRecord): Promise<void> {
    const inside = await this.git(record.cwd, ["rev-parse", "--is-inside-work-tree"]);
    if (!inside.ok) return;

    const head = await this.git(record.cwd, ["rev-parse", "HEAD"]);
    const branch = `kuya/${record.harness}-${record.id}`;
    const worktreeBase = join(record.cwd, ".kuya-worktrees");
    if (!existsSync(worktreeBase)) mkdirSync(worktreeBase, { recursive: true });
    const worktreeDir = join(worktreeBase, record.id);

    const add = await this.git(record.cwd, ["worktree", "add", "-b", branch, worktreeDir, "HEAD"]);
    if (!head.ok || !add.ok) {
      throw new Error(`could not create an isolated worktree: ${add.err || head.err}`);
    }
    record.worktreeDir = worktreeDir;
    record.branch = branch;
    this.baseCommits.set(record.id, head.out);
  }

  /**
   * Remove the worktree only when the task left nothing behind. Uncommitted files, new commits
   * or any git failure keep both the worktree and its branch.
   */
  private async cleanupWorktree(record: TaskRecord): Promise<void> {
    const dir = record.worktreeDir;
    const base = this.baseCommits.get(record.id);
    if (!dir || !base) return;

    const status = await this.git(dir, ["status", "--porcelain", "--untracked-files=all"]);
    const head = await this.git(dir, ["rev-parse", "HEAD"]);
    const unchanged = status.ok && head.ok && status.out === "" && head.out === base;

    if (!unchanged) {
      const stat = await this.git(dir, ["diff", "--stat", base]);
      const untracked = status.out.split("\n").filter((line) => line.startsWith("??"));
      record.diffStat = [stat.out, ...untracked].filter(Boolean).join("\n");
      return;
    }

    const removed = await this.git(record.cwd, ["worktree", "remove", dir]);
    if (!removed.ok) return;
    if (record.branch) await this.git(record.cwd, ["branch", "-d", record.branch]);
    record.worktreeDir = undefined;
    record.branch = undefined;
    this.baseCommits.delete(record.id);
  }

  private async runTask(record: TaskRecord): Promise<void> {
    if (record.status === "canceled") return;

    record.status = "running";
    record.startedAt = Date.now();

    try {
      const runner = this.runners[record.harness];
      if (!runner) throw new Error(`no runner configured for ${record.harness}`);

      await this.setupWorktree(record);
      // cancelTask may have run while git was working.
      if ((record.status as TaskStatus) === "canceled") {
        await this.cleanupWorktree(record);
        return;
      }
      const executionDir = record.worktreeDir || record.cwd;

      // Emit working state & tool activity
      this.store.ingest({
        harness: record.harness,
        sessionId: record.id,
        type: "tool",
        tool: runner.command,
        directory: executionDir,
      });

      // The prompt goes through stdin, never argv: Windows needs a shell to launch .cmd shims,
      // and that shell would execute metacharacters found in an argument.
      const child = spawn(runner.command, runner.args, {
        cwd: executionDir,
        env: {
          ...process.env,
          ...runner.env,
          KUYA_CALLER_HARNESS: record.harness,
          KUYA_DELEGATION_DEPTH: String((record.depth ?? 0) + 1),
          KUYA_PARENT_TASK_ID: record.id,
        },
        shell: process.platform === "win32",
      });

      this.activeProcesses.set(record.id, child);
      child.stdin?.on("error", () => {});
      child.stdin?.end(record.prompt);

      const pushLine = (line: string) => {
        const trimmed = line.trim();
        if (trimmed) {
          record.tail.push(trimmed);
          if (record.tail.length > 100) record.tail.shift();
        }
      };

      child.stdout?.on("data", (data) => {
        const text = String(data);
        for (const line of text.split("\n")) pushLine(line);
      });

      child.stderr?.on("data", (data) => {
        const text = String(data);
        for (const line of text.split("\n")) pushLine(`[stderr] ${line}`);
      });

      let spawnFailed = false;

      child.on("close", async (code) => {
        if (spawnFailed) return;
        this.activeProcesses.delete(record.id);
        record.exitCode = code;
        record.completedAt = Date.now();

        await this.cleanupWorktree(record);

        if (record.status !== "canceled") {
          record.status = code === 0 ? "done" : "failed";
        }

        if (record.status === "done") {
          this.store.ingest({
            harness: record.harness,
            sessionId: record.id,
            type: "task_completed",
            state: "idle",
            directory: record.cwd,
          });
        } else if (record.status === "failed") {
          this.store.ingest({
            harness: record.harness,
            sessionId: record.id,
            type: "error",
            error: `Exit code ${code}`,
            directory: record.cwd,
          });
        }
      });

      child.on("error", async (err) => {
        spawnFailed = true;
        this.activeProcesses.delete(record.id);
        record.exitCode = 1;
        record.status = "failed";
        record.completedAt = Date.now();
        pushLine(`[error] ${err.message}`);
        await this.cleanupWorktree(record);

        this.store.ingest({
          harness: record.harness,
          sessionId: record.id,
          type: "error",
          error: err.message,
          directory: record.cwd,
        });
      });
    } catch (err: any) {
      record.status = "failed";
      record.exitCode = 1;
      record.completedAt = Date.now();
      record.tail.push(`[dispatch error] ${err.message}`);
      await this.cleanupWorktree(record);

      this.store.ingest({
        harness: record.harness,
        sessionId: record.id,
        type: "error",
        error: String(err),
        directory: record.cwd,
      });
    }
  }

  cancelTask(id: string): boolean {
    const task = this.tasks.get(id);
    if (!task) return false;
    if (task.status === "done" || task.status === "failed") return false;

    task.status = "canceled";
    task.completedAt = Date.now();

    // Kill the whole tree (the direct child is only the shell). The close handler then
    // decides whether the worktree can be removed.
    const proc = this.activeProcesses.get(id);
    if (proc) {
      if (!(process.platform === "win32" && proc.pid && killTree(proc.pid))) {
        try {
          proc.kill();
        } catch {
          /* ignore */
        }
      }
      this.activeProcesses.delete(id);
    }

    this.onCancel?.(id);

    this.store.ingest({
      harness: task.harness,
      sessionId: task.id,
      type: "task_completed",
      state: "idle",
      directory: task.cwd,
    });

    return true;
  }
}
