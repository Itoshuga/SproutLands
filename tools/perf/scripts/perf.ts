// `pnpm perf [--only client,server,network]`: measures the performance budgets of the architecture (§15)
// and writes build/perf/report.{json,md} and build/perf/metrics.prom. Exits with 1 when a budget is
// exceeded or a probe fails. A budget that nothing measured is reported as such, never as passed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { type BudgetId, evaluateBudgets, formatBudgetReport, type Measurement } from '@cozy/telemetry';
import type { Probe } from '../src/probe.ts';
import { clientProbe } from '../src/probes/client.ts';
import { networkProbe } from '../src/probes/network.ts';
import { serverProbe } from '../src/probes/server.ts';

const PROBES: readonly Probe[] = [clientProbe, serverProbe, networkProbe];
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const onlyIndex = process.argv.indexOf('--only');
const only = onlyIndex >= 0 ? (process.argv[onlyIndex + 1] ?? '').split(',') : PROBES.map((p) => p.name);
const unknown = only.filter((name) => !PROBES.some((p) => p.name === name));
if (unknown.length > 0) throw new Error(`Unknown probe(s): ${unknown.join(', ')} (client, server, network)`);

const measurements: Partial<Record<BudgetId, Measurement>> = {};
const notMeasured: Partial<Record<BudgetId, string>> = {};
const details: Record<string, unknown> = {};
const failures: string[] = [];

for (const probe of PROBES) {
  if (!only.includes(probe.name)) {
    for (const id of probe.budgets) notMeasured[id] = `sonde « ${probe.name} » non exécutée (--only)`;
    continue;
  }
  console.log(`Probe ${probe.name}…`);
  const started = performance.now();
  try {
    const result = await probe.run(repoRoot);
    Object.assign(measurements, result.measurements);
    Object.assign(notMeasured, result.notMeasured);
    details[probe.name] = { durationS: Math.round((performance.now() - started) / 1000), ...result.details };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push(`${probe.name}: ${message} (nécessite ${probe.requires})`);
    for (const id of probe.budgets) notMeasured[id] = `échec de la sonde « ${probe.name} » : ${message}`;
  }
}

const results = evaluateBudgets(measurements, notMeasured);
const git = (args: string[]): string => {
  try {
    return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};
const environment = {
  date: new Date().toISOString(),
  commit: `${git(['rev-parse', '--short', 'HEAD'])}${git(['status', '--porcelain']) ? ' (modifié)' : ''}`,
  cpu: `${cpus()[0]?.model.trim() ?? '?'} × ${cpus().length}`,
  memoryGb: Math.round(totalmem() / 1024 ** 3),
  node: process.version,
  probes: only,
};
const table = formatBudgetReport(results);
const { prometheus, ...serverDetails } = (details['server'] ?? {}) as { prometheus?: string };
if (details['server']) details['server'] = serverDetails;

const outDir = `${repoRoot}build/perf`;
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/report.json`, `${JSON.stringify({ environment, results, details, failures }, null, 2)}\n`);
writeFileSync(
  `${outDir}/report.md`,
  [
    '# Budgets de performance — mesure automatique',
    '',
    `${environment.date} · commit ${environment.commit} · ${environment.cpu} · ${environment.memoryGb} Go · Node ${environment.node}`,
    '',
    table,
    '',
    ...(failures.length > 0 ? ['## Sondes en échec', '', ...failures.map((f) => `- ${f}`), ''] : []),
    '## Détails',
    '',
    '```json',
    JSON.stringify(details, null, 2),
    '```',
    '',
  ].join('\n'),
);
if (prometheus) writeFileSync(`${outDir}/metrics.prom`, prometheus);

console.log(`\n${table}\n`);
for (const failure of failures) console.error(`Probe failed: ${failure}`);
console.log(`Report: build/perf/report.md`);
process.exitCode = failures.length > 0 || results.some((r) => r.status === 'fail') ? 1 : 0;
