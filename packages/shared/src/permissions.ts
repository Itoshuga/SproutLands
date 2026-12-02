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

/** Every permission. */
export const ALL_PERMISSIONS = Object.values(PERMISSIONS).reduce((all, bit) => all | bit, 0);

/** A member's place on an island: their role and what they may do. */
export interface Membership {
  readonly role: IslandRole;
  readonly permissions: number;
}

/**
 * Why a member may not give another these role and permissions (lot 4.7), or undefined when they may. Who
 * manages sets what each member may do; the owner is never changed, and nobody becomes owner. Only the
 * owner entrusts or withdraws management, and only the owner changes a manager: managers cannot take the
 * island from one another. A visitor changes nothing: their permissions are none.
 */
export function permissionChangeRefusal(
  actor: Membership,
  target: Membership,
  next: Membership,
): 'not-allowed' | 'owner' | 'owner-only' | 'invalid' | undefined {
  if (!can(actor.permissions, 'manage')) return 'not-allowed';
  if (target.role === 'owner' || next.role === 'owner') return 'owner';
  const { permissions } = next;
  if (!Number.isInteger(permissions) || permissions < 0 || (permissions & ~ALL_PERMISSIONS) !== 0) return 'invalid';
  if (next.role === 'visitor' && permissions !== 0) return 'invalid';
  if (actor.role !== 'owner' && (can(target.permissions, 'manage') || can(permissions, 'manage'))) return 'owner-only';
  return undefined;
}

/**
 * Why a member may not send another away (lot 4.7), or undefined when they may: anyone may leave; who
 * manages removes members, but only the owner removes a manager, and nobody removes the owner.
 */
export function removalRefusal(
  actor: Membership,
  target: Membership,
  self: boolean,
): 'not-allowed' | 'owner' | 'owner-only' | undefined {
  if (target.role === 'owner') return 'owner';
  if (self) return undefined;
  if (!can(actor.permissions, 'manage')) return 'not-allowed';
  if (actor.role !== 'owner' && can(target.permissions, 'manage')) return 'owner-only';
  return undefined;
}
