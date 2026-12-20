import { afterAll, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { SERVICE_WORKER_PATH, SHELL_CACHE_PREFIX } from './constants';
import { INDEX_PATH, isApiPath, serviceWorkerSource, shellFiles, writeServiceWorker } from './serviceWorker';

const ORIGIN = 'https://erp.example.test';
const SHELL = [
  '/assets/index-abc.js',
  '/assets/index-def.css',
  '/icons/eayni-app-192.png',
  '/index.html',
  '/manifest.webmanifest',
];

interface FakeRequest {
  url: string;
  method: string;
  mode: string;
}
type Listener = (event: Record<string, unknown>) => void;

/**
 * Runs the generated worker in a sandbox with fake caches and network; returns its listeners and the fakes.
 * `preload: false` is a browser without navigation preload; `routing` is the browser's static routing
 * (`InstallEvent.addRoutes`): supported, absent, or refusing the routes.
 */
function loadWorker({
  files = SHELL,
  version = 'v2',
  preload = true,
  routing = 'supported' as 'supported' | 'absent' | 'rejects',
} = {}) {
  const listeners: Record<string, Listener> = {};
  const store = new Map<string, Map<string, unknown>>();
  const precached: { url: string; cache?: string }[] = [];
  const network = vi.fn(async (_request: FakeRequest): Promise<Response> => new Response('from the network'));
  const bucket = (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name)!;
  };
  const caches = {
    open: async (name: string) => {
      const entries = bucket(name);
      return {
        addAll: async (requests: { url: string; cache?: string }[]) => {
          for (const r of requests) {
            precached.push(r);
            const path = new URL(r.url).pathname;
            entries.set(path, new Response(`cached ${path}`));
          }
        },
        match: async (key: string) => {
          const hit = entries.get(key);
          return hit instanceof Response ? hit.clone() : hit;
        },
      };
    },
    keys: async () => [...store.keys()],
    delete: async (name: string) => store.delete(name),
  };
  class Request {
    url: string;
    cache?: string;
    constructor(input: string, init?: { cache?: string }) {
      this.url = new URL(input, `${ORIGIN}/`).href;
      this.cache = init?.cache;
    }
  }
  const self = {
    location: new URL(`${ORIGIN}${SERVICE_WORKER_PATH}`),
    addEventListener: (type: string, listener: Listener) => {
      listeners[type] = listener;
    },
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
    registration: preload
      ? { navigationPreload: { enable: vi.fn(async () => undefined), disable: vi.fn(async () => undefined) } }
      : {},
  };
  const routes: unknown[] = [];
  const addRoutes = vi.fn(async (rules: unknown[]) => {
    if (routing === 'rejects') throw new TypeError('unsupported condition');
    routes.push(...rules);
  });
  class URLPattern {
    constructor(readonly init: Record<string, string>) {}
  }
  runInNewContext(serviceWorkerSource({ version, files }), {
    self,
    caches,
    fetch: network,
    Request,
    Response,
    URL,
    ...(routing === 'absent' ? {} : { URLPattern }),
  });
  const lifecycle = async (type: 'install' | 'activate') => {
    let pending: unknown;
    listeners[type]({
      waitUntil: (p: unknown) => (pending = p),
      ...(type === 'install' && routing !== 'absent' ? { addRoutes } : {}),
    });
    await pending;
  };
  const navigationPreload = (self.registration as { navigationPreload?: Record<string, () => void> })
    .navigationPreload;
  /**
   * Dispatches a fetch event; returns the response the worker answered with, or undefined when it let it pass.
   * `preloadResponse` is the browser's navigation preload promise (absent when it made none).
   */
  const dispatch = async (
    request: Partial<FakeRequest> & { url: string },
    preloadResponse?: Promise<Response | undefined>,
  ) => {
    let answered: unknown;
    let responded = false;
    preloadResponse?.catch(() => undefined); // a rejected preload the worker never reads is not an unhandled rejection
    listeners.fetch({
      request: { method: 'GET', mode: 'cors', ...request, url: new URL(request.url, ORIGIN).href },
      preloadResponse,
      respondWith: (p: unknown) => {
        responded = true;
        answered = p;
      },
    });
    return responded ? ((await answered) as Response) : undefined;
  };
  return {
    store,
    precached,
    network,
    self,
    routes,
    navigationPreload,
    lifecycle,
    dispatch,
    cacheName: SHELL_CACHE_PREFIX + version,
  };
}

describe('PWA — the shell the service worker precaches [CLAUDE.md golden rule 9; DECISIONS §46]', () => {
  it('keeps every build file but the worker, source maps, hidden files, /_deploy/ and /api/; index.html is required', () => {
    const files = shellFiles([
      'index.html',
      '/assets/index-abc.js',
      '/assets/index-abc.js.map',
      '/sw.js',
      '/api/v1/auth/me',
      '/api',
      '/_deploy/files.txt',
      '/.well-known/x',
      '/brand/eayni-mark.png',
      '/manifest.webmanifest',
    ]);
    expect(files).toEqual([
      '/assets/index-abc.js',
      '/brand/eayni-mark.png',
      INDEX_PATH,
      '/manifest.webmanifest',
    ]);
    expect(files.filter(isApiPath)).toEqual([]);
    expect(() => shellFiles(['/assets/index-abc.js'])).toThrow(/index\.html/);
  });

  it('isApiPath covers /api and everything under it, nothing else', () => {
    expect(['/api', '/api/', '/api/v1/files/1', '/api/portal/x'].every(isApiPath)).toBe(true);
    expect(['/apiary', '/assets/api.js', '/', '/index.html'].some(isApiPath)).toBe(false);
  });
});

describe('PWA — the generated service worker [DECISIONS §46]', () => {
  it('install precaches exactly the shell (index.html included, nothing under /api/) in the versioned cache, revalidated', async () => {
    const w = loadWorker();
    await w.lifecycle('install');
    expect([...w.store.keys()]).toEqual([w.cacheName]);
    expect([...w.store.get(w.cacheName)!.keys()].sort()).toEqual(SHELL);
    expect(w.precached.map((r) => new URL(r.url).pathname)).toContain(INDEX_PATH);
    expect(w.precached.some((r) => isApiPath(new URL(r.url).pathname))).toBe(false);
    expect(w.precached.every((r) => r.cache === 'no-cache')).toBe(true);
    expect(w.self.skipWaiting).toHaveBeenCalled();
  });

  it('activate deletes the previous builds’ caches, keeps the current one and caches it does not own, then claims', async () => {
    const w = loadWorker();
    await w.lifecycle('install');
    w.store.set(`${SHELL_CACHE_PREFIX}v1`, new Map());
    w.store.set(`${SHELL_CACHE_PREFIX}0123abcd`, new Map());
    w.store.set('someone-else', new Map());
    await w.lifecycle('activate');
    expect([...w.store.keys()].sort()).toEqual([w.cacheName, 'someone-else'].sort());
    expect(w.self.clients.claim).toHaveBeenCalled();
  });

  it('where the browser routes /api/ to the network itself, the worker never sees /api/ and preloads navigations', async () => {
    const w = loadWorker();
    await w.lifecycle('install');
    expect(w.routes).toEqual([
      { condition: { urlPattern: { init: { pathname: '/api' } } }, source: 'network' },
      { condition: { urlPattern: { init: { pathname: '/api/*' } } }, source: 'network' },
    ]);
    await w.lifecycle('activate');
    expect(w.navigationPreload!.enable).toHaveBeenCalled();
    expect(w.navigationPreload!.disable).not.toHaveBeenCalled();
  });

  it('elsewhere navigation preload stays off, so no /api/ navigation the worker lets pass is requested twice', async () => {
    for (const routing of ['absent', 'rejects'] as const) {
      const w = loadWorker({ routing });
      await w.lifecycle('install');
      expect(w.routes, routing).toEqual([]);
      expect(w.self.skipWaiting, routing).toHaveBeenCalled();
      await w.lifecycle('activate');
      expect(w.navigationPreload!.enable, routing).not.toHaveBeenCalled();
      expect(w.navigationPreload!.disable, routing).toHaveBeenCalled();
    }
  });

  it('activate works where the browser has no navigation preload', async () => {
    const w = loadWorker({ preload: false });
    await w.lifecycle('install');
    await w.lifecycle('activate');
    expect(w.self.clients.claim).toHaveBeenCalled();
    w.network.mockResolvedValueOnce(new Response('fresh page'));
    expect(await (await w.dispatch({ url: '/sales', mode: 'navigate' }))!.text()).toBe('fresh page');
  });

  it('never intercepts /api/ (GET, navigation, file downloads), other methods or other origins', async () => {
    const w = loadWorker();
    await w.lifecycle('install');
    for (const request of [
      { url: '/api/v1/auth/me' },
      { url: '/api' },
      { url: '/api/v1/files/abc/download', mode: 'navigate' },
      { url: '/api/portal/x' },
      { url: '/index.html', method: 'POST' },
      { url: '/assets/index-abc.js', method: 'HEAD' },
      { url: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic' },
      { url: 'https://fonts.gstatic.com/s/x.woff2', mode: 'navigate' },
    ])
      expect(await w.dispatch(request), JSON.stringify(request)).toBeUndefined();
    // a navigation under /api/ is let through even when the browser preloaded it
    const preloaded = Promise.resolve(new Response('download'));
    expect(
      await w.dispatch({ url: '/api/v1/files/abc/download', mode: 'navigate' }, preloaded),
    ).toBeUndefined();
    expect(w.network).not.toHaveBeenCalled();
  });

  it('a navigation uses the preloaded answer, as is, and fetches only when the browser preloaded nothing', async () => {
    const w = loadWorker();
    await w.lifecycle('install');
    await w.lifecycle('activate');
    const preloaded = await w.dispatch(
      { url: '/ops/visits', mode: 'navigate' },
      Promise.resolve(new Response('preloaded page', { status: 404 })),
    );
    expect(preloaded!.status).toBe(404);
    expect(await preloaded!.text()).toBe('preloaded page');
    expect(w.network).not.toHaveBeenCalled();
    w.network.mockResolvedValueOnce(new Response('fetched page'));
    expect(
      await (await w.dispatch({ url: '/ops/visits', mode: 'navigate' }, Promise.resolve(undefined)))!.text(),
    ).toBe('fetched page');
    expect(w.network).toHaveBeenCalledTimes(1);
  });

  it('a failed preload is retried once on the network; the cached index.html only when that fails too', async () => {
    const w = loadWorker();
    await w.lifecycle('install');
    await w.lifecycle('activate');
    w.network.mockResolvedValueOnce(new Response('fetched page'));
    const retried = await w.dispatch(
      { url: '/cs/inbox', mode: 'navigate' },
      Promise.reject(new TypeError('preload failed')),
    );
    expect(await retried!.text()).toBe('fetched page');
    w.network.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const offline = await w.dispatch(
      { url: '/cs/inbox', mode: 'navigate' },
      Promise.reject(new TypeError('Failed to fetch')),
    );
    expect(await offline!.text()).toBe(`cached ${INDEX_PATH}`);
    expect(w.network).toHaveBeenCalledTimes(2);
  });

  it('a navigation goes to the network first and its answer is returned as is, even an error status', async () => {
    const w = loadWorker();
    await w.lifecycle('install');
    w.network.mockResolvedValueOnce(new Response('fresh page', { status: 200 }));
    expect(await (await w.dispatch({ url: '/sales/opportunities', mode: 'navigate' }))!.text()).toBe(
      'fresh page',
    );
    w.network.mockResolvedValueOnce(new Response('not found', { status: 404 }));
    const notFound = await w.dispatch({ url: '/missing', mode: 'navigate' });
    expect(notFound!.status).toBe(404);
    expect(await notFound!.text()).toBe('not found');
  });

  it('falls back to the cached index.html only when the network fails', async () => {
    const w = loadWorker();
    await w.lifecycle('install');
    w.network.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const offline = await w.dispatch({ url: '/hr/employees', mode: 'navigate' });
    expect(await offline!.text()).toBe(`cached ${INDEX_PATH}`);
    // a redirected cached copy is re-wrapped: a navigation may not be answered with a redirected response
    w.store.get(w.cacheName)!.set(INDEX_PATH, {
      redirected: true,
      body: 'redirected copy',
      status: 200,
      statusText: 'OK',
      headers: {},
    });
    w.network.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const wrapped = await w.dispatch({ url: '/', mode: 'navigate' });
    expect(wrapped!.redirected).toBe(false);
    expect(await wrapped!.text()).toBe('redirected copy');
  });

  it('answers the shell’s own files from the cache; anything else passes through untouched', async () => {
    const w = loadWorker();
    await w.lifecycle('install');
    expect(await (await w.dispatch({ url: '/assets/index-abc.js' }))!.text()).toBe(
      'cached /assets/index-abc.js',
    );
    expect(await (await w.dispatch({ url: '/manifest.webmanifest' }))!.text()).toBe(
      'cached /manifest.webmanifest',
    );
    expect(w.network).not.toHaveBeenCalled();
    for (const url of [
      '/index.html',
      '/assets/index-abc.js?v=2',
      '/assets/other-chunk.js',
      '/robots.txt',
      SERVICE_WORKER_PATH,
    ])
      expect(await w.dispatch({ url }), url).toBeUndefined();
  });

  it('stores nothing at run time: after navigations and file requests the cache holds the shell and nothing more', async () => {
    const w = loadWorker();
    await w.lifecycle('install');
    await w.dispatch({ url: '/finance/requests', mode: 'navigate' });
    await w.dispatch({ url: '/assets/index-abc.js' });
    await w.dispatch({ url: '/api/v1/notifications' });
    // a shell file missing from the cache is fetched, not stored
    w.store.get(w.cacheName)!.delete('/assets/index-def.css');
    await w.dispatch({ url: '/assets/index-def.css' });
    expect([...w.store.keys()]).toEqual([w.cacheName]);
    expect([...w.store.get(w.cacheName)!.keys()].sort()).toEqual(
      SHELL.filter((p) => p !== '/assets/index-def.css'),
    );
  });
});

describe('PWA — writing sw.js for a build [DECISIONS §46]', () => {
  const made: string[] = [];
  afterAll(() => {
    for (const dir of made) rmSync(dir, { recursive: true, force: true });
  });
  function build(files: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), 'web-dist-'));
    made.push(dir);
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), body);
    }
    return dir;
  }

  it('writes sw.js beside index.html; the version changes with the build and only with it', () => {
    const dir = build({
      'index.html': '<script src="/assets/index-abc.js"></script>',
      'assets/index-abc.js': 'console.log(1)',
      'assets/index-abc.js.map': '{}',
      'manifest.webmanifest': '{}',
      'icons/eayni-app-192.png': 'png',
    });
    const first = writeServiceWorker(dir);
    expect(first.files).toEqual([
      '/assets/index-abc.js',
      '/icons/eayni-app-192.png',
      INDEX_PATH,
      '/manifest.webmanifest',
    ]);
    expect(first.version).toMatch(/^[0-9a-f]{16}$/);
    const sw = readFileSync(join(dir, 'sw.js'), 'utf8');
    expect(sw).toContain(JSON.stringify(SHELL_CACHE_PREFIX + first.version));
    expect(sw).not.toMatch(/"\/api\//);
    // the same build again (sw.js now present) gives the same version
    expect(writeServiceWorker(dir).version).toBe(first.version);
    writeFileSync(join(dir, 'index.html'), '<script src="/assets/index-xyz.js"></script>');
    expect(writeServiceWorker(dir).version).not.toBe(first.version);
  });

  it('the web build uses the plugin', () => {
    const config = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
    expect(config).toMatch(/plugins:\s*\[[^\]]*serviceWorkerPlugin\(\)/);
    expect(existsSync(new URL('../../public/sw.js', import.meta.url))).toBe(false);
  });
});
