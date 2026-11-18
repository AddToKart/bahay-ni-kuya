// Task dispatch form, cwd/housemate pickers and the task + Hamon list rendering.

import type { ConsoleLinks } from "./api.js";

export interface TaskItem {
  id: string;
  harness: string;
  prompt: string;
  cwd: string;
  status: "queued" | "running" | "done" | "failed" | "canceled";
  exitCode: number | null;
  tail: string[];
  diffStat?: string;
  createdAt: number;
  housemateName?: string;
}

interface CollabMemberView {
  key: string;
  name: string;
  agent?: string;
  role?: string;
  state?: string;
  lastError?: string;
}

interface CollabTaskSummary {
  id: string;
  status: string;
  goal: string;
  currentStep: number;
  attempt: number;
  maxAttempts: number;
  members: CollabMemberView[];
}

export class TaskPanel {
  private links: ConsoleLinks | null = null;
  private promptEl: HTMLTextAreaElement | null = null;
  private harnessSelect: HTMLSelectElement | null = null;
  private cwdSelect: HTMLSelectElement | null = null;
  private submitBtn: HTMLButtonElement | null = null;
  private tasksListEl: HTMLElement | null = null;
  private isRefreshingTasks = false;

  init(links: ConsoleLinks): void {
    this.links = links;
    this.promptEl = document.getElementById("task-prompt") as HTMLTextAreaElement | null;
    this.harnessSelect = document.getElementById("task-harness") as HTMLSelectElement | null;
    this.cwdSelect = document.getElementById("task-cwd") as HTMLSelectElement | null;
    this.submitBtn = document.getElementById("btn-submit-task") as HTMLButtonElement | null;
    this.tasksListEl = document.getElementById("tasks-list");

    if (this.submitBtn) {
      this.submitBtn.addEventListener("click", () => this.submitTask());
    }
  }

  harness(): HTMLSelectElement | null {
    return this.harnessSelect;
  }

  updateCwdOptions(): void {
    if (!this.cwdSelect || !this.links) return;
    const current = this.cwdSelect.value;
    this.cwdSelect.innerHTML = `<option value="">Select Project Folder...</option>`;
    for (const dir of this.links.dirs()) {
      const opt = document.createElement("option");
      opt.value = dir;
      opt.textContent = dir;
      if (dir === current) opt.selected = true;
      this.cwdSelect.appendChild(opt);
    }
  }

  private async submitTask(): Promise<void> {
    if (!this.links) return;
    if (!this.promptEl || !this.harnessSelect || !this.cwdSelect) return;
    const prompt = this.promptEl.value.trim();
    const housemateKey = this.harnessSelect.value;
    const cwd = this.cwdSelect.value || this.links.roots()[0] || "";

    if (!prompt) {
      alert("Please enter a task prompt for the housemate.");
      return;
    }
    if (!housemateKey) {
      alert("Please select a housemate to assign this task to. (Summon a housemate first if none exists)");
      return;
    }
    if (!this.links.api.token) {
      alert("Authentication token not available. Please ensure server is running.");
      return;
    }

    try {
      const res = await this.links.api.api(`/api/housemates/${encodeURIComponent(housemateKey)}/task`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ prompt, cwd }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Failed to dispatch task" }));
        alert(`Dispatch failed: ${err.error || res.statusText}`);
        return;
      }

      this.promptEl.value = "";
      (window as any).selectCamera?.("office");
      await this.refresh();
      await this.links.refreshHousemates();
    } catch (err) {
      alert(`Dispatch error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async cancelCollabTask(id: string): Promise<void> {
    if (!this.links?.api.token) return;
    try {
      await fetch(`/api/collab/tasks/${id}/cancel`, {
        method: "POST",
        headers: { authorization: `Bearer ${this.links.api.token}` },
      });
      await this.refresh();
    } catch {}
  }

  async cancelTask(id: string): Promise<void> {
    if (!this.links?.api.token) return;
    try {
      await fetch(`/api/tasks/${id}/cancel`, {
        method: "POST",
        headers: { authorization: `Bearer ${this.links.api.token}` },
      });
      await this.refresh();
    } catch {
      /* ignore */
    }
  }

  async refresh(): Promise<void> {
    if (!this.links || !this.tasksListEl || !this.links.api.token || this.isRefreshingTasks || document.hidden) return;
    this.isRefreshingTasks = true;
    const token = this.links.api.token;
    try {
      const res = await fetch("/api/tasks", {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(3000),
      });
      const tasks: TaskItem[] = res.ok ? await res.json() : [];

      let collabTasks: CollabTaskSummary[] = [];
      try {
        const cRes = await fetch("/api/collab/tasks", {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(3000),
        });
        if (cRes.ok) collabTasks = await cRes.json();
      } catch {}

      if (tasks.length === 0 && collabTasks.length === 0) {
        this.tasksListEl.innerHTML = `<p class="empty-tasks">No tasks dispatched yet.</p>`;
        return;
      }

      this.tasksListEl.innerHTML = "";

      // 1. Render active or recent Collab tasks first
      for (const ct of collabTasks.slice(0, 3)) {
        this.renderCollabTask(ct);
      }

      // 2. Render individual tasks
      for (const t of tasks.slice(0, 10)) {
        const item = document.createElement("div");
        item.className = "task-item";

        const info = document.createElement("div");
        info.className = "task-info";

        const badge = document.createElement("span");
        badge.className = `task-status ${t.status}`;
        badge.textContent = t.status;

        const harnessSpan = document.createElement("span");
        harnessSpan.className = "task-harness";
        harnessSpan.textContent = t.housemateName ? `🦫 ${t.housemateName}` : t.harness;

        const promptSpan = document.createElement("span");
        promptSpan.className = "task-prompt";
        promptSpan.textContent = t.prompt;
        promptSpan.title = t.prompt;

        info.append(badge, harnessSpan, promptSpan);

        item.appendChild(info);

        if (t.status === "running" || t.status === "queued") {
          const cancelBtn = document.createElement("button");
          cancelBtn.className = "task-cancel-btn";
          cancelBtn.textContent = "Cancel";
          cancelBtn.addEventListener("click", () => this.cancelTask(t.id));
          item.appendChild(cancelBtn);
        } else if (t.diffStat) {
          const diffSpan = document.createElement("span");
          diffSpan.style.fontSize = "9px";
          diffSpan.style.color = "#86efac";
          diffSpan.textContent = t.diffStat.split("\n")[0] || "";
          item.appendChild(diffSpan);
        }

        this.tasksListEl.appendChild(item);
      }
    } catch {
      /* ignore */
    } finally {
      this.isRefreshingTasks = false;
    }
  }

  private renderCollabTask(ct: CollabTaskSummary): void {
    if (!this.links || !this.tasksListEl) return;
    const links = this.links;

    const item = document.createElement("div");
    item.className = "task-item";
    item.style.borderLeft = "3px solid #8b5cf6";
    item.style.background = "rgba(139, 92, 246, 0.08)";
    item.style.cursor = "pointer";
    item.title = "Click to inspect live conversation and progress";
    item.addEventListener("click", () => links.openHamon(ct.id));

    const hasError = ct.status === "blocked" || (ct.members || []).some((m) => m.state === "error" || m.lastError);

    const info = document.createElement("div");
    info.className = "task-info";

    const badge = document.createElement("span");
    badge.className = `task-status ${ct.status}`;
    badge.style.background = hasError ? "#dc2626" : "#7c3aed";
    badge.style.color = "#ffffff";
    badge.textContent = `👥 HAMON: ${hasError && ct.status === "running" ? "ERROR" : ct.status.toUpperCase()}`;

    const teamSpan = document.createElement("span");
    teamSpan.className = "task-harness";
    teamSpan.textContent = `Team: ${ct.members.map((m) => `${m.name} [${m.agent || m.role || "agent"}]`).join(", ")}`;

    const promptSpan = document.createElement("span");
    promptSpan.className = "task-prompt";
    promptSpan.textContent = `[Step: ${ct.currentStep} | Try ${ct.attempt}/${ct.maxAttempts}] ${ct.goal}`;
    promptSpan.title = ct.goal;

    info.append(badge, teamSpan, promptSpan);
    item.appendChild(info);

    const actions = document.createElement("div");
    actions.style.display = "flex";
    actions.style.gap = "6px";
    actions.style.alignItems = "center";

    const inspectBtn = document.createElement("button");
    inspectBtn.className = "task-cancel-btn";
    inspectBtn.style.borderColor = "#8b5cf6";
    inspectBtn.style.color = "#c4b5fd";
    inspectBtn.style.background = "rgba(139, 92, 246, 0.15)";
    inspectBtn.textContent = "🔍 View";
    inspectBtn.title = "View live discussion and conversation";
    inspectBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      links.openHamon(ct.id);
    });
    actions.appendChild(inspectBtn);

    if (ct.status === "blocked" || hasError) {
      const retryBtn = document.createElement("button");
      retryBtn.className = "task-cancel-btn";
      retryBtn.style.borderColor = "#8b5cf6";
      retryBtn.style.color = "#a78bfa";
      retryBtn.style.background = "rgba(139, 92, 246, 0.2)";
      retryBtn.textContent = "🔄 Retry";
      retryBtn.title = "Retry Hamon (+1 Round)";
      retryBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void links.retryHamon(ct.id);
      });
      actions.appendChild(retryBtn);

      const approveBtn = document.createElement("button");
      approveBtn.className = "task-cancel-btn";
      approveBtn.style.borderColor = "#10b981";
      approveBtn.style.color = "#34d399";
      approveBtn.style.background = "rgba(16, 185, 129, 0.2)";
      approveBtn.textContent = "✅ Approve";
      approveBtn.title = "Approve and conclude Hamon";
      approveBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void links.approveHamon(ct.id);
      });
      actions.appendChild(approveBtn);
    } else if (ct.status === "running") {
      const approveBtn = document.createElement("button");
      approveBtn.className = "task-cancel-btn";
      approveBtn.style.borderColor = "#10b981";
      approveBtn.style.color = "#34d399";
      approveBtn.style.background = "rgba(16, 185, 129, 0.15)";
      approveBtn.textContent = "✅ Mark Done";
      approveBtn.title = "Mark task done and release members";
      approveBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void links.approveHamon(ct.id);
      });
      actions.appendChild(approveBtn);

      const cancelBtn = document.createElement("button");
      cancelBtn.className = "task-cancel-btn";
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void links.cancelHamon(ct.id);
      });
      actions.appendChild(cancelBtn);
    }

    item.appendChild(actions);
    this.tasksListEl.appendChild(item);
  }
}
