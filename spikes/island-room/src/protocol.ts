// Wire protocol of the spike (JSON). Every client message is validated before use.
import type { ActionResult } from './room.ts';
import type { Inventory } from './store.ts';

export type ClientMessage =
  | { readonly t: 'join'; readonly island: string; readonly character: string }
  | { readonly t: 'move'; readonly x: number; readonly y: number }
  | { readonly t: 'harvest' | 'plant'; readonly id: string; readonly x: number; readonly y: number };

export type ServerMessage =
  | { readonly t: 'joined'; readonly inventory: Inventory }
  | ({ readonly t: 'result'; readonly id: string } & ActionResult)
  | { readonly t: 'positions'; readonly p: readonly (readonly [string, number, number])[] }
  | { readonly t: 'error'; readonly message: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Returns a validated message, or null for anything malformed (the connection is then closed). */
export function parseClientMessage(raw: string): ClientMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const m = value as Record<string, unknown>;
  switch (m['t']) {
    case 'join':
      return typeof m['island'] === 'string' &&
        UUID.test(m['island']) &&
        typeof m['character'] === 'string' &&
        UUID.test(m['character'])
        ? { t: 'join', island: m['island'], character: m['character'] }
        : null;
    case 'move':
      return isFiniteNumber(m['x']) && isFiniteNumber(m['y']) ? { t: 'move', x: m['x'], y: m['y'] } : null;
    case 'harvest':
    case 'plant':
      return typeof m['id'] === 'string' && REQUEST_ID.test(m['id']) && isFiniteNumber(m['x']) && isFiniteNumber(m['y'])
        ? { t: m['t'], id: m['id'], x: m['x'], y: m['y'] }
        : null;
    default:
      return null;
  }
}
