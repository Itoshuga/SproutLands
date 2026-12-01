import type { SourcePack } from './types.ts';

/**
 * Source packs and their licence status. Must stay in sync with docs/legal/third-party-register.md:
 * changing a status here without updating the register (and vice versa) is a review blocker.
 */
export const SOURCE_PACKS = {
  'sprout-lands.asset-pack': {
    register: 'R-01',
    title: 'Sprout Lands — Asset Pack (Premium), Cup Nooble',
    licence: 'commercial',
  },
  'sprout-lands.ui-pack': {
    register: 'R-02',
    title: 'Sprout Lands — UI Pack (Premium), Cup Nooble',
    licence: 'commercial',
  },
  'sprout-lands.early-access': {
    register: 'R-03',
    title: 'Sprout Lands — Early Access content (no formal licence yet), Cup Nooble',
    licence: 'owner-approved', // decision D-16 (2026-12-01): written licence still requested (L3)
  },
  'sprout-lands.tests': {
    register: 'R-04',
    title: 'Sprout Lands — Tests folder (unknown provenance)',
    licence: 'excluded',
  },
} as const satisfies Readonly<Record<string, SourcePack>>;

export type PackId = keyof typeof SOURCE_PACKS;
