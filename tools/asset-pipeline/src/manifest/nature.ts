import type { AssetDeclaration, Point, Region } from './types.ts';

// Natural decor of the islands and the sea (lot 2.2), measured from the alpha of each sheet (connected
// regions, 2026-11-30). Every pivot is the bottom-centre pixel: objects are anchored by their base and
// sorted by it, so a character walks behind a tree's crown and in front of its trunk.
const base = (x: number, y: number, width: number, height: number): Region & { pivot: Point } => ({
  x,
  y,
  width,
  height,
  pivot: { x: Math.floor(width / 2), y: height - 1 },
});

/**
 * A fruit tree's fruit alone (lot 4.10), in the pack's "Fruit animations without tree": the same 48 x 48 cells
 * as the bare tree's animations (nature.tree-anim), so that tree and fruit drawn at one base make the fruit
 * tree. Measured on 2026-12-03: every cell of the pack's fruit trees is exactly the bare tree's cell with the
 * fruit's over it, for the four fruits. Row 0, the fruit hanging; row 1, the fruit growing back (small, then
 * swollen, then as it hangs), under the crown's own row 1.
 */
const fruitLayer = (fruit: string, file: string): AssetDeclaration => ({
  kind: 'sheet',
  id: `nature.fruit-${fruit}`,
  pack: 'sprout-lands.asset-pack',
  image: { kind: 'png', file: `Objects/Tree animations/Fruit animations without tree/${file}` },
  cell: { width: 48, height: 48 },
  pivot: { x: 24, y: 43 },
  animations: {
    hanging: { row: 0, frames: 1, frameMs: 100, loop: false },
    grow: { row: 1, frames: 4, frameMs: 100, loop: false },
  },
});

export const NATURE_DECLARATIONS: readonly AssetDeclaration[] = [
  {
    kind: 'sprites',
    id: 'nature.trees',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Trees, stumps and bushes.png' },
    sprites: {
      young: base(1, 1, 14, 29),
      oak: base(20, 0, 24, 31),
      apple: base(52, 0, 24, 31),
      orange: base(84, 0, 24, 31),
      pear: base(116, 0, 24, 31),
      peach: base(148, 0, 24, 31),
      big: base(145, 48, 44, 48),
    },
  },
  {
    kind: 'sheet',
    id: 'nature.tree-fall',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Tree animations/tree_fall_animation_sprite_sheet.png' },
    // A felled tree falls to the left, its crown bursts into leaves, its stump stays (lot 4.9): 13 cells of
    // 64 x 48. Its first cell holds the oak of nature.trees/oak exactly, at x 28-51, y 13-43 (measured on
    // 2026-12-02), hence the pivot: the same base pixel. Falling right is its mirror. 100 ms a frame, as the
    // pack's preview. Its crown is the oak's, and so the fruit trees' once their fruit has fallen (lot 4.10).
    cell: { width: 64, height: 48 },
    pivot: { x: 40, y: 43 },
    animations: { fall: { row: 0, frames: 13, frameMs: 100, loop: false } },
  },
  {
    kind: 'sheet',
    id: 'nature.tree-anim',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Tree animations/tree_sprites.png' },
    // The bare tree's animations (lot 4.10), 48 x 48 cells. Row 0 holds nature.trees/oak exactly (x 12-35,
    // y 13-43, measured on 2026-12-03), hence the pivot: the same base pixel. Row 1: the crown swells as the
    // fruit comes back (its first two cells differ from the tree at rest, the last two are the tree at rest).
    cell: { width: 48, height: 48 },
    pivot: { x: 24, y: 43 },
    animations: { grow: { row: 1, frames: 4, frameMs: 100, loop: false } },
  },
  fruitLayer('apple', 'no_tree_appel_sprites.png'),
  fruitLayer('pear', 'no_tree_pear_sprites.png'),
  {
    kind: 'sprites',
    id: 'nature.fallen',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Trees, stumps and bushes.png' },
    // The young tree lying where it fell to the left, its two-lobed crown on its side and its trunk snapped
    // on the right (a connected region of the bottom rows, measured on 2026-12-03). The pack draws no fall for
    // it (lot 4.10): it topples onto this. Pivot: just past the snapped end, on the ground line, so that it
    // lies against its stump's side.
    sprites: { young: { x: 34, y: 84, width: 30, height: 12, pivot: { x: 30, y: 11 } } },
  },
  {
    kind: 'composed-fall',
    id: 'nature.tree-fall-young',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Trees, stumps and bushes.png' },
    // The young tree falls as the oak does (lot 4.11): the pack draws it standing and lying, never falling, so
    // its fall is composed at build time from those sprites, following the oak's fall frame by frame
    // (compose/tree-fall.ts). Standing: nature.trees/young. Lying: where it fell to the left, its two-lobed crown
    // on its side and its trunk snapped on the right (bottom rows, measured on 2026-12-03); its pivot, just past
    // the snapped end, lies 4 pixels left of the base, against the stump. Stump: nature.stumps/small. Cells
    // wider than the oak's (72 px): its leaves fly further left of its base, the crown lying further out.
    standing: { ...base(1, 1, 14, 29) },
    lying: { x: 34, y: 84, width: 30, height: 12, pivot: { x: 30, y: 11 }, at: { x: -4, y: 0 } },
    stump: { ...base(4, 99, 8, 10) },
    follows: 'nature.tree-fall/fall',
    cell: { width: 72, height: 48 },
    pivot: { x: 48, y: 43 },
  },
  {
    kind: 'sprites',
    id: 'nature.stumps',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Trees, stumps and bushes.png' },
    // What a felled tree leaves until it grows back (lot 3.3): measured connected regions of the bottom row.
    // The medium stump stands one pixel above the bottom of a tree's trunk, as in the pack's own fall
    // (nature.tree-fall, whose last cell holds this very stump, rows 33-42 over a trunk ending at 43): its
    // pivot is the row below it, so that the end of the fall and the stump left meet without a jump.
    sprites: {
      small: base(4, 99, 8, 10),
      medium: { ...base(19, 100, 10, 10), pivot: { x: 5, y: 10 } },
      roots: base(38, 99, 18, 12),
    },
  },
  {
    kind: 'sprites',
    id: 'nature.bushes',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Trees, stumps and bushes.png' },
    // Four bushes side by side on the 16 px grid (one connected region in the sheet).
    sprites: {
      plain: base(16, 48, 16, 16),
      'berries-red': base(32, 48, 16, 16),
      'berries-purple': base(48, 48, 16, 16),
      'berries-blue': base(64, 48, 16, 16),
    },
  },
  {
    kind: 'sprites',
    id: 'nature.flowers',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Mushrooms, Flowers, Stones.png' },
    sprites: {
      yellow: base(18, 54, 11, 9),
      pink: base(83, 54, 9, 7),
      white: base(163, 54, 9, 7),
      blue: base(83, 71, 9, 7),
      lavender: base(19, 69, 11, 11),
      sunflower: base(49, 49, 14, 29),
    },
  },
  {
    kind: 'sprites',
    id: 'nature.mushrooms',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Mushrooms, Flowers, Stones.png' },
    sprites: { red: base(4, 6, 7, 8), 'red-cluster': base(19, 4, 10, 11), purple: base(52, 6, 7, 8) },
  },
  {
    kind: 'sprites',
    id: 'nature.rocks',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Mushrooms, Flowers, Stones.png' },
    sprites: {
      pebble: base(5, 24, 6, 4),
      small: base(19, 23, 9, 6),
      round: base(51, 21, 10, 8),
      medium: base(100, 27, 25, 20),
    },
  },
  {
    kind: 'sprites',
    id: 'nature.tufts',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Mushrooms, Flowers, Stones.png' },
    sprites: { small: base(4, 40, 8, 5), large: base(48, 34, 16, 13) },
  },
  {
    kind: 'sprites',
    id: 'sea.decor',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Water Objects.png' },
    sprites: {
      'rock-small': base(19, 5, 10, 8),
      'rock-medium': base(48, 3, 16, 12),
      'rock-large': base(69, 0, 22, 15),
      reeds: base(96, 0, 16, 16),
      'reeds-tall': base(112, 0, 16, 16),
      lily: base(128, 5, 13, 9),
      'lily-flower': base(144, 1, 16, 15),
    },
  },
  {
    kind: 'sprites',
    id: 'sea.dock',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Tilesets/Building parts/Wooden_Bridge_v2.png' },
    // Horizontal span with foam at the posts (built over water), and a repeatable span without posts.
    sprites: {
      pier: { x: 0, y: 16, width: 32, height: 16, pivot: { x: 0, y: 0 } },
      planks: { x: 0, y: 32, width: 16, height: 16, pivot: { x: 0, y: 0 } },
    },
  },
  {
    kind: 'sheet',
    id: 'sea.boat',
    pack: 'sprout-lands.asset-pack',
    image: { kind: 'png', file: 'Objects/Boats.png' },
    cell: { width: 48, height: 32 },
    pivot: { x: 24, y: 16 },
    // Row 0: moored, rope to the left, 2 frames of bobbing. The sheet carries no timing: 500 ms per frame
    // keeps the boat in step with the water animation (design choice).
    animations: { moored: { row: 0, frames: 2, frameMs: 500, loop: true } },
  },
];
