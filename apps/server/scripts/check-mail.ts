// `pnpm mail:check`: read-only check of the e-mail configuration with Brevo (decision D-14). Sends no e-mail
// and never prints the API key: is the key accepted from this machine, is the sender registered and active,
// is its domain authenticated (DKIM, SPF: deliverability)?
const key = process.env['BREVO_API_KEY'];
const sender = process.env['MAIL_FROM'];
if (!key || !sender) {
  console.error('BREVO_API_KEY and MAIL_FROM are not set in .env: sign-in links are printed in the console instead.');
  process.exit(1);
}
const domainName = sender.split('@')[1] ?? '';

async function get(path: string): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const response = await fetch(`https://api.brevo.com/v3${path}`, {
    headers: { 'api-key': key ?? '', accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, unknown> | null };
}

const steps: string[] = [];
const account = await get('/account');
if (account.status === 401) {
  const message = account.body?.['message'];
  const ipBlocked = typeof message === 'string' && message.includes('IP address');
  console.log(`✗ Key refused${ipBlocked ? ' from this IP address' : ''}`);
  steps.push(
    ipBlocked
      ? 'Authorise this machine at https://app.brevo.com/security/authorised_ips (or disable the IP restriction during development; keep only the server address in production).'
      : 'Check BREVO_API_KEY (Brevo > SMTP & API > API keys); create a new key if needed.',
  );
} else if (account.status !== 200) {
  console.log(`✗ Brevo answered HTTP ${account.status}`);
  steps.push('Retry later; see https://status.brevo.com');
} else {
  console.log('✓ Key accepted');
  const senders = await get('/senders');
  const list = (senders.body?.['senders'] ?? []) as { email?: string; active?: boolean }[];
  const mine = list.find((s) => s.email?.toLowerCase() === sender.toLowerCase());
  if (!mine) {
    console.log(`✗ Sender ${sender} is not registered`);
    steps.push(`Add ${sender} in Brevo > Senders, domains & dedicated IPs > Senders, and confirm it.`);
  } else if (!mine.active) {
    console.log(`✗ Sender ${sender} is registered but not active`);
    steps.push('Confirm the sender with the e-mail Brevo sent to that address.');
  } else {
    console.log(`✓ Sender ${sender} active`);
  }
  const domains = await get('/senders/domains');
  const domain = ((domains.body?.['domains'] ?? []) as { domain_name?: string; authenticated?: boolean }[]).find(
    (d) => d.domain_name === domainName,
  );
  if (!domain?.authenticated) {
    console.log(`✗ Domain ${domainName} ${domain ? 'not authenticated yet' : 'not added'}`);
    steps.push(
      `Authenticate ${domainName} in Brevo > Senders, domains & dedicated IPs > Domains: add the DKIM, SPF (Brevo code) and DMARC records it shows to the DNS of ${domainName}. Without it, sign-in e-mails may land in spam.`,
    );
  } else {
    console.log(`✓ Domain ${domainName} authenticated`);
  }
}
if (steps.length > 0) {
  console.log(`\nTo do:\n${steps.map((s, i) => `  ${i + 1}. ${s}`).join('\n')}`);
  process.exitCode = 1;
} else {
  console.log('\nE-mail configuration ready: sign in with `pnpm dev` to receive a real link.');
}
