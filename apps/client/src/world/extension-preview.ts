// Where the island may grow (phase 4, lot 4.3), drawn in the world while the player plans an extension:
// every possible place outlined on the water, and the chosen one showing, half seen, the very land that
// would appear there (the template of the place, joined by the game's own rules, its trees and rocks).
import type { Content } from '@cozy/content';
import {
  extendIsland,
  extensionRefusal,
  type IslandDocument,
  IslandTerrain,
  MODULE_SIZE,
  moduleKey,
  planTerrain,
  templateFor,
  TILE,
} from '@cozy/shared';
import { Container, Graphics, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { motionReduced } from '../settings.ts';
import { anchorOf } from './resources.ts';
import type { Slot } from './extension-slots.ts';
import { anchored, type IslandView, terrainTables } from './island-view.ts';

const OUTLINE = 0xfff4e0;
const GHOST_ALPHA = 0.6;
/** The chosen place breathes slowly (still when effects are reduced). */
const BREATH_MS = 1600;

export class ExtensionPreview {
  readonly #assets: GameAssets;
  readonly #content: Content;
  readonly #islandId: string;
  readonly #world: IslandView;
  readonly #outlines = new Graphics();
  readonly #ghost = new Container();
  #elapsed = 0;

  constructor(assets: GameAssets, content: Content, world: IslandView, islandId: string) {
    this.#assets = assets;
    this.#content = content;
    this.#islandId = islandId;
    this.#world = world;
    world.overlay.addChild(this.#ghost, this.#outlines);
  }

  /** The template a place would grow, for its name. */
  templateOf(slot: Slot): string {
    return templateFor([...this.#content.extensions.values()], this.#islandId, slot.mx, slot.my).id;
  }

  /** Every place outlined; the chosen one shows its land. */
  show(island: IslandDocument, slots: readonly Slot[], chosen: Slot | undefined): void {
    this.#outlines.clear();
    for (const slot of slots) {
      const selected = slot === chosen;
      this.#dashedFrame(slot, selected ? 2 : 1, selected ? 1 : 0.55);
    }
    this.#ghost.removeChildren().forEach((child) => child.destroy());
    // A place taken in the meantime (by someone else) shows its outline only, until the places are known again.
    if (!chosen || extensionRefusal(island, chosen.mx, chosen.my)) return;
    const template = templateFor([...this.#content.extensions.values()], this.#islandId, chosen.mx, chosen.my);
    let n = 0;
    const extended = extendIsland(island, chosen.mx, chosen.my, template, () => `preview-${++n}`);
    // The new module's tiles, with the shores as they would join (only its tiles are planned, against the
    // island around it; the island's decoded modules are reused).
    const terrain = new IslandTerrain(extended.modules, this.#world.terrain);
    for (const tile of planTerrain(terrain, terrainTables(this.#assets), new Set([moduleKey(chosen.mx, chosen.my)]))) {
      const sprite = new Sprite(this.#assets.texture(tile.frame));
      sprite.position.set(tile.x * TILE, tile.y * TILE);
      this.#ghost.addChild(sprite);
    }
    // Its decor (water lilies, reeds) and resources, standing where they would, the nearer drawn last.
    const shown: { y: number; sprite: string; x: number; width: number }[] = [];
    for (const thing of extended.decor.filter((d) => d.id.startsWith('preview-'))) {
      const decor = this.#content.decor.get(thing.def);
      if (decor) shown.push({ x: thing.x, y: thing.y, sprite: decor.sprite, width: 1 });
    }
    for (const thing of extended.resources.slice(island.resources.length)) {
      const definition = this.#content.resources.get(thing.def);
      if (definition)
        shown.push({ x: thing.x, y: thing.y, sprite: definition.sprite, width: definition.footprint.width });
    }
    for (const thing of shown.sort((a, b) => a.y - b.y)) {
      const at = anchorOf(thing.x, thing.y, thing.width);
      this.#ghost.addChild(anchored(this.#assets, thing.sprite, at.x, at.y));
    }
    this.#ghost.alpha = GHOST_ALPHA;
  }

  update(frameMs: number): void {
    this.#elapsed += frameMs;
    if (motionReduced()) {
      this.#ghost.alpha = GHOST_ALPHA;
      return;
    }
    this.#ghost.alpha = GHOST_ALPHA + 0.12 * Math.sin((this.#elapsed / BREATH_MS) * 2 * Math.PI);
  }

  /** The place under a world point, among those shown. */
  at(slots: readonly Slot[], x: number, y: number): Slot | undefined {
    const mx = Math.floor(x / (MODULE_SIZE * TILE));
    const my = Math.floor(y / (MODULE_SIZE * TILE));
    return slots.find((s) => s.mx === mx && s.my === my);
  }

  #dashedFrame(slot: Slot, width: number, alpha: number): void {
    const span = MODULE_SIZE * TILE;
    const x0 = slot.mx * span + 1;
    const y0 = slot.my * span + 1;
    const size = span - 2;
    const dash = 6;
    for (let d = 0; d < size; d += dash * 2) {
      const length = Math.min(dash, size - d);
      this.#outlines.rect(x0 + d, y0, length, width).rect(x0 + d, y0 + size - width, length, width);
      this.#outlines.rect(x0, y0 + d, width, length).rect(x0 + size - width, y0 + d, width, length);
    }
    this.#outlines.fill({ color: OUTLINE, alpha });
  }

  destroy(): void {
    this.#outlines.destroy();
    this.#ghost.destroy({ children: true });
  }
}
