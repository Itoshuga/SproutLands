import type { Mailer } from '@cozy/auth';

/**
 * Development only: prints sign-in links in the server console instead of sending e-mails. The link is a
 * credential, so this mailer never runs in production (the configuration requires a real e-mail service
 * there: decision D-14).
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

export interface BrevoSettings {
  readonly apiKey: string;
  readonly senderEmail: string;
  readonly senderName: string;
}

export class MailDeliveryError extends Error {
  override readonly name = 'MailDeliveryError';
}

export const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);

/** The sign-in e-mail, in French: an HTML version and a plain-text one, no image and no tracking pixel. */
export function magicLinkEmail(url: string, gameName: string): { subject: string; html: string; text: string } {
  const link = escapeHtml(url);
  const name = escapeHtml(gameName);
  return {
    subject: `Ton lien de connexion à ${gameName}`,
    text: [
      'Bonjour,',
      '',
      `Voici ton lien pour te connecter à ${gameName}. Il fonctionne une seule fois, pendant dix minutes :`,
      url,
      '',
      'Si tu n’as rien demandé, ignore simplement ce message : personne ne pourra se connecter sans ce lien.',
    ].join('\n'),
    html: `<!doctype html><html lang="fr"><body style="margin:0;padding:24px;background:#f5e6c8;font-family:system-ui,sans-serif;color:#5a3a29">
<div style="max-width:480px;margin:0 auto;background:#fff8ec;border:2px solid #c79a6b;border-radius:8px;padding:24px">
<h1 style="font-size:20px;margin:0 0 16px">Ton lien de connexion</h1>
<p style="line-height:1.5">Voici ton lien pour te connecter à ${name}. Il fonctionne une seule fois, pendant dix minutes.</p>
<p style="text-align:center;margin:24px 0"><a href="${link}" style="display:inline-block;background:#8a5a3b;color:#fff8ec;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">Me connecter</a></p>
<p style="line-height:1.5;font-size:13px">Si le bouton ne fonctionne pas, copie ce lien dans ton navigateur :<br><span style="word-break:break-all">${link}</span></p>
<p style="line-height:1.5;font-size:13px;color:#8a6a55">Si tu n’as rien demandé, ignore simplement ce message : personne ne pourra se connecter sans ce lien.</p>
</div></body></html>`,
  };
}

/**
 * Sends sign-in links through Brevo's transactional API (decision D-14: EU provider). The API key and the
 * link (a credential) never appear in errors or logs.
 */
export function brevoMailer(
  settings: BrevoSettings,
  options: { readonly fetch?: typeof fetch; readonly timeoutMs?: number } = {},
): Mailer {
  const send = options.fetch ?? fetch;
  return {
    async sendMagicLink({ email, url }) {
      const message = magicLinkEmail(url, settings.senderName);
      let response: Response;
      try {
        response = await send(BREVO_ENDPOINT, {
          method: 'POST',
          headers: { 'api-key': settings.apiKey, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({
            sender: { email: settings.senderEmail, name: settings.senderName },
            to: [{ email }],
            subject: message.subject,
            htmlContent: message.html,
            textContent: message.text,
            tags: ['sign-in'],
          }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
        });
      } catch (error) {
        throw new MailDeliveryError(`Brevo unreachable: ${error instanceof Error ? error.name : 'error'}`);
      }
      if (response.ok) return;
      const body = (await response.json().catch(() => null)) as { code?: string; message?: string } | null;
      const reason =
        body?.code === 'unauthorized' && body.message?.includes('IP')
          ? 'this IP address is not authorised in Brevo (Security > Authorised IPs)'
          : (body?.code ?? 'unknown error');
      throw new MailDeliveryError(`Brevo refused the e-mail (HTTP ${response.status}): ${reason}`);
    },
  };
}
