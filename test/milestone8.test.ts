// Milestone 8 Verification: MCP Wrapper, stdio tools, delegation loop guards, and installer registration

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { createMcpServer, getBaseUrl, getToken } from "../src/mcp";
import { Dispatcher } from "../src/dispatcher";
import { Store } from "../src/store";
import { mergeOpenCodeMcp, stripOpenCodeMcp } from "../scripts/install-adapters";

describe("Milestone 8: MCP Server & Tools", () => {
  it("initializes McpServer with required Kuya tools", () => {
    const server = createMcpServer();
    expect(server).toBeDefined();

    // Verify tools exist on server instance
    const anyServer = server as any;
    expect(anyServer._registeredTools).toBeDefined();
    const toolNames = Object.keys(anyServer._registeredTools);
    expect(toolNames).toContain("kuya_list_housemates");
    expect(toolNames).toContain("kuya_assign_task");
    expect(toolNames).toContain("kuya_task_status");
    expect(toolNames).toContain("kuya_cancel_task");
  });

  it("resolves valid base URL and security token", () => {
    const url = getBaseUrl();
    expect(url).toBe("http://127.0.0.1:4777");

    const token = getToken();
    expect(typeof token).toBe("string");
    expect(token.length).toBe(64);
  });

  it("guards against self-delegation loops in kuya_assign_task tool", async () => {
    const server = createMcpServer();
    const assignTool = (server as any)._registeredTools["kuya_assign_task"];
    expect(assignTool).toBeDefined();

    // OpenCode delegating to OpenCode must reach the API; only depth limits recursion.
    const realFetch = globalThis.fetch;
    let submitted: any;
    globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
      submitted = JSON.parse(String(init.body));
      return Response.json({ id: "task_1", harness: "opencode", status: "queued" }, { status: 201 });
    }) as unknown as typeof fetch;
    try {
      const result = await assignTool.handler(
        { harness: "opencode", task: "review this code", caller_harness: "opencode" },
        {},
      );
      expect(result.isError).toBeFalsy();
      expect(submitted.callerHarness).toBe("opencode");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("guards against deep delegation loops (>2 levels) in kuya_assign_task tool", async () => {
    const oldDepth = process.env.KUYA_DELEGATION_DEPTH;
    try {
      process.env.KUYA_DELEGATION_DEPTH = "2";
      const server = createMcpServer();
      const assignTool = (server as any)._registeredTools["kuya_assign_task"];

      const result = await assignTool.handler(
        { harness: "opencode", task: "format files", caller_harness: "codex" },
        {},
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("Delegation depth limit exceeded");
    } finally {
      if (oldDepth !== undefined) process.env.KUYA_DELEGATION_DEPTH = oldDepth;
      else delete process.env.KUYA_DELEGATION_DEPTH;
    }
  });

  it("guards against delegation loops in Dispatcher.submitTask", () => {
    const store = new Store();
    const dir = mkdtempSync(join(tmpdir(), "kuya-m8-"));
    const dispatcher = new Dispatcher(store, {
      opencode: { command: "bun", args: ["--version"], env: {} },
    });

    // Depth >= 2 should throw
    expect(() => {
      dispatcher.submitTask("opencode", "do research", dir, "opencode", 2);
    }).toThrow("Delegation depth limit reached");

    // Valid delegation within bounds should succeed
    const valid = dispatcher.submitTask("opencode", "do research", dir, "opencode", 1);
    expect(valid.id).toMatch(/^task_/);
    expect(valid.callerHarness).toBe("opencode");
    expect(valid.depth).toBe(1);
  });
});

describe("Milestone 8: MCP Harness Installer & Uninstaller", () => {
  it("merges and strips OpenCode opencode.json MCP entry idempotently", () => {
    const initialJson = JSON.stringify({ theme: "system", provider: {} }, null, 2);
    const mcpPath = "d:/code_ni_kurt/pixel-office/src/mcp.ts";

    const merged = mergeOpenCodeMcp(initialJson, mcpPath);
    expect(merged.action).toBe("updated");
    const parsed = JSON.parse(merged.text);
    expect(parsed.mcp["bahay-ni-kuya"]).toEqual({
      type: "stdio",
      command: "bun",
      args: ["run", mcpPath],
    });

    // Idempotent: re-merging should result in unchanged
    const remerged = mergeOpenCodeMcp(merged.text, mcpPath);
    expect(remerged.action).toBe("unchanged");

    // Strip should remove the entry
    const stripped = stripOpenCodeMcp(merged.text);
    expect(stripped.removed).toBe(true);
    const parsedStripped = JSON.parse(stripped.text);
    expect(parsedStripped.mcp).toBeUndefined();
    expect(parsedStripped.theme).toBe("system");
  });
});
