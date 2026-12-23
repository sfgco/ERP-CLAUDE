/**
 * Prints every route of the staff API as one JSON array for the QA sweep (`pnpm check:qa`, scripts/qa-sweep.mjs):
 * method, path, whether it needs a session and the permission its `authorize()` checks. It reads the routes from the
 * Express app the same way the API document does (`collectRoutes`, apps/api/src/core/openapi/service.ts), so the list
 * can never drift from the code. It builds the app without connecting to a database or listening on a port.
 *
 *   pnpm --filter @eayni/api exec tsx ../../scripts/qa-sweep/api-routes.ts > routes.json
 */
import { createApp } from '../../apps/api/src/app';
import { collectRoutes } from '../../apps/api/src/core/openapi/service';

const routes = collectRoutes(createApp())
  .filter((r) => r.path.startsWith('/api/v1/'))
  .map((r) => ({
    method: r.method.toUpperCase(),
    path: r.path,
    authRequired: r.authRequired,
    resource: r.permission?.resource ?? null,
    action: r.permission?.action ?? null,
  }));
// Exit only once the whole array is flushed: on a pipe, `process.exit()` right after `write()` drops what is still
// buffered (past 64 KiB the sweep read a cut-off array — «Unexpected end of JSON input»). The exit itself stays,
// because the app keeps timers open.
process.stdout.write(JSON.stringify(routes, null, 1) + '\n', (err) => process.exit(err ? 1 : 0));
