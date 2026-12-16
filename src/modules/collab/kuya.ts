// Kuya meta-orchestrator: LLM decomposition with a deterministic heuristic fallback.
import type { OpenCodeClient } from "../opencode/client.ts";
import type { CollabMember, CollabSubtask, KuyaConfig } from "../../types.ts";
import { log } from "../../core/log.ts";
import { getCompletedTurnResponse } from "./report.ts";

export async function decomposeWithKuya(
  client: OpenCodeClient | null,
  goal: string,
  cwd: string,
  builders: CollabMember[],
  kuyaConfig?: KuyaConfig,
): Promise<CollabSubtask[]> {
  if (client && kuyaConfig?.model) {
    try {
      const session = await client.createSession({
        directory: cwd,
        title: "Kuya Orchestrator [Hamon]",
        agent: kuyaConfig.agent || "build",
        model: {
          id: kuyaConfig.model.modelID,
          providerID: kuyaConfig.model.providerID,
          ...(kuyaConfig.model.variant ? { variant: kuyaConfig.model.variant } : {}),
        },
      });

      const promptText = [
        `You are Kuya, the Meta-Orchestrator of Bahay Ni Kuya.`,
        `Analyze this mission goal for a team of ${builders.length} builder agents:`,
        `Goal: "${goal}"`,
        ``,
        `Builders:`,
        ...builders.map((b, i) => `${i + 1}. ${b.name} (OpenCode Agent: ${b.agent})`),
        ``,
        `Decompose this task into exactly ${builders.length} independent subtasks that can be worked on IN PARALLEL without file collisions.`,
        `Assign disjoint file domains to each builder so they do NOT overwrite each other's files.`,
        `Return ONLY a raw JSON array matching this format (no markdown fences, or json block):`,
        `[`,
        `  {`,
        `    "builderIndex": 0,`,
        `    "title": "Short subtask title",`,
        `    "instructions": "Specific instructions for this builder",`,
        `    "assignedFiles": ["file1.ext", "file2.ext"]`,
        `  }`,
        `]`,
      ].join("\n");

      const promptPromise = client.prompt(session.id, cwd, {
        message: promptText,
        agent: kuyaConfig.agent,
        model: kuyaConfig.model,
      });

      const res: any = await Promise.race([
        promptPromise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Kuya decomposition timeout")), 90_000),
        ),
      ]);

      let rawContent = "";
      if (res && Array.isArray(res.parts)) {
        rawContent = res.parts
          .filter((p: any) => p.type === "text" && typeof p.text === "string")
          .map((p: any) => p.text)
          .join("\n");
      } else if (res && typeof res.text === "string") {
        rawContent = res.text;
      } else {
        rawContent = (await getCompletedTurnResponse(client, session.id, cwd)) || "";
      }

      const jsonMatch =
        rawContent.match(/\[\s*\{[\s\S]*\}\s*\]/) ||
        rawContent.match(/\{[\s\S]*"subtasks"[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        const list = Array.isArray(parsed) ? parsed : parsed.subtasks;
        if (Array.isArray(list) && list.length >= builders.length) {
          return builders.map((b, idx) => {
            const item = list[idx] || list.find((it: any) => it.builderIndex === idx) || list[0];
            return {
              memberKey: b.key,
              memberName: b.name,
              agent: b.agent,
              title: item.title || `Subtask ${idx + 1} for ${b.name}`,
              instructions: item.instructions || goal,
              assignedFiles: Array.isArray(item.assignedFiles) ? item.assignedFiles : [],
              completed: false,
            };
          });
        }
      }
    } catch (err) {
      log(`collab: Kuya OpenCode decomposition error/fallback: ${String(err)}`);
    }
  }

  return heuristicDecomposition(goal, builders);
}

export function heuristicDecomposition(goal: string, builders: CollabMember[]): CollabSubtask[] {
  if (builders.length === 2) {
    const b1 = builders[0];
    const b2 = builders[1];
    const isB2UI = /ui|front|style|css|design|anim/i.test(b2.agent);
    return [
      {
        memberKey: b1.key,
        memberName: b1.name,
        agent: b1.agent,
        title: "Core Logic & Structure",
        instructions: `Implement the foundational architecture, logic, endpoints, and data handling for: "${goal}". Focus on core functionality and contracts. Keep file changes isolated to your assigned domain.`,
        assignedFiles: ["src/", "app.js", "server.js", "data.json", "index.html"],
        completed: false,
      },
      {
        memberKey: b2.key,
        memberName: b2.name,
        agent: b2.agent,
        title: isB2UI ? "UI, Styling & Animations" : "Extended Features & Enhancements",
        instructions: `Enhance the project with ${isB2UI ? "responsive UI styling, smooth animations, visual polish, and component layouts" : "secondary features, integrations, and extensions"} for: "${goal}". Avoid conflicting with core logic files.`,
        assignedFiles: ["styles.css", "dashboard.html", "components/", "theme.css"],
        completed: false,
      },
    ];
  }

  return builders.map((b, idx) => ({
    memberKey: b.key,
    memberName: b.name,
    agent: b.agent,
    title: `Domain Module ${idx + 1}`,
    instructions: `Work on module/domain slice #${idx + 1} for: "${goal}". Focus on your assigned files and agent capabilities (${b.agent}).`,
    assignedFiles: [`module_${idx + 1}/`, `part_${idx + 1}.js`],
    completed: false,
  }));
}
