// The loading bar shown while the assets arrive.
import { Graphics } from 'pixi.js';
import type { GameStage } from '../stage.ts';

export function loadingBar(stage: GameStage): { set(ratio: number): void; destroy(): void } {
  const bar = new Graphics();
  stage.ui.addChild(bar);
  let ratio = 0;
  const draw = (): void => {
    const { width, height, uiScale } = stage.metrics;
    const w = 120 * uiScale;
    const h = 4 * uiScale;
    const x = Math.floor((width - w) / 2);
    const y = Math.floor((height - h) / 2);
    bar
      .clear()
      .rect(x, y, w, h)
      .fill(0x2c3d52)
      .rect(x, y, Math.round(w * ratio), h)
      .fill(0xf5e6c8);
  };
  const unsubscribe = stage.onResize(draw);
  return {
    set(r) {
      ratio = r;
      draw();
    },
    destroy() {
      unsubscribe();
      bar.destroy();
    },
  };
}
