// Fails when Git tracks (or is about to commit) a file that could redistribute licensed assets.
// Checks both the index and the working tree's tracked files, so it also works as a pre-commit check.
import { execFileSync } from 'node:child_process';
import { findViolations } from './tracked-files-policy.ts';

const output = execFileSync('git', ['ls-files', '--cached', '-z'], { encoding: 'utf8' });
const tracked = output.split('\0').filter((path) => path.length > 0);
const violations = findViolations(tracked);

if (violations.length > 0) {
  console.error(`Repository guard: ${violations.length} forbidden tracked file(s) (see ADR 0002):`);
  for (const v of violations) console.error(`  - ${v.path}: ${v.reason}`);
  process.exitCode = 1;
} else {
  console.log(`Repository guard: ${tracked.length} tracked files checked, no licensed asset found.`);
}
