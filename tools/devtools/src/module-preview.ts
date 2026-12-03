// Module template preview (lot 2.2, CLAUDE.md §19): draws a template's island with the same terrain plan
// as the game, alone or surrounded by neighbouring modules to check that shores join, and reports the
// joining rules live.
import type { AtlasDescription, AtlasFrame } from '@cozy/asset-pipeline/atlas-format';
import { loadContent, placementCatalog } from '@cozy/content';
import {
  type BlobTable,
  createIslandDocument,
  extendIsland,
  FACING_STEP,
  type IslandDocument,
  IslandTerrain,
  moduleKey,
  planTerrain,
  TERRAIN_LAYERS,
  type TerrainLayer,
  TILE,
  validateIslandDocument,
} from '@cozy/shared';

const TILESETS: Readonly<Record<TerrainLayer, string>> = {
  ground: 'terrain.soil',
  grass: 'terrain.grass',
  darkGrass: 'terrain.grass-dark',
};
/**
 * Neighbour modules of the joined preview: on the side opposite the dock, and its corner. A module may never
 * cover the dock's water (data model §4, rule 5), so these are the joins an extension can really produce.
 */
function neighbours(facing: IslandDocument['dock']['facing']): string[] {
  const [fx, fy] = FACING_STEP[facing];
  const dx = fx !== 0 ? -fx : 1;
  const dy = fy !== 0 ? -fy : -1;
  return [moduleKey(dx, 0), moduleKey(0, dy), moduleKey(dx, dy)];
}

/** The starting module, then the extension modules (phase 4). */
export const MODULE_TEMPLATES = (): string[] => {
  const content = loadContent();
  return [...[...content.modules.keys()].sort(), ...[...content.extensions.keys()].sort()];
};

export interface ModulePreview {
  readonly canvas: HTMLCanvasElement;
  readonly details: string;
}

export function previewModule(
  atlas: AtlasDescription,
  image: HTMLImageElement,
  templateId: string,
  joined: boolean,
  zoom: number,
): ModulePreview {
  const content = loadContent();
  const extension = content.extensions.get(templateId);
  const template = content.modules.get(extension ? 'module.start' : templateId);
  if (!template) throw new Error(`Unknown module template ${templateId}`);
  let counter = 0;
  const newId = (): string => `${templateId}#${++counter}`;
  const base = createIslandDocument(template, content.contentVersion, newId);
  let island: IslandDocument;
  if (extension) {
    // An extension joined to the starting module by the game's own rule (seams blended), alone to the north,
    // or closing a corner between two copies of itself.
    const steps: [number, number][] = joined
      ? [
          [0, -1],
          [-1, 0],
          [-1, -1],
        ]
      : [[0, -1]];
    island = steps.reduce((doc, [mx, my]) => extendIsland(doc, mx, my, extension, newId), base);
  } else {
    const start = base.modules[moduleKey(0, 0)];
    if (!start) throw new Error('template produced no starting module');
    const extended = joined
      ? { ...base.modules, ...Object.fromEntries(neighbours(base.dock.facing).map((key) => [key, start])) }
      : base.modules;
    // Sea decor covered by a new module disappears with the water it stood on (data model §4, rule 6).
    const covered = new IslandTerrain(extended);
    island = { ...base, modules: extended, decor: base.decor.filter((d) => !covered.isLand(d.x, d.y)) };
  }

  // The game's own placement rules (resources, decor, stations, objects): the same check as the server's.
  const problems = validateIslandDocument(island, placementCatalog(content));

  const terrain = new IslandTerrain(island.modules);
  const land = [...terrain.landTiles()];
  const margin = 4;
  const minX = Math.min(...land.map((t) => t.x), ...island.decor.map((d) => d.x)) - margin;
  const minY = Math.min(...land.map((t) => t.y), ...island.decor.map((d) => d.y)) - margin;
  const maxX = Math.max(...land.map((t) => t.x), ...island.decor.map((d) => d.x)) + margin;
  const maxY = Math.max(...land.map((t) => t.y), ...island.decor.map((d) => d.y)) + margin;
  const canvas = document.createElement('canvas');
  canvas.width = (maxX - minX + 1) * TILE * zoom;
  canvas.height = (maxY - minY + 1) * TILE * zoom;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.imageSmoothingEnabled = false;
  const frame = (id: string): AtlasFrame => {
    const f = atlas.frames[id];
    if (!f) throw new Error(`Unknown frame ${id}`);
    return f;
  };
  const draw = (id: string, x: number, y: number): void => {
    const f = frame(id);
    ctx.drawImage(
      image,
      f.x,
      f.y,
      f.w,
      f.h,
      (x - minX * TILE) * zoom,
      (y - minY * TILE) * zoom,
      f.w * zoom,
      f.h * zoom,
    );
  };

  const water = atlas.animations['terrain.water/flow']?.frames[0] ?? '';
  for (let ty = minY; ty <= maxY; ty++) for (let tx = minX; tx <= maxX; tx++) draw(water, tx * TILE, ty * TILE);
  const tables = Object.fromEntries(
    TERRAIN_LAYERS.map((layer) => [layer, atlas.tilesets[TILESETS[layer]]?.blob ?? {}]),
  ) as Record<TerrainLayer, BlobTable>;
  for (const tile of planTerrain(terrain, tables)) draw(tile.frame, tile.x * TILE, tile.y * TILE);

  // Things sorted by their base, anchored by their pivot at the bottom-centre of the footprint. A fruit tree
  // wears its fruit over it (lot 4.10): a new island's trees bear theirs.
  const things = [
    ...island.resources.map((r) => {
      const def = content.resources.get(r.def);
      const fruit = def?.harvest?.fruit;
      const hanging = fruit ? atlas.animations[fruit.hanging]?.frames[0] : undefined;
      const sprites = [def?.sprite ?? '', ...(hanging ? [hanging] : [])];
      return { sprites, x: r.x, y: r.y, width: def?.footprint.width ?? 1 };
    }),
    ...island.decor.map((d) => ({ sprites: [content.decor.get(d.def)?.sprite ?? ''], x: d.x, y: d.y, width: 1 })),
    // Stations placed from the start (the workbench, lot 3.5).
    ...island.objects.flatMap((o) => {
      const station = content.stations.get(o.def);
      return station ? [{ sprites: [station.sprite], x: o.x, y: o.y, width: station.footprint.width }] : [];
    }),
  ].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const thing of things) {
    for (const sprite of thing.sprites) {
      const f = frame(sprite);
      draw(sprite, thing.x * TILE + (thing.width * TILE) / 2 - f.pivotX, (thing.y + 1) * TILE - 3 - f.pivotY);
    }
  }
  if (island.dock.facing === 'east') draw('sea.dock/pier', (island.dock.x + 1) * TILE, island.dock.y * TILE);

  // Module borders, spawn and dock markers.
  ctx.strokeStyle = 'rgba(255, 77, 109, 0.6)';
  ctx.setLineDash([4, 4]);
  for (const key of Object.keys(island.modules)) {
    const [mx = 0, my = 0] = key.split(',').map(Number);
    ctx.strokeRect(
      (mx * 10 - minX) * TILE * zoom + 0.5,
      (my * 10 - minY) * TILE * zoom + 0.5,
      10 * TILE * zoom,
      10 * TILE * zoom,
    );
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = '#e8b85a';
  ctx.strokeRect(
    (island.spawn.x - minX) * TILE * zoom + 1.5,
    (island.spawn.y - minY) * TILE * zoom + 1.5,
    TILE * zoom - 3,
    TILE * zoom - 3,
  );

  const details = [
    `${templateId} — ${
      extension
        ? joined
          ? 'extension au nord du départ, à l’ouest, et refermant le coin, raccords aux pointillés'
          : 'extension au nord du module de départ, raccord aux pointillés'
        : joined
          ? 'avec 3 modules voisins du côté opposé au ponton (terrain seul), raccords aux pointillés'
          : 'module seul'
    } · ${land.length} cases de terre`,
    problems.length === 0
      ? 'règles de raccord : aucun problème'
      : `règles de raccord : ${problems.length} problème(s)\n- ${problems.join('\n- ')}`,
    'cadre doré : point d’arrivée',
  ].join('\n');
  return { canvas, details };
}
