// Typed HTTP client for the opencode 2.x headless server (`opencode serve`), verified against
// 2.5.1. Every route is under /api and needs Basic auth. 1.x servers are not supported.
//
//   POST /api/session                     create {title, agent, model, location, permissions}
//   POST /api/session/{id}/prompt         queue a prompt {text}; agent/model belong to the session
//   POST /api/session/{id}/interrupt
//   GET  /api/session/{id}/message
//   POST /api/session/{id}/permission/{requestID}/reply   {decision: once|always|reject}
//   GET  /api/session/{id}/form/{formID}  and POST …/reply {answer}
//   GET  /api/agent, /api/model, /api/provider
//   GET  /api/event                       SSE stream
//
// The client NEVER sends parentID (Rule 11).
import {
  createEventTranslator,
  fieldValue,
  translateMessages,
  type FormField,
  type OpenCodeEvent,
} from "./translate.ts";

export type { OpenCodeEvent };

export interface OpenCodeTokens {
  input: number;
  output: number;
  reasoning: number;
  cache: { read: number; write: number };
  total?: number;
}

export interface OpenCodeSession {
  id: string;
  parentID?: string | null;
  title: string;
  agent?: string;
  model?: { id: string; providerID: string; variant?: string };
  directory?: string;
  cost: number;
  tokens: OpenCodeTokens;
  time?: { created: number; updated: number };
}

export interface OpenCodeModelOption {
  providerID: string;
  providerName: string;
  modelID: string;
  modelName: string;
}

export interface PromptInput {
  message: string;
  agent?: string;
  model?: { providerID: string; modelID: string; variant?: string };
}

const USERNAME = "opencode";
const TURN_TIMEOUT_MS = 10 * 60_000;
/** Agents and models load shortly after the server starts, so an empty list is retried. */
const CATALOG_WAIT_MS = 15_000;

/** 2.x renamed some permissions; the house keeps its own names. */
const PERMISSION_NAMES: Record<string, string> = { bash: "shell" };

export class OpenCodeClient {
  readonly baseUrl: string;
  private password?: string;
  private formAnswers = new Map<string, Record<string, unknown>>();

  constructor(port: number, password?: string) {
    this.baseUrl = `http://127.0.0.1:${port}`;
    this.password = password;
  }

  private headers(json = false): Record<string, string> {
    const headers: Record<string, string> = {};
    if (json) headers["content-type"] = "application/json";
    if (this.password) {
      headers.authorization = `Basic ${btoa(`${USERNAME}:${this.password}`)}`;
    }
    return headers;
  }

  private async request(path: string, body?: unknown): Promise<Response> {
    return fetch(`${this.baseUrl}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: this.headers(body !== undefined),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  private async data<T>(path: string, what: string, body?: unknown): Promise<T> {
    const res = await this.request(path, body);
    if (!res.ok) throw new Error(`${what} failed: HTTP ${res.status} ${await res.text()}`);
    return ((await res.json()) as { data: T }).data;
  }

  private located(path: string, directory: string): string {
    return `${path}?location%5Bdirectory%5D=${encodeURIComponent(directory)}`;
  }

  /** True only for a 2.x server that accepts our password (1.x answers this with HTML). */
  async health(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/session?limit=1`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(2000),
      });
      return res.ok && (res.headers.get("content-type") ?? "").includes("json");
    } catch {
      return false;
    }
  }

  async createSession(input: {
    directory: string;
    title: string;
    agent?: string;
    model?: { id: string; providerID: string; variant?: string };
    permission?: Array<{ permission: string; pattern: string; action: "ask" | "allow" | "deny" }>;
  }): Promise<OpenCodeSession> {
    return this.data<OpenCodeSession>("/api/session", "session create", {
      title: input.title,
      location: { directory: input.directory },
      ...(input.agent ? { agent: input.agent } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.permission
        ? {
            permissions: input.permission.map((rule) => ({
              action: PERMISSION_NAMES[rule.permission] ?? rule.permission,
              resource: rule.pattern,
              effect: rule.action,
            })),
          }
        : {}),
    });
  }

  /** Queue a prompt and return its message id. */
  async promptAsync(sessionId: string, _directory: string, input: PromptInput): Promise<string> {
    const queued = await this.data<{ id: string }>(`/api/session/${sessionId}/prompt`, "prompt", {
      text: input.message,
    });
    return queued.id;
  }

  /** Blocking prompt: resolves with the reply text when the turn completes. */
  async prompt(sessionId: string, directory: string, input: PromptInput): Promise<{
    role: "assistant";
    parts: Array<{ type: "text"; text: string }>;
  }> {
    const promptId = await this.promptAsync(sessionId, directory, input);
    const deadline = Date.now() + TURN_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await Bun.sleep(500);
      const messages = await this.rawMessages(sessionId);
      const start = messages.findIndex((m) => m.id === promptId);
      if (start < 0) continue;
      const turn = messages.slice(start + 1);
      const end = turn.findIndex((m) => m.type === "idle");
      if (end < 0) continue;
      if (turn[end].outcome === "failed") {
        throw new Error(turn[end].error?.message ?? "turn failed");
      }
      const parts = turn
        .slice(0, end)
        .flatMap((m) => (m.type === "assistant" ? m.content : []))
        .filter((c: any) => c.type === "text" && c.text)
        .map((c: any) => ({ type: "text" as const, text: c.text }));
      return { role: "assistant", parts };
    }
    throw new Error("prompt timed out");
  }

  async abort(sessionId: string, _directory: string): Promise<boolean> {
    return (await this.request(`/api/session/${sessionId}/interrupt`, {})).ok;
  }

  async replyPermission(requestId: string, reply: "once" | "always" | "reject", sessionId: string): Promise<boolean> {
    const res = await this.request(`/api/session/${sessionId}/permission/${requestId}/reply`, {
      decision: reply,
    });
    return res.ok;
  }

  /** `requestId` is one form field; the form is submitted once every field has an answer. */
  async replyQuestion(requestId: string, answers: string[][], sessionId: string): Promise<boolean> {
    const [formId, index] = requestId.split(":");
    const path = `/api/session/${sessionId}/form/${formId}`;
    const form = await this.data<{ fields: FormField[] }>(path, "form lookup");
    const fields = form.fields.filter((f) => !f.hidden);
    const field = fields[Number(index)];
    if (!field) return false;

    const answer = this.formAnswers.get(formId) ?? {};
    answer[field.key] = fieldValue(field, answers[0] ?? []);
    this.formAnswers.set(formId, answer);
    if (fields.some((f) => !(f.key in answer))) return true;

    const res = await this.request(`${path}/reply`, { answer });
    if (res.ok) this.formAnswers.delete(formId);
    return res.ok;
  }

  /** The newest messages of a session in 2.x form, oldest first. */
  private async rawMessages(sessionId: string): Promise<any[]> {
    const newest = await this.data<any[]>(
      `/api/session/${sessionId}/message?order=desc&limit=200`,
      "messages",
    );
    return newest.reverse();
  }

  async messages(sessionId: string, _directory: string): Promise<any[]> {
    try {
      return translateMessages(await this.rawMessages(sessionId));
    } catch {
      return [];
    }
  }

  private async catalog<T>(path: string, what: string): Promise<T[]> {
    const deadline = Date.now() + CATALOG_WAIT_MS;
    for (;;) {
      const items = await this.data<T[]>(path, what);
      if (items.length > 0 || Date.now() > deadline) return items;
      await Bun.sleep(500);
    }
  }

  /** `name` is the agent id, which is what session creation expects. */
  async agents(directory = process.cwd()): Promise<Array<{ name: string; mode: string }>> {
    const all = await this.catalog<{ id: string; mode: string; hidden: boolean }>(
      this.located("/api/agent", directory),
      "agents",
    );
    return all.filter((a) => !a.hidden).map((a) => ({ name: a.id, mode: a.mode }));
  }

  async models(directory = process.cwd()): Promise<OpenCodeModelOption[]> {
    const models = await this.catalog<{ id: string; providerID: string; name: string; enabled: boolean }>(
      this.located("/api/model", directory),
      "models",
    );
    const providers = await this.data<Array<{ id: string; name: string }>>(
      this.located("/api/provider", directory),
      "providers",
    );
    const names = new Map(providers.map((p) => [p.id, p.name]));
    return models
      .filter((m) => m.enabled)
      .map((m) => ({
        providerID: m.providerID,
        providerName: names.get(m.providerID) ?? m.providerID,
        modelID: m.id,
        modelName: m.name,
      }));
  }

  /** Stream all events; reconnects with backoff until the signal aborts. */
  async streamEvents(onEvent: (event: OpenCodeEvent) => void, signal: AbortSignal): Promise<void> {
    const translate = createEventTranslator();
    let backoff = 1000;
    while (!signal.aborted) {
      try {
        const res = await fetch(`${this.baseUrl}/api/event`, { headers: this.headers(), signal });
        if (!res.ok || !res.body) throw new Error(`event stream HTTP ${res.status}`);
        backoff = 1000;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const chunks = buffer.split("\n\n");
          buffer = chunks.pop() ?? "";
          for (const chunk of chunks) {
            const dataLine = chunk.split("\n").find((line) => line.startsWith("data: "));
            if (!dataLine) continue;
            try {
              for (const event of translate(JSON.parse(dataLine.slice(6)))) onEvent(event);
            } catch {
              /* malformed event: ignore */
            }
          }
        }
      } catch {
        if (signal.aborted) return;
      }
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, backoff);
      await promise;
      backoff = Math.min(backoff * 2, 10_000);
    }
  }
}
