// What a member may do on an island (lot 3.7, data model §2.3): a role and a permission mask. The server
// checks every action that changes the island against it; the client reads it to say "not allowed" at once
// rather than predict a change the server would refuse. Moving, looking, crafting from one's own bag and
// arranging one's own bag need no permission: a visitor changes nothing of the island.
import type { BuildOutcome } from './rules/build.ts';
import type { UseOutcome } from './rules/use.ts';

export const PERMISSIONS = { build: 1, harvest: 2, chests: 4, invite: 8, manage: 16 } as const;
export type Permission = keyof typeof PERMISSIONS;
export type IslandRole = 'owner' | 'member' | 'visitor';

/** Default masks: the owner may do everything; a member builds, harvests and uses the chests; a visitor looks. */
export const ROLE_PERMISSIONS = { owner: 31, member: 7, visitor: 0 } as const satisfies Record<IslandRole, number>;

export const can = (permissions: number, permission: Permission): boolean =>
  (permissions & PERMISSIONS[permission]) !== 0;

/** The permission each outcome that changes the island needs; the others need none. */
const NEEDS: Partial<Record<UseOutcome | BuildOutcome, Permission>> = {
  gathered: 'harvest',
  hit: 'harvest',
  tilled: 'harvest',
  planted: 'harvest',
  watered: 'harvest',
  placed: 'build',
  moved: 'build', // build mode (lot 4.4)
  removed: 'build',
};

/** The permission an action needs, from what it would do (none for what changes nothing of the island). */
export const permissionFor = (outcome: UseOutcome | BuildOutcome): Permission | undefined => NEEDS[outcome];
