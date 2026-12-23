#!/usr/bin/env node
/**
 * `pnpm check:mobile` — the phone audit of the staff web app (docs/MOBILE_PLAN.md; DECISIONS §46; CLAUDE.md golden
 * rule 9). Opens every page at 375 and 390 pixels wide, signed in with one sample account of every set of roles, and
 * lists the pages that scroll sideways, the touch targets under 44 pixels and the tables wider than the screen.
 *
 * Local tool, not part of the required CI check. It needs this worktree's dev server and its seeded database, and runs
 * against this machine only (the server and the database must be loopback addresses — the seed's own rule):
 *
 *   pnpm seed && pnpm dev          # in another terminal
 *   pnpm check:mobile              # report in .data/mobile-check/ (gitignored)
 *
 * The accounts are read from the local database: one active account per distinct set of roles and department, signed
 * in with the seed's sample password (`SEED_SAMPLE_PASSWORD`, default the seed's). An account that must enrol a second
 * factor is skipped unless `--enroll-mfa` is given: the audit then enrols it on the local database (after checking the
 * server signed in the same user the database holds) and keeps the key in .data/mobile-check/ for the next run.
 *
 * Who measures a page: first an account of the department that owns it (staff before managers, so the field staff's
 * pages are measured as the field staff sees them), then any account for what is left; the home page once per account.
 *
 * Options:
 *   --base-url <url>      the web server (default http://localhost:<WEB_PORT of .env, else 5200>; loopback only)
 *   --widths 375,390      the widths to measure
 *   --only <prefix>       only addresses starting with this prefix (e.g. /ops)
 *   --accounts a,b        only these e-mails
 *   --concurrency <n>     accounts audited at the same time (default 3)
 *   --max-pages <n>       stop after n pages (a quick look)
 *   --all-roles           measure a page once per account, not once per page
 *   --enroll-mfa          enrol the second factor where the account requires it (local database only)
 *   --out <dir>           where the report goes (default .data/mobile-check)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageMetrics, pageRefused } from './mobile-check/measure.mjs';
import { GUEST_PATHS, areaOf, compilePatterns, matchRoute, parseRoutes } from './mobile-check/routes.mjs';
import { summarize, toMarkdown } from './mobile-check/report.mjs';
import {
  assertLocalMongo,
  assertLoopbackUrl,
  departmentOfArea,
  refusalTexts,
  totp,
} from './mobile-check/util.mjs';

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
assertLoopbackUrl(BASE);
const WIDTHS = option('widths', '375,390')
  .split(',')
  .map(Number)
  .filter((n) => n > 0);
const ONLY = option('only');
const ONLY_ACCOUNTS = option('accounts')
  ?.split(',')
  .map((s) => s.trim().toLowerCase());
const CONCURRENCY = Math.max(1, Number(option('concurrency', '3')));
const MAX_PAGES = Number(option('max-pages', '0')) || Infinity;
const ALL_ROLES = flag('all-roles');
const ENROLL_MFA = flag('enroll-mfa');
const OUT = resolve(root, option('out', '.data/mobile-check'));
// The keys of second factors the audit enrolled always stay in the gitignored .data/, whatever --out says.
const KEYS_DIR = join(root, '.data/mobile-check');
const PASSWORD = env.SEED_SAMPLE_PASSWORD || 'Sample12345!'; // the seed's local sample password (apps/api/src/seed.ts)
const ADMIN_EMAIL = (env.SEED_ADMIN_EMAIL || 'admin@eayni.local').toLowerCase(); // the seed's local admin (config.ts)
const ADMIN_PASSWORD = env.SEED_ADMIN_PASSWORD || 'Admin12345!';
const MIN_TARGET = 44;
const PHONE_HEIGHT = 812;
const DB_NAME = env.DEV_DB_NAME || 'eayni';
mkdirSync(OUT, { recursive: true });
mkdirSync(KEYS_DIR, { recursive: true });

const ar = JSON.parse(readFileSync(join(root, 'apps/web/src/locales/ar/common.json'), 'utf8'));
const FORBIDDEN = ar.statusPage?.forbiddenTitle;
const NOT_FOUND = ar.statusPage?.notFoundTitle;
const REFUSALS = refusalTexts(ar);

// ---------- the pages ----------
const routes = parseRoutes(readFileSync(join(root, 'apps/web/src/router.tsx'), 'utf8'));
const patterns = compilePatterns(routes);
const wanted = (path) => !ONLY || path.startsWith(ONLY);
/** Pages reached in a state, not by a link: the second factor, the forced password change, the reset link. */
const STATE_PATHS = ['/mfa', '/change-password', '/reset-password', '/invite/:token'];
const INVITE_PATTERN = '/invite/:token';

// ---------- the accounts and record addresses (local database only) ----------
async function readDatabase() {
  const uri = env.MONGODB_URI || `mongodb://127.0.0.1:27117/${DB_NAME}?directConnection=true`;
  assertLocalMongo(uri);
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
      const roleNames = (u.roles ?? []).map((r) => r.role);
      const roles = (u.roles ?? [])
        .map((r) => r.role + (r.departmentId ? `(${depts.get(String(r.departmentId)) ?? '?'})` : ''))
        .sort()
        .join(' + ');
      const dept = depts.get(String(u.departmentId)) ?? null;
      const signature = `${roles} · ${dept ?? '—'}`;
      if (!seen.has(signature))
        seen.set(signature, {
          id: String(u._id),
          email: u.email,
          signature,
          dept,
          roles: roleNames.length,
          manager: roleNames.some(
            (r) => r === 'department_manager' || r.endsWith('_manager') || r === 'executive',
          ),
        });
    }
    // Staff before managers, and the plainest staff account first (the field staff before an officer), so the
    // phone's main users measure their pages first; then by e-mail.
    const accounts = [...seen.values()].sort(
      (a, b) => Number(a.manager) - Number(b.manager) || a.roles - b.roles || a.email.localeCompare(b.email),
    );
    // Record addresses no page links to with <a>: a container's QR page.
    const container = await db.collection('opscontainers').findOne({}, { projection: { qrToken: 1 } });
    const extra = container?.qrToken ? [`/ops/c/${container.qrToken}`] : [];
    // The seed's admin, for its forced password change: its id, so the server is checked to be on this database.
    const admin = await db.collection('users').findOne({ email: ADMIN_EMAIL }, { projection: { _id: 1 } });
    return { accounts, extra, adminId: admin ? String(admin._id) : null };
  } finally {
    await client.close();
  }
}

// ---------- signing in ----------
const KEYS_FILE = join(KEYS_DIR, `totp-${DB_NAME}.json`);
const totpKeys = existsSync(KEYS_FILE) ? JSON.parse(readFileSync(KEYS_FILE, 'utf8')) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextStep = () => sleep(30000 - (Date.now() % 30000) + 500);
// The API refuses a write that carries the session cookie but no Origin (DECISIONS §48 «CSRF»); a browser sends it,
// Playwright's request context does not.
const post = (ctx, path, data) =>
  ctx.request.post(`${BASE}/api/v1${path}`, { data, headers: { Origin: BASE }, failOnStatusCode: false });

/** Signs the context in; returns null, or why it could not. With `stopAtMfa` it returns once a second factor is asked. */
async function signIn(ctx, account, { password = PASSWORD, stopAtMfa = false } = {}) {
  const res = await post(ctx, '/auth/login', { email: account.email, password });
  if (!res.ok()) return `الدخول رُفض (${res.status()})`;
  const { mfa, user } = await res.json();
  if (account.id && user?.id !== account.id) return 'الخادم ليس على قاعدة البيانات المحلية نفسها';
  if (mfa === 'none') return null;
  if (stopAtMfa) return `mfa:${mfa}`;
  if (mfa === 'enroll_required') {
    if (!ENROLL_MFA) return 'يحتاج تسجيل المصادق (--enroll-mfa)';
    const start = await post(ctx, '/auth/mfa/enroll/start');
    if (!start.ok()) return `تعذر بدء المصادق (${start.status()})`;
    const { manualKey } = await start.json();
    const confirm = await post(ctx, '/auth/mfa/enroll/confirm', { code: totp(manualKey) });
    if (!confirm.ok()) return `تعذر تفعيل المصادق (${confirm.status()})`;
    totpKeys[account.email] = manualKey;
    writeFileSync(KEYS_FILE, JSON.stringify(totpKeys, null, 2));
    return null;
  }
  const key = totpKeys[account.email];
  if (!key) return 'المصادق مسجّل يدوياً (المفتاح غير محفوظ)';
  for (let i = 0; i < 2; i++) {
    const r = await post(ctx, '/auth/mfa/verify', { code: totp(key) });
    if (r.ok()) return null;
    if (r.status() === 429) return 'رمز المصادق: محاولات كثيرة (429)';
    await nextStep(); // the same code is never accepted twice
  }
  return 'رُفض رمز المصادق';
}
async function signOut(ctx) {
  await post(ctx, '/auth/logout').catch(() => {});
}

// ---------- one page ----------
async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
  await page
    .waitForFunction(
      // eslint-disable-next-line no-undef -- runs in the browser
      () => ![...document.querySelectorAll('.animate-spin')].some((e) => e.getBoundingClientRect().width > 0),
      null,
      { timeout: 8000 },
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
async function measure(page) {
  const widths = {};
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: PHONE_HEIGHT });
    await page.waitForTimeout(250);
    widths[w] = await page.evaluate(pageMetrics, MIN_TARGET);
  }
  return widths;
}
async function linksOf(page) {
  const hrefs = await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')));
  return [
    ...new Set(hrefs.filter((h) => h && h.startsWith('/') && !h.startsWith('//') && !h.startsWith('/api'))),
  ];
}

// ---------- the audit ----------
const results = new Map(); // key → result
const reserved = new Set();
const attempts = new Map(); // pattern → [{ account, kind, to }]
const measuredPatterns = new Set();
let measuredCount = 0;
const keyOf = (pattern, account) =>
  ALL_ROLES || pattern === '/' ? `${pattern} @ ${account.email}` : pattern;
const note = (pattern, account, outcome) => {
  if (!attempts.has(pattern)) attempts.set(pattern, []);
  attempts.get(pattern).push({ account: account.email, ...outcome });
};
const triedBy = (pattern, account) => attempts.get(pattern)?.some((a) => a.account === account.email);
/** A page an account owns in the first pass: its own department's pages and the shared areas (portal, home…). */
const ownPage = (account, pattern) => {
  const dept = departmentOfArea(areaOf(pattern));
  return dept === null || dept === account.dept;
};
const recordMeasured = (key, result) => {
  measuredCount++;
  measuredPatterns.add(result.pattern);
  results.set(key, result);
};

/** Opens one address; 'busy' when another account is measuring the same page right now. */
async function visit(account, href, onLinks) {
  const route = matchRoute(href, patterns);
  if (!route || !wanted(href)) return 'skip';
  const key = keyOf(route.pattern, account);
  const page = account.page;
  if (results.has(key)) {
    // Measured by another account: still opened once by this one while record pages are unreached, for the links
    // this role sees on it (a list shows each role its own records).
    if (
      onLinks &&
      !route.param &&
      !account.seen.has(route.pattern) &&
      routes.params.some((p) => !measuredPatterns.has(p))
    ) {
      account.seen.add(route.pattern);
      try {
        if ((await open(page, href)).kind === 'ok') onLinks(await linksOf(page));
      } catch {
        /* a page that fails to open only gives no links */
      }
    }
    return 'skip';
  }
  if (measuredCount >= MAX_PAGES || triedBy(route.pattern, account)) return 'skip';
  if (reserved.has(key)) return 'busy';
  reserved.add(key);
  account.seen.add(route.pattern);
  try {
    await page.setViewportSize({ width: WIDTHS[0], height: PHONE_HEIGHT });
    let outcome = await open(page, href);
    if (outcome.kind === 'redirect' && ['/login', '/mfa'].includes(outcome.to)) {
      // The session ended (the idle timeout between passes): sign in again and try once more.
      const again = await signIn(account.ctx, account);
      if (again) {
        note(route.pattern, account, { kind: 'error', message: `انتهت الجلسة: ${again}` });
        return 'done';
      }
      outcome = await open(page, href);
    }
    if (outcome.kind !== 'ok') {
      note(route.pattern, account, outcome);
      if (outcome.kind === 'redirect' && onLinks) onLinks(await linksOf(page));
      return 'done';
    }
    const widths = await measure(page);
    account.measured = (account.measured ?? 0) + 1;
    recordMeasured(key, {
      status: 'measured',
      path: href,
      pattern: route.pattern,
      area: areaOf(route.pattern),
      account: account.email,
      signature: account.signature,
      widths,
    });
    if (onLinks) onLinks(await linksOf(page));
    process.stdout.write(`  ${account.email.padEnd(28)} ${href}\n`);
  } catch (err) {
    note(route.pattern, account, { kind: 'error', message: String(err?.message ?? err).split('\n')[0] });
  } finally {
    reserved.delete(key);
  }
  return 'done';
}

/** Crawls from the account's menu and links; `allow` decides which pages it measures in this pass. */
async function crawl(account, allow) {
  const queue = [...account.links];
  const queued = new Set(queue);
  const push = (links) => {
    for (const l of links) {
      if (!account.links.includes(l)) account.links.push(l);
      if (queued.has(l)) continue;
      queued.add(l);
      queue.push(l);
    }
  };
  const retries = new Map();
  while (queue.length && measuredCount < MAX_PAGES) {
    const href = queue.shift();
    const route = matchRoute(href, patterns);
    if (!route || !allow(route.pattern)) continue;
    if ((await visit(account, href, push)) === 'busy') {
      // Another account holds it: try again later (it may be refused there and be this account's to measure).
      const n = (retries.get(href) ?? 0) + 1;
      retries.set(href, n);
      if (n <= 5) {
        queue.push(href);
        await sleep(400);
      }
    }
  }
}

async function startAccount(browser, device, account) {
  account.ctx = await browser.newContext({ ...device, locale: 'ar-SA', timezoneId: 'Asia/Riyadh' });
  const failed = await signIn(account.ctx, account);
  if (failed) {
    account.note = failed;
    await account.ctx.close();
    account.ctx = null;
    return;
  }
  account.signedIn = true;
  account.seen = new Set();
  account.page = await account.ctx.newPage();
  // The menu: opened wide with every department group expanded, so every link the role has is on the page.
  await account.page.setViewportSize({ width: 1280, height: 900 });
  await open(account.page, '/');
  for (const b of await account.page.$$('aside button[aria-expanded="false"]'))
    await b.click().catch(() => {});
  account.links = ['/', ...(await linksOf(account.page))];
}

async function pool(items, fn) {
  const left = [...items];
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, left.length) }, async () => {
      for (let a = left.shift(); a; a = left.shift()) await fn(a);
    }),
  );
}

/** Addresses no menu or page linked to: tried with the accounts of their department first, then the others. */
async function auditUnlinked(accounts, extra) {
  const left = [...routes.static, ...extra].filter(
    (p) => wanted(p) && !measuredPatterns.has(matchRoute(p, patterns)?.pattern ?? p),
  );
  for (const path of left) {
    if (measuredCount >= MAX_PAGES) break;
    const pattern = matchRoute(path, patterns)?.pattern ?? path;
    const dept = departmentOfArea(areaOf(pattern));
    // The department's own accounts first, then managers (they reach more of the shared pages), then the others.
    const order = accounts
      .filter((a) => a.signedIn && !triedBy(pattern, a))
      .sort(
        (a, b) => Number(a.dept !== dept) - Number(b.dept !== dept) || Number(b.manager) - Number(a.manager),
      )
      .slice(0, 8);
    for (const account of order) {
      await visit(account, path);
      if (measuredPatterns.has(pattern)) break;
    }
  }
}

async function auditGuest(browser, device) {
  const ctx = await browser.newContext({ ...device, locale: 'ar-SA', timezoneId: 'Asia/Riyadh' });
  try {
    const page = await ctx.newPage();
    for (const path of [...GUEST_PATHS, '/reset-password'].filter(wanted)) {
      await page.setViewportSize({ width: WIDTHS[0], height: PHONE_HEIGHT });
      await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
      await settle(page);
      recordMeasured(path, stateResult(path, '(بدون دخول)', await measure(page)));
    }
    // The invitation page is opened on the employee's phone (DECISIONS §49). Without a live personal link the audit
    // measures the view every link that does not work gets — the same page frame and layout.
    if (wanted(INVITE_PATTERN)) {
      await page.setViewportSize({ width: WIDTHS[0], height: PHONE_HEIGHT });
      await page.goto(`${BASE}/invite/audit-link-that-does-not-work`, { waitUntil: 'domcontentloaded' });
      await settle(page);
      const result = stateResult(INVITE_PATTERN, '(بدون دخول — رابط لا يعمل)', await measure(page));
      recordMeasured(INVITE_PATTERN, result);
    }
  } finally {
    await ctx.close();
  }
}
const stateResult = (path, account, widths) => ({
  status: 'measured',
  path,
  pattern: path,
  area: areaOf(path),
  account,
  signature: '',
  widths,
});

/** The second factor's page (an account that has one, before it is given) and the forced password change (the admin). */
async function auditStatePages(browser, device, accounts, adminId) {
  // Only an account whose key the audit holds: opening /mfa for an account still to enrol would start an enrolment.
  const mfaAccount = accounts.find((a) => a.signedIn && totpKeys[a.email]);
  // The seed's admin must change its password first; it also needs a second factor, enrolled only with --enroll-mfa.
  const tries = [
    { path: '/mfa', account: mfaAccount, password: PASSWORD, stopAtMfa: true },
    {
      path: '/change-password',
      account:
        adminId && (!ONLY_ACCOUNTS || ONLY_ACCOUNTS.includes(ADMIN_EMAIL))
          ? { id: adminId, email: ADMIN_EMAIL }
          : null,
      password: ADMIN_PASSWORD,
      stopAtMfa: false,
    },
  ];
  for (const { path, account, password, stopAtMfa } of tries) {
    if (!account || !wanted(path)) continue;
    const ctx = await browser.newContext({ ...device, locale: 'ar-SA', timezoneId: 'Asia/Riyadh' });
    try {
      const why = await signIn(ctx, account, { password, stopAtMfa });
      if (why && !why.startsWith('mfa:')) {
        note(path, account, { kind: 'error', message: why });
        continue;
      }
      const page = await ctx.newPage();
      await page.setViewportSize({ width: WIDTHS[0], height: PHONE_HEIGHT });
      await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
      await settle(page);
      const at = new URL(page.url()).pathname;
      if (at !== path) {
        note(path, account, { kind: 'redirect', to: at });
        continue;
      }
      recordMeasured(path, stateResult(path, account.email, await measure(page)));
    } finally {
      await signOut(ctx);
      await ctx.close();
    }
  }
}

async function main() {
  const startedAt = new Date().toISOString();
  const ping = await fetch(`${BASE}/api/health`).catch(() => null);
  if (!ping?.ok) {
    console.error(
      `check:mobile: ${BASE}/api/health does not answer — start this worktree's server first (pnpm dev, after pnpm seed).`,
    );
    process.exit(1);
  }
  const { accounts, extra, adminId } = await readDatabase();
  if (!accounts.length) {
    console.error('check:mobile: no active account in the local database — run pnpm seed first.');
    process.exit(1);
  }
  console.log(
    `check:mobile: ${BASE}, ${routes.static.length} fixed + ${routes.params.length} record pages, ${accounts.length} accounts, widths ${WIDTHS.join('/')}`,
  );
  const { chromium, devices } = require('playwright');
  const browser = await chromium.launch();
  // A phone: touch, mobile viewport rules and a phone browser's user agent; the width is set per measurement.
  const device = {
    ...devices['Pixel 7'],
    viewport: { width: WIDTHS[0], height: PHONE_HEIGHT },
    deviceScaleFactor: 1,
  };
  try {
    await auditGuest(browser, device);
    // Pass 1: each account measures its own department's pages and the shared areas.
    await pool(accounts, async (a) => {
      await startAccount(browser, device, a);
      if (a.signedIn) await crawl(a, (p) => ownPage(a, p));
    });
    // Pass 2: whatever is left, by any account that reaches it.
    await pool(
      accounts.filter((a) => a.signedIn),
      (a) => crawl(a, () => true),
    );
    await auditUnlinked(accounts, extra);
    await auditStatePages(browser, device, accounts, adminId);
  } finally {
    for (const a of accounts)
      if (a.ctx) {
        await signOut(a.ctx);
        await a.ctx.close();
      }
    await browser.close();
  }
  for (const a of accounts) {
    delete a.ctx;
    delete a.page;
    delete a.links;
  }

  // Pages nobody could measure: why.
  const all = [...results.values()];
  for (const p of [...routes.static, ...routes.params, ...STATE_PATHS].filter(wanted)) {
    if (measuredPatterns.has(p)) continue;
    const tries = attempts.get(p) ?? [];
    const redirect = tries.find((t) => t.kind === 'redirect');
    const refused = tries.filter((t) => ['forbidden', 'refused', 'not-found'].includes(t.kind));
    const error = tries.find((t) => t.kind === 'error');
    // A redirect is the page's answer for the accounts it serves (an old address, the QR page), whatever others got.
    const status = redirect ? 'redirect' : refused.length ? 'forbidden' : error ? 'error' : 'not-reached';
    const reason = redirect
      ? `تحويل إلى ${redirect.to}`
      : refused.length
        ? `لا صلاحية لأي حساب جُرّب (${refused.length})`
        : error
          ? `خطأ: ${error.message}`
          : p.includes(':')
            ? 'ما فيه رابط لسجل من بيانات العينة'
            : 'ما جُرّبت';
    all.push({ status, path: p, pattern: p, area: areaOf(p), note: reason, widths: {} });
  }

  const finishedAt = new Date().toISOString();
  const report = { baseUrl: BASE, widths: WIDTHS, startedAt, finishedAt, accounts, results: all };
  writeFileSync(
    join(OUT, 'mobile-audit.json'),
    JSON.stringify({ ...report, summary: summarize(all) }, null, 2),
  );
  const md = toMarkdown(report);
  writeFileSync(join(OUT, 'mobile-audit.md'), md);
  console.log('\n' + md.split('\n## الصفحات')[0]);
  console.log(`check:mobile: full report in ${join(OUT, 'mobile-audit.md')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
