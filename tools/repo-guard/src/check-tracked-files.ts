// Repository guard, first step of `pnpm check`:
// 1. fails when Git tracks (or is about to commit) a file that could redistribute licensed assets (ADR 0002);
// 2. fails when a player-facing application depends on development-only tools (CLAUDE.md §19).
// It reads the index and the working tree's tracked files, so it also works as a pre-commit check.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { findForbiddenDependencies } from './dependency-policy.ts';
import { findViolations } from './tracked-files-policy.ts';

const output = execFileSync('git', ['ls-files', '--cached', '-z'], { encoding: 'utf8' });
const tracked = output.split('\0').filter((path) => path.length > 0);
let failed = false;

const violations = findViolations(tracked);
if (violations.length > 0) {
  console.error(`Repository guard: ${violations.length} forbidden tracked file(s) (see ADR 0002):`);
  for (const v of violations) console.error(`  - ${v.path}: ${v.reason}`);
  failed = true;
}

const manifests = tracked
  .filter((path) => path.endsWith('package.json') && existsSync(path))
  .map((path) => ({ path, json: JSON.parse(readFileSync(path, 'utf8')) as unknown }));
const forbidden = findForbiddenDependencies(manifests);
if (forbidden.length > 0) {
  console.error('Repository guard: forbidden dependencies (dev tools in apps, server code in the client):');
  for (const f of forbidden) console.error(`  - ${f.path} depends on ${f.dependency}`);
  failed = true;
}

if (failed) process.exitCode = 1;
else
  console.log(
    `Repository guard: ${tracked.length} tracked files checked, no licensed asset; ${manifests.length} manifests checked, no dev tool in apps, no server code in the client.`,
  );
