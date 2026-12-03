// Game content, validated when first loaded: an invalid content set stops the server at startup and
// fails the client build instead of producing a half-working game.
import collections from '../data/collections.json' with { type: 'json' };
import achievements from '../data/achievements.json' with { type: 'json' };
import clock from '../data/clock.json' with { type: 'json' };
import cosmetics from '../data/cosmetics.json' with { type: 'json' };
import economy from '../data/economy.json' with { type: 'json' };
import crops from '../data/crops.json' with { type: 'json' };
import quests from '../data/quests.json' with { type: 'json' };
import decor from '../data/decor.json' with { type: 'json' };
import farming from '../data/farming.json' with { type: 'json' };
import items from '../data/items.json' with { type: 'json' };
import extensionCost from '../data/extension-cost.json' with { type: 'json' };
import extensionBeach from '../data/extensions/beach.json' with { type: 'json' };
import extensionGrove from '../data/extensions/grove.json' with { type: 'json' };
import extensionMeadow from '../data/extensions/meadow.json' with { type: 'json' };
import extensionPond from '../data/extensions/pond.json' with { type: 'json' };
import extensionQuarry from '../data/extensions/quarry.json' with { type: 'json' };
import moduleStart from '../data/modules/start.json' with { type: 'json' };
import recipes from '../data/recipes.json' with { type: 'json' };
import resources from '../data/resources.json' with { type: 'json' };
import skills from '../data/skills.json' with { type: 'json' };
import starterKit from '../data/starter-kit.json' with { type: 'json' };
import stations from '../data/stations.json' with { type: 'json' };
import objects from '../data/objects.json' with { type: 'json' };
import tools from '../data/tools.json' with { type: 'json' };
import version from '../data/version.json' with { type: 'json' };
import fr from '../locales/fr.json' with { type: 'json' };
import { type Content, validateContent } from './validate.ts';

export type {
  Achievement,
  Cosmetic,
  Economy,
  Quest,
  CollectionPage,
  Crop,
  Decor,
  ExtensionCost,
  ExtensionTemplate,
  Harvest,
  Item,
  ModuleTemplate,
  ObjectLook,
  Placeable,
  RawContent,
  Recipe,
  RecipeCategory,
  Resource,
  Skill,
  Stack,
  Station,
  Tool,
} from './schema.ts';
export {
  HOUSE_ROOF_PARTS,
  HOUSE_ROOF_ROWS,
  HOUSE_ROOF_VARIANTS,
  HOUSE_WALL_PARTS,
  RECIPE_CATEGORIES,
} from './schema.ts';
export { extensionCostOf, extensionSolinsOf, gameCatalog, placementCatalog } from './placement.ts';
export { type Content, nameKey, spriteReferences, validateContent, type ValidationResult } from './validate.ts';

/** Content files as stored, before validation. */
export const RAW_CONTENT: unknown = {
  version,
  items,
  tools,
  crops,
  recipes,
  stations,
  objects,
  resources,
  decor,
  modules: [moduleStart],
  extensions: [extensionMeadow, extensionGrove, extensionQuarry, extensionBeach, extensionPond],
  extensionCost,
  farming,
  starterKit,
  skills,
  collections,
  quests,
  achievements,
  cosmetics,
  clock,
  economy,
};
export const LOCALES: Readonly<Record<string, Readonly<Record<string, string>>>> = { fr };

let cached: Content | undefined;

export function loadContent(): Content {
  if (cached) return cached;
  const result = validateContent(RAW_CONTENT, fr);
  if (!result.content) throw new Error(`Invalid game content:\n${result.issues.map((i) => `  - ${i}`).join('\n')}`);
  cached = result.content;
  return cached;
}
