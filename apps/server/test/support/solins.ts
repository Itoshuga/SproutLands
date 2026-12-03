// Solins given to a character for a test (phase 6): written in the character's document and, in the same
// transaction, as an entry of the register from a test account, so that the audit stays balanced.
import { randomUUID } from 'node:crypto';
import { type Db, writeLedger } from '@cozy/persistence';
import { characterEntry } from '@cozy/shared';

export async function grantSolins(db: Db, characterId: string, islandId: string, amount: number): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const row = await trx
      .selectFrom('character_state')
      .select('inventory')
      .where('character_id', '=', characterId)
      .executeTakeFirstOrThrow();
    const doc = row.inventory as { solins?: number };
    await trx
      .updateTable('character_state')
      .set({ inventory: JSON.stringify({ ...doc, solins: (doc.solins ?? 0) + amount }) })
      .where('character_id', '=', characterId)
      .execute();
    const entry = characterEntry({
      key: `grant-${randomUUID()}`,
      kind: 'test-grant',
      character: characterId,
      system: 'source.test-grant',
      delta: amount,
      details: {},
      occurredAt: new Date(),
    });
    await writeLedger(trx, [entry], { islandId, contentVersion: 'test' });
  });
}
