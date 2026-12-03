// Format of the generated atlas description consumed by the game client (version 2: adds `fonts`).

export interface AtlasFrame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Anchor in frame pixels: feet for characters, trunk base for trees, top-left for tiles. */
  readonly pivotX: number;
  readonly pivotY: number;
}

export interface AtlasAnimation {
  readonly frames: readonly string[];
  readonly frameMs: number;
  readonly loop: boolean;
}

export interface AtlasTileset {
  readonly tileSize: number;
  readonly columns: number;
  readonly rows: number;
  /** Frame id of each grid cell (row-major), null for empty cells. */
  readonly tiles: readonly (string | null)[];
  /** For blob-47 tilesets: frame ids per reduced neighbour mask (decimal string); extra ids are variants. */
  readonly blob?: Readonly<Record<string, readonly string[]>>;
}

export interface AtlasProvenance {
  readonly pack: string;
  readonly register: string;
  readonly file: string;
  readonly sha256: string;
  /** Composed at build time with pixels of these other entries too (their own provenance applies). */
  readonly alsoFrom?: readonly string[];
}

/** A bitmap font (decision D-05): white glyphs, tinted when drawn, all of the same height. */
export interface AtlasFont {
  /** Height of every glyph frame: rows for accents, the letter cell, rows for the cedilla. */
  readonly height: number;
  /** Row, from the top of a glyph frame, where the letter cell ends. */
  readonly baseline: number;
  readonly lineHeight: number;
  readonly spaceAdvance: number;
  /** Frame and horizontal advance of each drawable character; aliases share their target's frame. */
  readonly glyphs: Readonly<Record<string, { readonly frame: string; readonly advance: number }>>;
}

export interface AtlasDescription {
  readonly format: 'cozy-atlas';
  readonly version: 2;
  readonly mode: 'dev' | 'release';
  readonly image: string;
  readonly width: number;
  readonly height: number;
  readonly frames: Readonly<Record<string, AtlasFrame>>;
  readonly animations: Readonly<Record<string, AtlasAnimation>>;
  readonly tilesets: Readonly<Record<string, AtlasTileset>>;
  readonly fonts: Readonly<Record<string, AtlasFont>>;
  readonly provenance: Readonly<Record<string, AtlasProvenance>>;
}
