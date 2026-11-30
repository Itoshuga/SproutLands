// `pnpm content:check`: validates the content, checks every sprite and animation reference against the
// asset manifest and every localized text against the glyphs of the declared fonts (no licensed pack
// needed: both come from committed metadata), and enforces the content version lock.
// `pnpm content:lock`: records the current version and hash after a deliberate version bump.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FONT_DECLARATIONS } from '@cozy/asset-pipeline/fonts';
import { declaredIds } from '@cozy/asset-pipeline/frame-ids';
import { type AuditedFont, checkFontCoverage } from '@cozy/asset-pipeline/glyphs';
import { ASSET_DECLARATIONS } from '@cozy/asset-pipeline/manifest';
import { LOCALES, RAW_CONTENT, type RawContent, spriteReferences, validateContent } from '../src/index.ts';

const LOCK_PATH = fileURLToPath(new URL('../content.lock.json', import.meta.url));
const AUDIT_PATH = fileURLToPath(new URL('../../../docs/assets/generated/asset-manifest.json', import.meta.url));
const DIRECTIONS = ['down', 'up', 'right', 'left'];
const problems: string[] = [];

const result = validateContent(RAW_CONTENT, LOCALES['fr'] ?? {});
problems.push(...result.issues);

if (result.content) {
  const ids = declaredIds(ASSET_DECLARATIONS);
  const refs = spriteReferences(RAW_CONTENT as RawContent);
  for (const [frame, owner] of refs.frames) {
    if (!ids.frames.has(frame)) problems.push(`${owner}: sprite ${frame} is not declared in the asset manifest`);
  }
  for (const [animation, owner] of refs.animations) {
    for (const direction of DIRECTIONS) {
      if (!ids.animations.has(`${animation}.${direction}`))
        problems.push(`${owner}: animation ${animation}.${direction} is not declared`);
    }
  }
}

// Every localized text must be drawable by the selected font; candidate fonts are only reported (D-05).
const audit = JSON.parse(readFileSync(AUDIT_PATH, 'utf8')) as { files: AuditedFont[] };
const glyphs = checkFontCoverage(
  FONT_DECLARATIONS,
  audit.files,
  Object.values(LOCALES).flatMap((texts) => Object.values(texts)),
);
problems.push(...glyphs.blocking);

// Canonical JSON: key order never changes the hash.
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
const hash = createHash('sha256')
  .update(canonical({ content: RAW_CONTENT, locales: LOCALES }))
  .digest('hex');
const version = result.content?.contentVersion ?? '?';
const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8')) as { contentVersion: string; sha256: string };

if (process.argv.includes('--lock')) {
  if (problems.length > 0) {
    console.error(`Content is invalid, not locked:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  if (hash !== lock.sha256 && version === lock.contentVersion) {
    console.error(`Content changed but contentVersion is still ${version}: bump it in data/version.json first.`);
    process.exit(1);
  }
  writeFileSync(LOCK_PATH, `${JSON.stringify({ contentVersion: version, sha256: hash }, null, 2)}\n`);
  console.log(`Content ${version} locked (${hash.slice(0, 12)}).`);
  process.exit(0);
}

if (hash !== lock.sha256) {
  problems.push(
    version === lock.contentVersion
      ? `content changed without a version bump: raise contentVersion (${version}) in data/version.json, then run pnpm content:lock`
      : `content ${version} is not locked: run pnpm content:lock`,
  );
}
if (glyphs.report.length > 0) {
  console.log('Glyph coverage of candidate fonts (decision D-05):');
  for (const line of glyphs.report) console.log(`  - ${line}`);
}
if (problems.length > 0) {
  console.error(`Content check failed:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(`Content ${version} valid and locked (${hash.slice(0, 12)}).`);
}
