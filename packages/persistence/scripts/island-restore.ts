// `pnpm island:restore`: support puts a damaged island back to one of its restore points (lot 4.8; procedure in
// docs/operations/backup-and-restore.md §2). Nothing changes without --confirm: first it shows what the restore
// would do: the island now and at the point, the extensions it would undo (with who paid what, for a
// compensation decision) and those it would bring back. Bags are never restored.
//   pnpm island:restore <island-id>                                              its restore points, newest first
//   pnpm island:restore <island-id> <point-id> --operator <name> --reason "<why>"           what it would do
//   pnpm island:restore <island-id> <point-id> --operator <name> --reason "<why>" --confirm  does it
// The island must be unloaded (nobody on it): the restore is refused while a game server holds its lease.
import { parseArgs } from 'node:util';
import { createDatabase, listSnapshots, restoreIsland, restorePreview } from '../src/index.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USAGE = 'Usage: pnpm island:restore <island-id> [<point-id> --operator <name> --reason "<why>" [--confirm]]';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    operator: { type: 'string' },
    reason: { type: 'string' },
    confirm: { type: 'boolean', default: false },
  },
});
const [islandId, pointId] = positionals;
const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is required (see .env.example)');
if (!islandId || !UUID.test(islandId) || positionals.length > 2) {
  console.error(USAGE);
  process.exit(2);
}

const db = createDatabase(url);
const day = (date: Date): string => date.toISOString().replace('T', ' ').slice(0, 19);
try {
  if (!pointId) {
    const points = await listSnapshots(db, islandId);
    if (points.length === 0) console.log(`Island ${islandId} has no restore point.`);
    for (const p of points)
      console.log(`${p.id}\t${day(new Date(p.created_at))}\tversion ${p.state_version}\t${p.reason}`);
  } else {
    const preview = await restorePreview(db, islandId, pointId);
    const { current, point } = preview;
    console.log(`Island ${islandId}`);
    console.log(
      `  now:      version ${current.stateVersion}, modules ${current.modules.join(' ')}, ${current.objects} objects`,
    );
    console.log(
      `  point ${point.id} (${point.reason}, ${day(point.createdAt)}): version ${point.stateVersion}, ` +
        `modules ${point.modules.join(' ')}, ${point.objects} objects`,
    );
    for (const m of preview.dropped)
      console.log(
        `  undoes extension ${m.mx},${m.my} (${m.templateId}), paid by ${m.unlockedBy ?? 'nobody known'}: ` +
          `${m.cost.map((s) => `${s.item} × ${s.qty}`).join(', ') || 'nothing'}`,
      );
    for (const key of preview.regained) console.log(`  brings back extension ${key}, with no payer recorded`);
    console.log('  bags are not restored: a compensation is a separate, traced operation');
    const operator = values.operator?.trim();
    const reason = values.reason?.trim();
    if (!operator || !reason) {
      console.error('Name yourself (--operator) and say why (--reason) to restore.');
      process.exit(2);
    }
    if (!values.confirm) {
      console.log('Nothing changed. Run again with --confirm to restore.');
    } else {
      const done = await restoreIsland(db, {
        islandId,
        snapshotId: point.id,
        operator: `operator:${operator}`,
        reason,
        holderId: `support:${operator}`,
        leaseTtlMs: 30_000,
      });
      console.log(
        `Restored: version ${done.fromVersion} → ${done.toVersion}. ` +
          `The state before it is restore point ${done.beforeRestoreSnapshotId}, should it need undoing.`,
      );
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await db.destroy();
}
