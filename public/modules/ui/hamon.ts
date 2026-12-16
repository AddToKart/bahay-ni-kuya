// Hamon live details modal: polling, subtitle/roster/log rendering and approve/retry/followup actions.

import { escapeHtml } from "./escape.js";
import type { ConsoleLinks } from "./api.js";

interface HamonMember {
  key: string;
  name: string;
  agent: string;
  state: string;
  lastError?: string;
  isVerifier?: boolean;
}

interface HamonSubtask {
  memberKey: string;
  memberName: string;
  agent: string;
  title: string;
  completed?: boolean;
}

interface HamonLogEntry {
  ts: number;
  agent: string;
  name: string;
  text: string;
}

export interface HamonTask {
  id: string;
  status: string;
  goal: string;
  currentStep: number;
  attempt: number;
  maxAttempts: number;
  rushMode?: boolean;
  activeMemberKey?: string;
  members?: HamonMember[];
  subtasks?: HamonSubtask[];
  log?: HamonLogEntry[];
}

export class HamonPanel {
  private links: ConsoleLinks | null = null;
  private hamonDetailsModal: HTMLElement | null = null;
  private activeHamonDetailsId: string | null = null;
  private hamonPollTimer: ReturnType<typeof setInterval> | null = null;
  private isPollingHamon = false;
  private currentHamonActiveKey: string | null = null;

  init(links: ConsoleLinks): void {
    this.links = links;
    this.hamonDetailsModal = document.getElementById("hamon-details-modal");
    document.getElementById("hamon-details-close")?.addEventListener("click", () => this.close());
    document.getElementById("hamon-modal-close-btn")?.addEventListener("click", () => this.close());
    this.hamonDetailsModal?.addEventListener("click", (event) => {
      if (event.target === this.hamonDetailsModal) this.close();
    });
    document.getElementById("hamon-modal-call-active")?.addEventListener("click", () => {
      if (this.currentHamonActiveKey) {
        this.close();
        void this.links?.callHousemateByKey(this.currentHamonActiveKey);
      } else {
        alert("Walang aktibong housemate sa ngayon.");
      }
    });
    document.getElementById("hamon-modal-cancel-task")?.addEventListener("click", () => {
      if (this.activeHamonDetailsId) {
        if (confirm("Kanselahin ang Lingguhang Hamon na ito?")) {
          void this.links?.cancelHamon(this.activeHamonDetailsId);
        }
      }
    });
    document.getElementById("hamon-modal-approve-btn")?.addEventListener("click", () => {
      if (this.activeHamonDetailsId) {
        void this.approve(this.activeHamonDetailsId);
      }
    });
    document.getElementById("hamon-modal-retry-btn")?.addEventListener("click", () => {
      if (this.activeHamonDetailsId) {
        const feedback = prompt("Magbigay ng dagdag na gabay/feedback para sa bagong round (opsyonal):", "");
        if (feedback !== null) {
          void this.retry(this.activeHamonDetailsId, feedback);
        }
      }
    });
    document.getElementById("hamon-followup-send-btn")?.addEventListener("click", () => {
      if (this.activeHamonDetailsId) {
        void this.followup(this.activeHamonDetailsId);
      }
    });
    document.getElementById("hamon-followup-input")?.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        if (this.activeHamonDetailsId) {
          void this.followup(this.activeHamonDetailsId);
        }
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.hamonDetailsModal && !this.hamonDetailsModal.hasAttribute("hidden")) {
        this.close();
      }
    });
  }

  open(taskId: string): void {
    this.activeHamonDetailsId = taskId;
    if (this.hamonDetailsModal) this.hamonDetailsModal.removeAttribute("hidden");
    void this.poll();
    if (this.hamonPollTimer) clearInterval(this.hamonPollTimer);
    this.hamonPollTimer = setInterval(() => void this.poll(), 1500);
  }

  close(): void {
    this.activeHamonDetailsId = null;
    this.currentHamonActiveKey = null;
    if (this.hamonPollTimer) {
      clearInterval(this.hamonPollTimer);
      this.hamonPollTimer = null;
    }
    if (this.hamonDetailsModal) this.hamonDetailsModal.setAttribute("hidden", "true");
  }

  private async poll(): Promise<void> {
    if (!this.links || !this.activeHamonDetailsId || this.isPollingHamon || document.hidden) return;
    this.isPollingHamon = true;
    try {
      const res = await fetch(`/api/collab/tasks/${encodeURIComponent(this.activeHamonDetailsId)}`, {
        headers: this.links.api.token ? { authorization: `Bearer ${this.links.api.token}` } : {},
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return;
      const task = (await res.json()) as HamonTask;
      this.render(task);
    } catch {
      /* ignore */
    } finally {
      this.isPollingHamon = false;
    }
  }

  private render(task: HamonTask): void {
    if (!this.hamonDetailsModal) return;
    this.currentHamonActiveKey = task.activeMemberKey || null;

    const statusBadge = document.getElementById("hamon-modal-status-badge");
    if (statusBadge) {
      statusBadge.textContent = `HAMON: ${String(task.status).toUpperCase()}`;
      if (task.status === "done") {
        statusBadge.style.background = "#059669";
      } else if (task.status === "failed" || task.status === "canceled") {
        statusBadge.style.background = "#dc2626";
      } else if (task.status === "blocked") {
        statusBadge.style.background = "#d97706";
      } else {
        statusBadge.style.background = "#2e8c8c";
      }
    }

    const stepBadge = document.getElementById("hamon-modal-step-badge");
    if (stepBadge) {
      stepBadge.textContent = `Step: ${task.currentStep} | Attempt ${task.attempt}/${task.maxAttempts}`;
    }

    const goalEl = document.getElementById("hamon-modal-goal");
    if (goalEl) {
      goalEl.textContent = `Mission Goal: ${task.goal}`;
    }

    const rushBadge = document.getElementById("hamon-modal-rush-badge");
    if (rushBadge) {
      rushBadge.style.display = task.rushMode ? "inline-block" : "none";
    }

    const subtasksContainer = document.getElementById("hamon-modal-subtasks");
    if (subtasksContainer) {
      if (task.rushMode && Array.isArray(task.subtasks) && task.subtasks.length > 0) {
        subtasksContainer.style.display = "flex";
        subtasksContainer.innerHTML = `<div style="font-size:10px; font-weight:700; color:#62c4ba; text-transform:uppercase; margin-bottom:4px;">Kuya's Parallel Subtask Assignments:</div>`;
        for (const st of task.subtasks) {
          const row = document.createElement("div");
          row.style.display = "flex";
          row.style.justifyContent = "space-between";
          row.style.alignItems = "center";
          row.style.fontSize = "11px";
          row.style.background = "rgba(255,255,255,0.03)";
          row.style.padding = "3px 6px";
          row.style.borderRadius = "3px";

          const titleCol = document.createElement("div");
          titleCol.style.color = "#f1f5f9";
          titleCol.innerHTML = `<strong>${escapeHtml(st.memberName)}</strong> [<code>${escapeHtml(st.agent)}</code>]: <span>${escapeHtml(st.title)}</span>`;

          const stStatusBadge = document.createElement("span");
          stStatusBadge.style.fontSize = "9px";
          stStatusBadge.style.padding = "1px 6px";
          stStatusBadge.style.borderRadius = "2px";
          stStatusBadge.style.fontWeight = "700";
          stStatusBadge.style.textTransform = "uppercase";

          const stMember = (task.members || []).find((m) => m.key === st.memberKey);
          if (task.status === "done" || st.completed) {
            stStatusBadge.style.background = "#059669";
            stStatusBadge.style.color = "#ffffff";
            stStatusBadge.textContent = "DONE";
          } else if (stMember?.state === "error" || stMember?.lastError) {
            stStatusBadge.style.background = "#dc2626";
            stStatusBadge.style.color = "#ffffff";
            stStatusBadge.textContent = "ERROR";
          } else {
            stStatusBadge.style.background = "#2e8c8c";
            stStatusBadge.style.color = "#ffffff";
            stStatusBadge.textContent = "WORKING";
          }

          row.append(titleCol, stStatusBadge);
          subtasksContainer.appendChild(row);
        }
      } else {
        subtasksContainer.style.display = "none";
      }
    }

    const rosterEl = document.getElementById("hamon-modal-roster");
    if (rosterEl && Array.isArray(task.members)) {
      rosterEl.innerHTML = "";
      for (const m of task.members) {
        const pill = document.createElement("div");
        pill.style.display = "flex";
        pill.style.alignItems = "center";
        pill.style.gap = "6px";
        pill.style.padding = "3px 8px";
        pill.style.borderRadius = "4px";
        pill.style.background = "rgba(255, 255, 255, 0.05)";
        pill.style.border = "1px solid rgba(255, 255, 255, 0.1)";

        const nameSpan = document.createElement("span");
        nameSpan.style.fontWeight = "600";
        nameSpan.style.color = "#f8fafc";
        nameSpan.textContent = `${m.name}`;

        const agentSpan = document.createElement("span");
        agentSpan.style.color = "#94a3b8";
        agentSpan.style.fontSize = "10px";
        agentSpan.textContent = `[${m.agent}]`;

        const stateSpan = document.createElement("span");
        stateSpan.style.fontSize = "9px";
        stateSpan.style.padding = "1px 5px";
        stateSpan.style.borderRadius = "2px";
        stateSpan.style.fontWeight = "700";
        stateSpan.style.textTransform = "uppercase";

        if (task.status === "done" || m.state === "done") {
          stateSpan.style.background = "#059669";
          stateSpan.style.color = "#ffffff";
          stateSpan.textContent = "DONE";
        } else if (m.state === "error" || m.lastError) {
          stateSpan.style.background = "#dc2626";
          stateSpan.style.color = "#ffffff";
          stateSpan.textContent = "ERROR";
        } else if (m.state === "working") {
          stateSpan.style.background = "#059669";
          stateSpan.style.color = "#ffffff";
          stateSpan.textContent = "WORKING";
        } else if (m.state === "standby") {
          stateSpan.style.background = "#2e8c8c";
          stateSpan.style.color = "#ffffff";
          stateSpan.textContent = "STANDBY";
        } else if (m.state === "blocked") {
          stateSpan.style.background = "#dc2626";
          stateSpan.style.color = "#ffffff";
          stateSpan.textContent = "BLOCKED";
        } else {
          stateSpan.style.background = "#475569";
          stateSpan.style.color = "#cbd5e1";
          stateSpan.textContent = String(m.state).toUpperCase();
        }

        pill.style.cursor = "pointer";
        pill.title = m.lastError ? `[Error] ${m.lastError} — Click to inspect live instance` : `Click to inspect ${m.name}'s live OpenCode instance`;
        pill.addEventListener("click", () => this.links?.openInspector(m.key));

        const inspectBadge = document.createElement("span");
        inspectBadge.style.fontSize = "9px";
        inspectBadge.style.color = "#ffd27a";
        inspectBadge.style.marginLeft = "2px";
        inspectBadge.textContent = "View";

        pill.append(nameSpan, agentSpan, stateSpan, inspectBadge);
        rosterEl.appendChild(pill);
      }
    }

    const logEl = document.getElementById("hamon-details-log");
    if (logEl && Array.isArray(task.log)) {
      const isAtBottom = logEl.scrollHeight - logEl.scrollTop <= logEl.clientHeight + 60;
      logEl.innerHTML = "";

      if (task.log.length === 0) {
        logEl.innerHTML = `<div style="color:#64748b; font-style:italic;">Initializing task conversation...</div>`;
      } else {
        for (const entry of task.log) {
          const entryEl = document.createElement("div");
          entryEl.style.padding = "8px 10px";
          entryEl.style.borderRadius = "4px";

          const header = document.createElement("div");
          header.style.display = "flex";
          header.style.justifyContent = "space-between";
          header.style.marginBottom = "4px";
          header.style.fontSize = "10px";
          header.style.fontWeight = "600";

          const timeStr = new Date(entry.ts).toLocaleTimeString();
          const timeSpan = document.createElement("span");
          timeSpan.style.color = "#64748b";
          timeSpan.textContent = timeStr;

          const speakerSpan = document.createElement("span");

          if (entry.agent === "kuya") {
            entryEl.style.background = "rgba(240, 163, 58, 0.08)";
            entryEl.style.borderLeft = "3px solid #f0a33a";
            speakerSpan.style.color = "#f0a33a";
            speakerSpan.textContent = `KUYA`;
          } else {
            entryEl.style.background = "rgba(30, 41, 59, 0.5)";
            entryEl.style.borderLeft = "3px solid #ffd27a";
            speakerSpan.style.color = "#ffd27a";
            speakerSpan.textContent = `${entry.name} [agent: ${entry.agent}]`;
          }

          header.append(speakerSpan, timeSpan);

          const body = document.createElement("div");
          body.style.whiteSpace = "pre-wrap";
          body.style.wordBreak = "break-word";
          body.style.color = "#cbd5e1";
          // No emoji in the UI (DESIGN.md)
          body.textContent = entry.text.replace(/[\p{Extended_Pictographic}\uFE0F]\s?/gu, "");

          // Highlight verification pass / fail
          if (entry.text.includes("VERIFICATION_PASSED")) {
            entryEl.style.borderLeft = "3px solid #10b981";
            entryEl.style.background = "rgba(16, 185, 129, 0.1)";
          } else if (entry.text.includes("VERIFICATION_FAILED")) {
            entryEl.style.borderLeft = "3px solid #ef4444";
            entryEl.style.background = "rgba(239, 68, 68, 0.1)";
          }

          entryEl.append(header, body);
          logEl.appendChild(entryEl);
        }
      }

      if (isAtBottom) {
        logEl.scrollTop = logEl.scrollHeight;
      }
    }

    // Update Hamon Error Banner
    const hamonErrorBanner = document.getElementById("hamon-modal-error-banner");
    const hamonErrorTitle = document.getElementById("hamon-modal-error-title");
    const hamonErrorDetail = document.getElementById("hamon-modal-error-detail");
    const erroredMembers = (task.members || []).filter((m) => m.state === "error" || m.lastError);
    if (hamonErrorBanner) {
      if (erroredMembers.length > 0 || task.status === "blocked") {
        hamonErrorBanner.style.display = "block";
        const firstErr = erroredMembers[0]?.lastError || "Hamon collaboration stopped due to housemate error.";
        let category = "Housemate Execution Error";
        if (/rate\s*limit|429/i.test(firstErr)) {
          category = "Rate Limit Reached (HTTP 429) — Quota Exceeded";
        } else if (/token|quota|credit|balance|exhaust/i.test(firstErr)) {
          category = "Token Quota Exceeded";
        } else if (/timeout/i.test(firstErr)) {
          category = "Model Request Timeout — Provider Unresponsive";
        }
        if (hamonErrorTitle) {
          hamonErrorTitle.textContent = `${category}: ${erroredMembers.map((m) => `${m.name} [${m.agent}]`).join(", ")}`;
        }
        if (hamonErrorDetail) {
          hamonErrorDetail.textContent = `${firstErr}\n\nTip: Check provider status and model configuration, or click 'Retry Hamon' to try again.`;
        }
      } else {
        hamonErrorBanner.style.display = "none";
      }
    }

    // Update Action Buttons & Controls
    const approveBtn = document.getElementById("hamon-modal-approve-btn") as HTMLButtonElement | null;
    const retryBtn = document.getElementById("hamon-modal-retry-btn") as HTMLButtonElement | null;
    const cancelBtn = document.getElementById("hamon-modal-cancel-task") as HTMLButtonElement | null;
    const followupTarget = document.getElementById("hamon-followup-target") as HTMLSelectElement | null;

    if (retryBtn) {
      if (task.status === "blocked" || erroredMembers.length > 0) {
        retryBtn.style.display = "inline-block";
        retryBtn.textContent = `Retry Hamon (+1 Round)`;
      } else {
        retryBtn.style.display = "none";
      }
    }

    if (approveBtn) {
      if (task.status === "done") {
        approveBtn.textContent = "Approved (Concluded)";
        approveBtn.disabled = true;
        approveBtn.style.opacity = "0.6";
      } else {
        approveBtn.textContent = "Approve & Mark Done";
        approveBtn.disabled = false;
        approveBtn.style.opacity = "1";
      }
    }

    if (cancelBtn) {
      cancelBtn.style.display = (task.status === "done" || task.status === "canceled") ? "none" : "inline-block";
    }

    if (followupTarget && Array.isArray(task.members)) {
      const prevVal = followupTarget.value;
      followupTarget.innerHTML = "";
      if (task.members.length > 1) {
        const allOpt = document.createElement("option");
        allOpt.value = "all";
        allOpt.textContent = "All Builders (Kuya / Rush Mode AI Delegated)";
        followupTarget.appendChild(allOpt);
      }
      for (const m of task.members) {
        const opt = document.createElement("option");
        opt.value = m.key;
        opt.textContent = `${m.name} [${m.agent}]${m.isVerifier ? " (verifier)" : " (builder)"}`;
        followupTarget.appendChild(opt);
      }
      if (prevVal) followupTarget.value = prevVal;
    }
  }

  async approve(taskId: string): Promise<void> {
    if (!this.links) return;
    if (!taskId) return;
    try {
      const res = await this.links.api.request(`/api/collab/tasks/${encodeURIComponent(taskId)}/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
      });
      if (res.ok) {
        await this.poll();
      }
    } catch {}
  }

  async retry(taskId: string, feedback?: string): Promise<void> {
    if (!this.links) return;
    if (!taskId) return;
    try {
      const res = await this.links.api.request(`/api/collab/tasks/${encodeURIComponent(taskId)}/retry`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ feedback: feedback || "" }),
      });
      if (res.ok) {
        await this.poll();
      }
    } catch {}
  }

  async followup(taskId: string): Promise<void> {
    if (!this.links) return;
    if (!taskId) return;
    const input = document.getElementById("hamon-followup-input") as HTMLInputElement | null;
    const targetSelect = document.getElementById("hamon-followup-target") as HTMLSelectElement | null;
    const msg = input?.value?.trim();
    if (!msg) return;

    try {
      const res = await this.links.api.request(`/api/collab/tasks/${encodeURIComponent(taskId)}/followup`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: msg, targetKey: targetSelect?.value || undefined }),
      });
      if (res.ok) {
        if (input) input.value = "";
        await this.poll();
      }
    } catch {}
  }
}
