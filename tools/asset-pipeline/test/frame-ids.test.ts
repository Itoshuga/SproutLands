import { describe, expect, it } from 'vitest';
import { declaredIds } from '../src/frame-ids.ts';
import { ASSET_DECLARATIONS } from '../src/manifest/sprites.ts';

describe('declaredIds', () => {
  const ids = declaredIds(ASSET_DECLARATIONS);

  it('lists sheet frames, animations and individual sprites of the manifest', () => {
    expect(ids.frames.has('character.player/mine.left/7')).toBe(true);
    expect(ids.animations.has('character.player/walk.down')).toBe(true);
    expect(ids.frames.has('crops/corn.stage4')).toBe(true);
    expect(ids.frames.has('icons.crops/carrot.seeds')).toBe(true);
    expect(ids.frames.has('icons.materials/hoe')).toBe(true);
    expect(ids.frames.has('stations/workbench')).toBe(true);
  });

  it('keeps tilesets apart, since their frames depend on the image', () => {
    expect(ids.tilesets.has('terrain.grass')).toBe(true);
    expect(ids.frames.has('terrain.grass#12')).toBe(false);
  });

  it('gives a composed fall as many frames as the fall it follows (lot 4.11)', () => {
    expect(ids.animations.has('nature.tree-fall-young/fall')).toBe(true);
    const oak = [...ids.frames].filter((id) => id.startsWith('nature.tree-fall/fall/')).length;
    const young = [...ids.frames].filter((id) => id.startsWith('nature.tree-fall-young/fall/')).length;
    expect(oak).toBeGreaterThan(4);
    expect(young).toBe(oak);
  });

  it('declares the pickaxe icon as a composition: the pack has none of its own', () => {
    expect([...ids.frames].filter((id) => id.includes('pickaxe'))).toEqual(['icons.tools/pickaxe']);
  });
});
