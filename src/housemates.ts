// Housemates facade barrel. The implementation lives in `src/modules/housemates/`:
//   cast    summon (worktree + session + arrival)
//   evict   abort and keep the worktree/branch
//   dispatch task/call/answer/usage/dismiss/abort
//   turns   confession prompt sending + queue under the turn cap
//   events  the SSE pipeline (observes guests; never creates a child session)
//
// Rule 11: this module never creates a child session and never passes parentID.
export { Housemates } from "./modules/housemates/facade.ts";
export type {
  AgentActivityItem,
  AgentInspectionData,
  EvictResult,
  HousemateRec,
  SummonInput,
  SummonResult,
} from "./types.ts";
