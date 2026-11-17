// Shared route shape for the HTTP layer.
import type { Store } from "../../store.ts";
import type { Dispatcher } from "../../modules/tasks/dispatcher.ts";
import type { OpenCodeSupervisor } from "../../modules/opencode/supervisor.ts";
import type { Housemates } from "../../housemates.ts";
import type { CollabManager } from "../../collab.ts";
import type { Houses } from "../../modules/houses/houses.ts";
import type { RateLimiter } from "../../core/ratelimit.ts";

export interface ApiContext {
  store: Store;
  dispatcher: Dispatcher;
  supervisor: OpenCodeSupervisor;
  housemates: Housemates;
  collab: CollabManager;
  houses: Houses;
  limiter: RateLimiter;
  scheduleBroadcast: () => void;
  sendRaw: (payload: string) => void;
  snapshot: () => object;
}

export type Route = (
  req: Request,
  url: URL,
  ctx: ApiContext,
) => Promise<Response | null> | Response | null;
