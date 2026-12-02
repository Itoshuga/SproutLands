// A house on the island (lot 4.6), composed in place from the parts of the pack (asset pipeline: house.ts).
// Its floor and its thin side walls lie flat, drawn with the paths and rugs (module cache), under everything
// that stands. The back wall stands behind whatever is inside; the front wall, with its door and windows,
// and the roof over it all stand at the house's front edge: what is inside is drawn under the roof, what is
// in front of the house over it. The roof fades away while the player is inside (and half away while they
// are behind the house, hidden by it); the door opens while someone stands in the doorway or on either side
// of it. Everything follows where characters stand: nothing of this is sent over the network.
import type { ObjectLook } from '@cozy/content';
import { HOUSE_ROOF_VARIANTS } from '@cozy/content';
import { TILE } from '@cozy/shared';
import { AnimatedSprite, Container, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';

type HouseLook = Extract<ObjectLook, { kind: 'house' }>;
type Point = { readonly x: number; readonly y: number };

/** What the view needs of a house: where it stands, its size, its door, its look. */
export interface HouseShape {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  /** Rows from the back wall to the front wall. */
  readonly depth: number;
  readonly door: number;
  readonly look: HouseLook;
}

/** How fast the roof fades out or back (a full fade, in ms), and how far behind the house it half fades. */
const ROOF_FADE_MS = 220;
const ROOF_BEHIND_ALPHA = 0.45;
/** In build mode, the roof lets the furniture inside be seen. */
const ROOF_BUILDING_ALPHA = 0.35;
/** The door's frames: from open (0) to closed (last). */
const DOOR_FRAME_MS = 50;
/** The chimney stands on the ridge, sunk this many pixels into it, and this far into its column. */
const CHIMNEY_SINK = 4;
const CHIMNEY_INSET = 3;

/** The tiles of a house: back wall row, front wall row, its door, the rows of its roof. */
export function houseRows(shape: HouseShape): { back: number; front: number; roofTop: number } {
  const back = shape.y - shape.depth + 1;
  return { back, front: shape.y, roofTop: back - 2 };
}

export class HouseView {
  /** The back wall (its corners over the tiles beside it). */
  readonly back = new Container();
  /** The front wall, its door and windows, and the roof over the whole house. */
  readonly front = new Container();
  readonly #roof = new Container();
  readonly #door: AnimatedSprite;
  readonly #assets: GameAssets;
  readonly shape: HouseShape;
  #roofTarget = 1;
  #doorOpen = false;

  constructor(assets: GameAssets, shape: HouseShape) {
    this.#assets = assets;
    this.shape = shape;
    const { x, width, look } = shape;
    const { back, front, roofTop } = houseRows(shape);
    const walls = (part: string): string => `${look.walls}/${part}`;
    const roof = (part: string): string => `${look.roof}/${part}`;

    this.back.addChild(this.#part(walls('top-left'), x - 1, back));
    for (let c = 0; c < width; c++) this.back.addChild(this.#part(walls('top'), x + c, back));
    this.back.addChild(this.#part(walls('top-right'), x + width, back));
    this.back.zIndex = (back + 1) * TILE * 1000 - 1;

    const frames = assets.atlas.animations[look.door]?.frames ?? [];
    this.#door = new AnimatedSprite(frames.map((f) => assets.texture(f)));
    this.#door.loop = false;
    this.#door.gotoAndStop(this.#door.totalFrames - 1); // closed
    this.#door.position.set((x + shape.door) * TILE, front * TILE);
    this.front.addChild(this.#part(walls('bottom-left'), x - 1, front));
    for (let c = 0; c < width; c++) {
      if (c === shape.door) this.front.addChild(this.#door);
      else this.front.addChild(this.#part(walls(look.windows.includes(c) ? 'window' : 'bottom'), x + c, front));
    }
    this.front.addChild(this.#part(walls('bottom-right'), x + width, front));

    // The roof by rows: its top edge, shingles, the ridge, shingles, the eaves over the front wall's top.
    const interior = shape.depth - 2;
    const above = Math.floor((interior + 1) / 2);
    const rows = [
      'top',
      ...Array<string>(above).fill('upper'),
      'ridge',
      ...Array<string>(interior + 1 - above).fill('lower'),
      'bottom',
    ];
    rows.forEach((row, i) => {
      const y = roofTop + i;
      this.#roof.addChild(this.#part(roof(`${row}-left`), x - 1, y));
      for (let c = 0; c < width; c++) {
        // Plain shingles in their four arrangements, the same for a house wherever it stands.
        const plain = row === 'upper' || row === 'lower';
        const variant = ((c * 7 + i * 3) % HOUSE_ROOF_VARIANTS) + 1;
        this.#roof.addChild(this.#part(roof(plain ? `${row}-${variant}` : row), x + c, y));
      }
      this.#roof.addChild(this.#part(roof(`${row}-right`), x + width, y));
    });
    if (look.chimney !== undefined) {
      const chimney = new Sprite(assets.texture(roof('chimney')));
      const ridge = roofTop + 1 + above;
      chimney.position.set((x + look.chimney) * TILE + CHIMNEY_INSET, ridge * TILE - chimney.height + CHIMNEY_SINK);
      this.#roof.addChild(chimney);
    }
    this.front.addChild(this.#roof);
    this.front.zIndex = (front + 1) * TILE * 1000 + 999;
  }

  /** How far above its base the front reaches (the roof and its chimney), for culling its row. */
  get frontReach(): number {
    return (this.shape.depth + 2) * TILE + TILE;
  }

  /** The front's base: the bottom edge of the front wall. */
  get frontBase(): number {
    return (houseRows(this.shape).front + 1) * TILE;
  }

  get backBase(): number {
    return (houseRows(this.shape).back + 1) * TILE - 1;
  }

  /** The floor under the interior and the front wall (its windows and doorway show it), and the side walls. */
  floorSprites(): Sprite[] {
    const { x, width, look } = this.shape;
    const { back, front } = houseRows(this.shape);
    const sprites: Sprite[] = [];
    for (let row = back + 1; row <= front; row++)
      for (let c = 0; c < width; c++) sprites.push(this.#part(`${look.walls}/floor`, x + c, row));
    for (let row = back + 1; row < front; row++) {
      sprites.push(this.#part(`${look.walls}/left`, x - 1, row), this.#part(`${look.walls}/right`, x + width, row));
    }
    return sprites;
  }

  /** Whether a tile is inside: in the interior, or in the doorway. */
  holds(tx: number, ty: number): boolean {
    const { x, width } = this.shape;
    const { back, front } = houseRows(this.shape);
    const interior = tx >= x && tx < x + width && ty > back && ty < front;
    return interior || (tx === x + this.shape.door && ty === front);
  }

  /** Whether a tile is in the interior (not the doorway): a character there is under the roof. */
  covers(tx: number, ty: number): boolean {
    const { back, front } = houseRows(this.shape);
    return tx >= this.shape.x && tx < this.shape.x + this.shape.width && ty > back && ty < front;
  }

  /** Whether a tile lies behind the house, under its roof (a character there is hidden by it). */
  #behind(tx: number, ty: number): boolean {
    const { back, roofTop } = houseRows(this.shape);
    return tx >= this.shape.x - 1 && tx <= this.shape.x + this.shape.width && ty >= roofTop && ty <= back;
  }

  /** Whether the roof is drawn over the interior now (the player is not inside). */
  get roofShown(): boolean {
    return this.#roofTarget > 0;
  }

  /**
   * Where the player and every character stand this frame (feet tiles): the roof's alpha to fade towards,
   * and whether the door opens (`true` when it starts opening, `false` when it starts closing).
   */
  observe(viewer: Point | undefined, feet: readonly Point[], building: boolean): boolean | undefined {
    const inside = viewer !== undefined && this.holds(viewer.x, viewer.y);
    const behind = viewer !== undefined && this.#behind(viewer.x, viewer.y);
    this.#roofTarget = inside ? 0 : building ? ROOF_BUILDING_ALPHA : behind ? ROOF_BEHIND_ALPHA : 1;
    const { front } = houseRows(this.shape);
    const doorX = this.shape.x + this.shape.door;
    const near = feet.some((f) => f.x === doorX && f.y >= front - 1 && f.y <= front + 1);
    if (near === this.#doorOpen) return undefined;
    this.#doorOpen = near;
    return near;
  }

  update(frameMs: number, reducedMotion: boolean): void {
    const roof = this.#roof;
    if (roof.alpha !== this.#roofTarget) {
      const step = reducedMotion ? 1 : frameMs / ROOF_FADE_MS;
      roof.alpha =
        roof.alpha < this.#roofTarget
          ? Math.min(this.#roofTarget, roof.alpha + step)
          : Math.max(this.#roofTarget, roof.alpha - step);
      roof.visible = roof.alpha > 0;
    }
    const door = this.#door;
    const last = door.totalFrames - 1;
    const wanted = this.#doorOpen ? 0 : last;
    if (door.currentFrame === wanted) {
      if (door.playing) door.stop();
      return;
    }
    if (reducedMotion) {
      door.gotoAndStop(wanted);
      return;
    }
    if (!door.playing) {
      door.animationSpeed = (this.#doorOpen ? -1 : 1) * (1000 / 60 / DOOR_FRAME_MS);
      door.play();
    } else if (Math.sign(door.animationSpeed) !== (this.#doorOpen ? -1 : 1)) {
      door.animationSpeed = -door.animationSpeed; // turned back halfway
    }
  }

  /** For the development probe: the roof's alpha now, and whether the door is open, shut or moving. */
  get state(): { roof: number; door: 'open' | 'shut' | 'moving' } {
    const frame = this.#door.currentFrame;
    const door = this.#door.playing
      ? 'moving'
      : frame === 0
        ? 'open'
        : frame === this.#door.totalFrames - 1
          ? 'shut'
          : 'moving';
    return { roof: this.#roof.visible ? this.#roof.alpha : 0, door };
  }

  /** Fades the whole house (lifted in build mode); its floor is faded with its module. */
  set alpha(alpha: number) {
    this.back.alpha = alpha;
    this.front.alpha = alpha;
  }

  /** The house whole, as its ghost in build mode: as it will look from outside. */
  ghost(): Container {
    const ghost = new Container();
    const shadow = new HouseView(this.#assets, this.shape);
    ghost.addChild(...shadow.floorSprites(), shadow.back, shadow.front);
    return ghost;
  }

  #part(frame: string, tx: number, ty: number): Sprite {
    const sprite = new Sprite(this.#assets.texture(frame));
    sprite.position.set(tx * TILE, ty * TILE);
    return sprite;
  }

  destroy(): void {
    this.back.destroy({ children: true });
    this.front.destroy({ children: true });
  }
}
