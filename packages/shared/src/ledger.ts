// The Solins and their register (phase 6, lot 6.1; data model §2.4, decision D-24). A character's Solins
// live in its document, beside its bag, so that a sale and the item it took are saved together or not at
// all. Every change of a balance is an entry of the register, in double entry: its lines add up to zero, a
// character's account against a system account that stands for where the Solins come from (a source) or
// go (a sink). Entries carry an idempotency key, the request that made them: written once, whatever the
// retries. The system accounts' balances measure how many Solins were made and destroyed.

/** An account of the register: a character's, or a system one ("source.…" or "sink.…"). */
export type LedgerAccount = { readonly character: string } | { readonly system: string };

export interface LedgerLine {
  readonly account: LedgerAccount;
  readonly delta: number;
}

export interface LedgerEntry {
  /** Unique: the request that made it (an entry written twice is the same entry). */
  readonly key: string;
  /** What happened: "sale", "purchase", "letter", "extension"… */
  readonly kind: string;
  /** The character who acted, if any. */
  readonly actor?: string | undefined;
  readonly lines: readonly LedgerLine[];
  /** What it was about (items, prices), for the dashboard and support. */
  readonly details: Readonly<Record<string, unknown>>;
  readonly occurredAt: Date;
}

/** At most this many Solins in one balance or one line: far above any price, far below a safe integer. */
export const MAX_SOLINS = 1_000_000_000;

const SYSTEM = /^(source|sink)\.[a-z0-9-]{1,40}$/;
const accountKey = (a: LedgerAccount): string => ('character' in a ? `c:${a.character}` : `s:${a.system}`);

/** What is wrong with an entry (empty when it may be written). */
export function entryProblems(entry: LedgerEntry): string[] {
  const problems: string[] = [];
  if (!entry.key || entry.key.length > 128) problems.push('invalid key');
  if (!/^[a-z-]{1,40}$/.test(entry.kind)) problems.push('invalid kind');
  if (entry.lines.length < 2) problems.push('an entry has two lines at least');
  const seen = new Set<string>();
  let sum = 0;
  for (const line of entry.lines) {
    if (!(Number.isSafeInteger(line.delta) && line.delta !== 0 && Math.abs(line.delta) <= MAX_SOLINS))
      problems.push(`invalid amount ${line.delta}`);
    if ('system' in line.account && !SYSTEM.test(line.account.system))
      problems.push(`invalid system account ${line.account.system}`);
    const key = accountKey(line.account);
    if (seen.has(key)) problems.push(`account ${key} twice`);
    seen.add(key);
    sum += line.delta;
  }
  if (sum !== 0) problems.push(`lines add up to ${sum}, not 0`);
  return problems;
}

/** The key of a character's entry: the character and the request, so that no one else's request collides. */
export const ledgerKey = (character: string, request: string): string => `${character}:${request}`;

/** An entry between one character and one system account: `delta` to the character, its opposite to the system. */
export const characterEntry = (
  input: Omit<LedgerEntry, 'lines'> & { readonly character: string; readonly system: string; readonly delta: number },
): LedgerEntry => ({
  // A request's id is chosen by its client: unique for that character only. The key names the character too,
  // so that no one can make another's entry look already written.
  key: ledgerKey(input.character, input.key),
  kind: input.kind,
  actor: input.actor,
  details: input.details,
  occurredAt: input.occurredAt,
  lines: [
    { account: { character: input.character }, delta: input.delta },
    { account: { system: input.system }, delta: -input.delta },
  ],
});

/** A character's balance after a change, or undefined when it would go below zero or past the ceiling. */
export function balanceAfter(balance: number, delta: number): number | undefined {
  const after = balance + delta;
  return Number.isSafeInteger(after) && after >= 0 && after <= MAX_SOLINS ? after : undefined;
}
