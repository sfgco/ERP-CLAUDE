#!/usr/bin/env node
/**
 * `pnpm check:mobile` — the phone audit of the staff web app (docs/MOBILE_PLAN.md; DECISIONS §46; CLAUDE.md golden
 * rule 9). Opens every page at 375 and 390 pixels wide, signed in with one sample account of every role, and lists the
 * pages that scroll sideways, the touch targets under 44 pixels and the tables wider than the screen.
 *
 * Local tool, not part of the required CI check. It needs this worktree's dev server and its seeded database:
 *
 *   pnpm seed && pnpm dev          # in another terminal
 *   pnpm check:mobile              # report in .data/mobile-check/ (gitignored)
 *
 * The accounts are read from the local database (loopback only — the same rule as the seed): one active account per
 * distinct set of roles and department, signed in with the seed's sample password (`SEED_SAMPLE_PASSWORD`, default
 * the seed's). An account that must enrol a second factor is skipped unless `--enroll-mfa` is given: the audit then
 * enrols it on the local database and keeps the key in .data/mobile-check/ for the next run.
 *
 * Options:
 *   --base-url <url>      the web server (default http://localhost:<WEB_PORT of .env, else 5200>)
 *   --widths 375,390      the widths to measure
 *   --only <prefix>       only addresses starting with this prefix (e.g. /ops)
 *   --accounts a,b        only these e-mails
 *   --concurrency <n>     accounts audited at the same time (default 3)
 *   --max-pages <n>       stop after n pages (a quick look)
 *   --all-roles           measure a page once per account, not once per page
 *   --enroll-mfa          enrol the second factor where the account requires it (local database only)
 *   --out <dir>           where the report goes (default .data/mobile-check)
 */
import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageMetrics } from './mobile-check/measure.mjs';
import { GUEST_PATHS, areaOf, compilePatterns, matchRoute, parseRoutes } from './mobile-check/routes.mjs';
import { summarize, toMarkdown } from './mobile-check/report.mjs';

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
const PASSWORD = env.SEED_SAMPLE_PASSWORD || 'Sample12345!'; // the seed's local sample password (apps/api/src/seed.ts)
const MIN_TARGET = 44;
const PHONE_HEIGHT = 812;
const DB_NAME = env.DEV_DB_NAME || 'eayni';
mkdirSync(OUT, { recursive: true });

const ar = JSON.parse(readFileSync(join(root, 'apps/web/src/locales/ar/common.json'), 'utf8'));
const FORBIDDEN = ar.statusPage?.forbiddenTitle;
const NOT_FOUND = ar.statusPage?.notFoundTitle;

// ---------- the pages ----------
const routes = parseRoutes(readFileSync(join(root, 'apps/web/src/router.tsx'), 'utf8'));
const patterns = compilePatterns(routes);
const wanted = (path) => !ONLY || path.startsWith(ONLY);

// ---------- the accounts (local database only) ----------
function assertLocal(uri) {
  const host = new URL(uri.replace(/^mongodb(\+srv)?:\/\//, 'http://')).hostname;
  if (uri.startsWith('mongodb+srv://') || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host))
    throw new Error(`check:mobile reads accounts from the local database only — ${host} is not local`);
}
async function loadAccounts() {
  const uri = env.MONGODB_URI || `mongodb://127.0.0.1:27117/${DB_NAME}?directConnection=true`;
  assertLocal(uri);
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
      const signature = `${roles} · ${depts.get(String(u.departmentId)) ?? '—'}`;
      if (!seen.has(signature))
        seen.set(signature, { email: u.email, signature, dept: depts.get(String(u.departmentId)) });
    }
    // Broad roles first, so the shared pages are measured with the account that sees the most of them.
    return [...seen.values()].sort(
      (a, b) =>
        b.signature.split('+').length - a.signature.split('+').length || a.email.localeCompare(b.email),
    );
  } finally {
    await client.close();
  }
}

// ---------- second factor (RFC 6238, as otplib's authenticator: SHA-1, 6 digits, 30 s) ----------
const TOTP_FILE = join(OUT, `totp-${DB_NAME}.json`);
const totpKeys = existsSync(TOTP_FILE) ? JSON.parse(readFileSync(TOTP_FILE, 'utf8')) : {};
function base32(s) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase())
    bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
}
function totp(secret, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac('sha1', base32(secret)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextStep = () => sleep(30000 - (Date.now() % 30000) + 500);

async function signIn(ctx, account) {
  const post = (path, data) => ctx.request.post(`${BASE}/api/v1${path}`, { data, failOnStatusCode: false });
  const res = await post('/auth/login', { email: account.email, password: PASSWORD });
  if (!res.ok()) return `الدخول رُفض (${res.status()})`;
  const { mfa } = await res.json();
  if (mfa === 'enroll_required') {
    if (!ENROLL_MFA) return 'يحتاج تسجيل المصادق (--enroll-mfa)';
    const start = await post('/auth/mfa/enroll/start');
    if (!start.ok()) return `تعذر بدء المصادق (${start.status()})`;
    const { manualKey } = await start.json();
    const confirm = await post('/auth/mfa/enroll/confirm', { code: totp(manualKey) });
    if (!confirm.ok()) return `تعذر تفعيل المصادق (${confirm.status()})`;
    totpKeys[account.email] = manualKey;
    writeFileSync(TOTP_FILE, JSON.stringify(totpKeys, null, 2));
  } else if (mfa === 'required') {
    const key = totpKeys[account.email];
    if (!key) return 'المصادق مسجّل يدوياً (المفتاح غير محفوظ)';
    let ok = (await post('/auth/mfa/verify', { code: totp(key) })).ok();
    if (!ok) {
      await nextStep(); // the same code is never accepted twice
      ok = (await post('/auth/mfa/verify', { code: totp(key) })).ok();
    }
    if (!ok) return 'رُفض رمز المصادق';
  }
  return null;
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
let measuredCount = 0;
const keyOf = (pattern, account) =>
  ALL_ROLES || pattern === '/' ? `${pattern} @ ${account.email}` : pattern;
const note = (pattern, account, outcome) => {
  if (!attempts.has(pattern)) attempts.set(pattern, []);
  attempts.get(pattern).push({ account: account.email, ...outcome });
};

async function visit(page, account, href, onLinks) {
  const route = matchRoute(href, patterns);
  if (!route || !wanted(href)) return;
  const key = keyOf(route.pattern, account);
  if (results.has(key) || reserved.has(key) || measuredCount >= MAX_PAGES) return;
  if (attempts.get(route.pattern)?.some((a) => a.account === account.email)) return;
  reserved.add(key);
  try {
    await page.setViewportSize({ width: WIDTHS[0], height: PHONE_HEIGHT });
    const outcome = await open(page, href);
    if (outcome.kind !== 'ok') {
      note(route.pattern, account, outcome);
      return;
    }
    const widths = await measure(page);
    measuredCount++;
    account.measured = (account.measured ?? 0) + 1;
    results.set(key, {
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
}

async function auditAccount(browser, device, account) {
  const ctx = await browser.newContext({ ...device, locale: 'ar-SA', timezoneId: 'Asia/Riyadh' });
  try {
    const failed = await signIn(ctx, account);
    if (failed) {
      account.note = failed;
      return;
    }
    account.signedIn = true;
    const page = await ctx.newPage();
    // The menu: opened wide with every department group expanded, so every link the role has is on the page.
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, '/');
    for (const b of await page.$$('aside button[aria-expanded="false"]')) await b.click().catch(() => {});
    const queue = ['/', ...(await linksOf(page))];
    const queued = new Set(queue);
    const push = (links) => {
      for (const l of links) {
        if (queued.has(l)) continue;
        queued.add(l);
        queue.push(l);
      }
    };
    while (queue.length && measuredCount < MAX_PAGES) await visit(page, account, queue.shift(), push);
  } finally {
    await ctx.close();
  }
}

/** Addresses no menu or page linked to: tried with the accounts of their department first, then the others. */
async function auditUnlinked(browser, device, accounts) {
  const left = routes.static.filter(
    (p) => wanted(p) && !results.has(p) && !attempts.get(p)?.some((a) => a.kind === 'redirect'),
  );
  for (const path of left) {
    if (measuredCount >= MAX_PAGES) break;
    const area = areaOf(path);
    const tried = new Set((attempts.get(path) ?? []).map((a) => a.account));
    const order = accounts
      .filter((a) => a.signedIn && !tried.has(a.email))
      .sort((a, b) => Number(!a.signature.includes(area)) - Number(!b.signature.includes(area)))
      .slice(0, 6);
    for (const account of order) {
      const ctx = await browser.newContext({ ...device, locale: 'ar-SA', timezoneId: 'Asia/Riyadh' });
      try {
        if (await signIn(ctx, account)) continue;
        const page = await ctx.newPage();
        await visit(page, account, path);
      } finally {
        await ctx.close();
      }
      if (results.has(keyOf(path, account))) break;
      if (attempts.get(path)?.some((a) => a.kind === 'redirect')) break;
    }
  }
}

async function auditGuest(browser, device) {
  const ctx = await browser.newContext({ ...device, locale: 'ar-SA', timezoneId: 'Asia/Riyadh' });
  try {
    const page = await ctx.newPage();
    for (const path of GUEST_PATHS.filter(wanted)) {
      await page.setViewportSize({ width: WIDTHS[0], height: PHONE_HEIGHT });
      await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
      await settle(page);
      results.set(path, {
        status: 'measured',
        path,
        pattern: path,
        area: areaOf(path),
        account: '(بدون دخول)',
        signature: '',
        widths: await measure(page),
      });
      measuredCount++;
    }
  } finally {
    await ctx.close();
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
  const accounts = await loadAccounts();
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
    const pool = [...accounts];
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, pool.length) }, async () => {
        for (let a = pool.shift(); a; a = pool.shift()) await auditAccount(browser, device, a);
      }),
    );
    await auditUnlinked(browser, device, accounts);
  } finally {
    await browser.close();
  }

  // Pages nobody could measure: why.
  const all = [...results.values()];
  const measuredPatterns = new Set(all.map((r) => r.pattern));
  for (const p of [...routes.static, ...routes.params].filter(wanted)) {
    if (measuredPatterns.has(p)) continue;
    const tries = attempts.get(p) ?? [];
    const redirect = tries.find((t) => t.kind === 'redirect');
    const error = tries.find((t) => t.kind === 'error');
    const status = redirect ? 'redirect' : error ? 'error' : tries.length ? 'forbidden' : 'not-reached';
    const reason = redirect
      ? `تحويل إلى ${redirect.to}`
      : error
        ? `خطأ: ${error.message}`
        : tries.length
          ? `لا صلاحية لأي حساب جُرّب (${tries.length})`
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
