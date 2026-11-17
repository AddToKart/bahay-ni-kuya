import { describe, expect, it } from "bun:test";
import { Store } from "../src/store";
import type { ProcInfo } from "../src/scan";

describe("Milestone 1: Process scan deduplication & instance tracking", () => {
  it("deduplicates child processes and counts only top-level OpenCode instances", () => {
    const store = new Store();
    store.setInstalled({ opencode: true });

    const mockProcs: ProcInfo[] = [
      // Top-level opencode instance 1 (spawned by terminal PID 500)
      { pid: 1000, ppid: 500, name: "opencode.exe", cmd: "opencode", cpuMs: 100 },
      // Child worker of instance 1 (spawned by PID 1000)
      { pid: 1001, ppid: 1000, name: "node.exe", cmd: "node opencode worker", cpuMs: 50 },
      // Another child of instance 1
      { pid: 1002, ppid: 1000, name: "node.exe", cmd: "node opencode lsp", cpuMs: 30 },
      // Top-level opencode instance 2 (spawned by terminal PID 600)
      { pid: 2000, ppid: 600, name: "opencode.exe", cmd: "opencode", cpuMs: 200 },
      // Unrelated process
      { pid: 9999, ppid: 1, name: "explorer.exe", cmd: "explorer.exe", cpuMs: 500 },
    ];

    store.applyScan(mockProcs, 1000000);
    const snap = store.snapshot();

    const harness = snap.harnesses.find((h) => h.name === "opencode");
    expect(harness).toBeDefined();
    // 4 opencode-matching processes total, but only 2 top-level instances.
    expect(harness!.procs).toBe(2);

    const sessions = snap.sessions.filter((s) => s.harness === "opencode");
    expect(sessions.length).toBe(2);
    expect(sessions.map((s) => s.sessionId).sort()).toEqual(["scan:1000", "scan:2000"]);

    expect(sessions.find((s) => s.sessionId === "scan:1000")?.pid).toBe(1000);
    expect(sessions.find((s) => s.sessionId === "scan:2000")?.pid).toBe(2000);
  });
});
