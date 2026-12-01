// The loading bar shown while the assets arrive, said to assistive technologies as it grows (the bitmap
// font is among what is loading: the canvas cannot write yet).
import { Graphics } from 'pixi.js';
import { t } from '../i18n/index.ts';
import type { GameStage } from '../stage.ts';
import { semanticLayer } from '../ui/kit.ts';

export function loadingBar(stage: GameStage): { set(ratio: number): void; destroy(): void } {
  const bar = new Graphics();
  stage.ui.addChild(bar);
  let ratio = 0;
  const progress = document.createElement('div');
  progress.setAttribute('role', 'progressbar');
  progress.setAttribute('aria-valuemin', '0');
  progress.setAttribute('aria-valuemax', '100');
  semanticLayer().append(progress);
  const say = (): void => {
    const percent = String(Math.round(ratio * 100));
    progress.setAttribute('aria-valuenow', percent);
    progress.textContent = t('loading'); // the value is the progress bar's own (aria-valuenow)
  };
  say();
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
      say();
    },
    destroy() {
      unsubscribe();
      progress.remove();
      bar.destroy();
    },
  };
}
