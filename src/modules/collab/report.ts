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
    for (let i = lastUserIndex + 1; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.role === "assistant") {
        if (Array.isArray(m.parts)) {
          const partText = m.parts
            .filter((p: any) => p.type === "text" && typeof p.text === "string")
            .map((p: any) => p.text)
            .join("\n")
            .trim();
          if (partText) assistantTexts.push(partText);
          if (m.parts.some((p: any) => p.type === "step-finish" || p.type === "finish" || p.finish)) {
            hasCompletedParts = true;
          }
        } else if (typeof m.text === "string" && m.text.trim()) {
          assistantTexts.push(m.text.trim());
        }
        if (m.finish) hasCompletedParts = true;
      }
    }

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
