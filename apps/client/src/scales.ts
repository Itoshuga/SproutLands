// Integer scales of the display, in device pixels (pure: tested without a browser).

/** ADR 0005: the largest integer zoom that shows at least 480 × 270 source pixels; ADR 0008 for the UI. */
export function computeScales(width: number, height: number): { zoom: number; uiScale: number } {
  return {
    zoom: Math.max(2, Math.floor(Math.min(width / 480, height / 270))),
    uiScale: Math.max(1, Math.floor(Math.min(width / 640, height / 360))),
  };
}
