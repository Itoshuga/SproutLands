import type { AssetDeclaration } from './types.ts';

// Interface elements of the UI pack (register R-02), measured from the alpha of each sheet. Their
// nine-slice insets are design data of the client's UI kit, not of the atlas.
export const UI_DECLARATIONS: readonly AssetDeclaration[] = [
  {
    kind: 'sprites',
    id: 'ui.panel',
    pack: 'sprout-lands.ui-pack',
    image: { kind: 'png', file: 'UI Sprites/Other UI sprites/Setting menu.png' },
    // The blank right-hand panel (the left one carries a "SETTINGS" title); a 9-slice, borders within 8 px.
    sprites: { blank: { x: 139, y: 12, width: 106, height: 122, pivot: { x: 0, y: 0 } } },
  },
  {
    kind: 'sprites',
    id: 'ui.slot',
    pack: 'sprout-lands.ui-pack',
    image: { kind: 'png', file: 'emojis/emoji style ui/Inventory_Spritesheet.png' },
    // Measured: rounded slots, light tone for idle and darker tone for the selected state.
    sprites: {
      idle: { x: 281, y: 121, width: 30, height: 32, pivot: { x: 0, y: 0 } },
      selected: { x: 329, y: 121, width: 30, height: 32, pivot: { x: 0, y: 0 } },
    },
  },
  {
    kind: 'sprites',
    id: 'ui.button',
    pack: 'sprout-lands.ui-pack',
    image: { kind: 'png', file: 'UI Sprites/Other UI sprites/UI Big Play Button.png' },
    // Blank wide button; pressed is 2 px shorter with the same bottom edge: the face sinks.
    sprites: {
      normal: { x: 3, y: 2, width: 90, height: 27, pivot: { x: 0, y: 0 } },
      pressed: { x: 99, y: 4, width: 90, height: 25, pivot: { x: 0, y: 0 } },
    },
  },
  {
    kind: 'sprites',
    id: 'ui.selector',
    pack: 'sprout-lands.ui-pack',
    image: { kind: 'png', file: 'UI Sprites/Other UI sprites/Selectors/Selectorst.png' },
    // The white corner brackets (rows 2-3 repeat rows 0-1 exactly). Measured: each pivot is the outer corner
    // of the outline (exclusive edge), the bottom pieces carry a 2 px shadow below it.
    sprites: {
      tl: { x: 0, y: 0, width: 16, height: 16, pivot: { x: 4, y: 4 } },
      tr: { x: 16, y: 0, width: 16, height: 16, pivot: { x: 12, y: 4 } },
      bl: { x: 0, y: 16, width: 16, height: 16, pivot: { x: 4, y: 11 } },
      br: { x: 16, y: 16, width: 16, height: 16, pivot: { x: 12, y: 11 } },
    },
  },
  {
    kind: 'sprites',
    id: 'ui.coins',
    pack: 'sprout-lands.ui-pack',
    image: { kind: 'png', file: 'UI Sprites/Icons/special icons/coins.png' },
    // The Solins (lot 6.3): the small plain coin of the first 16 px cell (opaque x 5-9, y 4-10), for the
    // counter of the HUD and the coins that fly to it.
    sprites: { small: { x: 0, y: 0, width: 16, height: 16, pivot: { x: 7, y: 7 } } },
  },
];
