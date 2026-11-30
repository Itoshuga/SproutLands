// Engine-independent inventory panel model shared by the DOM and the canvas implementations.
import type { AtlasDescription } from '@cozy/asset-pipeline/atlas-format';
// Resolved by Vite to the local licensed pack (dev server only); never copied into the repository.
import pixelFontUrl from '@licensed-assets/fonts/Font files TTF/pixelFont-7-8x14-sproutLands.ttf?url';

export const COLUMNS = 6;
export const ROWS = 4;
export const SLOT = { width: 30, height: 32, gap: 2 } as const;
export const ICON_OFFSET = { x: 7, y: 7 } as const; // centres a 16 px icon on the slot face (shadow excluded)
export const PANEL_BORDER = 8; // 9-slice insets of the panel sprite, in source pixels
export const PADDING = 8;
export const TITLE_HEIGHT = 18; // em size of pixelFont-7-8x14: unitsPerEm 2304 at 128 units per design pixel
export const TITLE = 'INVENTAIRE'; // ASCII only: the Sprout Lands fonts have no accented glyph (decision D-05)

export const PANEL = {
  width: PADDING * 2 + COLUMNS * SLOT.width + (COLUMNS - 1) * SLOT.gap,
  height: PADDING * 2 + TITLE_HEIGHT + ROWS * SLOT.height + (ROWS - 1) * SLOT.gap,
} as const;

export interface InventoryModel {
  readonly items: readonly (string | null)[];
  selected: number;
}

/** First item icons of the atlas in the first slots, the rest empty. */
export function createInventory(atlas: AtlasDescription): InventoryModel {
  const icons = (atlas.tilesets['items.all']?.tiles ?? []).filter((id): id is string => id !== null);
  return {
    items: Array.from({ length: COLUMNS * ROWS }, (_, i) => (i < 17 ? (icons[i * 3] ?? null) : null)),
    selected: 0,
  };
}

/** Grid navigation (arrow keys or gamepad d-pad): clamps at the borders instead of wrapping. */
export function moveSelection(index: number, key: string): number {
  const column = index % COLUMNS;
  const row = Math.floor(index / COLUMNS);
  switch (key) {
    case 'ArrowLeft':
      return row * COLUMNS + Math.max(0, column - 1);
    case 'ArrowRight':
      return row * COLUMNS + Math.min(COLUMNS - 1, column + 1);
    case 'ArrowUp':
      return Math.max(0, row - 1) * COLUMNS + column;
    case 'ArrowDown':
      return Math.min(ROWS - 1, row + 1) * COLUMNS + column;
    default:
      return index;
  }
}

export function slotPosition(index: number): { x: number; y: number } {
  return {
    x: PADDING + (index % COLUMNS) * (SLOT.width + SLOT.gap),
    y: PADDING + TITLE_HEIGHT + Math.floor(index / COLUMNS) * (SLOT.height + SLOT.gap),
  };
}

/** Top-left of the panel in screen pixels, snapped to the UI scale grid so pixels stay square. */
export function panelOrigin(screenWidth: number, screenHeight: number, scale: number): { x: number; y: number } {
  return {
    x: Math.floor((screenWidth / scale - PANEL.width) / 2) * scale,
    y: Math.floor((screenHeight / scale - PANEL.height) / 2) * scale,
  };
}

export async function loadPixelFont(family: string): Promise<void> {
  const face = new FontFace(family, `url("${pixelFontUrl}")`); // Vite already percent-encodes the path
  document.fonts.add(await face.load());
}
