// What lies on the ground (lot 4.9), as the server shows it: each thing its icon floating above the pack's
// item shadow, depth-sorted with the characters. A thing knocked out springs from where the server says (a
// felled tree's crown as it meets the ground, after the delay it gives), arcs to where it lies and bounces
// once, then floats gently. Picked up, it leaves for the flight to whoever took it (actions.ts). A thing
// found there on arriving simply lies. Whole source pixels all the way (crisp); with reduced motion,
// nothing arcs, bounces or floats: it is there, then it is gone.
import type { Content } from '@cozy/content';
import { DROP_LANDING_MS } from '@cozy/shared';
import { Container, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { motionReduced } from '../settings.ts';
import type { DepthLayer } from './depth.ts';

export interface ShownDrop {
  readonly id: string;
  readonly item: string;
  readonly qty: number;
  /** Where it lies, in world source pixels. */
  readonly x: number;
  readonly y: number;
  /** Where it sprang from, and how long after it appeared (for the eye only). */
  readonly ox: number;
  readonly oy: number;
  readonly delay: number;
}

export interface DropEvents {
  /** A thing knocked out first touches the ground (the n-th of those landing together). */
  landed(at: { x: number; y: number }, nth: number): void;
}

/** The first arc, then a small hop: the landing lasts as long as the server waits (DROP_LANDING_MS). */
const ARC_MS = 420;
const HOP_MS = DROP_LANDING_MS - ARC_MS;
const ARC_HEIGHT = 12;
const HOP_HEIGHT = 2;
/** At rest, the icon floats this many pixels above its shadow, one pixel up and down at a slow breath. */
const REST = 2;
const BREATH_MS = 1_800;
/** The pack's item shadow, drawn in the icon's cell (its opaque rows end the cell). */
const SHADOW = 'objects.ground/shadow';

interface Lying {
  readonly item: string;
  readonly holder: Container;
  readonly icon: Sprite;
  readonly iconFrame: string;
  readonly x: number;
  readonly y: number;
  qty: number;
  /** Time since it appeared, from minus its delay; and where it sprang from. */
  age: number;
  readonly from: { readonly x: number; readonly y: number };
  readonly nth: number;
  /** Its own phase of breath, so that things lying together do not float in step. */
  readonly phase: number;
  landed: boolean;
}

const easeOut = (t: number): number => 1 - (1 - t) * (1 - t);

export class DropLayer {
  readonly #assets: GameAssets;
  readonly #content: Content;
  readonly #depth: DepthLayer;
  readonly #lying = new Map<string, Lying>();
  events: DropEvents | undefined;

  constructor(assets: GameAssets, content: Content, depth: DepthLayer) {
    this.#assets = assets;
    this.#content = content;
    this.#depth = depth;
  }

  /** What lies on the ground as the server shows it now; `quiet`: found there (arrival), no arc. */
  sync(drops: readonly ShownDrop[], quiet: boolean): void {
    const seen = new Set<string>();
    let nth = 0;
    for (const drop of drops) {
      seen.add(drop.id);
      const known = this.#lying.get(drop.id);
      if (known) {
        known.qty = drop.qty;
        continue;
      }
      const created = this.#create(drop, quiet ? 0 : nth++, quiet);
      if (created) this.#lying.set(drop.id, created);
    }
    // Gone without a flight (taken while the message was lost, or a restore): it simply goes.
    for (const [id, lying] of this.#lying) {
      if (seen.has(id)) continue;
      lying.holder.destroy({ children: true });
      this.#lying.delete(id);
    }
  }

  /**
   * A thing picked up: where its icon is now (world source pixels) and which icon, for its flight. It leaves
   * the ground unless some of it is left there.
   */
  take(id: string, left: number): { icon: string; at: { x: number; y: number } } | undefined {
    const lying = this.#lying.get(id);
    if (!lying) return undefined;
    const at = { x: lying.holder.x + lying.icon.x, y: lying.holder.y + lying.icon.y };
    const icon = lying.iconFrame;
    if (left > 0) {
      lying.qty = left;
    } else {
      lying.holder.destroy({ children: true });
      this.#lying.delete(id);
    }
    return { icon, at };
  }

  /** How many things lie on the ground (landed or not). */
  get count(): number {
    return this.#lying.size;
  }

  /** Things lying still near a point (world source pixels), within `radius`: what they are. */
  near(x: number, y: number, radius: number): string[] {
    const items: string[] = [];
    for (const [, lying] of this.#lying) {
      if (lying.landed && Math.hypot(lying.x - x, lying.y - y) <= radius) items.push(lying.item);
    }
    return items;
  }

  update(frameMs: number): void {
    const reduced = motionReduced();
    for (const lying of this.#lying.values()) {
      lying.age += frameMs;
      const { holder, icon } = lying;
      if (lying.age < 0) continue; // waiting for the crown to meet the ground
      if (!holder.visible) holder.visible = true;
      if (reduced || lying.age >= DROP_LANDING_MS) {
        if (!lying.landed) this.#land(lying);
        holder.position.set(lying.x, lying.y);
        const breath = reduced
          ? 0
          : Math.round(Math.sin(((lying.age + lying.phase) / BREATH_MS) * Math.PI * 2) * 0.5 + 0.5);
        icon.y = -REST - breath;
        continue;
      }
      if (lying.age < ARC_MS) {
        // Along the ground from where it sprang to where it lies, high over its shadow.
        const t = lying.age / ARC_MS;
        const k = easeOut(t);
        holder.position.set(
          Math.round(lying.from.x + (lying.x - lying.from.x) * k),
          Math.round(lying.from.y + (lying.y - lying.from.y) * k),
        );
        icon.y = -REST - Math.round(ARC_HEIGHT * 4 * t * (1 - t) + (1 - t) * 4);
        continue;
      }
      if (!lying.landed) this.#land(lying);
      const t = (lying.age - ARC_MS) / HOP_MS;
      holder.position.set(lying.x, lying.y);
      icon.y = -REST - Math.round(HOP_HEIGHT * 4 * t * (1 - t));
    }
  }

  #land(lying: Lying): void {
    lying.landed = true;
    this.events?.landed({ x: lying.x, y: lying.y }, lying.nth);
  }

  #create(drop: ShownDrop, nth: number, quiet: boolean): Lying | undefined {
    const iconFrame = this.#content.items.get(drop.item)?.icon;
    if (!iconFrame) return undefined;
    const holder = new Container();
    const shadow = new Sprite(this.#assets.texture(SHADOW));
    shadow.anchor.set(0.5, 1);
    const icon = new Sprite(this.#assets.texture(iconFrame));
    icon.anchor.set(0.5, 1);
    icon.y = -REST;
    holder.addChild(shadow, icon);
    holder.position.set(drop.x, drop.y);
    holder.zIndex = drop.y * 1000 + drop.x;
    holder.visible = quiet || drop.delay <= 0;
    this.#depth.add(holder, drop.y);
    return {
      item: drop.item,
      holder,
      icon,
      iconFrame,
      x: drop.x,
      y: drop.y,
      qty: drop.qty,
      age: quiet ? DROP_LANDING_MS : -drop.delay - nth * 40,
      from: { x: drop.ox, y: drop.oy },
      nth,
      phase: Math.floor(Math.random() * BREATH_MS),
      landed: quiet,
    };
  }

  destroy(): void {
    for (const lying of this.#lying.values()) lying.holder.destroy({ children: true });
    this.#lying.clear();
  }
}
