// Prompt turns: sending a confession-room message and draining the queue under the turn cap.
import type { HousemateRec } from "../../types";
import { HARNESS, HOLD, MAX_CONCURRENT_TURNS } from "./state.ts";
import type { HousemateContext } from "./types.ts";

export async function sendMessage(
  ctx: HousemateContext,
  rec: HousemateRec,
  text: string,
): Promise<void> {
  const client = ctx.supervisor.client;
  if (!client) throw new Error("opencode server not ready");
  ctx.state.callActive.set(rec.key, HOLD);
  rec.state = "called";
  ctx.store.ingest({
    harness: HARNESS,
    type: "kuya_call",
    sessionId: rec.sessionId,
    housemateKey: rec.key,
  });
  ctx.store.ingest({
    harness: HARNESS,
    type: "chat_message",
    sessionId: rec.sessionId,
    role: "kuya",
    text,
  });
  void client
    .prompt(rec.sessionId, rec.directory, {
      message: text,
      agent: rec.agent,
      model: {
        providerID: rec.provider,
        modelID: rec.model,
        ...(rec.variant ? { variant: rec.variant } : {}),
      },
    })
    .then((res: unknown) => {
      if (res && typeof res === "object") {
        const resObj = res as Record<string, any>;
        let replyText = "";
        if (Array.isArray(resObj.parts)) {
          for (const pt of resObj.parts) {
            if (pt?.type === "text" && typeof pt?.text === "string") {
              replyText += pt.text;
            }
          }
        } else if (typeof resObj.text === "string") {
          replyText = resObj.text;
        }
        // Do not ingest if it's the echoed user prompt (opencode returns the created user message)
        if (resObj.role === "user" || replyText.trim() === text.trim()) {
          return;
        }
        if (replyText.trim()) {
          ctx.store.ingest({
            harness: HARNESS,
            type: "chat_message",
            sessionId: rec.sessionId,
            role: "housemate",
            text: replyText.trim().slice(0, 400),
          });
        }
      }
    })
    .catch((error: unknown) => {
      ctx.store.ingest({
        harness: HARNESS,
        type: "error",
        sessionId: rec.sessionId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
}

export function drainQueue(ctx: HousemateContext): void {
  const { promptQueue, activeTurns, recs } = ctx.state;
  while (promptQueue.length > 0 && activeTurns.size < MAX_CONCURRENT_TURNS) {
    const next = promptQueue.shift();
    if (!next) break;
    const rec = recs.get(next.key);
    if (!rec) continue;
    void sendMessage(ctx, rec, next.message).catch(() => undefined);
  }
}
