// The rules of the register of the Solins (lot 6.1): balanced entries only, and no balance below zero.
import { describe, expect, it } from 'vitest';
import { balanceAfter, characterEntry, entryProblems, MAX_SOLINS } from '../src/index.ts';

const at = new Date(0);
const sale = characterEntry({
  key: 'request-1',
  kind: 'sale',
  character: 'c1',
  system: 'source.merchant',
  delta: 25,
  details: {},
  occurredAt: at,
});

describe('the register', () => {
  it('makes a balanced entry between a character and a system account', () => {
    expect(sale.lines).toEqual([
      { account: { character: 'c1' }, delta: 25 },
      { account: { system: 'source.merchant' }, delta: -25 },
    ]);
    expect(entryProblems(sale)).toEqual([]);
  });

  it("keys an entry by its character and request: another's request id never collides with it", () => {
    expect(sale.key).toBe('c1:request-1');
    expect(
      characterEntry({
        key: 'request-1',
        kind: 'sale',
        character: 'c2',
        system: 'source.merchant',
        delta: 1,
        details: {},
        occurredAt: at,
      }).key,
    ).toBe('c2:request-1');
  });

  it('refuses an entry that does not add up, has a zero, a bad account or one account twice', () => {
    expect(
      entryProblems({ ...sale, lines: [sale.lines[0]!, { account: { system: 'source.merchant' }, delta: -20 }] }),
    ).toEqual(['lines add up to 5, not 0']);
    expect(entryProblems({ ...sale, lines: [sale.lines[0]!] })).toContain('an entry has two lines at least');
    expect(entryProblems({ ...sale, lines: [{ account: { system: 'bank' }, delta: 0 }, sale.lines[1]!] })).toEqual(
      expect.arrayContaining(['invalid amount 0', 'invalid system account bank']),
    );
    expect(entryProblems({ ...sale, lines: [sale.lines[0]!, sale.lines[0]!] })).toContain('account c:c1 twice');
  });

  it('never lets a balance go below zero or past its ceiling', () => {
    expect(balanceAfter(10, -10)).toBe(0);
    expect(balanceAfter(10, -11)).toBeUndefined();
    expect(balanceAfter(MAX_SOLINS, 1)).toBeUndefined();
  });
});
