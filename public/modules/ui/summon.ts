// Summon modal: agent/model picker, worktree/permission toggles, evict and call actions.

import type { ConsoleLinks, ModelOption } from "./api.js";

export class SummonPanel {
  private links: ConsoleLinks | null = null;
  private agentSelect: HTMLSelectElement | null = null;
  private modelSelect: HTMLSelectElement | null = null;
  private folderInput: HTMLInputElement | null = null;
  private housemateSelect: HTMLSelectElement | null = null;
  private summonModal: HTMLElement | null = null;
  private summonError: HTMLElement | null = null;
  private modelFilter: HTMLInputElement | null = null;
  private allModels: ModelOption[] = [];
  private cachedAgents: { name: string }[] = [];

  init(links: ConsoleLinks): void {
    this.links = links;
    this.agentSelect = document.getElementById("summon-agent") as HTMLSelectElement | null;
    this.modelSelect = document.getElementById("summon-model") as HTMLSelectElement | null;
    this.folderInput = document.getElementById("summon-folder") as HTMLInputElement | null;
    this.housemateSelect = document.getElementById("housemate-key") as HTMLSelectElement | null;
    this.summonModal = document.getElementById("summon-modal");
    this.summonError = document.getElementById("summon-error");
    this.modelFilter = document.getElementById("summon-model-filter") as HTMLInputElement | null;

    const summonBtn = document.getElementById("btn-summon") as HTMLButtonElement | null;
    const evictBtn = document.getElementById("btn-evict") as HTMLButtonElement | null;
    const callBtn = document.getElementById("btn-call") as HTMLButtonElement | null;
    const summonName = document.getElementById("summon-name") as HTMLInputElement | null;

    summonBtn?.addEventListener("click", () => this.open());
    document.getElementById("empty-house-summon")?.addEventListener("click", () => this.open());
    evictBtn?.addEventListener("click", () => void this.evictHousemate());
    callBtn?.addEventListener("click", () => void this.callHousemate());
    document.getElementById("summon-close")?.addEventListener("click", () => this.close());
    document.getElementById("summon-cancel")?.addEventListener("click", () => this.close());
    document.getElementById("summon-submit")?.addEventListener("click", () => void this.summonHousemate());
    summonName?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") void this.summonHousemate();
    });
    this.modelFilter?.addEventListener("input", () => this.applyModelFilter());
    this.summonModal?.addEventListener("click", (event) => {
      if (event.target === this.summonModal) this.close();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.summonModal && !this.summonModal.hasAttribute("hidden")) this.close();
    });
  }

  models(): ModelOption[] {
    return this.allModels;
  }

  agents(): { name: string }[] {
    return this.cachedAgents;
  }

  hasAgentOptions(): boolean {
    return Boolean(this.agentSelect && this.agentSelect.options.length > 0);
  }

  async loadOpenCodeOptions(): Promise<void> {
    if (!this.links || !this.agentSelect || !this.modelSelect) return;
    try {
      const [agentsRes, modelsRes] = await Promise.all([
        this.links.api.api("/api/opencode/agents"),
        this.links.api.api("/api/opencode/models"),
      ]);
      if (agentsRes.ok) {
        const agents = (await agentsRes.json()) as { agents?: { name: string }[] };
        this.cachedAgents = agents.agents ?? [];
        this.agentSelect.innerHTML = "";
        for (const agent of this.cachedAgents) {
          const opt = document.createElement("option");
          opt.value = agent.name;
          opt.textContent = agent.name;
          this.agentSelect.appendChild(opt);
        }
        if (this.agentSelect.querySelector('option[value="build"]')) this.agentSelect.value = "build";
      }
      if (modelsRes.ok) {
        const models = (await modelsRes.json()) as {
          models?: { providerID: string; modelID: string }[];
        };
        this.allModels = models.models ?? [];
        this.applyModelFilter();
      }
    } catch {
      /* the summon action explains a missing agent/model list */
    }
  }

  open(): void {
    if (!this.links) return;
    if (!this.summonModal) {
      this.summonModal = document.getElementById("summon-modal");
    }
    if (!this.folderInput) {
      this.folderInput = document.getElementById("summon-folder") as HTMLInputElement | null;
    }
    const activeHouse = this.links.houseManager()?.getActiveHouse();
    if (activeHouse && activeHouse.id !== "global" && this.folderInput) {
      this.folderInput.value = activeHouse.root;
    }
    if (this.allModels.length === 0) {
      void this.loadOpenCodeOptions();
    }
    const worktreeToggle = document.getElementById("summon-worktree") as HTMLInputElement | null;
    const autoApproveToggle = document.getElementById("summon-auto-approve") as HTMLInputElement | null;
    const noteEl = document.getElementById("summon-note");
    const updateNote = () => {
      if (noteEl) {
        const wtPart = worktreeToggle?.checked
          ? "Runs in a git worktree; your main tree is untouched."
          : "Runs directly in the selected project folder (no worktree isolation).";
        const aaPart = autoApproveToggle?.checked
          ? "Permissions: auto-approved (no popups)."
          : "Permissions: bash & edits ask first.";
        noteEl.textContent = `${wtPart} ${aaPart}`;
      }
    };
    if (worktreeToggle) {
      const saved = localStorage.getItem("kuya_use_worktree");
      if (saved !== null) {
        worktreeToggle.checked = saved === "true";
      }
      worktreeToggle.onchange = () => {
        localStorage.setItem("kuya_use_worktree", String(worktreeToggle.checked));
        updateNote();
      };
    }
    if (autoApproveToggle) {
      const saved = localStorage.getItem("kuya_auto_approve");
      if (saved !== null) {
        autoApproveToggle.checked = saved === "true";
      }
      autoApproveToggle.onchange = () => {
        localStorage.setItem("kuya_auto_approve", String(autoApproveToggle.checked));
        updateNote();
      };
    }
    updateNote();
    if (this.summonModal) {
      this.summonModal.removeAttribute("hidden");
      this.summonModal.hidden = false;
    }
    if (this.summonError) {
      this.summonError.hidden = true;
      this.summonError.textContent = "";
    }
    // Say so up front, not after the form is filled in
    const inGlobal = (this.links.houseManager()?.getActiveHouseId() ?? "global") === "global";
    const submit = document.getElementById("summon-submit") as HTMLButtonElement | null;
    if (submit) submit.disabled = inGlobal;
    if (inGlobal) this.showSummonError("The Global house only shows everyone. Close this, pick a project house or add one with + New house, then summon.");
    this.applyModelFilter();
    setTimeout(() => (document.getElementById("summon-name") as HTMLInputElement | null)?.focus(), 0);
  }

  private close(): void {
    if (this.summonModal) {
      this.summonModal.setAttribute("hidden", "");
      this.summonModal.hidden = true;
    }
    if (this.summonError) {
      this.summonError.hidden = true;
      this.summonError.textContent = "";
    }
  }

  private showSummonError(message: string): void {
    if (!this.summonError) return;
    this.summonError.textContent = message;
    this.summonError.hidden = false;
  }

  private applyModelFilter(): void {
    if (!this.modelSelect) return;
    const query = (this.modelFilter?.value ?? "").trim().toLowerCase();
    const current = this.modelSelect.value;
    const models = this.allModels.filter(
      (model) => !query || `${model.providerID}/${model.modelID}`.toLowerCase().includes(query),
    );
    this.modelSelect.innerHTML = "";
    for (const model of models) {
      const opt = document.createElement("option");
      opt.value = `${model.providerID}/${model.modelID}`;
      opt.textContent = `${model.providerID}/${model.modelID}`;
      this.modelSelect.appendChild(opt);
    }
    const keep = models.find((model) => `${model.providerID}/${model.modelID}` === current);
    const preferred = models.find((model) => model.modelID.includes("flash-free"));
    const chosen = keep ?? preferred ?? models[0];
    if (chosen) this.modelSelect.value = `${chosen.providerID}/${chosen.modelID}`;
  }

  private async summonHousemate(): Promise<void> {
    if (!this.links) return;
    const activeHouseId = this.links.houseManager()?.getActiveHouseId() ?? "global";
    if (activeHouseId === "global") {
      return this.showSummonError("Cannot summon in Global House. Please create or switch to a Project House first.");
    }
    const name = (document.getElementById("summon-name") as HTMLInputElement | null)?.value.trim() ?? "";
    if (!name) return this.showSummonError("Enter a name for the housemate.");
    const agent = this.agentSelect?.value ?? "";
    if (!agent) return this.showSummonError("No opencode agent available. Check the managed opencode server.");
    const model = this.modelSelect?.value ?? "";
    const firstSlash = model.indexOf("/");
    const providerID = firstSlash !== -1 ? model.slice(0, firstSlash) : "";
    const modelID = firstSlash !== -1 ? model.slice(firstSlash + 1) : "";
    if (!providerID || !modelID) return this.showSummonError("Pick a model.");
    const activeHouse = this.links.houseManager()?.getActiveHouse();
    const projectRoot = this.folderInput?.value.trim() || activeHouse?.root || "";
    const worktreeToggle = document.getElementById("summon-worktree") as HTMLInputElement | null;
    const autoApproveToggle = document.getElementById("summon-auto-approve") as HTMLInputElement | null;
    const useWorktree = worktreeToggle ? worktreeToggle.checked : true;
    const autoApprove = autoApproveToggle ? autoApproveToggle.checked : false;
    const submit = document.getElementById("summon-submit") as HTMLButtonElement | null;
    if (submit) submit.disabled = true;
    try {
      const res = await this.links.api.api("/api/housemates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          agent,
          model: { providerID, modelID },
          projectRoot,
          permissions: autoApprove
            ? { "*": "allow", bash: "allow", edit: "allow", read: "allow", glob: "allow" }
            : { bash: "ask", edit: "ask" },
          autoApprove,
          houseId: activeHouseId,
          useWorktree,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; housemate?: { key: string } };
      if (!res.ok) {
        let errMsg = data.error ?? res.statusText;
        if (/not a git repository/i.test(errMsg) && useWorktree) {
          errMsg += " — Uncheck 'Isolate in git worktree' to run directly in this folder.";
        }
        return this.showSummonError(`Summon failed: ${errMsg}`);
      }
      if (this.folderInput) this.folderInput.value = activeHouse?.root ?? "";
      this.close();
      await this.links.refreshHousemates();
    } catch (error) {
      this.showSummonError(`Summon error: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (submit) submit.disabled = false;
    }
  }

  private async evictHousemate(): Promise<void> {
    if (!this.links) return;
    const key = this.housemateSelect?.value ?? "";
    if (!key) return alert("Select a housemate first.");
    const name = this.housemateSelect?.selectedOptions[0]?.textContent?.replace(/ \([^)]*\)$/, "") || key;
    if (!confirm(`Evict ${name}? The worktree and branch are kept.`)) return;
    try {
      const res = await this.links.api.api(`/api/housemates/${encodeURIComponent(key)}`, { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        worktree?: string;
        branch?: string;
        diffStat?: string;
      };
      if (!res.ok) return alert(`Evict failed: ${data.error ?? res.statusText}`);
      const detail = `Worktree kept at ${data.worktree ?? "?"} (branch ${data.branch ?? "?"}).`;
      alert(data.diffStat ? `Evicted. ${detail}\n${data.diffStat}` : `Evicted. ${detail}`);
      await this.links.refreshHousemates();
    } catch (error) {
      alert(`Evict error: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async callHousemate(): Promise<void> {
    if (!this.links) return;
    const key = this.housemateSelect?.value ?? "";
    if (!key) return alert("Select a housemate first.");
    await this.links.callHousemateByKey(key);
  }
}
