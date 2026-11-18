// Shared token handling and authenticated fetch for console panels.

import type { HouseManager } from "./houses.js";

export interface ModelOption {
  providerID: string;
  modelID: string;
}

export interface HousemateRow {
  key: string;
  name: string;
  model: string;
  agent: string;
}

/** Cross-panel wiring supplied by the KuyaConsole composition root. */
export interface ConsoleLinks {
  api: ConsoleApi;
  /** Sorted project directories (roots + discovered session dirs). */
  dirs(): string[];
  /** Server-reported project roots, unsorted. */
  roots(): string[];
  houseManager(): HouseManager | null;
  refreshHousemates(): Promise<void>;
  refreshTasks(): Promise<void>;
  callHousemateByKey(key: string): Promise<void>;
  openInspector(key: string): void;
  openHamon(taskId: string): void;
  approveHamon(taskId: string): Promise<void>;
  retryHamon(taskId: string, feedback?: string): Promise<void>;
  cancelHamon(taskId: string): Promise<void>;
  models(): ModelOption[];
  agentNames(): string[];
  loadModels(): Promise<void>;
}

export class ConsoleApi {
  token: string | null = null;
  private authStatusEl: HTMLElement | null = null;

  attachAuthStatus(el: HTMLElement | null): void {
    this.authStatusEl = el;
  }

  async fetchToken(): Promise<void> {
    try {
      const res = await fetch("/api/auth/token");
      if (res.ok) {
        const data = await res.json();
        this.token = data.token;
        if (this.authStatusEl) {
          this.authStatusEl.textContent = "🔒 Authenticated";
          this.authStatusEl.style.color = "#a7f3d0";
        }
      }
    } catch {
      if (this.authStatusEl) {
        this.authStatusEl.textContent = "⚠️ Offline";
        this.authStatusEl.style.color = "#fca5a5";
      }
    }
  }

  async api(path: string, init: RequestInit = {}): Promise<Response> {
    if (!this.token) await this.fetchToken();
    if (!this.token) throw new Error("Authentication token not available.");
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${this.token}`);
    return fetch(path, { ...init, headers });
  }

  /** Request that sends the token when present but never throws for a missing one. */
  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.token) headers.set("authorization", `Bearer ${this.token}`);
    return fetch(path, { ...init, headers });
  }
}
