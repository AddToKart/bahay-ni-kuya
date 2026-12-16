// Kuya Console composition root: task dispatch, summon, Hamon and agent inspector panels.

export { HouseManager, promptKuyaCall } from "./modules/ui/houses.js";
export type { HouseRecord } from "./modules/ui/houses.js";
import { HouseManager, promptKuyaCall } from "./modules/ui/houses.js";
import { ConsoleApi, type ConsoleLinks } from "./modules/ui/api.js";
import { SummonPanel } from "./modules/ui/summon.js";
import { TaskPanel } from "./modules/ui/tasks.js";
import { CollabPanel } from "./modules/ui/collab.js";
import { HamonPanel } from "./modules/ui/hamon.js";
import { InspectorPanel } from "./modules/ui/inspector.js";

export class KuyaConsole {
  private api = new ConsoleApi();
  private houseManager: HouseManager | null = null;
  private roots: string[] = [];
  private knownDirs = new Set<string>();
  private installedHarnesses = new Set<string>();
  private isRefreshingHousemates = false;

  private summon = new SummonPanel();
  private tasks = new TaskPanel();
  private collab = new CollabPanel();
  private hamon = new HamonPanel();
  private inspector = new InspectorPanel();
  private links: ConsoleLinks;

  constructor() {
    this.links = {
      api: this.api,
      dirs: () => Array.from(new Set([...this.roots, ...this.knownDirs])).sort(),
      roots: () => this.roots,
      houseManager: () => this.houseManager,
      refreshHousemates: () => this.refreshHousemates(),
      refreshTasks: () => this.tasks.refresh(),
      callHousemateByKey: (key) => this.callHousemateByKey(key),
      openInspector: (key) => this.inspector.open(key),
      openHamon: (taskId) => this.hamon.open(taskId),
      approveHamon: (taskId) => this.hamon.approve(taskId),
      retryHamon: (taskId, feedback) => this.hamon.retry(taskId, feedback),
      cancelHamon: (taskId) => this.tasks.cancelCollabTask(taskId),
      models: () => this.summon.models(),
      agentNames: () => this.summon.agents().map((a) => a.name),
      loadModels: () => this.summon.loadOpenCodeOptions(),
    };
  }

  setHouseManager(hm: HouseManager): void {
    this.houseManager = hm;
  }

  async init(): Promise<void> {
    this.api.attachAuthStatus(document.getElementById("auth-status"));

    this.collab.init(this.links);
    this.hamon.init(this.links);
    this.inspector.init(this.links);
    this.tasks.init(this.links);
    this.summon.init(this.links);

    await this.api.fetchToken();
    await this.fetchRoots();

    void this.summon.loadOpenCodeOptions();
    void this.refreshHousemates();
    setInterval(() => void this.refreshHousemates(), 5000);
    this.tasks.refresh();
    setInterval(() => this.tasks.refresh(), 2500);
  }

  openSummon(): void {
    this.summon.open();
  }

  openHamonDetails(taskId: string): void {
    this.hamon.open(taskId);
  }

  closeHamonDetails(): void {
    this.hamon.close();
  }

  openAgentInspector(housemateKey: string): void {
    this.inspector.open(housemateKey);
  }

  closeAgentInspector(): void {
    this.inspector.close();
  }

  switchInspectorTab(tab: "thought" | "files" | "feed"): void {
    this.inspector.switchTab(tab);
  }

  async approveCollabTask(taskId: string): Promise<void> {
    await this.hamon.approve(taskId);
  }

  async retryCollabTask(taskId: string, feedback?: string): Promise<void> {
    await this.hamon.retry(taskId, feedback);
  }

  async sendHamonFollowup(taskId: string): Promise<void> {
    await this.hamon.followup(taskId);
  }

  async cancelCollabTask(id: string): Promise<void> {
    await this.tasks.cancelCollabTask(id);
  }

  async cancelTask(id: string): Promise<void> {
    await this.tasks.cancelTask(id);
  }

  async refreshTasks(): Promise<void> {
    await this.tasks.refresh();
  }

  updateInstalled(harnesses: { name: string; installed: boolean }[]): void {
    for (const h of harnesses) {
      if (h.name === "opencode" && h.installed) {
        this.installedHarnesses.add("opencode");
      }
    }
  }

  recordDirectory(dir?: string): void {
    if (dir && !this.knownDirs.has(dir)) {
      this.knownDirs.add(dir);
      this.tasks.updateCwdOptions();
    }
  }

  private async refreshHousemates(): Promise<void> {
    const housemateSelect = document.getElementById("housemate-key") as HTMLSelectElement | null;
    const harnessSelect = document.getElementById("task-harness") as HTMLSelectElement | null;
    if (!housemateSelect || this.isRefreshingHousemates || document.hidden) return;
    this.isRefreshingHousemates = true;
    try {
      const res = await this.api.api("/state", { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return;
      const state = (await res.json()) as {
        sessions?: { sessionId: string; harness: string; state: string; housemateKey?: string; title?: string; name?: string }[];
      };
      const current = housemateSelect.value;
      const rows = (state.sessions ?? []).filter((s) => s.harness === "opencode" && s.housemateKey);
      housemateSelect.innerHTML = `<option value="">Select housemate...</option>`;
      for (const row of rows) {
        const opt = document.createElement("option");
        opt.value = row.housemateKey!;
        opt.textContent = `${row.name?.trim() || row.title?.trim() || row.housemateKey} (${row.state})`;
        if (row.housemateKey === current) opt.selected = true;
        housemateSelect.appendChild(opt);
      }
      if (harnessSelect) {
        const taskCurrent = harnessSelect.value;
        harnessSelect.innerHTML = `<option value="">Select Housemate to assign...</option>`;
        for (const row of rows) {
          const opt = document.createElement("option");
          opt.value = row.housemateKey!;
          opt.textContent = `${row.name?.trim() || row.title?.trim() || row.housemateKey} (${row.state})`;
          if (row.housemateKey === taskCurrent) opt.selected = true;
          harnessSelect.appendChild(opt);
        }
      }
      if (!this.summon.hasAgentOptions()) void this.summon.loadOpenCodeOptions();
    } catch {
      /* state unavailable */
    } finally {
      this.isRefreshingHousemates = false;
    }
  }

  private async callHousemateByKey(key: string): Promise<void> {
    const name = document.querySelector<HTMLOptionElement>(`#housemate-key option[value="${CSS.escape(key)}"]`)?.textContent?.replace(/ \([^)]*\)$/, "");
    const message = await promptKuyaCall(key, name);
    if (!message?.trim()) return;
    try {
      const res = await this.api.api(`/api/housemates/${encodeURIComponent(key)}/call`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: message.trim(), when: "interrupt" }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) return alert(`Call failed: ${data.error ?? res.statusText}`);
      (window as any).selectCamera?.("confession");
      await this.refreshHousemates();
    } catch (error) {
      alert(`Call error: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async fetchRoots(): Promise<void> {
    try {
      const res = await fetch("/api/roots");
      if (res.ok) {
        const data = await res.json();
        this.roots = data.roots || [];
        this.tasks.updateCwdOptions();
      }
    } catch {
      /* ignore */
    }
  }
}
