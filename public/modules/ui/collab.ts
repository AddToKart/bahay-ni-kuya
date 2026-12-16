// Lingguhang Hamon create dialog: member roster, roles, rush mode and Kuya meta-orchestrator picker.

import { escapeHtml } from "./escape.js";
import type { ConsoleLinks, HousemateRow } from "./api.js";

export class CollabPanel {
  private links: ConsoleLinks | null = null;
  private collabModal: HTMLElement | null = null;
  private collabGoal: HTMLTextAreaElement | null = null;
  private collabFolder: HTMLSelectElement | null = null;
  private collabMembersList: HTMLElement | null = null;
  private collabMaxAttempts: HTMLInputElement | null = null;
  private collabError: HTMLElement | null = null;
  private collabRushMode: HTMLInputElement | null = null;
  private collabRushBadge: HTMLElement | null = null;
  private collabRushDesc: HTMLElement | null = null;
  private collabKuyaConfig: HTMLElement | null = null;
  private collabKuyaAgent: HTMLSelectElement | null = null;
  private collabKuyaModelFilter: HTMLInputElement | null = null;
  private collabKuyaModel: HTMLSelectElement | null = null;

  init(links: ConsoleLinks): void {
    this.links = links;
    this.collabModal = document.getElementById("collab-modal");
    this.collabGoal = document.getElementById("collab-goal") as HTMLTextAreaElement | null;
    this.collabFolder = document.getElementById("collab-folder") as HTMLSelectElement | null;
    this.collabMembersList = document.getElementById("collab-members-list");
    this.collabMaxAttempts = document.getElementById("collab-max-attempts") as HTMLInputElement | null;
    this.collabError = document.getElementById("collab-error");
    this.collabRushMode = document.getElementById("collab-rush-mode") as HTMLInputElement | null;
    this.collabRushBadge = document.getElementById("collab-rush-badge");
    this.collabRushDesc = document.getElementById("collab-rush-desc");
    this.collabKuyaConfig = document.getElementById("collab-kuya-config");
    this.collabKuyaAgent = document.getElementById("collab-kuya-agent") as HTMLSelectElement | null;
    this.collabKuyaModelFilter = document.getElementById("collab-kuya-model-filter") as HTMLInputElement | null;
    this.collabKuyaModel = document.getElementById("collab-kuya-model") as HTMLSelectElement | null;

    if (this.collabRushMode) {
      const savedRush = localStorage.getItem("kuya_collab_rush_mode");
      if (savedRush !== null) {
        this.collabRushMode.checked = savedRush === "true";
      }
      this.updateRushState();
      this.collabRushMode.addEventListener("change", () => {
        localStorage.setItem("kuya_collab_rush_mode", String(this.collabRushMode?.checked));
        this.updateRushState();
      });
    }

    this.collabKuyaModelFilter?.addEventListener("input", () => this.applyKuyaModelFilter());

    const collabBtn = document.getElementById("btn-collab") as HTMLButtonElement | null;
    collabBtn?.addEventListener("click", () => void this.open());
    document.getElementById("collab-close")?.addEventListener("click", () => this.close());
    document.getElementById("collab-cancel")?.addEventListener("click", () => this.close());
    document.getElementById("collab-submit")?.addEventListener("click", () => void this.submit());
    this.collabModal?.addEventListener("click", (event) => {
      if (event.target === this.collabModal) this.close();
    });
  }

  private updateRushState(): void {
    const isRush = Boolean(this.collabRushMode?.checked);
    if (this.collabRushBadge) {
      this.collabRushBadge.textContent = isRush ? "⚡ ON" : "OFF";
      this.collabRushBadge.style.background = isRush ? "#7c3aed" : "#475569";
    }
    if (this.collabRushDesc) {
      this.collabRushDesc.textContent = isRush
        ? "Kuya AI acts as Meta-Orchestrator: analyzes your prompt, generates parallel subtasks with strict file boundaries, and has builders work simultaneously at their desks."
        : "Turn-based Relay pipeline: Builder 1 builds foundation ➔ Builder 2 enhances ➔ Tester verifies.";
    }
    if (this.collabKuyaConfig) {
      this.collabKuyaConfig.style.display = isRush ? "flex" : "none";
    }
  }

  private applyKuyaModelFilter(): void {
    if (!this.links || !this.collabKuyaModel) return;
    const q = (this.collabKuyaModelFilter?.value ?? "").trim().toLowerCase();
    const prev = this.collabKuyaModel.value;
    this.collabKuyaModel.innerHTML = "";
    const allModels = this.links.models();
    const filtered = q
      ? allModels.filter((m) => `${m.providerID}/${m.modelID}`.toLowerCase().includes(q))
      : allModels;

    for (const m of filtered) {
      const opt = document.createElement("option");
      const full = `${m.providerID}/${m.modelID}`;
      opt.value = full;
      opt.textContent = full;
      this.collabKuyaModel.appendChild(opt);
    }
    if (prev && this.collabKuyaModel.querySelector(`option[value="${prev}"]`)) {
      this.collabKuyaModel.value = prev;
    } else if (this.collabKuyaModel.options.length > 0) {
      this.collabKuyaModel.selectedIndex = 0;
    }
  }

  private populateKuyaAgents(): void {
    if (!this.links || !this.collabKuyaAgent) return;
    this.collabKuyaAgent.innerHTML = "";
    for (const agent of this.links.agentNames()) {
      const opt = document.createElement("option");
      opt.value = agent;
      opt.textContent = agent;
      this.collabKuyaAgent.appendChild(opt);
    }
    if (this.collabKuyaAgent.querySelector('option[value="build"]')) this.collabKuyaAgent.value = "build";
  }

  private async open(): Promise<void> {
    if (!this.links) return;
    if (!this.collabModal || !this.collabMembersList) return;
    if (this.collabError) this.collabError.hidden = true;

    // Populate project folders
    if (this.collabFolder) {
      this.collabFolder.innerHTML = "";
      for (const dir of this.links.dirs()) {
        const opt = document.createElement("option");
        opt.value = dir;
        opt.textContent = dir;
        this.collabFolder.appendChild(opt);
      }
    }

    // Fetch housemates with their actual OpenCode agents
    let housemates: HousemateRow[] = [];
    try {
      const res = await this.links.api.api("/api/housemates");
      if (res.ok) {
        const data = await res.json();
        housemates = (data.housemates ?? []).map((h: {
          key: string;
          name: string;
          model: string;
          agent?: string;
        }) => ({
          key: h.key,
          name: h.name,
          model: h.model,
          agent: h.agent || "build",
        }));
      }
    } catch {}

    if (housemates.length < 2) {
      alert("Lingguhang Hamon requires at least 2 summoned housemates. Summon more housemates first!");
      return;
    }

    this.collabMembersList.innerHTML = "";
    housemates.forEach((h, idx) => {
      const row = document.createElement("div");
      row.style.display = "flex";
      row.style.alignItems = "center";
      row.style.justifyContent = "space-between";
      row.style.gap = "8px";
      row.style.padding = "4px 0";

      const left = document.createElement("label");
      left.style.display = "flex";
      left.style.alignItems = "center";
      left.style.gap = "6px";
      left.style.cursor = "pointer";
      left.style.fontSize = "12px";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "collab-member-check";
      checkbox.value = h.key;
      checkbox.dataset.name = h.name;
      checkbox.checked = idx < 4; // Check up to 4

      const isVerifier = /test|qa|review|eval|check|audit/i.test(h.agent || "");
      const nameSpan = document.createElement("span");
      nameSpan.innerHTML = `<strong>🦫 ${escapeHtml(h.name)}</strong> <span style="opacity:0.75; font-size:11px;">[agent: <code>${escapeHtml(h.agent)}</code>]</span>`;

      left.append(checkbox, nameSpan);

      const roleSelect = document.createElement("select");
      roleSelect.className = "collab-member-role";
      roleSelect.dataset.key = h.key;
      roleSelect.innerHTML = `
        <option value="builder" ${!isVerifier ? "selected" : ""}>🔨 Builder (${escapeHtml(h.agent)})</option>
        <option value="verifier" ${isVerifier ? "selected" : ""}>🔍 Verifier (${escapeHtml(h.agent)})</option>
      `;
      roleSelect.style.fontSize = "11px";
      roleSelect.style.padding = "2px 6px";

      row.append(left, roleSelect);
      this.collabMembersList!.appendChild(row);
    });

    if (this.links.models().length === 0) {
      await this.links.loadModels();
    }
    this.populateKuyaAgents();
    this.applyKuyaModelFilter();
    this.updateRushState();

    this.collabModal.hidden = false;
  }

  private close(): void {
    if (this.collabModal) this.collabModal.hidden = true;
  }

  private async submit(): Promise<void> {
    if (!this.links) return;
    if (!this.collabGoal || !this.collabMembersList) return;
    const goal = this.collabGoal.value.trim();
    if (!goal) {
      if (this.collabError) {
        this.collabError.textContent = "Please enter a mission goal / prompt.";
        this.collabError.hidden = false;
      }
      return;
    }

    const checks = Array.from(this.collabMembersList.querySelectorAll<HTMLInputElement>(".collab-member-check:checked"));
    if (checks.length < 2) {
      if (this.collabError) {
        this.collabError.textContent = "Please select at least 2 housemates for collaboration.";
        this.collabError.hidden = false;
      }
      return;
    }
    if (checks.length > 4) {
      if (this.collabError) {
        this.collabError.textContent = "Maximum 4 housemates can participate in a collaboration task.";
        this.collabError.hidden = false;
      }
      return;
    }

    const members = checks.map((c) => {
      const key = c.value;
      const roleSel = this.collabMembersList!.querySelector<HTMLSelectElement>(`.collab-member-role[data-key="${key}"]`);
      return {
        key,
        isVerifier: roleSel?.value === "verifier",
      };
    });

    const cwd = this.collabFolder?.value || "";
    const maxAttempts = parseInt(this.collabMaxAttempts?.value || "3", 10) || 3;
    const isRushMode = Boolean(this.collabRushMode?.checked);
    let kuyaConfig: { agent: string; model: { providerID: string; modelID: string } } | undefined;
    if (isRushMode && this.collabKuyaModel?.value) {
      const parts = this.collabKuyaModel.value.split("/");
      const providerID = parts[0] || "";
      const modelID = parts.slice(1).join("/") || "";
      kuyaConfig = {
        agent: this.collabKuyaAgent?.value || "build",
        model: { providerID, modelID },
      };
    }

    try {
      const res = await this.links.api.api("/api/collab/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ goal, cwd, members, maxAttempts, rushMode: isRushMode, kuyaConfig }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Failed to start collaboration task" }));
        if (this.collabError) {
          this.collabError.textContent = err.error || res.statusText;
          this.collabError.hidden = false;
        }
        return;
      }

      this.collabGoal.value = "";
      this.close();
      (window as any).selectCamera?.("office");
      await this.links.refreshTasks();
    } catch (err) {
      if (this.collabError) {
        this.collabError.textContent = err instanceof Error ? err.message : "Network error";
        this.collabError.hidden = false;
      }
    }
  }
}
