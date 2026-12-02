// Performance budgets of the target architecture (§15), as data: probes measure them, `evaluateBudgets`
// compares, and a budget that nothing measured is reported as such, never as passed.

export interface Budget {
  readonly id: string;
  readonly label: string;
  /** The measured value must be less than or equal to this limit. */
  readonly limit: number;
  readonly unit: 'ms' | 'MB' | 'KB/s' | 'rooms' | 'px' | 'count';
  /** Conditions under which the automatic measurement is meaningful. */
  readonly conditions: string;
}

export const BUDGETS = [
  {
    id: 'client.frame.p50',
    label: 'Temps de frame médian',
    // 60 Hz is 1000 / 60 = 16.67 ms, and browsers coarsen timestamps to 0.1 ms: a perfect 60 Hz display
    // measures 16.6 or 16.7 ms per frame, so the limit must include that precision.
    limit: 16.8,
    unit: 'ms',
    conditions: 'Chromium 1920×1080, CPU ralenti ×4 ; validation finale sur PC bureautique (D-11)',
  },
  {
    id: 'client.frame.p99',
    label: 'Temps de frame, 99e centile',
    limit: 20,
    unit: 'ms',
    conditions: 'Chromium 1920×1080, CPU ralenti ×4',
  },
  {
    id: 'client.work.p99',
    label: 'Logique et rendu par frame, 99e centile',
    limit: 8,
    unit: 'ms',
    conditions: 'Poste de développement, CPU ralenti ×4',
  },
  {
    id: 'client.frame.p50.1440p',
    label: 'Temps de frame médian en 1440p',
    limit: 16.8,
    unit: 'ms',
    conditions: 'Chromium 2560×1440, GPU matériel, CPU ralenti ×4 (D-15 : 60 images par seconde en 1080p et 1440p)',
  },
  {
    id: 'client.frame.p99.1440p',
    label: 'Temps de frame en 1440p, 99e centile',
    limit: 20,
    unit: 'ms',
    conditions: 'Chromium 2560×1440, GPU matériel, CPU ralenti ×4',
  },
  {
    id: 'client.frame.p99.softwareGpu.720p',
    label: 'Temps de frame en rendu logiciel 720p, 99e centile',
    limit: 20,
    unit: 'ms',
    conditions:
      'Chromium 1280×720, rendu WebGL logiciel (SwiftShader), substitut pessimiste d’un GPU intégré (D-11, D-15)',
  },
  {
    id: 'client.frame.p99.softwareGpu.1080p',
    label: 'Temps de frame en rendu logiciel 1080p, 99e centile',
    // A floor of 30 frames per second (33.3 ms, measured 33.4 with the browsers' 0.1 ms timestamps): in
    // 1080p, SwiftShader pays about 10 ms for the one full-screen pass that enlarges the world (D-15).
    limit: 34,
    unit: 'ms',
    conditions: 'Chromium 1920×1080, rendu WebGL logiciel (SwiftShader) : plancher de 30 images par seconde (D-15)',
  },
  {
    id: 'client.edges',
    label: 'Pixels du monde non dessinés ou apparus en retard pendant un déplacement',
    limit: 0,
    unit: 'px',
    conditions: 'Île maximale, 1920×1080, mouvements réduits, marche dans les quatre directions à travers les modules',
  },
  {
    id: 'client.camera',
    label: 'Saccades de caméra pendant un déplacement (recul en moins de 10 images, saut de plus de 3 pixels)',
    limit: 0,
    unit: 'count',
    conditions:
      'Mêmes images que client.edges : la caméra suit le joueur au pixel près, et avance de 0 à 2 pixels par image à 60 Hz (lot 3.9)',
  },
  {
    id: 'client.terrainCache',
    label: 'Textures de terrain faites ou refaites pendant un déplacement',
    limit: 0,
    unit: 'count',
    conditions: 'Mêmes images que client.edges : terrain, terre labourée et chemins restent en cache (lot 3.9)',
  },
  {
    id: 'client.extension.frame.max',
    label: 'Image la plus longue pendant l’apparition d’une extension',
    limit: 20,
    unit: 'ms',
    conditions:
      'Île maximale H-09 qui reçoit son 49e module par l’interface du jeu, enclavé à côté du module de départ (huit voisins à raccorder), GPU réel, CPU ×4, 1920×1080 : de la confirmation à la fin de l’apparition, aucune image au-delà du budget de frame (lot 4.3)',
  },
  {
    id: 'client.extension.edges',
    label: 'Pixels du monde non dessinés ou apparus en retard sur une île qui vient de s’agrandir',
    limit: 0,
    unit: 'px',
    conditions:
      'Dans la même page, juste après l’extension : mouvements réduits, marche à travers le nouveau module et ses voisins redessinés, chaque image comparée à la précédente comme pour client.edges (lot 4.3)',
  },
  {
    id: 'client.memory',
    label: 'Mémoire client (tas JS et textures)',
    limit: 300,
    unit: 'MB',
    conditions: 'Après la mesure des frames ; textures estimées à 4 octets par pixel d’atlas',
  },
  {
    id: 'client.initialLoad',
    label: 'Téléchargement avant l’écran titre interactif',
    limit: 10,
    unit: 'MB',
    conditions: 'Octets compressés transférés',
  },
  {
    id: 'net.downstream.perPlayer',
    label: 'Débit descendant par joueur, île pleine',
    limit: 5,
    unit: 'KB/s',
    conditions: '8 joueurs actifs par île',
  },
  {
    id: 'server.wake.p95',
    label: 'Réveil d’une île déchargée, 95e centile',
    limit: 1500,
    unit: 'ms',
    conditions: 'Île de taille maximale prévue, 8 personnages',
  },
  {
    id: 'server.checkpoint.p95',
    label: 'Sauvegarde atomique d’une île, 95e centile',
    limit: 50,
    unit: 'ms',
    conditions: 'Île de taille maximale prévue, 8 inventaires',
  },
  {
    id: 'server.emptyIsland',
    label: 'Salles encore chargées après le départ du dernier joueur',
    limit: 0,
    unit: 'rooms',
    conditions: 'Délai de grâce écoulé',
  },
] as const satisfies readonly Budget[];

export type BudgetId = (typeof BUDGETS)[number]['id'];

export interface Measurement {
  readonly value: number;
  /** Which probe measured it, on what (e.g. "PixiJS rendering spike"). */
  readonly source: string;
  readonly note?: string;
}

export type BudgetStatus = 'pass' | 'fail' | 'not-measured';

export interface BudgetResult {
  readonly budget: Budget;
  readonly status: BudgetStatus;
  readonly measurement?: Measurement;
  /** Why it was not measured. */
  readonly reason?: string;
}

export function evaluateBudgets(
  measurements: Partial<Record<BudgetId, Measurement>>,
  notMeasured: Partial<Record<BudgetId, string>> = {},
): BudgetResult[] {
  return BUDGETS.map((budget): BudgetResult => {
    const measurement = measurements[budget.id];
    if (!measurement || !Number.isFinite(measurement.value)) {
      return { budget, status: 'not-measured', reason: notMeasured[budget.id] ?? 'aucune sonde' };
    }
    return { budget, status: measurement.value <= budget.limit ? 'pass' : 'fail', measurement };
  });
}

const STATUS_LABEL: Record<BudgetStatus, string> = {
  pass: 'respecté',
  fail: '**DÉPASSÉ**',
  'not-measured': 'non mesuré',
};
const round = (n: number): number => Math.round(n * 100) / 100;

/** Markdown table of the results, one row per budget. */
export function formatBudgetReport(results: readonly BudgetResult[]): string {
  const rows = results.map((r) => {
    const value = r.measurement ? `${round(r.measurement.value)} ${r.budget.unit}` : '—';
    const detail = r.measurement
      ? [r.measurement.source, r.measurement.note].filter(Boolean).join(' ; ')
      : (r.reason ?? '');
    return `| ${r.budget.label} | ≤ ${r.budget.limit} ${r.budget.unit} | ${value} | ${STATUS_LABEL[r.status]} | ${detail} |`;
  });
  return ['| Budget | Limite | Mesure | État | Source |', '|---|---|---|---|---|', ...rows].join('\n');
}
