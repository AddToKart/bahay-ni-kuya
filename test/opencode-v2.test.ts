// OpenCode 2.x translation, using payload shapes captured from a 2.5.1 server.
import { describe, expect, it } from "bun:test";
import { OpenCodeClient } from "../src/opencode-client";
import { createEventTranslator, translateMessages } from "../src/modules/opencode/translate";
import { getCompletedTurnResponse } from "../src/modules/collab/report";

const sessionID = "ses_1";
const form = {
  id: "frm_1",
  sessionID,
  title: "Questions",
  fields: [
    { key: "q0", description: "Pick a color.", type: "string", options: [{ value: "r", label: "Red" }] },
    { key: "q1", description: "Which sizes?", type: "multiselect", options: [{ value: "l", label: "Large" }] },
  ],
};

describe("event translation", () => {
  it("maps turn lifecycle, keeping failures apart from idle", () => {
    const translate = createEventTranslator();
    const types = (type: string, data = {}) => translate({ type, data: { sessionID, ...data } }).map((e) => e.type);
    expect(types("session.execution.started")).toEqual(["session.status"]);
    expect(types("session.execution.succeeded")).toEqual(["session.idle"]);
    expect(types("session.execution.failed", { error: { message: "nope" } })).toEqual(["session.error"]);
    expect(types("session.execution.interrupted", { reason: "superseded" })).toEqual([]);
  });

  it("joins a tool's name, input and output from separate events", () => {
    const translate = createEventTranslator();
    translate({ type: "session.tool.input.started", data: { sessionID, id: "c1", name: "shell" } });
    translate({ type: "session.tool.called", data: { sessionID, id: "c1", input: { command: "echo hi" } } });
    const [done] = translate({
      type: "session.tool.success",
      data: { sessionID, id: "c1", content: [{ type: "text", text: "hi\n" }] },
    });
    expect((done.properties.part as any).tool).toBe("shell");
    expect((done.properties.part as any).state).toEqual({ status: "completed", output: "hi\n", input: { command: "echo hi" } });
  });

  it("turns a form into one question per field", () => {
    const asked = createEventTranslator()({ type: "form.created", data: { form } });
    expect(asked.map((e) => e.properties.id)).toEqual(["frm_1:0", "frm_1:1"]);
    expect((asked[0].properties.questions as any)[0]).toEqual({ question: "Pick a color.", options: [{ label: "Red" }] });
  });

  it("submits a form only once every field is answered", async () => {
    const posts: any[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
      if (init.method === "POST") posts.push(JSON.parse(String(init.body)));
      return Response.json({ data: form });
    }) as unknown as typeof fetch;
    try {
      const client = new OpenCodeClient(1, "pw");
      await client.replyQuestion("frm_1:0", [["Red"]], sessionID);
      expect(posts).toEqual([]);
      await client.replyQuestion("frm_1:1", [["Large"]], sessionID);
      expect(posts).toEqual([{ answer: { q0: "r", q1: ["l"] } }]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("message translation", () => {
  const step = (text: string) => ({ type: "assistant", time: { completed: 1 }, content: [{ type: "text", text }] });
  const user = { type: "user", text: "go", time: { created: 1 } };
  const reply = (messages: any[]) =>
    getCompletedTurnResponse({ messages: async () => translateMessages(messages) } as any, sessionID, ".");

  it("does not treat a finished step as a finished turn", async () => {
    expect(await reply([user, step("working on it")])).toBeNull();
    expect(await reply([user, step("working on it"), step("done"), { type: "idle" }])).toBe("working on it\n\ndone");
  });

  it("reports an error only when the latest turn ended in failure", () => {
    const bad = { ...step(""), error: { message: "rate limit" } };
    const failed = { type: "idle", outcome: "failed" };
    const ok = { type: "idle", outcome: "succeeded" };
    expect(translateMessages([user, bad, failed])[1].error).toBeDefined();
    expect(translateMessages([user, bad, step("recovered"), ok])[1].error).toBeUndefined();
    expect(translateMessages([user, bad, failed, user, step("ok"), ok])[1].error).toBeUndefined();
  });
});
