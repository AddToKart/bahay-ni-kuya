// Dynamic character nodes: creation, animation frame sync, tethers, name tags,
// speech bubbles and the ON AIR sign.

import type { MapRenderer } from "./renderer.js";
import type { RoomId } from "../../map.js";
import { resolveCharacterFrame, resolveEmoteFrame, type Facing, type Action, type Emote } from "../../anim.js";
import { makePlate } from "./labels.js";
import { isWater } from "./scene.js";

declare const PIXI: any;

export interface CharacterRenderState {
  key: string;
  harness: string;
  parentKey: string | null;
  sub: boolean;
  sleeping: boolean;
  room: RoomId;
  label: string;
  name?: string;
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

function createCharacterNode(r: MapRenderer, key: string): any {
  const container = new PIXI.Container();

  const shadow = new PIXI.Graphics();
  shadow.ellipse(0, 0, 7, 3).fill({ color: 0x1c1727, alpha: 0.35 });
  const ring = new PIXI.Graphics();
  const body = new PIXI.Sprite();
  body.anchor.set(0.5, 1.0); // Foot anchor
  const emote = new PIXI.Sprite();
  emote.anchor.set(0.5, 1.0);
  emote.visible = false;
  // Carried prop (bag on arrival, suitcase on eviction, folder for guests)
  const carry = new PIXI.Sprite();
  carry.anchor.set(0.5, 1.0);
  carry.position.set(-10, -2);
  carry.scale.set(0.85);
  const wake = new PIXI.Graphics(); // water line when swimming
  container.addChild(shadow, ring, body, carry, wake, emote);

  const tether = new PIXI.Graphics();
  (tether as any).footY = 0;
  r.ysortContainer.addChild(tether, container);

  const tag = makePlate(0x2b2119, 0x1c1727, "#f4ead8", 10);
  const bubble = makePlate(0xfbf6ea, 0x1c1727, "#2b2119", 11);
  r.labelContainer.addChild(tag, bubble);

  const node = { container, body, shadow, ring, emote, carry, wake, tether, tag, bubble };
  r.charNodes.set(key, node);
  return node;
}

function syncCharacter(r: MapRenderer, chars: Map<string, CharacterRenderState>, c: CharacterRenderState, now: number): void {
  const node = r.charNodes.get(c.key) ?? createCharacterNode(r, c.key);

  const carryTex = c.carry ? r.getTexture(`prop-${c.carry}/default`) : null;
  node.carry.visible = Boolean(carryTex);
  if (carryTex) node.carry.texture = carryTex;

  const x = Math.round(c.x);
  const y = Math.round(c.y);
  const swimming = isWater(r, c.x, c.y - 6);
  const bob = swimming ? Math.round(Math.sin(now / 260 + x)) : 0;
  node.container.position.set(x, y + bob);
  node.container.footY = c.y;

  const scale = c.guest ? 0.85 : c.sub ? 0.75 : 1.0;
  const { frameKey, flipX } = resolveCharacterFrame(c.harness, c.facing, swimming ? "swim" : c.action, c.instanceIndex, now);
  const tex = r.getTexture(frameKey);
  if (tex) {
    node.body.texture = tex;
    node.body.scale.set(flipX ? -scale : scale, scale);
  }

  // In the pool only head and shoulders show above the water
  node.shadow.visible = !swimming;
  node.body.y = swimming ? 8 * scale : 0;
  node.wake.clear();
  if (swimming) {
    const phase = Math.floor(now / 250) % 2;
    node.wake.rect(-9, -2, 18, 11).fill({ color: 0x2f93bd });
    node.wake.rect(-11 + phase, -3, 22 - phase * 2, 2).fill({ color: 0xe8ffff, alpha: 0.85 });
  }

  const followed = r.camera.follow === c.key;
  node.ring.clear();
  if (followed) node.ring.ellipse(0, 0, 11, 5).stroke({ color: 0xffd27a, width: 2 });

  // Subagent tether back to the parent
  const parent = c.sub && c.parentKey ? chars.get(c.parentKey) : undefined;
  node.tether.clear();
  if (parent) {
    const dx = parent.x - c.x;
    const dy = parent.y - c.y;
    const steps = Math.floor(Math.hypot(dx, dy) / 8);
    const slide = (now / 90) % 8;
    for (let i = 0; i < steps; i++) {
      const t = (i * 8 + slide) / (steps * 8);
      node.tether.rect(Math.round(c.x + dx * t) - 1, Math.round(c.y - 3 + dy * t) - 1, 2, 2).fill({ color: 0x9fd4ff, alpha: 0.85 });
    }
  }

  const emoteKey = c.emote && (!c.emoteUntil || now < c.emoteUntil) ? resolveEmoteFrame(c.emote) : null;
  const emoteTex = emoteKey ? r.getTexture(emoteKey) : null;
  node.emote.visible = Boolean(emoteTex);
  if (emoteTex) {
    node.emote.texture = emoteTex;
    node.emote.position.y = -27 - Math.round(Math.sin(now / 180) * 2);
  }

  // Name tag under the feet, speech bubble over the head (screen space)
  const zoom = r.camera.zoom;
  const feet = r.worldToScreen(c.x, c.y);
  const name = (c.name || c.harness) + (c.guest ? " (guest)" : "");
  node.tag.set(name.length > 18 ? `${name.slice(0, 17)}…` : name, followed ? 0x8d5a1d : 0x2b2119);
  node.tag.position.set(Math.round(feet.x), Math.round(feet.y + 11));
  node.tag.visible = zoom >= 0.9 || followed;

  let said = "";
  let color = 0xfbf6ea;
  if (c.blocked || c.errorState) {
    said = c.errorState ? "error" : "needs you";
    color = 0xffb4a0;
  } else if (c.working && !c.sleeping && (c.action !== "walk" || (c.tool && now < c.bubbleUntil))) {
    said = c.tool && now < c.bubbleUntil ? c.tool : ["·  ", "·· ", "···"][Math.floor(now / 400) % 3]!;
  } else if (c.sleeping) {
    said = "z z z";
  }
  node.bubble.visible = Boolean(said) && !emoteTex && (zoom >= 0.6 || c.blocked || c.errorState);
  if (node.bubble.visible) {
    node.bubble.set(said.length > 22 ? `${said.slice(0, 21)}…` : said, color);
    node.bubble.position.set(Math.round(feet.x), Math.round(feet.y - 30 * scale * zoom - 8));
  }
}

/** Push each label past the ones already placed, down (1) or up (-1). */
function stack(plates: any[], direction: 1 | -1): void {
  const placed: any[] = [];
  for (const plate of plates) {
    if (!plate.visible) continue;
    for (let tries = 0; ; tries++) {
      const hit = placed.find((o) => Math.abs(o.x - plate.x) < (o.boxW + plate.boxW) / 2 && Math.abs(o.y - plate.y) < plate.boxH);
      if (!hit) {
        placed.push(plate);
        break;
      }
      // In a crowd, show three labels rather than a tower of them
      if (tries >= 2) {
        plate.visible = false;
        break;
      }
      plate.y = hit.y + direction * plate.boxH;
    }
  }
}

export function syncCharacters(r: MapRenderer, chars: Map<string, CharacterRenderState>, now: number): void {
  const activeKeys = new Set<string>();
  for (const c of [...chars.values()].sort((a, b) => a.y - b.y)) {
    activeKeys.add(c.key);
    syncCharacter(r, chars, c, now);
  }

  for (const [key, node] of r.charNodes.entries()) {
    if (activeKeys.has(key)) continue;
    for (const obj of [node.container, node.tether, node.tag, node.bubble]) obj.destroy({ children: true });
    r.charNodes.delete(key);
  }

  // Labels of housemates standing together stack instead of overlapping
  stack([...activeKeys].map((key) => r.charNodes.get(key).tag), 1);
  stack([...activeKeys].reverse().map((key) => r.charNodes.get(key).bubble), -1);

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
      r.onairSprite.position.set(6 * 16, 15 * 16 + 4);
      r.stageContainer.addChild(r.onairSprite);
    }
  }
  if (r.onairSprite) {
    r.onairSprite.visible = chairOccupied;
    r.onairSprite.alpha = 0.75 + Math.sin(now / 300) * 0.25;
  }
}
