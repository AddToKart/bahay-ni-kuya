// Hamon (collab) facade barrel. The implementation lives in `src/modules/collab/`:
//   engine    task registry, startTask and the idle-handoff FSM
//   rush      rush-mode and turn-based prompt builders
//   recovery  cancel/approve/retry/followup and session-error handling
//   report    completed-turn response scraping
//   kuya      Kuya meta-decomposition (LLM + heuristic)
export { CollabManager, isVerifierAgent } from "./modules/collab/engine.ts";
export type {
  CollabMember,
  CollabMemberInput,
  CollabSubtask,
  CollabTask,
  KuyaConfig,
} from "./types.ts";
