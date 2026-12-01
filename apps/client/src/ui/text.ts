// Text drawn with the atlas bitmap fonts (decision D-05): one sprite per glyph, tinted, laid out in
// source pixels with word wrapping. Scale the label by the interface scale: it stays pixel-perfect.
import { Container, Sprite } from 'pixi.js';
import type { GameAssets } from '../assets.ts';
import { wrap } from './layout.ts';

export const FONTS = { title: 'font.sprout.7x7', body: 'font.sprout.5x5' } as const;
export const COLOURS = { ink: 0x5a3a29, error: 0xa33b2b, light: 0xfff4e0 } as const;

const reported = new Set<string>();

export class Label extends Container {
  /** Size of the text in source pixels (before the container scale). */
  textWidth = 0;
  textHeight = 0;

  readonly #assets: GameAssets;
  readonly fontId: string;
  #colour: number;
  readonly maxWidth: number;
  /** The lines its box holds (a footer above a button holds two): more is reported as an overflow. */
  readonly maxLines: number;

  constructor(
    assets: GameAssets,
    text: string,
    fontId: string,
    colour: number,
    maxWidth = Infinity,
    maxLines = Infinity,
  ) {
    super();
    this.#assets = assets;
    this.fontId = fontId;
    this.#colour = colour;
    this.maxWidth = maxWidth;
    this.maxLines = maxLines;
    this.setText(text);
  }

  get colour(): number {
    return this.#colour;
  }

  /** Draws the same text in another colour (a tint of the glyphs: nothing is drawn again). */
  setColour(colour: number): void {
    this.#colour = colour;
    for (const child of this.children) (child as Sprite).tint = colour;
  }

  setText(text: string): void {
    this.removeChildren().forEach((child) => child.destroy());
    const font = this.#assets.font(this.fontId);
    const advance = (ch: string): number => font.glyphs[ch]?.advance ?? font.spaceAdvance;
    // French no-break spaces are drawn as spaces (rule of the glyph check).
    const lines = wrap(text.replace(/[\u00a0\u202f]/g, ' '), advance, font.spaceAdvance, this.maxWidth);
    let widest = 0;
    lines.forEach((line, row) => {
      let x = 0;
      for (const ch of line) {
        const glyph = font.glyphs[ch];
        if (ch !== ' ' && glyph) {
          const sprite = new Sprite(this.#assets.texture(glyph.frame));
          sprite.position.set(x, row * font.lineHeight);
          sprite.tint = this.#colour;
          this.addChild(sprite);
        } else if (ch !== ' ' && !reported.has(`${this.fontId}:${ch}`)) {
          reported.add(`${this.fontId}:${ch}`);
          console.warn(`${this.fontId} cannot draw "${ch}"`); // caught for static texts by the glyph test
        }
        x += ch === ' ' ? font.spaceAdvance : advance(ch);
      }
      widest = Math.max(widest, x - 1);
    });
    this.textWidth = widest;
    this.textHeight = lines.length * font.lineHeight - 1;
    // A word wider than the room it has is drawn whole, past its box (lot 3.8: no text cut or overflowing).
    // Said once per text, and turned into a failure by the end-to-end test.
    if (widest > this.maxWidth && !reported.has(`overflow:${text}`)) {
      reported.add(`overflow:${text}`);
      console.warn(`${this.fontId}: "${text}" overflows its ${this.maxWidth} px`);
    }
    if (lines.length > this.maxLines && !reported.has(`lines:${text}`)) {
      reported.add(`lines:${text}`);
      console.warn(`${this.fontId}: "${text}" overflows its ${this.maxLines} lines`);
    }
  }
}
