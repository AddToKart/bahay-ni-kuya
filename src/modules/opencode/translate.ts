// Translates the OpenCode 2.x wire format into the house's internal vocabulary, so the rest of
// the app does not depend on the server's event and message shapes. Verified against 2.5.1.

export interface OpenCodeEvent {
  id: string;
  type: string;
  properties: Record<string, unknown>;
}

export interface FormField {
  key: string;
  type: string;
  title?: string;
  description?: string;
  hidden?: boolean;
  options?: Array<{ value: string; label: string }>;
}

/** The house asks one question at a time, so each form field gets its own request id. */
export const fieldRequestId = (formId: string, index: number) => `${formId}:${index}`;

const event = (type: string, properties: Record<string, unknown>): OpenCodeEvent => ({
  id: "",
  type,
  properties,
});

const textOf = (content: unknown): string =>
  Array.isArray(content)
    ? content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("")
    : "";

/** Stateful: tool names and form sizes arrive in earlier events than the ones that need them. */
export function createEventTranslator(): (raw: any) => OpenCodeEvent[] {
  const tools = new Map<string, { name: string; input: unknown }>();
  const forms = new Map<string, number>();

  return (raw) => {
    const type = String(raw?.type ?? "");
    const d = raw?.data ?? {};
    const sessionID = d.sessionID as string;
    const part = (value: Record<string, unknown>) => [event("message.part.updated", { sessionID, part: value })];
    const toolPart = (state: Record<string, unknown>) => {
      const tool = tools.get(d.id);
      if (!tool) return [];
      return part({ type: "tool", tool: tool.name, state: { input: tool.input, ...state } });
    };

    switch (type) {
      case "session.created":
        return [
          event(type, {
            info: { id: sessionID, parentID: d.parentID, agent: d.agent, model: d.model },
          }),
        ];
      case "session.deleted":
        return [event(type, { sessionID })];
      case "session.usage.updated":
        return [event("session.updated", { info: { id: sessionID, cost: d.cost, tokens: d.tokens } })];
      case "session.execution.started":
        return [event("session.status", { sessionID, status: { type: "busy" } })];
      case "session.execution.succeeded":
        return [event("session.idle", { sessionID })];
      case "session.execution.interrupted":
        // "superseded" means another turn is taking over, so the session is still busy.
        return d.reason === "superseded" ? [] : [event("session.idle", { sessionID })];
      case "session.execution.failed":
        return [event("session.error", { sessionID, error: d.error })];
      case "session.retry.scheduled":
        return [
          event("session.status", { sessionID, status: { type: "retry", message: d.error?.message } }),
        ];
      case "session.reasoning.ended":
        return d.text ? part({ type: "reasoning", text: d.text }) : [];
      case "session.text.ended":
        return d.text ? part({ type: "text", text: d.text }) : [];
      case "session.tool.input.started":
        tools.set(d.id, { name: d.name, input: {} });
        return [];
      case "session.tool.called": {
        const tool = tools.get(d.id);
        if (tool) tool.input = d.input;
        return toolPart({ status: "running" });
      }
      case "session.tool.success": {
        const out = toolPart({ status: "completed", output: textOf(d.content) });
        tools.delete(d.id);
        return out;
      }
      case "session.tool.failed": {
        const out = toolPart({ status: "error", output: d.error?.message ?? textOf(d.content) });
        tools.delete(d.id);
        return out;
      }
      case "permission.asked":
        return [
          event(type, {
            id: d.id,
            sessionID,
            permission: [d.action, ...(d.resources ?? [])].join(" "),
            metadata: d.action === "shell" ? { command: d.resources?.join(" ") } : {},
          }),
        ];
      case "permission.replied":
        return [event(type, { requestID: d.requestID })];
      case "form.created": {
        const form = d.form ?? {};
        const fields = ((form.fields ?? []) as FormField[]).filter((f) => !f.hidden);
        forms.set(form.id, fields.length);
        return fields.map((field, index) =>
          event("question.asked", {
            id: fieldRequestId(form.id, index),
            sessionID: form.sessionID,
            questions: [
              {
                question: field.description || field.title || form.title,
                options: field.options?.map((o) => ({ label: o.label })),
              },
            ],
          }),
        );
      }
      case "form.replied":
      case "form.cancelled": {
        const count = forms.get(d.id) ?? 0;
        forms.delete(d.id);
        return Array.from({ length: count }, (_, index) =>
          event("question.replied", { requestID: fieldRequestId(d.id, index) }),
        );
      }
      default:
        return [];
    }
  };
}

/** Value for one form field from the labels or free text the user chose. */
export function fieldValue(field: FormField, answers: string[]): unknown {
  const toValue = (answer: string) => field.options?.find((o) => o.label === answer)?.value ?? answer;
  const first = answers[0] ?? "";
  if (field.type === "multiselect") return answers.map(toValue);
  if (field.type === "boolean") return /^(y|yes|true|oo|1)$/i.test(first.trim());
  if (field.type === "number" || field.type === "integer") return Number(first);
  return toValue(first);
}

/**
 * Session messages in `{role, parts}` form, oldest first. Each model step is its own assistant
 * message in 2.x and a turn only ends at an `idle` marker, so steps before that marker are
 * flagged `turnOpen`. A step error counts only if the latest turn ended in failure: retried
 * steps and earlier turns must not resurface.
 */
export function translateMessages(messages: any[]): any[] {
  const lastUser = messages.findLastIndex((m) => m.type === "user");
  const lastIdle = messages.findLastIndex((m) => m.type === "idle");
  const failed = lastIdle > lastUser && messages[lastIdle].outcome === "failed";
  const out: any[] = [];
  messages.forEach((m, i) => {
    if (m.type === "user") {
      out.push({ role: "user", time: m.time, text: m.text, parts: [{ type: "text", text: m.text }] });
    } else if (m.type === "assistant") {
      const parts = (m.content ?? []).map((c: any) =>
        c.type === "tool"
          ? {
              type: "tool",
              tool: c.name,
              state: {
                status: c.state?.status === "streaming" ? "pending" : c.state?.status,
                input: c.state?.input,
                output: textOf(c.state?.content),
              },
            }
          : { type: c.type, text: c.text },
      );
      out.push({
        role: "assistant",
        time: m.time,
        finish: m.finish,
        error: failed && i > lastUser ? m.error : undefined,
        turnOpen: i > lastIdle,
        parts,
      });
    }
  });
  return out;
}
