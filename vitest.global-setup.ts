// Removes the integration tests' throwaway database schemas after the whole run (see
// packages/persistence/test/helpers.ts for why they are not dropped file by file).
import { dropTestSchemas } from './packages/persistence/test/helpers.ts';

export default function setup(): () => Promise<void> {
  return async () => {
    const url = process.env['DATABASE_URL'];
    if (url) await dropTestSchemas(url);
  };
}
