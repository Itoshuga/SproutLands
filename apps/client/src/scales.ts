// Integer scales of the display, in device pixels (pure: tested without a browser).

/**
 * The interface scale the player chose (lot 3.8), never larger than what the window can hold: the tallest
 * panel (a chest and the bag, about 340 interface pixels) and 480 pixels of width stay on screen.
 */
export function uiScaleFor(choice: number | 'auto', width: number, height: number): number {
  const auto = computeScales(width, height).uiScale;
  if (choice === 'auto') return auto;
  return Math.max(1, Math.min(choice, uiScaleMax(width, height)));
}

/** The largest interface scale that fits the window. */
export const uiScaleMax = (width: number, height: number): number =>
  Math.max(1, Math.floor(Math.min(width / 480, height / 350)));

/** ADR 0005: the largest integer zoom that shows at least 480 × 270 source pixels; ADR 0008 for the UI. */
export function computeScales(width: number, height: number): { zoom: number; uiScale: number } {
  return {
    zoom: Math.max(2, Math.floor(Math.min(width / 480, height / 270))),
    uiScale: Math.max(1, Math.floor(Math.min(width / 640, height / 360))),
  };
}
