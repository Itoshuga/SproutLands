// The game's display. Everything is measured in DEVICE pixels, so that one source pixel always covers a
// whole number of physical pixels, even on a 125 % or 150 % screen (ADR 0005). The world is rendered at
// one pixel per source pixel into an offscreen texture, then enlarged once by the integer zoom (ADR 0011);
// the interface is drawn over it at screen resolution, with its own integer scale (ADR 0008).
import { Application, Container, RenderTexture, Sprite, UPDATE_PRIORITY } from 'pixi.js';
import { computeScales, uiScaleFor } from './scales.ts';
import { useSettings } from './settings.ts';

export interface StageMetrics {
  /** Canvas size in device pixels. */
  readonly width: number;
  readonly height: number;
  /** Device pixels per CSS pixel, to place DOM elements over the canvas. */
  readonly dpr: number;
  /** Device pixels per world source pixel. */
  readonly zoom: number;
  /** Device pixels per interface source pixel. */
  readonly uiScale: number;
  /** Size of the visible world, in source pixels. */
  readonly worldWidth: number;
  readonly worldHeight: number;
}

export class GameStage {
  readonly app: Application;
  /** Drawn in source pixels into the low-resolution target. */
  readonly world = new Container();
  /** Drawn in device pixels over the enlarged world. */
  readonly ui = new Container();
  /** Lights drawn over the enlarged world and under the interface: lamps at night (lot 5.7). */
  readonly light = new Container();
  #target: RenderTexture;
  readonly #view: Sprite;
  #metrics!: StageMetrics;
  readonly #listeners = new Set<(metrics: StageMetrics) => void>();

  private constructor(app: Application) {
    this.app = app;
    // Nearest sampling, explicitly: the stage exists before the assets set the default (ADR 0005), and a
    // smoothed enlargement would blur every pixel of the world.
    this.#target = RenderTexture.create({ width: 1, height: 1, scaleMode: 'nearest' });
    this.#view = new Sprite(this.#target);
    app.stage.addChild(this.#view, this.light, this.ui);
    // Render the world into its target AFTER every update of the frame (camera, characters: NORMAL and
    // above), so the world and the interface anchored to it show the same frame, and just before the
    // application renders the stage (LOW priority).
    app.ticker.add(
      () => app.renderer.render({ container: this.world, target: this.#target, clear: true }),
      undefined,
      UPDATE_PRIORITY.LOW + 1,
    );
    window.addEventListener('resize', () => this.#resize());
    this.#resize();
  }

  static async create(host: HTMLElement): Promise<GameStage> {
    const app = new Application();
    await app.init({
      width: 1,
      height: 1,
      resolution: 1,
      autoDensity: false,
      antialias: false,
      roundPixels: true,
      background: '#1f2a3a',
      preference: 'webgl',
    });
    host.prepend(app.canvas);
    return new GameStage(app);
  }

  /** The low-resolution world image of the frame (read back by development checks). */
  get worldTarget(): RenderTexture {
    return this.#target;
  }

  /** The light of the hour over the world (lot 5.7): a multiplying tint of its enlarged image, one draw. */
  setWorldTint(tint: number): void {
    if (this.#view.tint !== tint) this.#view.tint = tint;
  }

  get metrics(): StageMetrics {
    return this.#metrics;
  }

  /** Device-pixel position on screen of a world point, for interface elements anchored to the world. */
  worldToScreen(x: number, y: number, view: { left: number; top: number }): { x: number; y: number } {
    const { zoom } = this.#metrics;
    return { x: this.#view.x + (x - view.left) * zoom, y: this.#view.y + (y - view.top) * zoom };
  }

  /** World position in source pixels of a device-pixel point on screen (the pointer). */
  screenToWorld(x: number, y: number, view: { left: number; top: number }): { x: number; y: number } {
    const { zoom } = this.#metrics;
    return { x: view.left + (x - this.#view.x) / zoom, y: view.top + (y - this.#view.y) / zoom };
  }

  /** Lays everything out again (the interface size changed in the settings). */
  refresh(): void {
    this.#resize();
  }

  /** Called now and after every resize. Returns a function that unsubscribes. */
  onResize(listener: (metrics: StageMetrics) => void): () => void {
    this.#listeners.add(listener);
    listener(this.#metrics);
    return () => this.#listeners.delete(listener);
  }

  #resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(window.innerWidth * dpr));
    const height = Math.max(1, Math.round(window.innerHeight * dpr));
    this.app.renderer.resize(width, height);
    Object.assign(this.app.canvas.style, { width: `${width / dpr}px`, height: `${height / dpr}px` });
    const { zoom } = computeScales(width, height);
    const uiScale = uiScaleFor(useSettings()?.current.uiScale ?? 'auto', width, height);
    const worldWidth = Math.ceil(width / zoom);
    const worldHeight = Math.ceil(height / zoom);
    this.#target.resize(worldWidth, worldHeight);
    this.#view.scale.set(zoom);
    // The enlarged world overflows by less than one source pixel: centre it, the excess is cropped.
    this.#view.position.set(Math.floor((width - worldWidth * zoom) / 2), Math.floor((height - worldHeight * zoom) / 2));
    this.#metrics = { width, height, dpr, zoom, uiScale, worldWidth, worldHeight };
    for (const listener of this.#listeners) listener(this.#metrics);
  }
}
