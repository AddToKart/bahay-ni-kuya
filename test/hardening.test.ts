// Regression tests: prompt transport, worktree retention, origin checks and auto-approve.
import { describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { Dispatcher, type TaskRecord } from "../src/dispatcher";
import { Store } from "../src/store";
import { Housemates } from "../src/housemates";
import { isSameOriginRequest } from "../src/security";
import { escapeHtml } from "../public/modules/ui/escape";

const git = (cwd: string, ...args: string[]) => spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });

/** Throwaway repo whose committed `agent.js` stands in for the OpenCode CLI. */
function makeRepo(agent: string): string {
  const dir = mkdtempSync(join(tmpdir(), "kuya-repo-"));
  writeFileSync(join(dir, "agent.js"), agent);
  writeFileSync(join(dir, ".gitignore"), ".kuya-worktrees/\n");
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  return dir;
}

async function run(dir: string, prompt: string): Promise<TaskRecord> {
  const dispatcher = new Dispatcher(new Store(), {
    opencode: { command: "bun", args: ["run", "agent.js"], env: {} },
  });
  const task = dispatcher.submitTask("opencode", prompt, dir);
  const deadline = Date.now() + 15_000;
  while ((task.status === "queued" || task.status === "running") && Date.now() < deadline) {
    await Bun.sleep(50);
  }
  return task;
}

describe("headless dispatch", () => {
  it("passes shell metacharacters through stdin untouched and keeps changed work", async () => {
    const dir = makeRepo(`require("fs").writeFileSync("out.txt", require("fs").readFileSync(0, "utf8"));`);
    const prompt = `fix "this" & echo INJECTED > pwned.txt | %PATH%\nsecond line`;
    const task = await run(dir, prompt);

    expect(task.status).toBe("done");
    expect(task.worktreeDir).toBeDefined();
    expect(readFileSync(join(task.worktreeDir!, "out.txt"), "utf8")).toBe(prompt);
    expect(existsSync(join(task.worktreeDir!, "pwned.txt"))).toBe(false);
    expect(task.diffStat).toContain("out.txt");
  }, 20_000);

  it("keeps a branch that the agent committed to", async () => {
    const dir = makeRepo(`
      const { writeFileSync } = require("fs");
      const git = (...a) => require("child_process").spawnSync("git", a);
      writeFileSync("new.txt", "x");
      git("add", "-A");
      git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "work");
    `);
    const task = await run(dir, "commit something");

    expect(task.branch).toBeDefined();
    expect(git(dir, "rev-parse", "--verify", task.branch!).status).toBe(0);
    expect(task.diffStat).toContain("new.txt");
  }, 20_000);

  it("removes the worktree and branch when nothing changed", async () => {
    const dir = makeRepo(`process.exit(0);`);
    const task = await run(dir, "look around");

    expect(task.status).toBe("done");
    expect(task.worktreeDir).toBeUndefined();
    expect(git(dir, "branch", "--list", "kuya/*").stdout.trim()).toBe("");
  }, 20_000);
});

describe("access rules", () => {
  const request = (headers: Record<string, string>) =>
    new Request("http://localhost:4777/api/auth/token", { headers: { host: "localhost:4777", ...headers } });

  it("only hands the token to same-origin callers", () => {
    expect(isSameOriginRequest(request({ "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(isSameOriginRequest(request({}))).toBe(true);
    expect(isSameOriginRequest(request({ "sec-fetch-site": "same-site" }))).toBe(false);
    expect(isSameOriginRequest(request({ origin: "http://localhost:3000" }))).toBe(false);
  });

  it("does not auto-approve unless asked, and rejects a task cwd outside the allowlist", async () => {
    const client = {
      createSession: async () => ({ id: "ses_hardening", cost: 0 }),
      streamEvents: () => {},
      abort: async () => true,
      promptAsync: async () => {},
    };
    const housemates = new Housemates(new Store(), {
      ensure: async () => client,
      stop: async () => {},
      client,
    } as any);
    const { housemate } = await housemates.summon({
      name: "Careful",
      agent: "build",
      model: { providerID: "openai", modelID: "gpt-4" },
      projectRoot: process.cwd(),
      useWorktree: false,
    });

    expect(housemate.autoApprove).toBe(false);
    expect(housemate.permissions).toEqual({ bash: "ask", edit: "ask" });
    await expect(housemates.assignTask(housemate.key, "go", tmpdir())).rejects.toThrow("allowlisted");
    await housemates.stop();
  });

  it("escapes markup in names", () => {
    expect(escapeHtml(`<img src=x onerror="a">`)).toBe("&lt;img src=x onerror=&quot;a&quot;&gt;");
  });
});
