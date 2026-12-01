// The access screens of an island (lot 3.7): invitation codes and members, as the player's permissions allow.
import { can } from '@cozy/shared';
import {
  createInviteCode,
  listInviteCodes,
  listIslandMembers,
  removeIslandMember,
  revokeInviteCode,
  setIslandMemberRole,
} from '../api.ts';
import { t } from '../i18n/index.ts';
import { MenuPanel } from '../ui/menu-panel.ts';
import { confirmMenu, type Game, show } from './screen.ts';

/** The access screens of an island (lot 3.7): invitation codes and members, as the player's permissions allow. */
export function accessMenu(game: Game, islandId: string, permissions: number, close: () => void): MenuPanel {
  const back = (): void => show(accessMenu(game, islandId, permissions, close));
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
  const members = (): void => {
    void listIslandMembers(islandId).then((list) => {
      const others = list.filter((m) => m.role !== 'owner');
      const manage = can(permissions, 'manage');
      show(
        new MenuPanel(game.assets, game.stage, {
          title: t('access.members'),
          body: [
            t('access.members.body', { count: String(list.length) }),
            ...list.map((m) => `${m.characterName} : ${t(`role.${m.role}`)}`),
          ].join(' '),
          buttons: [
            ...(manage
              ? others.slice(0, 3).flatMap((m) => [
                  {
                    label: t(m.role === 'member' ? 'access.members.to-visitor' : 'access.members.to-member', {
                      name: m.characterName,
                    }),
                    action: () =>
                      void setIslandMemberRole(islandId, m.accountId, m.role === 'member' ? 'visitor' : 'member').then(
                        members,
                      ),
                  },
                  {
                    label: t('access.members.remove', { name: m.characterName }),
                    action: () =>
                      show(
                        confirmMenu(
                          game,
                          {
                            title: t('access.members.remove.title', { name: m.characterName }),
                            body: t('access.members.remove.body', { name: m.characterName }),
                            confirm: t('access.members.remove.confirm'),
                          },
                          () => void removeIslandMember(islandId, m.accountId).then(members),
                          members,
                        ),
                      ),
                  },
                ])
              : []),
            { label: t('access.back'), action: back },
          ],
        }),
      );
    });
  };
  return new MenuPanel(game.assets, game.stage, {
    title: t('access.title'),
    body: t('access.body'),
    buttons: [
      ...(can(permissions, 'invite')
        ? [
            { label: t('access.invite-member'), action: () => invite('member') },
            { label: t('access.invite-visitor'), action: () => invite('visitor') },
            { label: t('access.codes'), action: codes },
          ]
        : []),
      { label: t('access.members'), action: members },
      { label: t('access.close'), action: close },
    ],
  });
}
