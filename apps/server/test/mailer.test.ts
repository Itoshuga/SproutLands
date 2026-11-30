import { describe, expect, it } from 'vitest';
import { readConfig } from '../src/config.ts';
import { BREVO_ENDPOINT, brevoMailer, MailDeliveryError, magicLinkEmail } from '../src/mailer.ts';

const SETTINGS = {
  apiKey: 'xkeysib-test-0123456789abcdefghij',
  senderEmail: 'contact@example.org',
  senderName: 'Cozy Island',
};
const LINK = 'http://127.0.0.1:5173/api/auth/magic-link/verify?token=secret-token&callbackURL=/';

/** A fake fetch that records the request and answers with `status` and `body`: no real e-mail is sent. */
function fakeFetch(status: number, body: unknown = {}) {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const fn: typeof fetch = (url, init) => {
    calls.push({
      url: url instanceof Request ? url.url : url.toString(),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? init.body : '',
    });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return { calls, fetch: fn };
}

describe('Brevo mailer', () => {
  it('sends the sign-in e-mail with the key in a header, never in the body', async () => {
    const fake = fakeFetch(201, { messageId: '<id@brevo>' });
    await brevoMailer(SETTINGS, { fetch: fake.fetch }).sendMagicLink({ email: 'zoe@example.com', url: LINK });
    const [call] = fake.calls;
    expect(call?.url).toBe(BREVO_ENDPOINT);
    expect(call?.headers['api-key']).toBe(SETTINGS.apiKey);
    const body = JSON.parse(call?.body ?? '{}') as Record<string, unknown>;
    expect(body).toMatchObject({
      sender: { email: 'contact@example.org', name: 'Cozy Island' },
      to: [{ email: 'zoe@example.com' }],
    });
    expect(String(body['textContent'])).toContain(LINK);
    expect(String(body['htmlContent'])).toContain(LINK.replaceAll('&', '&amp;')); // escaped in HTML
    expect(call?.body).not.toContain(SETTINGS.apiKey);
  });

  it('explains a refusal without leaking the key or the link', async () => {
    const refused = fakeFetch(401, {
      code: 'unauthorized',
      message: 'We have detected you are using an unrecognised IP address',
    });
    const error = await brevoMailer(SETTINGS, { fetch: refused.fetch })
      .sendMagicLink({ email: 'zoe@example.com', url: LINK })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect((error as Error).message).toMatch(/HTTP 401.*not authorised in Brevo/);
    expect((error as Error).message).not.toContain(SETTINGS.apiKey);
    expect((error as Error).message).not.toContain('secret-token');
    const down = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    await expect(brevoMailer(SETTINGS, { fetch: down }).sendMagicLink({ email: 'a@b.co', url: LINK })).rejects.toThrow(
      /unreachable/,
    );
  });

  it('writes a French e-mail with a text version and no tracking image', () => {
    const mail = magicLinkEmail('https://play.example.org/verify?a=1&b="2"', 'Cozy Island');
    expect(mail.subject).toBe('Ton lien de connexion à Cozy Island');
    expect(mail.html).toContain('href="https://play.example.org/verify?a=1&amp;b=&quot;2&quot;"');
    expect(mail.html).not.toMatch(/<img/i);
    expect(mail.text).toContain('dix minutes');
  });
});

describe('e-mail configuration', () => {
  const base = { DATABASE_URL: 'postgres://x', AUTH_SECRET: 'a-test-secret-that-is-long-enough-1234' };

  it('needs the key and the sender together, and a real service in production', () => {
    expect(readConfig(base).mail).toBeNull();
    expect(() => readConfig({ ...base, BREVO_API_KEY: SETTINGS.apiKey })).toThrow(/go together/);
    expect(() => readConfig({ ...base, BREVO_API_KEY: 'nope', MAIL_FROM: 'a@b.co' })).toThrow(/does not look like/);
    expect(() => readConfig({ ...base, NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://play.example.org' })).toThrow(
      /real e-mail service/,
    );
    expect(readConfig({ ...base, BREVO_API_KEY: SETTINGS.apiKey, MAIL_FROM: 'contact@example.org' }).mail).toEqual({
      apiKey: SETTINGS.apiKey,
      senderEmail: 'contact@example.org',
      senderName: 'Cozy Island',
    });
  });

  it('never prints the key in configuration errors', () => {
    let message = '';
    try {
      readConfig({ ...base, BREVO_API_KEY: 'xkeysib-short' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/BREVO_API_KEY/);
    expect(message).not.toContain('xkeysib-short');
  });
});
