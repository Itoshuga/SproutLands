// Flat tiles drawn once per module into a cached texture (lot 3.4, shared by the soil and the paths in lot
// 3.6): one sprite per module instead of one or two per tile, so a large island costs nothing per frame. A
// module is drawn again only when its tiles change, and is shown for one frame wherever it is so that its
// texture is ready before it comes into view (the prepared viewport, target architecture §15).
import { MODULE_SIZE, parseModuleKey, TILE } from '@cozy/shared';
import { Container, type Sprite } from 'pixi.js';
import { overlaps, type ViewRect } from './camera.ts';

const SPAN = MODULE_SIZE * TILE;

/**
 * Cached terrain textures made (`builds`) and drawn again (`refreshes`) since the page loaded: the
 * development probes check that walking around redraws none (lot 3.9, regression watch).
 */
export const terrainCacheStats = { builds: 0, refreshes: 0 };

export class ModuleCache {
  readonly container = new Container();
  readonly #modules = new Map<string, { container: Container; left: number; top: number }>();
  /** Modules drawn again since the last cull. */
  readonly #fresh = new Set<Container>();

  /** The module "mx,my" now holds these sprites, placed in world pixels (none: the module is dropped). */
  redraw(key: string, sprites: readonly Sprite[]): void {
    let module = this.#modules.get(key);
    if (sprites.length === 0) {
      module?.container.destroy({ children: true });
      this.#modules.delete(key);
      for (const sprite of sprites) sprite.destroy();
      return;
    }
    const at = parseModuleKey(key);
    if (!at) return;
    const left = at.mx * SPAN;
    const top = at.my * SPAN;
    if (module) module.container.removeChildren().forEach((child) => child.destroy());
    else {
      module = { container: new Container(), left, top };
      module.container.position.set(left, top);
      this.container.addChild(module.container);
      this.#modules.set(key, module);
    }
    for (const sprite of sprites) {
      sprite.position.set(sprite.x - left, sprite.y - top);
      module.container.addChild(sprite);
    }
    if (module.container.isCachedAsTexture) {
      module.container.updateCacheTexture();
      terrainCacheStats.refreshes++;
    } else {
      module.container.cacheAsTexture({ scaleMode: 'nearest', resolution: 1, antialias: false });
      terrainCacheStats.builds++;
    }
    this.#fresh.add(module.container);
  }

  /** Only the modules in the prepared viewport are in the scene, and those just drawn again. */
  cull(prepared: ViewRect): void {
    for (const { container, left, top } of this.#modules.values()) {
      container.visible = this.#fresh.has(container) || overlaps(prepared, left, top, SPAN, SPAN);
    }
    this.#fresh.clear();
  }

  destroy(): void {
    this.#modules.clear();
    this.#fresh.clear();
    this.container.destroy({ children: true });
  }
}

/** The module key ("mx,my") of a tile. */
export const moduleOf = (x: number, y: number): string =>
  `${Math.floor(x / MODULE_SIZE)},${Math.floor(y / MODULE_SIZE)}`;
