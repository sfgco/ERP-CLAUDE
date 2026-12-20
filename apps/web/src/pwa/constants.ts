/**
 * The installable web app (PWA) [CLAUDE.md golden rule 9; DECISIONS §46]. Shared by the build-time service worker
 * generator (serviceWorker.ts, used by vite.config.ts) and the run-time registration (register.ts).
 */

/** The service worker's fixed URL at the site root, so its scope is the whole app. Uploaded uncached (deploy-web.sh). */
export const SERVICE_WORKER_PATH = '/sw.js';

/** Every cache the service worker opens starts with this; the part after it is the build's version. */
export const SHELL_CACHE_PREFIX = 'eayni-shell-';
