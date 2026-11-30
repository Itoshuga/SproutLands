// Inventory panel in HTML/CSS over the game canvas: native focus, real buttons, aria labels.
import type { AtlasDescription } from '@cozy/asset-pipeline/atlas-format';
import {
  ICON_OFFSET,
  type InventoryModel,
  moveSelection,
  PANEL,
  PANEL_BORDER,
  PADDING,
  panelOrigin,
  SLOT,
  slotPosition,
  TITLE,
  TITLE_HEIGHT,
} from './ui-model.ts';

export interface MountedUi {
  rect(): { x: number; y: number; width: number; height: number };
  selected(): number;
}

/** Copies one atlas frame into its own image: CSS border-image cannot address a sub-rectangle. */
function frameUrl(atlas: AtlasDescription, image: HTMLImageElement, id: string): string {
  const f = atlas.frames[id];
  if (!f) throw new Error(`Unknown frame ${id}`);
  const canvas = document.createElement('canvas');
  canvas.width = f.w;
  canvas.height = f.h;
  canvas.getContext('2d')?.drawImage(image, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
  return canvas.toDataURL();
}

export async function mountDomInventory(
  atlas: AtlasDescription,
  model: InventoryModel,
  scale: number,
  fontFamily: string,
): Promise<MountedUi> {
  const image = new Image();
  image.src = `/${atlas.image}`;
  await image.decode();
  const sprite = (element: HTMLElement, id: string): void => {
    const f = atlas.frames[id];
    if (!f) throw new Error(`Unknown frame ${id}`);
    element.style.backgroundImage = `url(/${atlas.image})`;
    element.style.backgroundPosition = `${-f.x * scale}px ${-f.y * scale}px`;
    element.style.backgroundSize = `${atlas.width * scale}px ${atlas.height * scale}px`;
  };

  const origin = panelOrigin(window.innerWidth, window.innerHeight, scale);
  const root = document.createElement('section');
  root.setAttribute('aria-label', 'Inventaire');
  root.style.cssText = [
    'position: absolute',
    `left: ${origin.x}px`,
    `top: ${origin.y}px`,
    `width: ${PANEL.width * scale}px`,
    `height: ${PANEL.height * scale}px`,
    'box-sizing: border-box',
    `border: ${PANEL_BORDER * scale}px solid transparent`,
    `border-image: url(${frameUrl(atlas, image, 'ui.panel/blank')}) ${PANEL_BORDER} fill / ${PANEL_BORDER * scale}px`,
    'image-rendering: pixelated',
  ].join(';');

  const title = document.createElement('h2');
  title.textContent = TITLE;
  title.style.cssText = [
    'position: absolute',
    'margin: 0',
    `left: ${(PADDING - PANEL_BORDER) * scale}px`,
    `top: ${(PADDING - PANEL_BORDER) * scale}px`,
    `font: ${TITLE_HEIGHT * scale}px/${TITLE_HEIGHT * scale}px "${fontFamily}"`,
    'font-weight: normal',
    'color: #5a3b2e',
  ].join(';');
  root.appendChild(title);

  const buttons = model.items.map((item, index) => {
    const button = document.createElement('button');
    const at = slotPosition(index);
    button.setAttribute('aria-label', item ? `Emplacement ${index + 1} : objet` : `Emplacement ${index + 1} : vide`);
    button.tabIndex = index === model.selected ? 0 : -1; // roving tabindex: one tab stop for the whole grid
    button.style.cssText = [
      'position: absolute',
      'padding: 0',
      'border: 0',
      'outline: none',
      `left: ${(at.x - PANEL_BORDER) * scale}px`,
      `top: ${(at.y - PANEL_BORDER) * scale}px`,
      `width: ${SLOT.width * scale}px`,
      `height: ${SLOT.height * scale}px`,
      'image-rendering: pixelated',
    ].join(';');
    if (item) {
      const icon = document.createElement('span');
      icon.style.cssText = [
        'position: absolute',
        `left: ${ICON_OFFSET.x * scale}px`,
        `top: ${ICON_OFFSET.y * scale}px`,
        `width: ${16 * scale}px`,
        `height: ${16 * scale}px`,
        'image-rendering: pixelated',
      ].join(';');
      sprite(icon, item);
      button.appendChild(icon);
    }
    root.appendChild(button);
    return button;
  });

  const paint = (): void => {
    buttons.forEach((b, i) => {
      sprite(b, i === model.selected ? 'ui.slot/selected' : 'ui.slot/idle');
      b.tabIndex = i === model.selected ? 0 : -1;
    });
  };
  root.addEventListener('keydown', (event) => {
    const next = moveSelection(model.selected, event.key);
    if (next === model.selected) return;
    event.preventDefault();
    model.selected = next;
    paint();
    buttons[next]?.focus();
  });
  paint();
  document.body.appendChild(root);
  buttons[model.selected]?.focus();

  return {
    rect: () => ({ x: origin.x, y: origin.y, width: PANEL.width * scale, height: PANEL.height * scale }),
    selected: () => model.selected,
  };
}
