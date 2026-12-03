// Declarations of what the pipeline extracts from the licensed packs. They contain coordinates and
// timings only (never pixels), so they live in the public repository and type the sprite identifiers.

/**
 * Licence status of a source pack, mirrored from docs/legal/third-party-register.md. `owner-approved`: no
 * written licence yet, used in published builds on the project owner's explicit decision (recorded in the
 * decision log); every build says so, so that the pending licence is never forgotten.
 */
export type LicenceStatus = 'commercial' | 'owner-approved' | 'prototype-only' | 'excluded';

export interface SourcePack {
  /** Entry of the third-party register (e.g. "R-01"). */
  readonly register: string;
  readonly title: string;
  readonly licence: LicenceStatus;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Region {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where the pixels come from: a PNG of the pack, or one layer and frame of an Aseprite source. */
export type SourceImage =
  | { readonly kind: 'png'; readonly file: string }
  | {
      readonly kind: 'aseprite';
      readonly file: string;
      readonly layer: string;
      readonly frame: number;
      /** Region kept from the exported canvas (sources may carry annotation columns). */
      readonly crop: Region;
    };

export interface GridAnimation {
  readonly row: number;
  readonly frames: number;
  readonly frameMs: number;
  readonly loop: boolean;
  readonly startColumn?: number;
}

/** A sheet of equal cells; each animation reads consecutive cells of one row. */
export interface SheetDeclaration {
  readonly kind: 'sheet';
  readonly id: string;
  readonly pack: string;
  readonly image: SourceImage;
  readonly cell: { readonly width: number; readonly height: number };
  /** Anchor inside a cell, in pixels from its top-left corner (feet for characters). */
  readonly pivot: Point;
  readonly animations: Readonly<Record<string, GridAnimation>>;
}

/** A tileset: every non-empty tile of the grid becomes a frame `${id}#${index}` (index = row * columns + column). */
export interface TilesetDeclaration {
  readonly kind: 'tileset';
  readonly id: string;
  readonly pack: string;
  readonly image: SourceImage;
  readonly tileSize: number;
  /** Blob-47 layout the tileset follows; its tiles are cross-checked against it and indexed by neighbour mask. */
  readonly autotile?: 'sprout-lands-blob-11x7';
}

/**
 * Original pixels drawn over a sprite (overlay.ts): one letter per pixel, each letter a colour sampled
 * from the sprite itself at `palette[letter]`; "." clears the pixel, " " keeps it. Rows start at the top.
 */
export interface Overlay {
  readonly palette: Readonly<Record<string, Point>>;
  readonly rows: readonly string[];
}

/** Individually placed sprites of a sheet. */
export interface SpriteSetDeclaration {
  readonly kind: 'sprites';
  readonly id: string;
  readonly pack: string;
  readonly image: SourceImage;
  readonly sprites: Readonly<Record<string, Region & { readonly pivot: Point; readonly overlay?: Overlay }>>;
}

/**
 * A sheet of glyphs on a regular grid (decision D-05). Glyphs are cut by ink colour, and the characters
 * French needs are composed from them (src/fonts/bitmap-font.ts). Frames: `${id}/U+XXXX`.
 */
export interface BitmapFontDeclaration {
  readonly kind: 'font';
  readonly id: string;
  readonly pack: string;
  readonly image: SourceImage;
  /** One glyph cell; cells are separated, and surrounded, by grid lines `gap` pixels wide. */
  readonly cell: { readonly width: number; readonly height: number };
  readonly gap: number;
  /** Characters of each sheet row, left to right. */
  readonly rows: readonly string[];
  /** Stroke thickness of the letters: sets the weight of the composed diacritics. */
  readonly stroke: 1 | 2;
}

/**
 * The fall of a tree the pack draws standing and lying but never falling (lot 4.11: the young tree), composed at
 * build time (compose/tree-fall.ts) from its sprites in `image`, following another tree's drawn fall frame by
 * frame: the same swing, lean and motion arcs, the same landing and burst of the crown into leaves, in the
 * pack's own pixels. One animation, `${id}/fall`, as many frames and as fast as the one it follows, in cells of
 * `cell` with the standing tree's base at `pivot`. Falls to the left (mirrored to fall right, like the oak's).
 */
export interface ComposedFallDeclaration {
  readonly kind: 'composed-fall';
  readonly id: string;
  readonly pack: string;
  readonly image: SourceImage;
  readonly standing: Region & { readonly pivot: Point };
  /** Lying where it fell to the left; `at`: where its pivot lies from the standing tree's base. */
  readonly lying: Region & { readonly pivot: Point; readonly at: Point };
  /** What stays: drawn from the lean on, and alone in the last frame. */
  readonly stump: Region & { readonly pivot: Point };
  /** The drawn fall it follows: an animation of a sheet of the manifest (`sheet/animation`). */
  readonly follows: string;
  readonly cell: { readonly width: number; readonly height: number };
  readonly pivot: Point;
}

export type AssetDeclaration =
  SheetDeclaration | TilesetDeclaration | SpriteSetDeclaration | BitmapFontDeclaration | ComposedFallDeclaration;

export type BuildMode = 'dev' | 'release';
