import { SERVICE_WORKER_PATH } from './constants';

interface RegisterOptions {
  /** A production build only: never in development (Vite serves unbundled modules) or in tests. */
  prod?: boolean;
  /** The browser's service worker container; absent when unsupported or the page is not a secure context. */
  container?: Pick<ServiceWorkerContainer, 'register'>;
  /** Runs the registration once the page has loaded, so it never competes with the app's first requests. */
  whenLoaded?: (run: () => void) => void;
}

function browserContainer(): Pick<ServiceWorkerContainer, 'register'> | undefined {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker
    ? navigator.serviceWorker
    : undefined;
}

function afterLoad(run: () => void): void {
  if (document.readyState === 'complete') run();
  else window.addEventListener('load', run, { once: true });
}

/**
 * Registers the service worker that makes the web app installable and caches its shell [CLAUDE.md golden rule 9;
 * DECISIONS §46]. `updateViaCache: 'none'` makes every update check ask the server for /sw.js, so a new deploy
 * reaches the phone on its next visit. Returns whether a registration was scheduled.
 */
export function registerServiceWorker({
  prod = import.meta.env.PROD,
  container = browserContainer(),
  whenLoaded = afterLoad,
}: RegisterOptions = {}): boolean {
  if (!prod || !container) return false;
  whenLoaded(() => {
    container
      .register(SERVICE_WORKER_PATH, { scope: '/', updateViaCache: 'none' })
      .catch((error: unknown) => {
        // the app works without it: it only loses the install and the cached shell
        console.warn('service worker registration failed', error);
      });
  });
  return true;
}
