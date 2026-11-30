// Network budget: downstream bytes per player on full islands (8 active bots each). Until the game server
// exists (phase 2), it runs the lot 1.3 load test on the retained transport (Colyseus, ADR 0009).
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { type Probe } from '../probe.ts';

const ISLANDS = 4;
const SECONDS = 20;

interface LoadResult {
  bots: number;
  downstreamKBPerBotPerSecond: number;
  actionRttMs: { p95: number };
  serverCpuPercent: { avg: number };
  serverMemoryMb: { loadedRss: number };
  conservation: { ok: boolean };
}

export const networkProbe: Probe = {
  name: 'network',
  budgets: ['net.downstream.perPlayer'],
  requires: 'PostgreSQL (`docker compose up -d --wait`, DATABASE_URL)',
  async run(repoRoot) {
    const cwd = `${repoRoot}spikes/island-room`;
    const args = [
      '--env-file-if-exists=../../.env',
      'scripts/load.ts',
      '--colyseus',
      '--islands',
      String(ISLANDS),
      '--seconds',
      String(SECONDS),
    ];
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.on('error', reject);
      child.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error(`load test exited with ${code}: ${stderr.trim()}`)),
      );
    });
    const result = JSON.parse(
      readFileSync(`${repoRoot}build/spikes/island-room/load-colyseus-${ISLANDS}.json`, 'utf8'),
    ) as LoadResult;
    if (!result.conservation.ok) throw new Error('load test: harvest conservation check failed');
    return {
      measurements: {
        'net.downstream.perPlayer': {
          value: result.downstreamKBPerBotPerSecond,
          source: `essai de salle d'île, Colyseus, ${ISLANDS} îles × 8 bots actifs, ${SECONDS} s`,
        },
      },
      details: {
        bots: result.bots,
        actionRttP95Ms: result.actionRttMs.p95,
        serverCpuPercentAvg: result.serverCpuPercent.avg,
        serverRssMb: result.serverMemoryMb.loadedRss,
      },
    };
  },
};
