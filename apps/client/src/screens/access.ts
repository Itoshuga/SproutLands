// The access screens of an island (lots 3.7 and 4.7): invitation codes; the members, and what each may do,
// set one permission at a time by who manages; the register of the island's extensions (who paid what,
// when). The server decides: these screens offer only what the shared rules allow the player, say why the
// rest is not theirs to change, and show what the server answered.
import {
  can,
  type Membership,
  type Permission,
  PERMISSIONS,
  permissionChangeRefusal,
  removalRefusal,
  ROLE_PERMISSIONS,
} from '@cozy/shared';
import {
  changeIslandMember,
  createInviteCode,
  type ExtensionRecord,
  listInviteCodes,
  listIslandExtensions,
  listIslandMembers,
  type MemberChange,
  type MemberSummary,
  removeIslandMember,
  revokeInviteCode,
} from '../api.ts';
import { t } from '../i18n/index.ts';
import { type MenuButton, MenuPanel } from '../ui/menu-panel.ts';
import { itemName } from '../ui/slot-view.ts';
import { confirmMenu, type Game, show } from './screen.ts';

/** Members, and extensions, per page: the panel stays within the smallest window. */
const MEMBERS_PER_PAGE = 5;
const RECORDS_PER_PAGE = 5;
/** The permissions a member page shows, in this order. */
const SHOWN_PERMISSIONS: readonly Permission[] = ['build', 'harvest', 'chests', 'invite', 'manage'];

/** How a member is named in a list: their role, or "manager" for a member who manages. */
const standing = (m: MemberSummary): string =>
  t(m.role === 'member' && can(m.permissions, 'manage') ? 'role.manager' : `role.${m.role}`);

/** Where an extension lies from the starting module: "sud-est (1, 1)". */
function placeOf(record: ExtensionRecord): string {
  const ns = record.my < 0 ? t('compass.north') : record.my > 0 ? t('compass.south') : '';
  const ew = record.mx > 0 ? t('compass.east') : record.mx < 0 ? t('compass.west') : '';
  return t('access.register.place', {
    side: [ns, ew].filter(Boolean).join('-'),
    x: String(record.mx),
    y: String(record.my),
  });
}

const dateOf = (iso: string): string =>
  new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * The access screens of an island. `me`: the player's own membership, as the server last said it (it may
 * change while a screen is open: the server checks again).
 */
export function accessMenu(game: Game, islandId: string, me: () => Membership, close: () => void): MenuPanel {
  const back = (): void => show(accessMenu(game, islandId, me, close));
  const failed = (retry: () => void): void =>
    show(
      new MenuPanel(game.assets, game.stage, {
        title: t('access.title'),
        body: t('access.failed'),
        buttons: [
          { label: t('access.retry'), action: retry },
          { label: t('access.back'), action: back },
        ],
      }),
    );
  const invite = (role: 'member' | 'visitor'): void => {
    void createInviteCode(islandId, role).then((made) => {
      if (!made) return back();
      const spaced = `${made.code.slice(0, 5)}-${made.code.slice(5)}`;
      const shown: MenuPanel = new MenuPanel(game.assets, game.stage, {
        title: t('access.code.title'),
        body: t('access.code.body', { code: spaced }),
        buttons: [
          {
            label: t('access.copy'),
            action: () =>
              void navigator.clipboard
                ?.writeText(spaced)
                .then(() => shown.setMessage(t('access.copied')))
                .catch(() => undefined),
          },
          { label: t('access.back'), action: back },
        ],
      });
      show(shown);
    });
  };
  const codes = (): void => {
    void listInviteCodes(islandId).then((list) => {
      show(
        new MenuPanel(game.assets, game.stage, {
          title: t('access.codes'),
          body: t('access.codes.body', { count: String(list.length) }),
          buttons: [
            ...list.slice(0, 5).map((code, i) => ({
              label: t('access.codes.revoke', {
                n: String(i + 1),
                role: t(`role.${code.role}`),
                uses: String(code.uses),
              }),
              action: () =>
                show(
                  confirmMenu(
                    game,
                    {
                      title: t('access.codes.revoke.title'),
                      body: t('access.codes.revoke.body'),
                      confirm: t('access.codes.revoke.confirm'),
                    },
                    () => void revokeInviteCode(islandId, code.id).then(codes),
                    codes,
                  ),
                ),
            })),
            { label: t('access.back'), action: back },
          ],
        }),
      );
    });
  };
  /** The members, a page at a time: each opens the page of what they may do. */
  const members = (page = 0, message = ''): void => {
    void listIslandMembers(islandId).then((list) => {
      if (!list) return failed(() => members(page, message));
      const pages = Math.max(1, Math.ceil(list.length / MEMBERS_PER_PAGE));
      const at = Math.min(page, pages - 1);
      const shown = list.slice(at * MEMBERS_PER_PAGE, (at + 1) * MEMBERS_PER_PAGE);
      const count = t('access.members.body', { count: String(list.length) });
      const panel = new MenuPanel(game.assets, game.stage, {
        title: t('access.members'),
        body: pages > 1 ? `${count} ${t('access.page', { n: String(at + 1), of: String(pages) })}` : count,
        buttons: [
          ...shown.map((m) => ({
            label: t('access.members.entry', { name: m.characterName, standing: standing(m) }),
            action: () => member(m.accountId, at),
          })),
          ...(at > 0 ? [{ label: t('access.previous'), action: () => members(at - 1) }] : []),
          ...(at < pages - 1 ? [{ label: t('access.next'), action: () => members(at + 1) }] : []),
          { label: t('access.back'), action: back },
        ],
      });
      if (message) panel.setMessage(message);
      show(panel);
    });
  };

  /** What the server answered, said on the member's page as it now stands. */
  const answered = (accountId: string, page: number) => (result: MemberChange) => {
    if (result.ok) return member(accountId, page);
    const reason = {
      'owner-only': 'access.member.owner-only',
      'not-allowed': 'access.member.not-allowed',
      changed: 'access.member.changed',
      unavailable: 'access.failed',
    } as const;
    member(accountId, page, t(reason[result.reason]));
  };

  /** One member: what they may do, a toggle per permission, their role, and sending them away. */
  const member = (accountId: string, page: number, message = ''): void => {
    void listIslandMembers(islandId).then((list) => {
      if (!list) return failed(() => member(accountId, page, message));
      const m = list.find((one) => one.accountId === accountId);
      if (!m) return members(page, t('access.member.gone'));
      const actor = me();
      const name = m.characterName;
      const done = answered(accountId, page);
      const toggles: MenuButton[] =
        m.role === 'visitor'
          ? []
          : SHOWN_PERMISSIONS.map((permission) => {
              const on = can(m.permissions, permission);
              const next = { role: m.role, permissions: m.permissions ^ PERMISSIONS[permission] };
              return {
                label: t(on ? 'access.permission.on' : 'access.permission.off', {
                  permission: t(`access.permission.${permission}`),
                }),
                selected: on,
                disabled: permissionChangeRefusal(actor, m, next) !== undefined,
                action: () =>
                  void changeIslandMember(islandId, accountId, { permissions: next.permissions }).then(done),
              };
            });
      const becomes = m.role === 'member' ? 'visitor' : 'member';
      const role: MenuButton[] =
        m.role === 'owner'
          ? []
          : [
              {
                label: t(becomes === 'visitor' ? 'access.member.to-visitor' : 'access.member.to-member'),
                disabled:
                  permissionChangeRefusal(actor, m, { role: becomes, permissions: ROLE_PERMISSIONS[becomes] }) !==
                  undefined,
                action: () => void changeIslandMember(islandId, accountId, { role: becomes }).then(done),
              },
              {
                label: t('access.member.remove'),
                disabled: removalRefusal(actor, m, false) !== undefined,
                action: () =>
                  show(
                    confirmMenu(
                      game,
                      {
                        title: t('access.members.remove.title', { name }),
                        body: t('access.members.remove.body', { name }),
                        confirm: t('access.members.remove.confirm'),
                      },
                      () =>
                        void removeIslandMember(islandId, accountId).then((result) =>
                          result.ok ? members(page) : done(result),
                        ),
                      () => member(accountId, page),
                    ),
                  ),
              },
            ];
      // What the page says: the member's standing, then why the player may not change it, if so.
      const about =
        m.role === 'owner'
          ? t('access.member.about.owner', { name })
          : m.role === 'visitor'
            ? t('access.member.about.visitor', { name })
            : t('access.member.about.member', { name });
      const why = !can(actor.permissions, 'manage')
        ? t('access.member.read-only')
        : m.role !== 'owner' && actor.role !== 'owner' && can(m.permissions, 'manage')
          ? t('access.member.manager')
          : '';
      const panel = new MenuPanel(game.assets, game.stage, {
        title: name,
        body: why ? `${about} ${why}` : about,
        buttons: [...toggles, ...role, { label: t('access.back'), action: () => members(page) }],
      });
      if (message) panel.setMessage(message);
      show(panel);
    });
  };

  /** The register of the island's extensions: where, when, who paid, and what. */
  const register = (page = 0): void => {
    void listIslandExtensions(islandId).then((records) => {
      if (!records) return failed(() => register(page));
      const pages = Math.max(1, Math.ceil(records.length / RECORDS_PER_PAGE));
      const at = Math.min(page, pages - 1);
      const lines = records.slice(at * RECORDS_PER_PAGE, (at + 1) * RECORDS_PER_PAGE).map((r, i) =>
        t('access.register.entry', {
          n: String(at * RECORDS_PER_PAGE + i + 1),
          place: placeOf(r),
          date: dateOf(r.unlockedAt),
          who: r.unlockedBy ?? t('access.register.unknown'),
          cost: r.cost.map((s) => `${itemName(s.item)} × ${s.qty}`).join(', ') || t('access.register.free'),
        }),
      );
      const count = t('access.register.body', { count: String(records.length) });
      show(
        new MenuPanel(game.assets, game.stage, {
          title: t('access.register'),
          body:
            records.length === 0
              ? t('access.register.empty')
              : [
                  pages > 1 ? `${count} ${t('access.page', { n: String(at + 1), of: String(pages) })}` : count,
                  ...lines,
                ].join('\n'),
          buttons: [
            ...(at > 0 ? [{ label: t('access.previous'), action: () => register(at - 1) }] : []),
            ...(at < pages - 1 ? [{ label: t('access.next'), action: () => register(at + 1) }] : []),
            { label: t('access.back'), action: back },
          ],
        }),
      );
    });
  };
  const permissions = me().permissions;
  return new MenuPanel(game.assets, game.stage, {
    title: t('access.title'),
    body: t(can(permissions, 'invite') ? 'access.body' : 'access.body.member'),
    buttons: [
      ...(can(permissions, 'invite')
        ? [
            { label: t('access.invite-member'), action: () => invite('member') },
            { label: t('access.invite-visitor'), action: () => invite('visitor') },
            { label: t('access.codes'), action: codes },
          ]
        : []),
      { label: t('access.members'), action: () => members() },
      // The register is the members' (H-21): a visitor is not shown it.
      ...(me().role === 'visitor' ? [] : [{ label: t('access.register'), action: () => register() }]),
      { label: t('access.close'), action: close },
    ],
  });
}
