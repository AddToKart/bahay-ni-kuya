// Extracts the latest completed assistant turn from an OpenCode session.
import type { OpenCodeClient } from "../opencode/client.ts";

export async function getCompletedTurnResponse(
  client: OpenCodeClient | null,
  sessionId: string,
  directory: string,
): Promise<string | null> {
  if (!client) return null;
  try {
    const msgs = await client.messages(sessionId, directory);
    if (!Array.isArray(msgs) || msgs.length === 0) return null;

    let lastUserIndex = -1;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === "user") {
        lastUserIndex = i;
        break;
      }
    }

    if (lastUserIndex === -1 || lastUserIndex === msgs.length - 1) {
      return null;
    }

    const assistantTexts: string[] = [];
    let hasCompletedParts = false;
    let hasRunningTool = false;
    for (let i = lastUserIndex + 1; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.role === "assistant") {
        if (m.turnOpen) return null;
        if (Array.isArray(m.parts)) {
          for (const p of m.parts) {
            if (p.type === "text" && typeof p.text === "string") {
              const trimmed = p.text.trim();
              if (trimmed) assistantTexts.push(trimmed);
            }
            if (p.type === "step-finish" || p.type === "finish" || p.finish) {
              hasCompletedParts = true;
            }
            if (p.type === "tool" && (p.state?.status === "running" || p.state?.status === "pending")) {
              hasRunningTool = true;
            }
          }
        } else if (typeof m.text === "string" && m.text.trim()) {
          assistantTexts.push(m.text.trim());
        }
        if (m.finish || m.finish_reason || m.time?.completed || m.time?.finished) {
          hasCompletedParts = true;
        }
      }
    }

    if (hasRunningTool) return null;
    const combined = assistantTexts.join("\n\n").trim();
    if (combined.length > 0) return combined;
    if (hasCompletedParts) return "Subtask completed by housemate.";
    return null;
  } catch {
    return null;
  }
}

export async function getLastAssistantMessage(
  client: OpenCodeClient | null,
  sessionId: string,
  directory: string,
): Promise<string> {
  return (await getCompletedTurnResponse(client, sessionId, directory)) || "";
}
