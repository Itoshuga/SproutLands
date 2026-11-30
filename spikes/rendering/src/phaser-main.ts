import Phaser from 'phaser';
import type { AtlasDescription } from '@cozy/asset-pipeline/atlas-format';
import { measureFrames, SimClock, webglRenderer, work } from './harness.ts';
import { cameraCentre, createEntities, readParams, stepEntities, terrainPlan, TREES } from './plan.ts';

const { zoom, entities: entityCount } = readParams();
const clock = new SimClock();

class IslandScene extends Phaser.Scene {
  private entities = createEntities(entityCount);
  private sprites: Phaser.GameObjects.Sprite[] = [];

  preload(): void {
    this.load.json('atlas-description', '/atlas.json');
  }

  create(): void {
    const atlas = this.cache.json.get('atlas-description') as AtlasDescription;
    this.load.image('atlas', `/${atlas.image}`);
    this.load.once(Phaser.Loader.Events.COMPLETE, () => this.build(atlas));
    this.load.start();
  }

  private build(atlas: AtlasDescription): void {
    const texture = this.textures.get('atlas');
    for (const [id, f] of Object.entries(atlas.frames)) texture.add(id, 0, f.x, f.y, f.w, f.h);
    for (const [key, anim] of Object.entries(atlas.animations)) {
      this.anims.create({
        key,
        frames: anim.frames.map((frame) => ({ key: 'atlas', frame })),
        frameRate: 1000 / anim.frameMs,
        repeat: anim.loop ? -1 : 0,
      });
    }
    const origin = (frame: string): [number, number] => {
      const f = atlas.frames[frame];
      return f ? [f.pivotX / f.w, f.pivotY / f.h] : [0, 0];
    };

    const { water, land } = terrainPlan(atlas);
    for (const cell of water)
      this.add.sprite(cell.x, cell.y, 'atlas', cell.frame).setOrigin(0, 0).setDepth(-2).play('terrain.water/flow');
    for (const tile of land) this.add.image(tile.x, tile.y, 'atlas', tile.frame).setOrigin(0, 0).setDepth(-1);
    for (const tree of TREES) {
      this.add
        .image(tree.x, tree.y, 'atlas', 'nature.tree/static/0')
        .setOrigin(...origin('nature.tree/static/0'))
        .setDepth(tree.y);
    }
    const [ox, oy] = origin('character.player/walk.down/0');
    this.sprites = this.entities.map((e) =>
      this.add.sprite(Math.round(e.x), Math.round(e.y), 'atlas').setOrigin(ox, oy),
    );

    this.cameras.main.setZoom(zoom).setRoundPixels(true);
    this.game.events.on(Phaser.Core.Events.PRE_STEP, work.start);
    this.game.events.on(Phaser.Core.Events.POST_RENDER, work.end);
    window.spike = {
      engine: `phaser ${Phaser.VERSION}`,
      zoom,
      entities: entityCount,
      renderer: webglRenderer(),
      setFrozen: (frozen) => clock.setFrozen(frozen),
      measure: measureFrames,
    };
  }

  override update(_time: number, delta: number): void {
    if (!window.spike) return;
    const dt = clock.advance(delta);
    stepEntities(this.entities, dt);
    this.entities.forEach((e, i) => {
      const sprite = this.sprites[i];
      if (!sprite) return;
      // ADR 0005: simulation keeps continuous positions; rendering snaps to source pixels.
      sprite.setPosition(Math.round(e.x), Math.round(e.y)).setDepth(Math.round(e.y));
      if (sprite.anims.currentAnim?.key !== e.animation) sprite.play(e.animation);
    });
    const centre = cameraCentre(clock.timeMs);
    this.cameras.main.centerOn(Math.round(centre.x), Math.round(centre.y));
  }
}

new Phaser.Game({
  type: Phaser.WEBGL,
  pixelArt: true,
  antialias: false,
  roundPixels: true,
  backgroundColor: '#000000',
  scale: { mode: Phaser.Scale.RESIZE, width: window.innerWidth, height: window.innerHeight },
  scene: IslandScene,
});
