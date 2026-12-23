#!/usr/bin/env node
/**
 * `pnpm check:qa` — the QA sweep of the staff web app and its API, as a tester would walk it after the developers
 * (owner's request 2026-12-21; docs/QA_SWEEP_2026-12.md; DECISIONS §50). Signed in with one sample account of every set
 * of roles and department (as the phone audit picks them, scripts/check-mobile.mjs) and the seed's system admin, it:
 *
 *  1. opens every page in the account's menu and the pages those link to (a record page once per account), at 1280 px
 *     and again at 375 px, and records console errors, uncaught page errors, API answers 5xx / 401 / unexpected 404 /
 *     403 behind a page of the account's own menu, blank pages and the route's error screen, menu items and links that
 *     open a forbidden page, translation keys shown as text, English UI words and internal values (`in_progress`),
 *     «Invalid Date» / «NaN» / «undefined» / «null» / «[object Object]» / «{{…}}» / raw timestamps, a page without
 *     `<main>` or a spinner still turning; and, once per page across all accounts, presses up to `--probe-max` of its
 *     buttons (never one that deletes, sends, approves…; every non-GET API call aborted while it presses) and reports
 *     a button after which nothing happened within a second;
 *  2. calls every GET route of `/api/v1` (listed from the Express app, scripts/qa-sweep/api-routes.ts) for every
 *     account: never a 5xx, never a 401, a fixed route never a 404; a record id comes from the route's list when one
 *     answered, else an unknown id; against the account's grants (`/auth/me`), a 403 with the route's grant is
 *     triaged and a 200 without it is a hole;
 *  3. sends every POST/PATCH/PUT/DELETE route, with an empty body, as every account that lacks the route's
 *     `authorize()` grant (or, for a route without one, whose GET of the same resource was refused): it must be
 *     refused (401/403) — never done (2xx), never a 5xx; a 400/404 first means its permission was not tested.
 *
 * Local or CI tool, not part of the required check. It needs a seeded dev server on this machine (loopback only, the
 * seed's own rule), like the phone audit:
 *
 *   pnpm seed && pnpm dev          # in another terminal
 *   pnpm check:qa --enroll-mfa     # report in .data/qa-sweep/ (gitignored)
 *
 * Options:
 *   --base-url <url>        the web server (default http://localhost:<WEB_PORT of .env, else 5200>; loopback only)
 *   --accounts a,b          only these e-mails
 *   --concurrency <n>       accounts walked at the same time (default 4)
 *   --ui-minutes <n>        stop opening pages after n minutes (default 30)
 *   --api-minutes <n>       stop the API sweep after n minutes (default 12)
 *   --max-pages <n>         pages per account (default 150)
 *   --probe-max <n>         buttons pressed per page by the click probe (default 4; 0 turns it off)
 *   --routes <file>         the API routes from a file (the JSON array api-routes.ts prints) instead of listing them
 *   --enroll-mfa            enrol the second factor where the account requires it (local database only)
 *   --admin                 also walk as the seed's system admin: its temporary password is changed to a random one,
 *                           kept in .data/qa-sweep/admin-password.txt and read back on a later run (the runner's
 *                           database; locally, your admin's password changes — leave the flag out)
 *   --skip-ui / --skip-api  one half only
 *   --out <dir>             where the report goes (default .data/qa-sweep)
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageRefused } from './mobile-check/measure.mjs';
import { GUEST_PATHS, areaOf, compilePatterns, matchRoute, parseRoutes } from './mobile-check/routes.mjs';
import { assertLocalMongo, assertLoopbackUrl, refusalTexts, totp } from './mobile-check/util.mjs';
import {
  classifyBrowserResponse,
  classifyGet,
  classifyGrantedGet,
  classifyMutation,
  grantsFrom,
  isProbeCandidate,
  pageShapeFindings,
  probeVerdict,
  findBadValues,
  findLatin,
  findRawKeys,
  firstIdFrom,
  flattenKeys,
  guardFor,
  listOf,
  looksLikeJson,
  findRawIds,
  normalizeMessage,
  paramValue,
} from './qa-sweep/classify.mjs';
import { probeCandidates, scanPage, watchMutations } from './qa-sweep/scan.mjs';
import { counts, group, toMarkdown } from './qa-sweep/report.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const requireApi = createRequire(join(root, 'apps/api/package.json'));

// ---------- options and environment ----------
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const option = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
function dotEnv() {
  const file = join(root, '.env');
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, 'utf8')
      .split('\n')
      .map((l) => /^\s*([A-Z0-9_]+)\s*=\s*["']?([^"'\n]*)["']?\s*$/.exec(l))
      .filter(Boolean)
      .map((m) => [m[1], m[2]]),
  );
}
const env = { ...process.env, ...dotEnv() };
const BASE = (option('base-url') ?? `http://localhost:${env.WEB_PORT || 5200}`).replace(/\/$/, '');
assertLoopbackUrl(BASE, 'server', 'check:qa');
const ONLY_ACCOUNTS = option('accounts')
  ?.split(',')
  .map((s) => s.trim().toLowerCase());
const CONCURRENCY = Math.max(1, Number(option('concurrency', '4')));
const UI_MS = Number(option('ui-minutes', '30')) * 60_000;
const API_MS = Number(option('api-minutes', '12')) * 60_000;
const MAX_PAGES = Number(option('max-pages', '150')) || 150;
const PROBE_MAX = Math.max(0, Number(option('probe-max', '4')) || 0);
const ENROLL_MFA = flag('enroll-mfa');
const WITH_ADMIN = flag('admin');
const OUT = resolve(root, option('out', '.data/qa-sweep'));
const KEYS_DIR = join(root, '.data/qa-sweep');
const PASSWORD = env.SEED_SAMPLE_PASSWORD || 'Sample12345!'; // the seed's local sample password (apps/api/src/seed.ts)
const ADMIN_EMAIL = (env.SEED_ADMIN_EMAIL || 'admin@eayni.local').toLowerCase(); // the seed's local admin (config.ts)
const ADMIN_PASSWORD = env.SEED_ADMIN_PASSWORD || 'Admin12345!';
const DB_NAME = env.DEV_DB_NAME || 'eayni';
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 375, height: 812 };
mkdirSync(OUT, { recursive: true });
mkdirSync(KEYS_DIR, { recursive: true });

const ar = JSON.parse(readFileSync(join(root, 'apps/web/src/locales/ar/common.json'), 'utf8'));
const FORBIDDEN = ar.statusPage?.forbiddenTitle;
const NOT_FOUND = ar.statusPage?.notFoundTitle;
const ROUTE_ERROR = ar.routeError?.title;
const REFUSALS = refusalTexts(ar);
const LOCALE_KEYS = flattenKeys(ar);

const routes = parseRoutes(readFileSync(join(root, 'apps/web/src/router.tsx'), 'utf8'));
const patterns = compilePatterns(routes);

// ---------- findings ----------
const findings = [];
const latinWords = new Map(); // word → { count, pages: Set }
const stats = { pages: 0, gets: 0, mutations: 0, mutationsByGrant: 0, probes: 0 };
const add = (f) => findings.push(f);
const apiArea = (path) => path.replace(/^\/api\/v1\//, '').split('/')[0];
/** An API path with its record ids and numbered documents replaced, so one route is one finding. */
const routeOfPath = (path) =>
  path
    .replace(/\/[0-9a-f]{24}(?=\/|$)/gi, '/:id')
    .replace(/\/[A-Z]{2,5}-\d{4}-\d+(?=\/|$)/g, '/:number')
    .replace(/\?.*$/, '');

// ---------- the accounts (local database only) ----------
async function readDatabase() {
  const uri = env.MONGODB_URI || `mongodb://127.0.0.1:27117/${DB_NAME}?directConnection=true`;
  assertLocalMongo(uri, 'check:qa');
  const { MongoClient } = requireApi('mongodb');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  try {
    const db = client.db();
    const depts = new Map(
      (
        await db
          .collection('departments')
          .find({}, { projection: { code: 1 } })
          .toArray()
      ).map((d) => [String(d._id), d.code]),
    );
    const users = await db
      .collection('users')
      .find(
        { status: 'active', deletedAt: null, mustChangePassword: { $ne: true } },
        { projection: { email: 1, roles: 1, departmentId: 1 } },
      )
      .sort({ email: 1 })
      .toArray();
    const seen = new Map();
    for (const u of users) {
      if (ONLY_ACCOUNTS && !ONLY_ACCOUNTS.includes(u.email)) continue;
      const roles = (u.roles ?? [])
        .map((r) => r.role + (r.departmentId ? `(${depts.get(String(r.departmentId)) ?? '?'})` : ''))
        .sort()
        .join(' + ');
      const dept = depts.get(String(u.departmentId)) ?? null;
      const signature = `${roles} · ${dept ?? '—'}`;
      if (!seen.has(signature)) seen.set(signature, { id: String(u._id), email: u.email, signature, dept });
    }
    const accounts = [...seen.values()];
    if (WITH_ADMIN && (!ONLY_ACCOUNTS || ONLY_ACCOUNTS.includes(ADMIN_EMAIL))) {
      const admin = await db
        .collection('users')
        .findOne({ email: ADMIN_EMAIL }, { projection: { _id: 1, roles: 1 } });
      if (admin)
        accounts.unshift({
          id: String(admin._id),
          email: ADMIN_EMAIL,
          signature: `${(admin.roles ?? []).map((r) => r.role).join(' + ')} · —`,
          dept: null,
          admin: true,
          // A password an earlier --admin run set on this database (tried first; the seed's one if it fails).
          password: existsSync(ADMIN_PASSWORD_FILE)
            ? readFileSync(ADMIN_PASSWORD_FILE, 'utf8').trim() || undefined
            : undefined,
        });
    }
    // One department after another, so a run cut short by its time limit still covers every department.
    const byDept = new Map();
    for (const a of accounts) {
      const k = a.admin ? '' : (a.dept ?? '~');
      if (!byDept.has(k)) byDept.set(k, []);
      byDept.get(k).push(a);
    }
    const lanes = [...byDept.values()];
    const ordered = [];
    for (let i = 0; ordered.length < accounts.length; i++)
      for (const lane of lanes) if (lane[i]) ordered.push(lane[i]);
    return ordered;
  } finally {
    await client.close();
  }
}

// ---------- signing in (as the phone audit does) ----------
// One file of second-factor keys with the phone audit (.data/mobile-check/totp-<db>.json, the file check:mobile reads
// and writes): an account one tool enrolled is not lost to the other. The QA sweep's own older file is read too.
const KEYS_FILE = join(root, '.data/mobile-check', `totp-${DB_NAME}.json`);
const OLD_KEYS_FILE = join(KEYS_DIR, `totp-${DB_NAME}.json`);
const ADMIN_PASSWORD_FILE = join(KEYS_DIR, 'admin-password.txt');
const readKeys = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {});
const totpKeys = { ...readKeys(OLD_KEYS_FILE), ...readKeys(KEYS_FILE) };
mkdirSync(dirname(KEYS_FILE), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextStep = () => sleep(30000 - (Date.now() % 30000) + 500);
// The API refuses a write that carries the session cookie but no Origin (DECISIONS §48 «CSRF»); a browser sends it,
// Playwright's request context does not.
const post = (ctx, path, data) =>
  ctx.request.post(`${BASE}/api/v1${path}`, { data, headers: { Origin: BASE }, failOnStatusCode: false });

async function signIn(ctx, account) {
  let password = account.password ?? (account.admin ? ADMIN_PASSWORD : PASSWORD);
  let res = await post(ctx, '/auth/login', { email: account.email, password });
  if (!res.ok() && account.admin && account.password && res.status() === 401) {
    // The saved password is not this database's (a fresh seed): the seed's temporary one.
    account.password = undefined;
    password = ADMIN_PASSWORD;
    res = await post(ctx, '/auth/login', { email: account.email, password });
  }
  if (!res.ok()) return `الدخول رُفض (${res.status()})`;
  const { mfa, user } = await res.json();
  if (account.id && user?.id !== account.id) return 'الخادم ليس على قاعدة البيانات المحلية نفسها';
  let failed = null;
  if (mfa === 'enroll_required') {
    if (!ENROLL_MFA) return 'يحتاج تسجيل المصادق (--enroll-mfa)';
    const start = await post(ctx, '/auth/mfa/enroll/start');
    if (!start.ok()) return `تعذر بدء المصادق (${start.status()})`;
    const { manualKey } = await start.json();
    const confirm = await post(ctx, '/auth/mfa/enroll/confirm', { code: totp(manualKey) });
    if (!confirm.ok()) return `تعذر تفعيل المصادق (${confirm.status()})`;
    totpKeys[account.email] = manualKey;
    writeFileSync(KEYS_FILE, JSON.stringify(totpKeys, null, 2));
  } else if (mfa !== 'none') {
    const key = totpKeys[account.email];
    if (!key) return 'المصادق مسجّل يدوياً (المفتاح غير محفوظ)';
    failed = 'رُفض رمز المصادق';
    for (let i = 0; i < 2 && failed; i++) {
      const r = await post(ctx, '/auth/mfa/verify', { code: totp(key) });
      if (r.ok()) failed = null;
      else if (r.status() === 429) return 'رمز المصادق: محاولات كثيرة (429)';
      else await nextStep(); // the same code is never accepted twice
    }
    if (failed) return failed;
  }
  if (account.admin && !account.password) {
    // The seed's admin starts with a temporary password: changed to a random one, on this machine's database only.
    const me = await ctx.request.get(`${BASE}/api/v1/auth/me`, { failOnStatusCode: false });
    const must = me.ok() ? (await me.json()).mustChangePassword : false;
    if (must) {
      const next = `Qa-${randomBytes(9).toString('base64url')}-9a`;
      const ch = await post(ctx, '/auth/password/change', { currentPassword: password, newPassword: next });
      if (!ch.ok()) return `تعذر تغيير كلمة المرور المؤقتة (${ch.status()})`;
      account.password = next;
      writeFileSync(ADMIN_PASSWORD_FILE, next + '\n');
    }
  }
  // The account's grants, as the screens read them: the API sweep compares each answer with them.
  const me = await ctx.request.get(`${BASE}/api/v1/auth/me`, { failOnStatusCode: false });
  if (me.ok()) account.grants = grantsFrom((await me.json().catch(() => ({})))?.user?.permissions);
  return null;
}
async function signOut(ctx) {
  await post(ctx, '/auth/logout').catch(() => {});
}

// ---------- one page ----------
async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page
    .waitForFunction(
      // eslint-disable-next-line no-undef -- runs in the browser
      () => ![...document.querySelectorAll('.animate-spin')].some((e) => e.getBoundingClientRect().width > 0),
      null,
      { timeout: 6000 },
    )
    .catch(() => {});
  await page.waitForTimeout(150);
}
async function open(page, href) {
  await page.goto(BASE + href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page);
  const status = await page
    .locator('#status-page-title')
    .first()
    .textContent({ timeout: 300 })
    .catch(() => null);
  const final = new URL(page.url()).pathname;
  const asked = new URL(href, BASE).pathname.replace(/(.)\/$/, '$1');
  if (status?.trim() === FORBIDDEN) return { kind: 'forbidden' };
  if (status?.trim() === NOT_FOUND) return { kind: 'not-found' };
  if (final !== asked) return { kind: 'redirect', to: final };
  if (await page.evaluate(pageRefused, REFUSALS)) return { kind: 'refused' };
  return { kind: 'ok' };
}
async function linksOf(page, selector = 'a[href]') {
  const hrefs = await page.$$eval(selector, (as) => as.map((a) => a.getAttribute('href')));
  return [
    ...new Set(hrefs.filter((h) => h && h.startsWith('/') && !h.startsWith('//') && !h.startsWith('/api'))),
  ];
}

/** The findings in what one page shows at one width. */
function textFindings(scan, { pattern, href, account, width, expectMain = true }) {
  const area = areaOf(pattern);
  const base = { area, account, width, example: href };
  if (scan.routeError) {
    // The error screen prints the exception: one finding, not its words read as text.
    add({ ...base, kind: 'route-error', where: pattern, detail: ROUTE_ERROR });
    return;
  }
  for (const f of pageShapeFindings(scan, { expectMain })) add({ ...base, where: pattern, ...f });
  for (const piece of [...scan.texts, ...scan.attrs]) {
    if (looksLikeJson(piece.t, { code: piece.code })) continue;
    // The shell (menu, top and bottom bars) repeats on every page: one finding for all of them.
    const where = piece.main ? pattern : '(الإطار المشترك)';
    const text = { ...base, area: piece.main ? area : '', where, context: piece.t.slice(0, 80) };
    const rawKeys = findRawKeys(piece.t, LOCALE_KEYS);
    for (const k of rawKeys) add({ ...text, kind: 'raw-key', token: k });
    for (const v of findBadValues(piece.t)) add({ ...text, kind: 'bad-value', token: v });
    for (const id of findRawIds(piece.t)) add({ ...text, kind: 'raw-id', token: id });
    const latin = findLatin(piece.t.replace(/[0-9a-f]{24}/gi, ' '), { ltr: piece.ltr, rawKeys });
    for (const w of latin.english) add({ ...text, kind: 'english-ui', token: w });
    for (const w of latin.enums) add({ ...text, kind: 'enum-value', token: w });
    for (const w of piece.attr ? [] : latin.other) {
      const e = latinWords.get(w) ?? { count: 0, pages: new Set() };
      e.count++;
      if (e.pages.size < 5) e.pages.add(pattern);
      latinWords.set(w, e);
    }
  }
}

/** The findings in what the browser saw while the page loaded (API answers, console, uncaught errors). */
function loadFindings(col, { pattern, href, account, width, fromMenu }) {
  const area = areaOf(pattern);
  const base = { area, account, width, example: href, where: pattern };
  for (const r of col.responses) {
    if (r.api) {
      const kind = classifyBrowserResponse({ status: r.status, path: r.path, fromMenu });
      if (kind) add({ ...base, kind, detail: `${r.method} ${routeOfPath(r.path)} → ${r.status}` });
    } else if (r.status === 404) add({ ...base, kind: 'asset-404', detail: routeOfPath(r.path) });
  }
  for (const m of col.console) add({ ...base, kind: 'console-error', detail: normalizeMessage(m) });
  for (const m of col.pageErrors) add({ ...base, kind: 'page-error', detail: normalizeMessage(m) });
}

const newCol = () => ({ responses: [], console: [], pageErrors: [] });

async function startAccount(browser, account) {
  account.ctx = await browser.newContext({ locale: 'ar-SA', timezoneId: 'Asia/Riyadh', viewport: DESKTOP });
  const failed = await signIn(account.ctx, account);
  if (failed) {
    account.note = failed;
    return;
  }
  account.signedIn = true;
  account.pages = 0;
  account.col = newCol();
  const page = (account.page = await account.ctx.newPage());
  const origin = new URL(BASE).origin;
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    // A failed request is reported from its answer, with its route, not from the console line.
    if (/^Failed to load resource/.test(text)) return;
    account.col.console.push(text);
  });
  page.on('pageerror', (e) => account.col.pageErrors.push(String(e?.message ?? e)));
  page.on('response', (r) => {
    let u;
    try {
      u = new URL(r.url());
    } catch {
      return;
    }
    if (u.origin !== origin || r.status() < 400) return;
    account.col.responses.push({
      status: r.status(),
      path: u.pathname,
      method: r.request().method(),
      api: u.pathname.startsWith('/api/'),
    });
  });
  await page.setViewportSize(DESKTOP);
  await open(page, '/');
  for (const b of await page.$$('aside button[aria-expanded="false"]')) await b.click().catch(() => {});
  account.menu = new Set(await linksOf(page, 'aside a[href], nav a[href]'));
  account.links = ['/', ...account.menu, ...(await linksOf(page))];
}

async function visit(account, href, uiDeadline, from) {
  const route = matchRoute(href, patterns);
  if (!route) return [];
  const key = route.pattern;
  if (account.done.has(key)) return [];
  account.done.add(key);
  const page = account.page;
  const fromMenu = account.menu.has(href);
  const ctx = { pattern: route.pattern, href, account: account.email, fromMenu };
  try {
    await page.setViewportSize(DESKTOP);
    account.col = newCol();
    let outcome = await open(page, href);
    if (outcome.kind === 'redirect' && ['/login', '/mfa'].includes(outcome.to)) {
      const again = await signIn(account.ctx, account);
      if (again) return [];
      account.col = newCol();
      outcome = await open(page, href);
    }
    account.pages++;
    stats.pages++;
    loadFindings(account.col, { ...ctx, width: DESKTOP.width });
    if (outcome.kind !== 'ok') {
      if (['forbidden', 'not-found', 'refused'].includes(outcome.kind))
        add({
          area: areaOf(route.pattern),
          account: account.email,
          example: href,
          where: route.pattern,
          kind: fromMenu ? 'menu-forbidden' : 'link-forbidden',
          detail: `${outcome.kind === 'not-found' ? NOT_FOUND : outcome.kind === 'refused' ? 'رسالة رفض' : FORBIDDEN}${from && !fromMenu ? ` — الرابط في ${from}` : ''}`,
        });
      return outcome.kind === 'redirect' ? await linksOf(page) : [];
    }
    textFindings(await page.evaluate(scanPage, { routeErrorTitle: ROUTE_ERROR }), {
      ...ctx,
      width: DESKTOP.width,
    });
    const links = await linksOf(page);
    if (Date.now() < uiDeadline) {
      account.col = newCol();
      await page.setViewportSize(PHONE);
      await page.waitForTimeout(400);
      await settle(page);
      loadFindings(account.col, { ...ctx, width: PHONE.width });
      textFindings(await page.evaluate(scanPage, { routeErrorTitle: ROUTE_ERROR, mainOnly: true }), {
        ...ctx,
        width: PHONE.width,
      });
    }
    if (Date.now() < uiDeadline) await probe(account, href, route.pattern);
    process.stdout.write(`  ${account.email.padEnd(26)} ${href}\n`);
    return links;
  } catch (err) {
    add({
      area: areaOf(route.pattern),
      account: account.email,
      example: href,
      where: route.pattern,
      kind: 'page-error',
      detail: `تعذر فتح الصفحة: ${normalizeMessage(String(err?.message ?? err).split('\n')[0])}`,
    });
    return [];
  }
}

// ---------- the click probe ----------
const probed = new Set(); // page patterns already probed: each page once, by the first account that opens it
/**
 * Presses up to PROBE_MAX buttons of the page (isProbeCandidate: no submit, nothing in a form or the shell, no
 * destructive or sending label) at 1280 px, with every non-GET API call aborted, and reports one after which, within
 * a second, nothing happened (probeVerdict). The page is reopened after a press that left it, and a dialog that
 * opened is closed with Escape.
 */
async function probe(account, href, pattern) {
  if (!PROBE_MAX || probed.has(pattern)) return;
  probed.add(pattern);
  const page = account.page;
  const origin = new URL(BASE).origin;
  await page.setViewportSize(DESKTOP);
  await page.waitForTimeout(300);
  const pick = async () =>
    (await page.evaluate(probeCandidates, { max: 80 }).catch(() => []))
      .filter((c) => isProbeCandidate(c))
      .slice(0, PROBE_MAX);
  const cands = await pick();
  if (!cands.length) return;
  const seen = { requests: 0, downloads: 0, popups: 0, fileChoosers: 0, nativeDialogs: 0 };
  const onRequest = (r) => {
    try {
      if (new URL(r.url()).origin === origin) seen.requests++;
    } catch {
      /* not a URL */
    }
  };
  const onDownload = () => seen.downloads++;
  // A file picker or a browser `confirm` is the button working; the picker is left closed, the dialog dismissed.
  const onFileChooser = () => seen.fileChoosers++;
  const onDialog = (d) => {
    seen.nativeDialogs++;
    d.dismiss().catch(() => {});
  };
  const onPopup = (p) => {
    seen.popups++;
    p.close().catch(() => {});
  };
  const noWrites = (r) => (r.request().method() === 'GET' ? r.continue() : r.abort());
  await page.route('**/api/**', noWrites);
  page.on('request', onRequest);
  page.on('download', onDownload);
  page.on('filechooser', onFileChooser);
  page.on('dialog', onDialog);
  account.ctx.on('page', onPopup);
  try {
    for (const c of cands) {
      const el = page.locator(`main [data-qa-probe="${c.n}"]`).first();
      if (!(await el.count().catch(() => 0))) continue;
      const before = page.url();
      const dialogsBefore = await page.locator('[role="dialog"]').count();
      await page.evaluate(watchMutations).catch(() => {});
      seen.requests = seen.downloads = seen.popups = seen.fileChoosers = seen.nativeDialogs = 0;
      const pressed = await el
        .click({ timeout: 1500, noWaitAfter: true })
        .then(() => true)
        .catch(() => false);
      if (!pressed) continue;
      await page.waitForTimeout(1000);
      const urlChanged = page.url() !== before;
      const dialogs = Math.max(0, (await page.locator('[role="dialog"]').count()) - dialogsBefore);
      // eslint-disable-next-line no-undef -- runs in the browser
      const mutations = urlChanged ? 0 : await page.evaluate(() => window.__qaMutations ?? 0).catch(() => 1);
      stats.probes++;
      if (probeVerdict({ ...seen, urlChanged, dialogs, mutations }))
        add({
          area: areaOf(pattern),
          account: account.email,
          width: DESKTOP.width,
          example: href,
          where: pattern,
          kind: 'dead-button',
          token: c.label || `(${c.tag} بلا اسم)`,
        });
      if (urlChanged) {
        await open(page, href).catch(() => {});
        await page.evaluate(probeCandidates, { max: 80 }).catch(() => {}); // the same marks again
      } else if (dialogs) await page.keyboard.press('Escape').catch(() => {});
    }
  } finally {
    page.off('request', onRequest);
    page.off('download', onDownload);
    page.off('filechooser', onFileChooser);
    page.off('dialog', onDialog);
    account.ctx.off('page', onPopup);
    await page.unroute('**/api/**', noWrites).catch(() => {});
  }
}

async function walk(account, uiDeadline) {
  account.done = new Set();
  const queue = [...new Set(account.links)];
  const queued = new Set(queue);
  const from = new Map(); // a link → the page it was found on
  while (queue.length && account.pages < MAX_PAGES && Date.now() < uiDeadline) {
    const href = queue.shift();
    const here = matchRoute(href, patterns)?.pattern ?? href;
    for (const l of await visit(account, href, uiDeadline, from.get(href))) {
      if (queued.has(l)) continue;
      queued.add(l);
      from.set(l, here);
      queue.push(l);
    }
  }
  // Pages left unopened: the report says why, so a short walk is never read as a clean one.
  if (queue.length)
    account.limit =
      account.pages >= MAX_PAGES
        ? `حد الصفحات (${MAX_PAGES})، بقي ${queue.length} رابط`
        : `انتهى وقت الصفحات، بقي ${queue.length} رابط`;
}

async function walkGuest(browser) {
  const ctx = await browser.newContext({ locale: 'ar-SA', timezoneId: 'Asia/Riyadh', viewport: DESKTOP });
  try {
    const page = await ctx.newPage();
    const col = newCol();
    page.on(
      'console',
      (m) => m.type() === 'error' && !/^Failed to load resource/.test(m.text()) && col.console.push(m.text()),
    );
    page.on('pageerror', (e) => col.pageErrors.push(String(e?.message ?? e)));
    for (const path of GUEST_PATHS) {
      col.console.length = 0;
      col.pageErrors.length = 0;
      await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
      await settle(page);
      stats.pages++;
      const c = {
        pattern: path,
        href: path,
        account: '(بدون دخول)',
        fromMenu: false,
        width: DESKTOP.width,
        expectMain: false,
      };
      loadFindings(col, c);
      textFindings(await page.evaluate(scanPage, { routeErrorTitle: ROUTE_ERROR }), c);
    }
  } finally {
    await ctx.close();
  }
}

async function pool(items, fn) {
  const left = [...items];
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, left.length) }, async () => {
      for (let a = left.shift(); a; a = left.shift()) await fn(a);
    }),
  );
}

// ---------- the API ----------
function listApiRoutes() {
  const file = option('routes');
  if (file) return JSON.parse(readFileSync(resolve(root, file), 'utf8'));
  const r = spawnSync(
    'pnpm',
    ['--filter', '@eayni/api', 'exec', 'tsx', '../../scripts/qa-sweep/api-routes.ts'],
    {
      cwd: root,
      env: { ...process.env, NODE_ENV: 'test' },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const text = r.stdout ?? '';
  const start = text.indexOf('[');
  if (r.status !== 0 || start < 0) throw new Error(`check:qa: could not list the API routes\n${r.stderr}`);
  // api-routes.ts prints one JSON array (after whatever pnpm writes first).
  return JSON.parse(text.slice(start));
}
const SKIP_API = (p) => /^\/api\/v1\/(auth|files\/local)(\/|$)/.test(p);
const globalIds = new Map(); // list path → a record id some account could read

async function request(account, method, path, data) {
  const go = () =>
    account.ctx.request.fetch(BASE + path, {
      method,
      data,
      headers: { Origin: BASE }, // as a browser sends it (DECISIONS §48 «CSRF»)
      failOnStatusCode: false,
      maxRedirects: 0,
      timeout: 20000,
    });
  let res;
  try {
    res = await go();
    if (res.status() === 401) {
      const code = (await res.json().catch(() => ({})))?.error?.code;
      if (
        /session_(idle|expired|revoked)|mfa_required|mfa_enrollment_required/.test(code ?? '') &&
        !(await signIn(account.ctx, account))
      )
        res = await go();
    }
  } catch {
    return { status: 0, res: null };
  }
  return { status: res.status(), res };
}

function fillPath(route, account) {
  return route.path.replace(/:([A-Za-z]+)/g, (_m, name, offset) => {
    const prefix = route.path.slice(0, offset - 1);
    const id = account.ids.get(prefix) ?? globalIds.get(prefix);
    return /(?:^id$|Id$|^cid$)/.test(name) && id ? id : paramValue(name);
  });
}

async function sweepGets(account, gets, deadline, withParams) {
  for (const route of gets) {
    if (Date.now() > deadline) {
      account.apiLimit = 'انتهى وقت الـAPI قبل آخر مسار قراءة';
      return;
    }
    const hasParam = route.path.includes(':');
    if (hasParam !== withParams) continue;
    const path = fillPath(route, account);
    const { status, res } = await request(account, 'GET', path);
    stats.gets++;
    account.getStatus.set(route.path, status);
    if (!hasParam && status === 200 && res && /json/.test(res.headers()['content-type'] ?? '')) {
      const id = firstIdFrom(await res.json().catch(() => null));
      if (id) {
        account.ids.set(route.path, id);
        if (!globalIds.has(route.path)) globalIds.set(route.path, id);
      }
    }
    const kind = classifyGet({ status, hasParam });
    let detail = String(status || 'مهلة');
    if (kind === 'get-5xx' && res)
      detail += ` — ${normalizeMessage((await res.text().catch(() => '')).slice(0, 160))}`;
    if (kind)
      add({
        area: apiArea(route.path),
        account: account.email,
        kind,
        where: `GET ${route.path}`,
        detail,
        example: path,
      });
    // Against the grants: a fixed route only (a record route's 403/404 is about the record, not the grant).
    if (!hasParam && route.resource && route.action && account.grants) {
      const g = classifyGrantedGet({ status, granted: account.grants.has(route.resource, route.action) });
      if (g)
        add({
          area: apiArea(route.path),
          account: account.email,
          kind: g,
          where: `GET ${route.path}`,
          detail: `${status} — الصلاحية ${route.resource}:${route.action} ${g === 'get-403-granted' ? 'عنده' : 'ما عنده'}`,
          example: path,
        });
    }
    // A record of a list this account may not read, answered in full: a read that skips the list's rule.
    if (hasParam && status === 200) {
      const parent = listOf(route.path);
      if (parent && account.getStatus.get(parent.list) === 403 && !account.ids.has(parent.list))
        add({
          area: apiArea(route.path),
          account: account.email,
          kind: 'read-past-list',
          where: `GET ${route.path}`,
          detail: `القائمة ${parent.list} 403 والسجل 200`,
          example: path,
        });
    }
  }
}

/**
 * The writes an account must be refused: a route with an `authorize()` grant the account lacks (`/auth/me`); a route
 * without one, when the account's GET of the same resource was refused. A route the account may do is never sent —
 * the sweep writes nothing on purpose.
 */
async function sweepWrites(account, writes, gets, deadline) {
  for (const route of writes) {
    if (Date.now() > deadline) {
      account.apiLimit = 'انتهى وقت الـAPI قبل آخر إجراء';
      return;
    }
    let why;
    if (route.resource && route.action && account.grants) {
      if (account.grants.has(route.resource, route.action)) continue;
      why = `بلا الصلاحية ${route.resource}:${route.action}`;
      stats.mutationsByGrant++;
    } else {
      const guard = guardFor(route, gets);
      if (!guard || account.getStatus.get(guard.path) !== 403) continue;
      why = `وقراءة ${guard.path} 403`;
    }
    const path = fillPath(route, account);
    const { status } = await request(account, route.method, path, {});
    stats.mutations++;
    const kind = classifyMutation({ status });
    if (kind)
      add({
        area: apiArea(route.path),
        account: account.email,
        kind,
        where: `${route.method} ${route.path}`,
        detail: `${status || 'مهلة'} — ${why}`,
        example: path,
      });
  }
}

// ---------- main ----------
async function main() {
  const startedAt = new Date().toISOString();
  const ping = await fetch(`${BASE}/api/health`).catch(() => null);
  if (!ping?.ok) {
    console.error(
      `check:qa: ${BASE}/api/health does not answer — start this worktree's server first (pnpm dev, after pnpm seed).`,
    );
    process.exit(1);
  }
  const accounts = await readDatabase();
  if (!accounts.length) {
    console.error('check:qa: no active account in the local database — run pnpm seed first.');
    process.exit(1);
  }
  const apiRoutes = flag('skip-api')
    ? []
    : listApiRoutes().filter((r) => r.authRequired && !SKIP_API(r.path));
  const gets = apiRoutes.filter((r) => r.method === 'GET').sort((a, b) => a.path.localeCompare(b.path));
  const writes = apiRoutes.filter((r) => r.method !== 'GET');
  console.log(
    `check:qa: ${BASE}, ${routes.static.length} fixed + ${routes.params.length} record pages, ${accounts.length} accounts, ${gets.length} GET and ${writes.length} write routes`,
  );
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  try {
    for (const a of accounts) {
      a.ids = new Map();
      a.getStatus = new Map();
    }
    if (!flag('skip-ui')) {
      await walkGuest(browser);
      const uiDeadline = Date.now() + UI_MS;
      await pool(accounts, async (a) => {
        if (Date.now() > uiDeadline) {
          a.note = a.note ?? 'ما بدأ (انتهى وقت الصفحات)';
          return;
        }
        await startAccount(browser, a);
        if (a.signedIn) await walk(a, uiDeadline);
        if (a.page) await a.page.close().catch(() => {});
      });
    }
    if (!flag('skip-api')) {
      const apiDeadline = Date.now() + API_MS;
      for (const a of accounts)
        if (!a.ctx) {
          await startAccount(browser, a);
          if (a.page) await a.page.close().catch(() => {});
        }
      const signed = accounts.filter((a) => a.signedIn);
      await pool(signed, (a) => sweepGets(a, gets, apiDeadline, false));
      await pool(signed, (a) => sweepGets(a, gets, apiDeadline, true));
      // The writes last: a permission hole would change the data the pages above read.
      await pool(signed, (a) => sweepWrites(a, writes, gets, apiDeadline));
    }
  } finally {
    for (const a of accounts)
      if (a.ctx) {
        await signOut(a.ctx);
        await a.ctx.close().catch(() => {});
      }
    await browser.close();
  }

  const groups = group(findings);
  const finishedAt = new Date().toISOString();
  const accountsOut = accounts.map((a) => ({
    email: a.email,
    signature: a.signature,
    signedIn: !!a.signedIn,
    pages: a.pages ?? 0,
    note: a.note,
    limit: [a.limit, a.apiLimit].filter(Boolean).join('؛ ') || undefined,
  }));
  const latin = [...latinWords.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 150)
    .map(([word, e]) => ({ word, count: e.count, pages: [...e.pages] }));
  const report = { baseUrl: BASE, startedAt, finishedAt, accounts: accountsOut, stats, groups, latin };
  const c = counts(groups);
  writeFileSync(
    join(OUT, 'qa-sweep.json'),
    JSON.stringify(
      {
        ...report,
        counts: { ...c, byArea: Object.fromEntries(c.byArea), byKind: Object.fromEntries(c.byKind) },
      },
      null,
      2,
    ),
  );
  let md = toMarkdown(report);
  md +=
    '\n## نص لاتيني آخر (للفرز اليدوي — غالباً بيانات العينة)\n\n| الكلمة | المرات | صفحات |\n|---|---|---|\n' +
    latin.map((l) => `| ${l.word} | ${l.count} | ${l.pages.join('، ')} |`).join('\n') +
    '\n';
  writeFileSync(join(OUT, 'qa-sweep.md'), md);
  console.log('\n' + md.split('\n## المشاكل')[0]);
  console.log(`check:qa: full report in ${join(OUT, 'qa-sweep.md')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
