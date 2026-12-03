// Identifiers that a set of declarations will produce in the atlas, computed from the manifest alone
// (no pixels): content can then be checked against assets in CI, where the licensed packs are absent.
import type { AssetDeclaration } from './manifest/types.ts';

export interface DeclaredIds {
  /** Exact frame ids: sheet frames ("sheet/anim/0") and individual sprites ("set/name"). */
  readonly frames: ReadonlySet<string>;
  /** Animation ids ("sheet/anim"). */
  readonly animations: ReadonlySet<string>;
  /** Tileset ids: their frames ("tileset#index") depend on which grid cells hold pixels. */
  readonly tilesets: ReadonlySet<string>;
}

export function declaredIds(declarations: readonly AssetDeclaration[]): DeclaredIds {
  const frames = new Set<string>();
  const animations = new Set<string>();
  const tilesets = new Set<string>();
  for (const decl of declarations) {
    switch (decl.kind) {
      case 'sheet':
        for (const [name, anim] of Object.entries(decl.animations)) {
          animations.add(`${decl.id}/${name}`);
          for (let i = 0; i < anim.frames; i++) frames.add(`${decl.id}/${name}/${i}`);
        }
        break;
      case 'sprites':
        for (const name of Object.keys(decl.sprites)) frames.add(`${decl.id}/${name}`);
        break;
      case 'tileset':
        tilesets.add(decl.id);
        break;
      case 'font':
        break; // glyph frames are drawn by the text renderer, never referenced by content
      case 'composed-fall': {
        // As many frames as the fall it follows.
        const [sheet, name] = decl.follows.split('/');
        const followed = declarations.find((d) => d.id === sheet);
        const frameCount = followed?.kind === 'sheet' && name ? (followed.animations[name]?.frames ?? 0) : 0;
        animations.add(`${decl.id}/fall`);
        for (let i = 0; i < frameCount; i++) frames.add(`${decl.id}/fall/${i}`);
        break;
      }
    }
  }
  return { frames, animations, tilesets };
}
