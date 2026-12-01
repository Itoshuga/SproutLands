// Original pixels drawn over a pack sprite (lot 3.3). Where the pack lacks something small that its own
// pieces almost make (a pickaxe from the hoe's handle), the project draws the missing part itself: a grid
// of letters, one per pixel, each letter a colour sampled from the sprite, so that the result keeps the
// pack's palette exactly. Only this grid is in the repository (the project's own creation); the pack's
// pixels are combined with it at build time, like the composed fonts (decision D-05).
import { createImage, type RgbaImage } from '@cozy/image-io';
import type { Overlay } from './manifest/types.ts';

/** Problems of an overlay drawn over a sprite of `width` × `height` pixels. */
export function overlayProblems(overlay: Overlay, width: number, height: number): string[] {
  const problems: string[] = [];
  if (overlay.rows.length > height)
    problems.push(`overlay has ${overlay.rows.length} rows for a sprite ${height} high`);
  overlay.rows.forEach((row, y) => {
    if (row.length !== width) problems.push(`overlay row ${y} is ${row.length} pixels wide, not ${width}`);
    for (const ch of row) {
      if (ch !== '.' && ch !== ' ' && !(ch in overlay.palette))
        problems.push(`overlay row ${y}: "${ch}" is not in the palette`);
    }
  });
  for (const [letter, point] of Object.entries(overlay.palette)) {
    if (letter.length !== 1 || letter === '.' || letter === ' ')
      problems.push(`palette key "${letter}" must be one letter`);
    if (!(point.x >= 0 && point.x < width && point.y >= 0 && point.y < height))
      problems.push(`palette "${letter}" samples outside the sprite`);
  }
  return problems;
}

/** The sprite with the overlay applied: a letter paints its colour, "." clears, " " keeps the pixel. */
export function applyOverlay(sprite: RgbaImage, overlay: Overlay): RgbaImage {
  const out = createImage(sprite.width, sprite.height);
  out.data.set(sprite.data);
  const colour = new Map(
    Object.entries(overlay.palette).map(([letter, p]) => {
      const i = (p.y * sprite.width + p.x) * 4;
      return [letter, sprite.data.slice(i, i + 4)] as const;
    }),
  );
  overlay.rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === ' ') return;
      const i = (y * sprite.width + x) * 4;
      out.data.set(ch === '.' ? [0, 0, 0, 0] : (colour.get(ch) ?? [0, 0, 0, 0]), i);
    });
  });
  return out;
}
