// Inventory panel drawn by PixiJS in the game canvas: one renderer, but focus and semantics are ours.
import { Container, NineSliceSprite, Sprite, Text, type Application, type Texture } from 'pixi.js';
import type { MountedUi } from './ui-dom.ts';
import {
  ICON_OFFSET,
  type InventoryModel,
  moveSelection,
  PANEL,
  PANEL_BORDER,
  PADDING,
  panelOrigin,
  slotPosition,
  TITLE,
  TITLE_HEIGHT,
} from './ui-model.ts';

export function mountCanvasInventory(
  app: Application,
  texture: (id: string) => Texture,
  model: InventoryModel,
  scale: number,
  fontFamily: string,
): MountedUi {
  const origin = panelOrigin(app.screen.width, app.screen.height, scale);
  const layer = new Container();
  layer.scale.set(scale);
  layer.position.set(origin.x, origin.y);

  layer.addChild(
    new NineSliceSprite({
      texture: texture('ui.panel/blank'),
      leftWidth: PANEL_BORDER,
      topHeight: PANEL_BORDER,
      rightWidth: PANEL_BORDER,
      bottomHeight: PANEL_BORDER,
      width: PANEL.width,
      height: PANEL.height,
    }),
  );
  const title = new Text({ text: TITLE, style: { fontFamily, fontSize: TITLE_HEIGHT, fill: '#5a3b2e' } });
  title.position.set(PADDING, PADDING);
  layer.addChild(title);

  const slots = model.items.map((item, index) => {
    const at = slotPosition(index);
    const slot = new Sprite(texture('ui.slot/idle'));
    slot.position.set(at.x, at.y);
    layer.addChild(slot);
    if (item) {
      const icon = new Sprite(texture(item));
      icon.position.set(at.x + ICON_OFFSET.x, at.y + ICON_OFFSET.y);
      layer.addChild(icon);
    }
    return slot;
  });
  const paint = (): void => {
    slots.forEach((s, i) => {
      s.texture = texture(i === model.selected ? 'ui.slot/selected' : 'ui.slot/idle');
    });
  };
  window.addEventListener('keydown', (event) => {
    const next = moveSelection(model.selected, event.key);
    if (next === model.selected) return;
    event.preventDefault();
    model.selected = next;
    paint();
  });
  paint();
  app.stage.addChild(layer);

  return {
    rect: () => ({ x: origin.x, y: origin.y, width: PANEL.width * scale, height: PANEL.height * scale }),
    selected: () => model.selected,
  };
}
