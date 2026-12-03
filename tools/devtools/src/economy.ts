// The economy dashboard (lot 6.6): the register's flows by day, from /api/economy (vite.config.ts), in plain
// tables. Every figure is the register's own; the dashboard computes nothing but its layout.
import type { EconomyDay, EconomyPrice } from '@cozy/persistence';

interface Report {
  readonly days: EconomyDay[];
  readonly prices: EconomyPrice[];
  readonly supply: number;
}

const status = document.querySelector<HTMLElement>('#status');
const number = new Intl.NumberFormat('fr-FR');

function table(caption: string, head: readonly string[], rows: readonly (readonly (string | number)[])[]): HTMLElement {
  const section = document.createElement('div');
  const title = document.createElement('h2');
  title.textContent = caption;
  const t = document.createElement('table');
  const thead = t.createTHead().insertRow();
  for (const h of head) {
    const th = document.createElement('th');
    th.textContent = h;
    th.scope = 'col';
    thead.append(th);
  }
  const body = t.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const cell of row) {
      const td = tr.insertCell();
      td.textContent = typeof cell === 'number' ? number.format(cell) : cell;
      if (typeof cell === 'number') td.className = 'num';
    }
  }
  if (rows.length === 0) {
    const td = body.insertRow().insertCell();
    td.colSpan = head.length;
    td.textContent = 'Aucune écriture.';
    td.className = 'muted';
  }
  section.append(title, t);
  return section;
}

async function load(): Promise<void> {
  const response = await fetch('/api/economy');
  const data = (await response.json()) as Report | { error: string };
  if ('error' in data) {
    if (status) status.textContent = `Indisponible : ${data.error}`;
    return;
  }
  if (status) status.textContent = `${data.days.length} jour(s) avec des écritures.`;
  const accounts = [...new Set(data.days.flatMap((d) => Object.keys(d.accounts)))].sort();
  const created = data.days.reduce((n, d) => n + d.created, 0);
  const removed = data.days.reduce((n, d) => n + d.removed, 0);
  document.querySelector('#summary')?.replaceChildren(
    table(
      'Résumé',
      ['Masse monétaire', 'Créés (période)', 'Retirés (période)', 'Comptes système'],
      [[data.supply, created, removed, accounts.length]],
    ),
    table(
      'Par compte système (période)',
      ['Compte', 'Solins (+ créés, − retirés)'],
      accounts.map((a) => [a, data.days.reduce((n, d) => n + (d.accounts[a] ?? 0), 0)]),
    ),
  );
  document.querySelector('#days')?.replaceChildren(
    table(
      'Par jour',
      ['Jour', 'Créés', 'Retirés', 'Masse en fin de jour', ...accounts],
      [...data.days]
        .reverse()
        .map((d) => [d.day, d.created, d.removed, d.supply, ...accounts.map((a) => d.accounts[a] ?? 0)]),
    ),
  );
  const kind = (k: string): string => (k === 'sale' ? 'vente' : k === 'purchase' ? 'achat' : k);
  document.querySelector('#prices')?.replaceChildren(
    table(
      'Prix moyens',
      ['Jour', 'Sens', 'Objet', 'Quantité', 'Prix moyen'],
      [...data.prices].reverse().map((p) => [p.day, kind(p.kind), p.item, p.qty, p.price]),
    ),
  );
}

void load().catch((error: unknown) => {
  if (status) status.textContent = `Erreur : ${error instanceof Error ? error.message : String(error)}`;
});
