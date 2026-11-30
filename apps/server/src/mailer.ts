import type { Mailer } from '@cozy/auth';

/**
 * Development only: prints sign-in links in the server console instead of sending e-mails. The link is a
 * credential, so this mailer must never run in production (the server refuses to start without a real
 * e-mail service there: decision D-14).
 */
export function consoleMailer(log: (line: string) => void = console.log): Mailer {
  return {
    sendMagicLink({ email, url }) {
      log(
        [
          '',
          '┌─ Lien de connexion (développement) ─────────────',
          `│ pour : ${email}`,
          `│ ${url}`,
          '└─────────────────────────────────────────────────',
          '',
        ].join('\n'),
      );
      return Promise.resolve();
    },
  };
}
