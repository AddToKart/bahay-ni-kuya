// Dynamic character nodes: creation, animation frame sync, tethers, bubbles and the ON AIR sign.

import type { MapRenderer } from "./renderer.js";
import type { RoomId } from "../../map.js";
import {
  resolveCharacterFrame,
  resolveEmoteFrame,
  type Facing,
  type Action,
  type Emote,
} from "../../anim.js";

declare const PIXI: any;

export interface CharacterRenderState {
  key: string;
  harness: string;
  parentKey: string | null;
  sub: boolean;
  sleeping: boolean;
  room: RoomId;
  label: string;
  working: boolean;
  blocked: boolean;
  errorState: boolean;
  tool: string | null;
  bubbleUntil: number;
  instanceIndex: number;
  subagentCount: number;
  x: number;
  y: number;
  facing: Facing;
  action: Action;
  emote: Emote;
  emoteUntil?: number;
  state?: string;
  guest?: boolean;
  carry?: "bag" | "suitcase" | "folder" | null;
}

function createCharacterNode(r: MapRenderer, key: string): void {
  // Create new character display node
  const container = new PIXI.Container();

  // Soft drop shadow
  const shadow = new PIXI.Graphics();
  shadow.ellipse(0, 0, 7, 3);
  shadow.fill({ color: 0x000000, alpha: 0.35 });
  container.addChild(shadow);

  // Body sprite
  const body = new PIXI.Sprite();
  body.anchor.set(0.5, 1.0); // Foot anchor
  container.addChild(body);

  // Emote sprite
  const emote = new PIXI.Sprite();
  emote.anchor.set(0.5, 1.0);
  emote.position.set(0, -32);
  emote.visible = false;
  container.addChild(emote);

  // Carried prop (bag on arrival, suitcase on eviction, folder for guests)
  const carrySprite = new PIXI.Sprite();
  carrySprite.anchor.set(0.5, 1.0);
  carrySprite.position.set(-10, -2);
  carrySprite.scale.set(0.85);
  carrySprite.visible = false;
  container.addChild(carrySprite);

  // Guest lanyard badge on the chest
  const badgeSprite = new PIXI.Sprite();
  badgeSprite.anchor.set(0.5, 1.0);
  badgeSprite.position.set(0, -15);
  badgeSprite.scale.set(0.5);
  badgeSprite.visible = false;
  container.addChild(badgeSprite);

  // GUEST tag (Phase 4 real child sessions)
  const guestTag = new PIXI.Text({
    text: "GUEST",
    style: new PIXI.TextStyle({
      fontFamily: "ui-monospace, monospace",
      fontSize: 8,
      fill: "#7dd3fc",
      fontWeight: "bold",
      stroke: { color: "#0c0f16", width: 2 },
    }),
  });
  guestTag.anchor.set(0.5, 1);
  guestTag.position.set(0, -24);
  guestTag.visible = false;
  container.addChild(guestTag);

  // Speech / Tool Bubble
  const bubble = new PIXI.Container();
  bubble.visible = false;
  bubble.position.set(0, -36);

  const bubbleBg = new PIXI.Graphics();
  bubble.addChild(bubbleBg);

  const bubbleText = new PIXI.Text({
    text: "",
    style: new PIXI.TextStyle({
      fontFamily: "ui-monospace, monospace",
      fontSize: 9,
      fill: "#1f2937",
      fontWeight: "bold",
    }),
  });
  bubbleText.anchor.set(0.5, 0.5);
  bubble.addChild(bubbleText);
  container.addChild(bubble);

  // Subagent tether line
  const tether = new PIXI.Graphics();
  r.ysortContainer.addChild(tether);

  r.charNodes.set(key, {
    container,
    body,
    shadow,
    emote,
    bubble,
    bubbleText,
    bubbleBg,
    tether,
    carrySprite,
    badgeSprite,
    guestTag,
  });
  r.ysortContainer.addChild(container);
}

function syncCharacter(
  r: MapRenderer,
  chars: Map<string, CharacterRenderState>,
  c: CharacterRenderState,
  now: number,
): void {
  let node = r.charNodes.get(c.key);
  if (!node) {
    createCharacterNode(r, c.key);
    node = r.charNodes.get(c.key)!;
  }

  // Carried prop + guest badge (Phase 2 art)
  if (c.carry) {
    const carryTex = r.getTexture(`prop-${c.carry}/default`);
    if (carryTex) {
      node.carrySprite.texture = carryTex;
      node.carrySprite.visible = true;
    } else {
      node.carrySprite.visible = false;
    }
  } else {
    node.carrySprite.visible = false;
  }
  if (c.guest) {
    const badgeTex = r.getTexture("prop-lanyard-badge/default");
    if (badgeTex) {
      node.badgeSprite.texture = badgeTex;
      node.badgeSprite.scale.set(0.9);
      node.badgeSprite.position.set(7, -14);
      node.badgeSprite.visible = true;
    } else {
      node.badgeSprite.visible = false;
    }
  } else {
    node.badgeSprite.visible = false;
  }
  node.guestTag.visible = Boolean(c.guest);

  // Update position
  node.container.position.set(Math.round(c.x), Math.round(c.y));
  (node.container as any).footY = c.y;

  // Scale (mini-chibi for subagents)
  const scale = c.guest ? 0.85 : c.sub ? 0.72 : 1.0;

  // Resolve animation frame
  const { frameKey, flipX } = resolveCharacterFrame(c.harness, c.facing, c.action, c.instanceIndex, now);
  const tex = r.getTexture(frameKey);
  if (tex) {
    node.body.texture = tex;
    node.body.scale.set(flipX ? -scale : scale, scale);
  }

  // Update subagent tether
  if (c.sub && c.parentKey) {
    const parent = chars.get(c.parentKey);
    if (parent) {
      node.tether.clear();
      const ax = Math.round(c.x);
      const ay = Math.round(c.y - 12);
      const bx = Math.round(parent.x);
      const by = Math.round(parent.y - 14);
      const len = Math.hypot(bx - ax, by - ay);
      const seg = 6;
      for (let d = 0; d < len; d += seg * 2) {
        const t0 = d / len;
        const t1 = Math.min(1, (d + seg) / len);
        node.tether.moveTo(ax + (bx - ax) * t0, ay + (by - ay) * t0);
        node.tether.lineTo(ax + (bx - ax) * t1, ay + (by - ay) * t1);
      }
      node.tether.stroke({ color: 0x38bdf8, alpha: 0.9, width: 3 });
      node.tether.visible = true;
    } else {
      node.tether.visible = false;
    }
  } else {
    node.tether.visible = false;
  }

  // Update emote
  const isEmoteActive = c.emote && (!c.emoteUntil || now < c.emoteUntil);
  if (isEmoteActive) {
    const emoteTex = r.getTexture(resolveEmoteFrame(c.emote!) || "");
    if (emoteTex) {
      node.emote.texture = emoteTex;
      node.emote.visible = true;
      // Gentle floating bounce
      node.emote.position.y = -34 - Math.sin(now / 180) * 3;
    } else {
      node.emote.visible = false;
    }
  } else {
    node.emote.visible = false;
  }

  // Update typing / tool bubble
  if (!c.sleeping && c.working && !isEmoteActive) {
    const txt = c.tool && now < c.bubbleUntil ? c.tool : "thinking...";
    node.bubbleText.text = txt;
    const bw = Math.max(28, node.bubbleText.width + 10);
    const bh = 14;

    node.bubbleBg.clear();
    node.bubbleBg.roundRect(-bw / 2, -bh / 2, bw, bh, 3);
    node.bubbleBg.fill({ color: 0xffffff, alpha: 0.95 });
    node.bubbleBg.stroke({ color: 0x38bdf8, width: 1 });
    // Tail
    node.bubbleBg.moveTo(-2, bh / 2);
    node.bubbleBg.lineTo(2, bh / 2);
    node.bubbleBg.lineTo(0, bh / 2 + 3);
    node.bubbleBg.fill({ color: 0xffffff });

    node.bubble.visible = true;
    node.bubble.position.y = -36 - Math.sin(now / 220) * 2;
  } else if (c.blocked && !isEmoteActive) {
    node.bubbleText.text = "!";
    node.bubbleBg.clear();
    node.bubbleBg.roundRect(-8, -8, 16, 16, 8);
    node.bubbleBg.fill({ color: 0xef4444 });
    node.bubbleText.style.fill = "#ffffff";
    node.bubble.visible = true;
  } else {
    node.bubble.visible = false;
  }
}

export function syncCharacters(
  r: MapRenderer,
  chars: Map<string, CharacterRenderState>,
  now: number,
): void {
  // Synchronize character nodes
  const activeKeys = new Set<string>();

  for (const c of chars.values()) {
    activeKeys.add(c.key);
    syncCharacter(r, chars, c, now);
  }

  // Clean up removed characters
  for (const [key, node] of r.charNodes.entries()) {
    if (!activeKeys.has(key)) {
      r.ysortContainer.removeChild(node.container);
      r.ysortContainer.removeChild(node.tether);
      r.charNodes.delete(key);
    }
  }

  // Confession Room ON AIR sign (visible while the chair is occupied or a call is active)
  let chairOccupied = false;
  for (const c of chars.values()) {
    if (c.state === "in_confession" || c.state === "called") {
      chairOccupied = true;
      break;
    }
  }
  if (!r.onairSprite) {
    const onairTex = r.getTexture("prop-onair-sign/default");
    if (onairTex) {
      r.onairSprite = new PIXI.Sprite(onairTex);
      r.onairSprite.position.set(4 * 16, 16 * 16);
      r.stageContainer.addChild(r.onairSprite);
    }
  }
  if (r.onairSprite) {
    r.onairSprite.visible = chairOccupied;
    r.onairSprite.alpha = 0.75 + Math.sin(now / 300) * 0.25;
  }
}
