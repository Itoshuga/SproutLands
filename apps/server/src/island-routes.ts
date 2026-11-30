// Island API (lot 2.3): who am I (GET /api/me) and the creation of the account's unique island
// (POST /api/island). Names are normalized and validated with the shared rules; the island document is
// built from the starting template and validated before it is written.
import { randomUUID } from 'node:crypto';
import type { AuthService } from '@cozy/auth';
import type { Content } from '@cozy/content';
import { AccountUnavailableError, createIsland, type Db, findPlayer } from '@cozy/persistence';
import {
  createIslandDocument,
  type NameKind,
  nameProblem,
  normalizeName,
  type PlacementRule,
  validateIslandDocument,
} from '@cozy/shared';
import { jsonResponse } from './http.ts';

export const ISLAND_SCHEMA_VERSION = 1;
export const ME_PATH = '/api/me';
export const ISLAND_PATH = '/api/island';

export interface IslandRoutesDependencies {
  readonly db: Db;
  readonly auth: AuthService;
  readonly content: Content;
  readonly log: (message: string) => void;
}

/** Returns a response for the island routes, or null for any other path. */
export function createIslandRoutes(deps: IslandRoutesDependencies): (request: Request) => Promise<Response | null> {
  const { db, auth, content } = deps;
  const catalog = (def: string): PlacementRule | undefined => {
    const resource = content.resources.get(def);
    if (resource) return { footprint: resource.footprint, blocking: resource.blocking, on: resource.on };
    return content.decor.has(def) ? { footprint: { width: 1, height: 1 }, blocking: false, on: 'water' } : undefined;
  };

  async function me(request: Request): Promise<Response> {
    if (request.method !== 'GET') return jsonResponse(405, { error: 'method_not_allowed' });
    // Asking "who am I" while signed out is a normal question, not an error.
    const account = await auth.session(request);
    if (!account) return jsonResponse(200, { signedIn: false });
    return jsonResponse(200, { signedIn: true, email: account.email, player: await findPlayer(db, account.accountId) });
  }

  async function create(request: Request): Promise<Response> {
    if (request.method !== 'POST') return jsonResponse(405, { error: 'method_not_allowed' });
    if (!auth.isTrustedOrigin(request)) return jsonResponse(403, { error: 'forbidden_origin' });
    const account = await auth.session(request);
    if (!account) return jsonResponse(401, { error: 'unauthenticated' });

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const fields = { characterName: 'character', islandName: 'island' } as const satisfies Record<string, NameKind>;
    const names: Record<string, string> = {};
    const problems: Record<string, string> = {};
    for (const [field, kind] of Object.entries(fields)) {
      const raw = body?.[field];
      const problem = typeof raw === 'string' ? nameProblem(kind, raw) : 'too-short';
      if (problem) problems[field] = problem;
      else names[field] = normalizeName(raw as string);
    }
    if (Object.keys(problems).length > 0) return jsonResponse(400, { error: 'invalid_names', fields: problems });

    const template = content.modules.get('module.start');
    if (!template) throw new Error('content lacks module.start');
    const document = createIslandDocument(template, content.contentVersion, () => randomUUID());
    const invalid = validateIslandDocument(document, catalog);
    if (invalid.length > 0) throw new Error(`starting island is invalid: ${invalid.join('; ')}`); // content bug

    try {
      const result = await createIsland(db, {
        accountId: account.accountId,
        characterName: names['characterName'] ?? '',
        islandName: names['islandName'] ?? '',
        document,
        versions: { schemaVersion: ISLAND_SCHEMA_VERSION, contentVersion: content.contentVersion },
      });
      const { created, ...player } = result;
      return jsonResponse(created ? 201 : 200, { created, player });
    } catch (error) {
      if (error instanceof AccountUnavailableError) return jsonResponse(403, { error: 'account_unavailable' });
      throw error;
    }
  }

  return async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === ME_PATH) return me(request);
    if (pathname === ISLAND_PATH) return create(request);
    return null;
  };
}
