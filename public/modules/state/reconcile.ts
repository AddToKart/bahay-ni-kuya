// Snapshot -> desired character reconciliation, POI planning and Kuya banner transitions.

import type { HouseLifeManager, POI } from "../../life.js";
import type { KuyaLayer } from "../../kuya.js";
import type { RoomId } from "../../map.js";
import type { Point } from "../../nav.js";
import { displayName, labelForSession, nextInstanceIndex, sessionKey } from "./labels.js";
import { visibleSessions, type Char, type CharMeta, type Desired, type SessionView, type Snapshot } from "./types.js";
import type { Action, Facing } from "../../anim.js";

export interface ReconcileDeps {
  chars: Map<string, Char>;
  charMeta: Map<string, CharMeta>;
  lifeManager: HouseLifeManager;
  kuya: KuyaLayer;
  getActiveHouseId(): string;
  path(fromX: number, fromY: number, toX: number, toY: number): Point[];
}

export function reconcile(snap: Snapshot, now: number, deps: ReconcileDeps): number {
  const { chars, charMeta, lifeManager, kuya } = deps;
  const activeHouseId = deps.getActiveHouseId();
  const visible = visibleSessions(snap.sessions, activeHouseId);

  const byKey = new Map<string, SessionView>();
  for (const s of visible) byKey.set(sessionKey(s.harness, s.sessionId), s);
  const names = new Map<string, string>();

  const desired = new Map<string, Desired>();
  const harnessInstances = new Map<string, number>();

  for (const s of visible) {
    const key = sessionKey(s.harness, s.sessionId);
    charMeta.set(key, {
      agent: s.agent,
      model: s.model,
      housemateKey: s.housemateKey,
      currentAction: s.currentAction,
      currentThought: s.currentThought,
    });
    const parent = s.parentId ? byKey.get(sessionKey(s.harness, s.parentId)) : undefined;
    const parentKey = parent ? sessionKey(parent.harness, parent.sessionId) : null;
    const sub = parentKey !== null;
    const label = labelForSession(s, parent);
    names.set(key, displayName(s, sub));

    const instanceIndex = sub ? 0 : nextInstanceIndex(s.harness, harnessInstances);

    const hasActiveActivity = Boolean(
      s.state === "working" ||
      s.tool ||
      (typeof s.currentThought === "string" && s.currentThought.trim().length > 0) ||
      (typeof s.currentAction === "string" && /thinking|tool|patch|run|execut|analyz|work/i.test(s.currentAction))
    );
    const isWorking = hasActiveActivity || s.state === "working";
    const isStandby = s.state === "standby";
    const isBlocked = s.state === "blocked";
    const isError = s.state === "error";
    const isArriving = s.state === "arriving";
    const isEvicting = s.state === "evicting";
    const isQueued = s.state === "queued_for_confession";
    const isInConfession = s.state === "in_confession";
    const isCalled = s.state === "called";
    const isConfession = isQueued || isInConfession || isCalled;

    let room: RoomId = "living";
    if (isBlocked || isConfession) {
      room = "confession";
    } else if (isArriving || isEvicting) {
      room = "hallway";
    } else if (isWorking || isStandby) {
      room = "office";
    }

    desired.set(key, {
      key,
      harness: s.harness,
      parentKey,
      sub,
      sleeping: false,
      state: s.state,
      room,
      label,
      working: isWorking,
      standby: isStandby,
      blocked: isBlocked,
      errorState: isError,
      errorCount: s.errorCount || 0,
      nominated: s.nominated || false,
      tool: s.tool ?? null,
      directory: s.directory,
      pid: s.pid,
      instanceIndex,
      arriving: isArriving,
      evicting: isEvicting,
      confession: isConfession,
      queued: isQueued,
      called: isCalled,
      guest: s.guest === true,
      currentAction: s.currentAction,
      currentThought: s.currentThought,
    });
  }

  const sleepingCount = [...desired.values()].filter((d) => d.sleeping).length;

  // Drop characters that no longer exist (preserve manual test walker)
  for (const key of [...chars.keys()]) {
    if (key !== "test:walker" && !desired.has(key)) {
      chars.delete(key);
      lifeManager.removeHousemate(key);
    }
  }

  for (const d of desired.values()) {
    let c = chars.get(d.key);
    let poi: POI | null = null;

    if (d.sleeping) {
      poi = lifeManager.pickBedPOI(d.key);
    } else if (d.confession) {
      // Confession Room: the chair occupant uses the chair; queued askers stand at the east wall.
      poi = lifeManager.getPOI("confession_chair") || null;
      if (poi && !d.queued) lifeManager.reservePOI(d.key, poi.id);
    } else if (d.arriving) {
      poi = lifeManager.pickIdlePOI(d.key, now);
    } else if (d.evicting) {
      poi = null;
    } else if (d.blocked) {
      // Confession room for blocked / permission required
      poi = lifeManager.getPOI("confession_chair") || null;
      if (poi) lifeManager.reservePOI(d.key, poi.id);
    } else if (d.working || d.standby) {
      poi = lifeManager.pickDeskPOI(d.key, d.sub);
    } else {
      // Idle housemate
      const prevState = lifeManager.states.get(d.key);
      if (!prevState || prevState.isSleeping || !prevState.currentPoiId) {
        poi = lifeManager.pickIdlePOI(d.key, now);
      } else {
        poi = lifeManager.getPOI(prevState.currentPoiId) || lifeManager.pickIdlePOI(d.key, now);
      }
    }

    let targetX = poi ? poi.x * 16 + 8 : 18 * 16 + 8;
    let targetY = poi ? poi.y * 16 + 14 : 6 * 16 + 14;
    if (d.queued) {
      targetX = 7 * 16 + 8;
      targetY = 19 * 16 + 14;
    }
    if (d.evicting) {
      targetX = 26 * 16 + 8;
      targetY = 35 * 16 + 14;
    }
    const poiFacing: Facing = poi ? poi.facing : "down";
    const poiAction: Action = poi
      ? (d.standby ? "sit" : poi.action)
      : d.sleeping
        ? "sleep"
        : d.working
          ? "type"
          : "sit";
    const targetRoom: RoomId = poi ? poi.room : d.room;

    if (!c) {
      // Determine spawn location
      let spawnX = 6 * 16 + 8;
      let spawnY = 11 * 16 + 14;

      if (d.arriving) {
        // Yard gate: housemates walk up the path and in through the front door.
        spawnX = 26 * 16 + 8;
        spawnY = 35 * 16 + 14;
      } else if (d.sleeping) {
        spawnX = targetX;
        spawnY = targetY;
      } else if (d.sub && d.parentKey && chars.has(d.parentKey)) {
        // Subagents spawn directly at their parent
        const parent = chars.get(d.parentKey)!;
        spawnX = parent.x;
        spawnY = parent.y;
      }

      c = {
        key: d.key,
        harness: d.harness,
        parentKey: d.parentKey,
        sub: d.sub,
        sleeping: d.sleeping,
        room: targetRoom,
        label: d.label,
        name: names.get(d.key),
        state: d.state,
        working: d.working,
        blocked: d.blocked,
        errorState: d.errorState,
        errorCount: d.errorCount,
        nominated: d.nominated,
        tool: d.tool,
        lastTool: null,
        bubbleUntil: 0,
        directory: d.directory,
        pid: d.pid,
        instanceIndex: d.instanceIndex,
        subagentCount: 0,
        x: spawnX,
        y: spawnY,
        targetX,
        targetY,
        path: d.sleeping ? [] : deps.path(spawnX, spawnY, targetX, targetY),
        facing: poiFacing,
        action: d.sleeping ? "sleep" : "walk",
        emote: d.working ? "exclamation" : null,
        emoteUntil: d.working ? now + 2500 : undefined,
        walking: !d.sleeping,
        poiId: poi ? poi.id : null,
        guest: d.guest,
        carry: d.evicting ? "suitcase" : d.arriving ? "bag" : d.guest ? "folder" : null,
        currentAction: d.currentAction,
        currentThought: d.currentThought,
      };
      chars.set(d.key, c);

      // Initial task Kuya banner if starting directly into work
      if (d.working) {
        kuya.announce(kuya.formatLine("task_call", { harness: d.harness }));
      }
    } else {
      // Handle state transitions and Kuya announcements
      const prevState = c.state;
      const prevWorking = c.working;
      const prevBlocked = c.blocked;

      c.label = d.label;
      c.name = names.get(d.key);
      c.state = d.state;
      c.working = d.working;
      c.blocked = d.blocked;
      c.errorState = d.errorState;
      c.errorCount = d.errorCount;
      c.nominated = d.nominated;
      c.tool = d.tool;
      c.directory = d.directory;
      c.pid = d.pid;
      c.instanceIndex = d.instanceIndex;
      c.parentKey = d.parentKey;
      c.sub = d.sub;
      c.guest = d.guest;
      c.carry = d.evicting ? "suitcase" : d.arriving ? "bag" : d.guest ? "folder" : null;
      c.currentAction = d.currentAction;
      c.currentThought = d.currentThought;

      // 0. Phase 2: arrival, eviction, confession question, Kuya call
      if (d.arriving && prevState !== "arriving") {
        kuya.announce(kuya.formatLine("summon_welcome", { harness: d.harness, name: d.label }));
      } else if (d.evicting && prevState !== "evicting") {
        c.emote = "exclamation";
        c.emoteUntil = now + 3000;
        kuya.announce(kuya.formatLine("evict_line", { harness: d.harness, name: d.label }));
      } else if (d.called && prevState !== "called") {
        kuya.announce(kuya.formatLine("call_to_confession", { harness: d.harness, name: d.label }));
      } else if (
        d.confession &&
        prevState !== "in_confession" &&
        prevState !== "queued_for_confession" &&
        prevState !== "called"
      ) {
        c.emote = "exclamation";
        c.emoteUntil = now + 4000;
        kuya.announce(kuya.formatLine("confession_call", { harness: d.harness, name: d.label }));
      }
      // 1. Task Started
      else if (!prevWorking && d.working) {
        c.emote = "exclamation";
        c.emoteUntil = now + 3000;
        kuya.announce(kuya.formatLine("task_call", { harness: d.harness }));
      }
      // 2. Blocked / Permission Asked
      else if (!prevBlocked && d.blocked) {
        c.emote = "exclamation";
        c.emoteUntil = now + 4000;
        kuya.announce(kuya.formatLine("blocked_confession", { harness: d.harness }));
      }
      // 3. Error / Nominated
      else if (d.errorState && prevState !== "error") {
        c.emote = "facepalm";
        c.emoteUntil = now + 3500;
        if (d.nominated) {
          kuya.announce(kuya.formatLine("nominated", { harness: d.harness }));
        } else {
          kuya.announce(kuya.formatLine("error_facepalm", { harness: d.harness }));
        }
      }
      // 4. Task Completed / Returned to Idle
      else if (prevWorking && !d.working && !d.blocked && !d.errorState) {
        c.emote = "thumbs_up";
        c.emoteUntil = now + 3500;
        kuya.announce(kuya.formatLine("task_completed", { harness: d.harness }));
      }
      // 5. Wake up event
      else if (c.sleeping && !d.sleeping) {
        c.emote = "thumbs_up";
        c.emoteUntil = now + 3000;
        kuya.announce(kuya.formatLine("wake_up", { harness: d.harness }));
      }

      c.sleeping = d.sleeping;

      const roomChanged = c.room !== targetRoom;
      const targetChanged = Math.abs(c.targetX - targetX) > 4 || Math.abs(c.targetY - targetY) > 4;

      if (roomChanged || targetChanged) {
        c.room = targetRoom;
        c.targetX = targetX;
        c.targetY = targetY;
        c.poiId = poi ? poi.id : null;
        c.path = deps.path(c.x, c.y, targetX, targetY);
        c.action = "walk";
        c.walking = true;
      }
    }

    if (c.working) {
      if (c.tool) {
        if (c.tool !== c.lastTool) {
          c.lastTool = c.tool;
          c.bubbleUntil = now + 4000;
        }
      } else {
        c.lastTool = null;
      }
    } else {
      c.lastTool = null;
      c.bubbleUntil = 0;
    }
  }

  // Recalculate subagent counts
  for (const c of chars.values()) c.subagentCount = 0;
  for (const c of chars.values()) {
    if (c.parentKey && chars.has(c.parentKey)) {
      chars.get(c.parentKey)!.subagentCount += 1;
    }
  }

  return sleepingCount;
}
