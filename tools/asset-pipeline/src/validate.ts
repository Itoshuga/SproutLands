// Validation rules of the asset manifest. Pure functions: they receive declarations, licence data
// and decoded images, and return every problem found instead of stopping at the first one.
import { containsRect, isTransparent, type Rect, type RgbaImage } from '@cozy/image-io';
import { overlayProblems } from './overlay.ts';
import type { AssetDeclaration, BuildMode, Point, SourcePack } from './manifest/types.ts';

export interface ValidationIssue {
  readonly declaration: string;
  readonly message: string;
}

const ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/;
const NAME_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/;

const isPositiveInteger = (n: number): boolean => Number.isInteger(n) && n > 0;
const isNonNegativeInteger = (n: number): boolean => Number.isInteger(n) && n >= 0;
const pivotInside = (pivot: Point, width: number, height: number): boolean =>
  Number.isInteger(pivot.x) &&
  Number.isInteger(pivot.y) &&
  pivot.x >= 0 &&
  pivot.y >= 0 &&
  pivot.x <= width &&
  pivot.y <= height;

/** Checks that need no pixels: identifiers, licences and the numbers of each declaration. */
export function validateDeclarations(
  declarations: readonly AssetDeclaration[],
  packs: Readonly<Record<string, SourcePack>>,
  mode: BuildMode,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const decl of declarations) {
    const report = (message: string): void => {
      issues.push({ declaration: decl.id, message });
    };
    if (!ID_PATTERN.test(decl.id)) report('identifier must be lowercase dot-separated words (e.g. "terrain.grass")');
    if (seen.has(decl.id)) report('identifier is declared more than once');
    seen.add(decl.id);

    const pack = packs[decl.pack];
    if (!pack) report(`unknown source pack "${decl.pack}"`);
    else if (pack.licence === 'excluded') report(`source pack "${decl.pack}" (${pack.register}) is excluded`);
    else if (pack.licence === 'prototype-only' && mode === 'release') {
      report(`source pack "${decl.pack}" (${pack.register}) is licensed for prototypes only: not allowed in release`);
    }

    if (decl.image.kind === 'aseprite') {
      const { crop, frame } = decl.image;
      if (!isNonNegativeInteger(frame)) report('Aseprite frame must be a non-negative integer');
      if (
        !isNonNegativeInteger(crop.x) ||
        !isNonNegativeInteger(crop.y) ||
        !isPositiveInteger(crop.width) ||
        !isPositiveInteger(crop.height)
      ) {
        report('Aseprite crop must be a positive integer rectangle');
      }
    }

    switch (decl.kind) {
      case 'sheet': {
        const { width, height } = decl.cell;
        if (!isPositiveInteger(width) || !isPositiveInteger(height)) report('cell size must be positive integers');
        if (!pivotInside(decl.pivot, width, height)) report('pivot must be integer pixels inside the cell');
        const names = Object.keys(decl.animations);
        if (names.length === 0) report('a sheet needs at least one animation');
        for (const name of names) {
          const anim = decl.animations[name];
          if (!anim) continue;
          if (!NAME_PATTERN.test(name)) report(`animation "${name}" must be lowercase dot-separated words`);
          if (!isNonNegativeInteger(anim.row) || !isNonNegativeInteger(anim.startColumn ?? 0)) {
            report(`animation "${name}" must start at a non-negative integer row and column`);
          }
          if (!isPositiveInteger(anim.frames)) report(`animation "${name}" needs a positive integer frame count`);
          if (!isPositiveInteger(anim.frameMs)) report(`animation "${name}" needs a positive integer frame duration`);
        }
        break;
      }
      case 'tileset':
        if (!isPositiveInteger(decl.tileSize)) report('tile size must be a positive integer');
        break;
      case 'sprites': {
        const names = Object.keys(decl.sprites);
        if (names.length === 0) report('a sprite set needs at least one sprite');
        for (const name of names) {
          const sprite = decl.sprites[name];
          if (!sprite) continue;
          if (!NAME_PATTERN.test(name)) report(`sprite "${name}" must be lowercase dot-separated words`);
          if (sprite.overlay) {
            for (const problem of overlayProblems(sprite.overlay, sprite.width, sprite.height))
              report(`sprite "${name}": ${problem}`);
          }
          if (
            !isNonNegativeInteger(sprite.x) ||
            !isNonNegativeInteger(sprite.y) ||
            !isPositiveInteger(sprite.width) ||
            !isPositiveInteger(sprite.height)
          ) {
            report(`sprite "${name}" must be a positive integer rectangle`);
          }
          if (!pivotInside(sprite.pivot, sprite.width, sprite.height))
            report(`sprite "${name}" pivot must lie inside it`);
        }
        break;
      }
      case 'composed-fall': {
        const { width, height } = decl.cell;
        if (!isPositiveInteger(width) || !isPositiveInteger(height)) report('cell size must be positive integers');
        if (!pivotInside(decl.pivot, width, height)) report('pivot must be integer pixels inside the cell');
        for (const [name, piece] of [
          ['standing', decl.standing],
          ['lying', decl.lying],
          ['stump', decl.stump],
        ] as const) {
          if (
            !isNonNegativeInteger(piece.x) ||
            !isNonNegativeInteger(piece.y) ||
            !isPositiveInteger(piece.width) ||
            !isPositiveInteger(piece.height)
          )
            report(`${name} must be a positive integer rectangle`);
          if (!pivotInside(piece.pivot, piece.width, piece.height)) report(`${name} pivot must lie inside it`);
        }
        if (!Number.isInteger(decl.lying.at.x) || !Number.isInteger(decl.lying.at.y))
          report('where the tree lies must be whole pixels');
        const [sheet, name] = decl.follows.split('/');
        const followed = declarations.find((d) => d.id === sheet);
        if (followed?.kind !== 'sheet' || !name || !followed.animations[name])
          report(`follows "${decl.follows}", which is no animation of a sheet of the manifest`);
        break;
      }
      case 'font': {
        if (!isPositiveInteger(decl.cell.width) || !isPositiveInteger(decl.cell.height))
          report('glyph cell size must be positive integers');
        if (!isNonNegativeInteger(decl.gap)) report('grid gap must be a non-negative integer');
        if (decl.stroke !== 1 && decl.stroke !== 2) report('stroke must be 1 or 2 pixels');
        const characters = decl.rows.flatMap((row) => [...row]);
        if (characters.length === 0) report('a font needs at least one character');
        const duplicates = characters.filter((ch, i) => characters.indexOf(ch) !== i);
        if (duplicates.length > 0) report(`characters declared twice: ${[...new Set(duplicates)].join(' ')}`);
        if (characters.includes(' ')) report('the space is not a glyph: it is generated');
        break;
      }
    }
  }
  return issues;
}

/** Rectangles of each animation frame of a sheet, keyed by animation name. */
export function sheetFrameRects(decl: Extract<AssetDeclaration, { kind: 'sheet' }>): Map<string, Rect[]> {
  const rects = new Map<string, Rect[]>();
  for (const name of Object.keys(decl.animations).sort()) {
    const anim = decl.animations[name];
    if (!anim) continue;
    const start = anim.startColumn ?? 0;
    rects.set(
      name,
      Array.from({ length: anim.frames }, (_, i) => ({
        x: (start + i) * decl.cell.width,
        y: anim.row * decl.cell.height,
        width: decl.cell.width,
        height: decl.cell.height,
      })),
    );
  }
  return rects;
}

/**
 * Checks against the decoded image: every region lies inside it and holds visible pixels.
 * An empty frame almost always means a wrong row or frame count in the manifest.
 */
export function validateAgainstImage(decl: AssetDeclaration, image: RgbaImage): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const report = (message: string): void => {
    issues.push({ declaration: decl.id, message });
  };
  const checkRegion = (label: string, r: Rect): void => {
    if (!containsRect(image, r))
      report(`${label} (${r.x},${r.y} ${r.width}x${r.height}) lies outside the ${image.width}x${image.height} image`);
    else if (isTransparent(image, r))
      report(`${label} (${r.x},${r.y}) is fully transparent: check the row and frame count`);
  };
  switch (decl.kind) {
    case 'sheet':
      for (const [name, rects] of sheetFrameRects(decl))
        rects.forEach((r, i) => checkRegion(`animation "${name}" frame ${i}`, r));
      break;
    case 'tileset': {
      if (image.width % decl.tileSize !== 0 || image.height % decl.tileSize !== 0) {
        report(`image ${image.width}x${image.height} is not a whole number of ${decl.tileSize}px tiles`);
      } else if (tilesetTiles(decl.tileSize, image).every((tile) => tile === null)) {
        report('tileset holds no visible tile');
      }
      break;
    }
    case 'sprites':
      for (const [name, sprite] of Object.entries(decl.sprites)) checkRegion(`sprite "${name}"`, sprite);
      break;
    case 'composed-fall':
      checkRegion('standing', decl.standing);
      checkRegion('lying', decl.lying);
      checkRegion('stump', decl.stump);
      break;
    case 'font': {
      // The grid must match the sheet exactly: a wrong cell size would cut every glyph at the wrong place.
      const columns = Math.max(...decl.rows.map((row) => [...row].length));
      const width = decl.gap + columns * (decl.cell.width + decl.gap);
      const height = decl.gap + decl.rows.length * (decl.cell.height + decl.gap);
      if (image.width !== width || image.height !== height) {
        report(
          `a ${columns}x${decl.rows.length} grid of ${decl.cell.width}x${decl.cell.height} cells measures ${width}x${height}, the image ${image.width}x${image.height}`,
        );
      }
      break;
    }
  }
  return issues;
}

/** Grid of a tileset image: the rectangle of each visible tile, or null for empty cells. */
export function tilesetTiles(tileSize: number, image: RgbaImage): (Rect | null)[] {
  const columns = image.width / tileSize;
  const rows = image.height / tileSize;
  const tiles: (Rect | null)[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const r = { x: column * tileSize, y: row * tileSize, width: tileSize, height: tileSize };
      tiles.push(isTransparent(image, r) ? null : r);
    }
  }
  return tiles;
}
