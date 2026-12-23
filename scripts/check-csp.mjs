#!/usr/bin/env node
/* global window, document -- the callbacks of addInitScript and evaluate run in the browser */
/**
 * `pnpm check:csp` — loads every page of the staff web app's production build under the content security policy of
 * serverless.yml (custom.csp) **enforced**, and lists every violation the browser reports (DECISIONS §48 «CSP»).
 * Run it before a stage is added to `custom.cspEnforcedByStage` (the stages that enforce the policy).
 *
 * Local tool, not part of the required CI check. It needs no database and no API: a small server on 127.0.0.1 serves
 * apps/web/dist with the policy header and answers /api/v1 with fixtures (a signed-in user who holds every permission
 * the web app checks; empty lists elsewhere), so each page renders its frame, its empty states and its dialogs' code.
 * Google Fonts and S3 are answered by Playwright, never fetched. Besides the pages it opens the documents the app
 * makes itself: a report opened as a blob: URL with the Governance hub's print script, a blob: PDF in a frame, a
 * blob: image, a presigned S3 upload, and the service worker.
 *
 *   pnpm build && pnpm check:csp           # exit 1 when any violation is found
 *
 * Options: --only <prefix> (only addresses starting with it), --max-pages <n>, --policy '<policy>' (a candidate
 * policy instead of serverless.yml's), --verbose.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GUEST_PATHS, parseRoutes } from './mobile-check/routes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const requireApi = createRequire(join(root, 'apps/api/package.json'));
const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const ONLY = option('only');
const MAX_PAGES = Number(option('max-pages', '0')) || Infinity;
const VERBOSE = argv.includes('--verbose');

// ---------- the policy, as serverless.yml states it ----------
const yaml = requireApi('js-yaml');
const CFN = yaml.DEFAULT_SCHEMA.extend(
  ['Ref', 'GetAtt', 'Sub', 'Select', 'Split', 'Join'].flatMap((tag) =>
    ['scalar', 'sequence', 'mapping'].map(
      (kind) => new yaml.Type(`!${tag}`, { kind, construct: (data) => ({ [`Fn::${tag}`]: data }) }),
    ),
  ),
);
const sls = yaml.load(readFileSync(join(root, 'serverless.yml'), 'utf8'), { schema: CFN });
// --policy '<policy>' tries a candidate policy instead of the one in serverless.yml.
const POLICY = String(option('policy') ?? sls.custom.csp).trim();
if (!POLICY.includes('default-src')) throw new Error('serverless.yml custom.csp is not a policy');

// ---------- the build ----------
const DIST = join(root, 'apps/web/dist');
if (!existsSync(join(DIST, 'index.html'))) {
  console.error('apps/web/dist is missing: run `pnpm build` first');
  process.exit(2);
}
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// ---------- the fixture API ----------
const web = readFileSync(join(root, 'apps/web/src/router.tsx'), 'utf8');
const sources = [];
const walk = (dir) => {
  for (const name of require('node:fs').readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx?|mjs)$/.test(name) && !/\.test\./.test(name)) sources.push(readFileSync(p, 'utf8'));
  }
};
walk(join(root, 'apps/web/src'));
// Every resource the web app asks `can()` about, with every action: no page is hidden behind its permission.
const resources = new Set();
for (const s of sources)
  for (const m of s.matchAll(/(?:can\(\s*|resource[=:]\s*\{?\s*)['"]([a-z][a-z0-9_.-]+)['"]/g))
    resources.add(m[1]);
const ACTIONS = ['view', 'create', 'edit', 'approve', 'delete', 'export'];
const ME = {
  user: {
    id: '000000000000000000000001',
    email: 'csp-check@example.invalid',
    displayNameAr: 'فحص السياسة',
    roles: [{ role: 'admin' }, { role: 'executive' }],
    status: 'active',
    mfaEnabled: true,
    mfaRequired: false,
    permissions: [...resources].map((resource) => ({ resource, actions: ACTIONS, scope: 'all' })),
  },
  mfa: 'none',
  mustChangePassword: false,
};
const EMPTY = { items: [], total: 0, page: 1, limit: 25, pages: 0, counts: {}, rows: [], data: [] };
let signedIn = true;
function api(req, res) {
  const url = new URL(req.url, 'http://x');
  const json = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === '/api/v1/auth/me')
    return signedIn ? json(200, ME) : json(401, { error: { code: 'unauthorized', message: 'غير مصرّح' } });
  // The access gates' meta (lib/accessGates.ts): an error lets the page load (guards.tsx).
  if (/^\/api\/v1\/[a-z-]+\/meta$/.test(url.pathname)) return json(503, { error: { code: 'unavailable' } });
  if (req.method !== 'GET') return json(200, { ok: true });
  return json(200, EMPTY);
}

// ---------- the server ----------
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) return api(req, res);
  let file = normalize(join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST)) file = join(DIST, 'index.html');
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'content-security-policy': POLICY,
  });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// ---------- the browser ----------
const { chromium } = require('playwright');
const browser = await chromium.launch();
const violations = [];
const pageErrors = new Map();
async function newContext() {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'allow',
  });
  // Outside hosts are answered here, never fetched: what matters is whether the policy lets the request leave.
  await context.route('https://fonts.googleapis.com/**', (r) =>
    r.fulfill({
      contentType: 'text/css',
      body: "@font-face{font-family:'IBM Plex Sans Arabic';src:url(https://fonts.gstatic.com/s/ibmplexsansarabic/v1/x.woff2) format('woff2')}",
    }),
  );
  await context.route('https://fonts.gstatic.com/**', (r) =>
    r.fulfill({ contentType: 'font/woff2', body: '' }),
  );
  await context.route('https://*.amazonaws.com/**', (r) =>
    r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '' }),
  );
  await context.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__csp.push({
        directive: e.effectiveDirective,
        blocked: e.blockedURI,
        sample: e.sample,
        source: e.sourceFile ? `${e.sourceFile}:${e.lineNumber}` : '',
      }),
    );
  });
  // Pages the app opens itself (a report in a new tab): their console is watched too.
  context.on('page', (p) => p.opener().then((o) => o && watch(p, () => 'popup')));
  return context;
}
function watch(page, label) {
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/.test(m.text()))
      violations.push({ page: label(), console: m.text() });
  });
  page.on('pageerror', (e) => {
    const k = String(e.message).slice(0, 120);
    pageErrors.set(k, (pageErrors.get(k) ?? 0) + 1);
  });
}
async function collect(page, label) {
  const found = await page.evaluate(() => window.__csp ?? []).catch(() => []);
  for (const v of found) violations.push({ page: label, ...v });
}

const routes = parseRoutes(web);
const fill = (p) => p.replace(/:[A-Za-z]+/g, '000000000000000000000000');
const pages = [...routes.static, ...routes.params.map(fill)].filter((p) => !ONLY || p.startsWith(ONLY));
let visited = 0;
// How far each page got with the fixtures: drawn (its own content), the no-permission page, or the not-found page.
const ar = JSON.parse(readFileSync(join(root, 'apps/web/src/locales/ar/common.json'), 'utf8'));
const drawn = { page: 0, forbidden: 0, notFound: 0 };

const context = await newContext();
const page = await context.newPage();
let current = '/';
watch(page, () => current);
for (const path of pages.slice(0, MAX_PAGES)) {
  current = path;
  await page.goto(BASE + path, { waitUntil: 'load', timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(400);
  await collect(page, path);
  const text = await page.evaluate(() => document.body.innerText).catch(() => '');
  if (text.includes(ar.statusPage.forbiddenTitle)) drawn.forbidden++;
  else if (text.includes(ar.statusPage.notFoundTitle)) drawn.notFound++;
  else drawn.page++;
  await page.evaluate(() => (window.__csp = []));
  visited++;
  if (VERBOSE) console.log('ok', path);
}

// The documents the app opens itself.
current = 'documents';
await page.goto(BASE + '/', { waitUntil: 'load' });
await page.waitForTimeout(1500); // the service worker registers after the load event
const popupPromise = context.waitForEvent('page');
await page.evaluate(() => {
  // A report opened as a blob: URL (…ReportsPage «PDF»), with the Governance hub's print script (hub.service.ts).
  const html =
    '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>body{margin:24px}</style></head>' +
    '<body><h2 style="color:#555">تقرير</h2><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">' +
    '<script>window.print()</script></body></html>';
  window.print = () => {};
  window.open(URL.createObjectURL(new Blob([html], { type: 'text/html' })), '_blank', 'noopener');
});
const popup = await popupPromise;
await popup.waitForLoadState('load').catch(() => {});
await popup.waitForTimeout(300);
await collect(popup, 'blob: report with the print script');
await page.evaluate(async () => {
  // A PDF previewed in a frame, an image drawn from a blob, a presigned upload to S3.
  const frame = document.createElement('iframe');
  frame.src = URL.createObjectURL(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
  document.body.append(frame);
  const img = document.createElement('img');
  img.src = URL.createObjectURL(
    new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' }),
  );
  document.body.append(img);
  const s3 = document.createElement('img');
  s3.src =
    'https://eayni-system-staging-files.s3.eu-north-1.amazonaws.com/2026/12/photo.jpg?X-Amz-Signature=x';
  document.body.append(s3);
  await fetch(
    'https://eayni-system-staging-files.s3.eu-north-1.amazonaws.com/2026/12/a.pdf?X-Amz-Signature=x',
    {
      method: 'PUT',
      body: new Blob(['x']),
    },
  ).catch(() => {});
  await new Promise((r) => setTimeout(r, 300));
});
const sw = await page.evaluate(async () => {
  const reg = await navigator.serviceWorker?.getRegistration();
  return reg ? ((reg.active ?? reg.installing ?? reg.waiting)?.scriptURL ?? 'registered') : 'none';
});
await collect(page, 'documents');
await context.close();

// The pages outside the signed-in shell.
signedIn = false;
const guest = await newContext();
const gp = await guest.newPage();
current = 'guest';
watch(gp, () => current);
for (const path of GUEST_PATHS) {
  current = path;
  await gp.goto(BASE + path, { waitUntil: 'load', timeout: 15_000 }).catch(() => {});
  await gp.waitForTimeout(400);
  await collect(gp, path);
  visited++;
}
await guest.close();
await browser.close();
server.close();

console.log(`policy: ${POLICY}`);
console.log(
  `pages loaded under the enforced policy: ${visited}; resources granted: ${resources.size}; service worker: ${sw}`,
);
console.log(
  `signed-in pages drawn: ${drawn.page}, no-permission page: ${drawn.forbidden}, not-found page: ${drawn.notFound} (a record address with the fixtures' empty data)`,
);
if (pageErrors.size)
  console.log(
    `script errors of the fixture pages (empty data, not the policy): ${[...pageErrors.values()].reduce((a, b) => a + b, 0)} in ${pageErrors.size} kinds`,
  );
if (!violations.length) {
  console.log('no violation');
  process.exit(0);
}
const unique = [...new Set(violations.map((v) => JSON.stringify(v)))];
console.log(`${unique.length} violation(s):`);
for (const v of unique) console.log(v);
process.exit(1);
