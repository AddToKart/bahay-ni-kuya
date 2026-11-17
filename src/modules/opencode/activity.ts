// Builds the agent-inspector payload from a housemate record + live messages.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentInspectionData, HousemateRec, SessionState } from "../../types";
import type { OpenCodeClient } from "./client.ts";

export interface InspectionDeps {
  client: OpenCodeClient | null;
  onError?: (sessionId: string, error: string) => void | Promise<boolean>;
  getCollabState?: (sessionId: string) => SessionState | null;
}

export async function buildAgentInspection(
  rec: HousemateRec,
  deps: InspectionDeps,
): Promise<AgentInspectionData> {
  let fullMessages: any[] = [];
  try {
    if (deps.client) {
      fullMessages = await deps.client.messages(rec.sessionId, rec.directory);
    }
  } catch {}

  const discoveredFiles = new Set<string>(rec.filesEdited || []);
  try {
    if (existsSync(rec.directory)) {
      const entries = readdirSync(rec.directory, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isFile() && !ent.name.startsWith(".") && ent.name !== "node_modules") {
          discoveredFiles.add(ent.name);
        } else if (ent.isDirectory() && ent.name === "src") {
          try {
            const subEntries = readdirSync(join(rec.directory, "src"), { withFileTypes: true });
            for (const sub of subEntries) {
              if (sub.isFile() && !sub.name.startsWith(".")) {
                discoveredFiles.add(`src/${sub.name}`);
              }
            }
          } catch {}
        }
      }
    }
  } catch {}

  // Scan messages for file references, tool outputs and model error details.
  let detectedError = rec.lastError;
  let detectedErrorTs = rec.errorTimestamp;

  for (const msg of fullMessages) {
    if (msg.error) {
      detectedError =
        typeof msg.error === "string" ? msg.error : msg.error.message || JSON.stringify(msg.error);
      detectedErrorTs = detectedErrorTs || Date.now();
    }
    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    for (const p of parts) {
      if (p.type === "error" || p.error) {
        detectedError =
          typeof p.error === "string"
            ? p.error
            : p.text || (typeof p.error === "object" ? p.error.message : "Turn error");
        detectedErrorTs = detectedErrorTs || Date.now();
      }
      if (
        typeof p.text === "string" &&
        /rate\s*limit|quota exceeded|out of tokens|429 too many|credit balance/i.test(p.text)
      ) {
        detectedError = p.text;
        detectedErrorTs = detectedErrorTs || Date.now();
      }
      if (p.type === "tool") {
        const input = p.input || p.state?.input || p.args || {};
        const path = input.path || input.filePath || input.file;
        if (typeof path === "string") discoveredFiles.add(path);
        if (typeof input.command === "string") {
          const m = input.command.match(
            /(?:>{1,2}|\btouch\s+)\s*([\w./\\-]+\.[a-zA-Z0-9]+|[\w./\\-]+)/,
          );
          if (m && m[1] && m[1] !== "dev/null") discoveredFiles.add(m[1]);
        }
      } else if (p.type === "patch" && (p.file || p.path)) {
        discoveredFiles.add(String(p.file || p.path));
      }
    }
  }

  if (detectedError && !rec.lastError) {
    rec.lastError = detectedError;
    rec.errorTimestamp = detectedErrorTs || Date.now();
    rec.state = "error";
    rec.currentAction = `Error: ${detectedError.slice(0, 80)}`;
    if (deps.onError) void deps.onError(rec.sessionId, detectedError);
  }

  const collabState = deps.getCollabState?.(rec.sessionId);
  const state = collabState === "error" || rec.lastError ? "error" : collabState || rec.state;
  return {
    key: rec.key,
    name: rec.name,
    agent: rec.agent,
    model: `${rec.provider}/${rec.model}`,
    provider: rec.provider,
    state,
    directory: rec.directory,
    sessionId: rec.sessionId,
    lastError: rec.lastError,
    errorTimestamp: rec.errorTimestamp,
    currentAction: rec.lastError
      ? `Error: ${rec.lastError}`
      : rec.currentAction || (state === "working" ? "Working on task" : state),
    currentThought: rec.currentThought || "",
    currentTool: rec.currentTool || "",
    filesEdited: Array.from(discoveredFiles),
    recentActivities: rec.recentActivities || [],
    messages: fullMessages,
  };
}
