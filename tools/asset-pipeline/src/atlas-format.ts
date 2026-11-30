// Format of the generated atlas description consumed by the game client (version 1).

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
}

export interface AtlasDescription {
  readonly format: 'cozy-atlas';
  readonly version: 1;
  readonly mode: 'dev' | 'release';
  readonly image: string;
  readonly width: number;
  readonly height: number;
  readonly frames: Readonly<Record<string, AtlasFrame>>;
  readonly animations: Readonly<Record<string, AtlasAnimation>>;
  readonly tilesets: Readonly<Record<string, AtlasTileset>>;
  readonly provenance: Readonly<Record<string, AtlasProvenance>>;
}
