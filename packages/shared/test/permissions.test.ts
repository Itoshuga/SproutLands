// Who may change what another member may do (lot 4.7): managers set the permissions of members, only the
// owner entrusts management or changes a manager, the owner is never changed, a visitor changes nothing.
import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSIONS,
  type Membership,
  PERMISSIONS,
  permissionChangeRefusal,
  removalRefusal,
  ROLE_PERMISSIONS,
} from '../src/index.ts';

const owner: Membership = { role: 'owner', permissions: ROLE_PERMISSIONS.owner };
const manager: Membership = { role: 'member', permissions: ROLE_PERMISSIONS.member | PERMISSIONS.manage };
const member: Membership = { role: 'member', permissions: ROLE_PERMISSIONS.member };
const visitor: Membership = { role: 'visitor', permissions: 0 };
const as = (permissions: number): Membership => ({ role: 'member', permissions });

describe('permissions: changing what a member may do', () => {
  it('lets who manages take one permission from a member, or give one', () => {
    expect(ALL_PERMISSIONS).toBe(31);
    expect(permissionChangeRefusal(owner, member, as(PERMISSIONS.harvest | PERMISSIONS.chests))).toBeUndefined();
    expect(permissionChangeRefusal(manager, member, as(member.permissions | PERMISSIONS.invite))).toBeUndefined();
    expect(permissionChangeRefusal(manager, visitor, member)).toBeUndefined(); // a visitor made a member
    expect(permissionChangeRefusal(owner, member, visitor)).toBeUndefined();
  });

  it('refuses who does not manage, and never changes the owner', () => {
    expect(permissionChangeRefusal(member, visitor, member)).toBe('not-allowed');
    expect(permissionChangeRefusal(as(ALL_PERMISSIONS & ~PERMISSIONS.manage), member, visitor)).toBe('not-allowed');
    expect(permissionChangeRefusal(owner, owner, as(0))).toBe('owner');
    expect(permissionChangeRefusal(owner, member, { role: 'owner', permissions: ALL_PERMISSIONS })).toBe('owner');
  });

  it('keeps management in the owner’s hands', () => {
    expect(permissionChangeRefusal(owner, member, as(ALL_PERMISSIONS))).toBeUndefined();
    expect(permissionChangeRefusal(owner, manager, member)).toBeUndefined();
    expect(permissionChangeRefusal(manager, member, as(ALL_PERMISSIONS))).toBe('owner-only'); // entrusting it
    expect(permissionChangeRefusal(manager, manager, member)).toBe('owner-only'); // taking it, or changing a manager
    expect(permissionChangeRefusal(manager, manager, manager)).toBe('owner-only');
  });

  it('refuses masks that mean nothing, and a visitor who could change something', () => {
    for (const permissions of [-1, 32, 64, 1.5, Number.NaN])
      expect(permissionChangeRefusal(owner, member, as(permissions))).toBe('invalid');
    expect(permissionChangeRefusal(owner, member, { role: 'visitor', permissions: PERMISSIONS.build })).toBe('invalid');
  });
});

describe('permissions: sending a member away', () => {
  it('lets anyone leave, who manages remove a member, and only the owner remove a manager', () => {
    expect(removalRefusal(member, member, true)).toBeUndefined();
    expect(removalRefusal(manager, manager, true)).toBeUndefined();
    expect(removalRefusal(manager, member, false)).toBeUndefined();
    expect(removalRefusal(owner, manager, false)).toBeUndefined();
    expect(removalRefusal(manager, manager, false)).toBe('owner-only');
    expect(removalRefusal(member, visitor, false)).toBe('not-allowed');
    expect(removalRefusal(owner, owner, true)).toBe('owner'); // the owner deletes the island instead
    expect(removalRefusal(manager, owner, false)).toBe('owner');
  });
});
