export { BLOB_MASKS, blobMaskAt, NEIGHBOUR, NEIGHBOUR_OFFSETS, reduceBlobMask } from './terrain/blob-autotile.ts';
export {
  DECOR_REACH,
  DOCK_WATER_TILES,
  type Facing,
  FACING_STEP,
  footprintTiles,
  type IslandDocument,
  type IslandModule,
  type PlacedThing,
  type PlacementCatalog,
  type PlacementRule,
  type TilePoint,
  validateIslandDocument,
} from './island/document.ts';
export {
  createIslandDocument,
  encodeTemplateTerrain,
  type ModuleTemplate,
  TERRAIN_LEGEND,
  templateTerrainProblems,
} from './island/template.ts';
export {
  decodeLayer,
  encodeLayer,
  IslandTerrain,
  MAX_MODULE_RADIUS,
  MODULE_SIZE,
  moduleKey,
  parseModuleKey,
  TERRAIN_LAYERS,
  type TerrainLayer,
  TILE,
} from './island/terrain.ts';
export { type BlobTable, planTerrain, type TerrainTile, VARIANT_SHARE } from './island/terrain-plan.ts';
export { NAME_ALPHABET, NAME_LIMITS, type NameKind, type NameProblem, nameProblem, normalizeName } from './names.ts';
export {
  GAME_CODES,
  GAME_PATH,
  ISLAND_MESSAGE,
  ISLAND_ROOM,
  type IslandJoinOptions,
  MOVE_MESSAGE,
  type MoveMessage,
  parseMoveMessage,
} from './protocol.ts';
export {
  type Body,
  type CollisionMap,
  collides,
  createCollisionMap,
  type Direction,
  DIRECTIONS,
  facingOf,
  facingTile,
  feetTile,
  type Motion,
  motionOf,
  MOTIONS,
  MOVEMENT,
  type MoveInput,
  REACH,
  stepMovement,
  SUBPIXELS,
  withinReach,
} from './movement.ts';
