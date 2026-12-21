import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';

/**
 * The phone audit `pnpm check:mobile` (scripts/check-mobile.mjs, docs/MOBILE_PLAN.md; DECISIONS §46) reads the pages
 * from the router: if the router's shape changes so that the audit finds no pages, or finds the wrong ones, this fails.
 */
const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const router = readFileSync(join(repo, 'apps/web/src/router.tsx'), 'utf8');

interface Pattern {
  pattern: string;
  param: boolean;
}
interface RoutesApi {
  GUEST_PATHS: string[];
  parseRoutes(source: string): { static: string[]; params: string[] };
  compilePatterns(r: { static: string[]; params: string[] }): Pattern[];
  matchRoute(href: string, patterns: Pattern[]): Pattern | null;
  areaOf(path: string): string;
  areaName(key: string): string;
}
interface Metrics {
  overflowPx: number;
  smallCount: number;
  wideTables: number;
  culprits: string[];
  small: string[];
  tables: string[];
}
interface ReportApi {
  summarize(results: unknown[]): {
    area: string;
    pages: number;
    overflow: number;
    small: number;
    table: number;
    clean: number;
    state: string;
  }[];
  toMarkdown(report: unknown): string;
}
const load = <T>(file: string): Promise<T> =>
  import(/* @vite-ignore */ join(repo, 'scripts/mobile-check', file));

describe('check:mobile — the pages from the router', () => {
  it('finds the fixed and the record pages, without the guest, error and server addresses', async () => {
    const r = await load<RoutesApi>('routes.mjs');
    const { static: fixed, params } = r.parseRoutes(router);
    expect(fixed.length).toBeGreaterThan(200);
    expect(params.length).toBeGreaterThan(30);
    expect(fixed).toContain('/');
    expect(fixed).toContain('/notifications');
    expect(fixed).toContain('/tasks');
    expect(params).toContain('/tickets/:id');
    for (const p of [
      '*',
      '/api/*',
      '/login',
      '/forgot-password',
      '/mfa',
      '/change-password',
      '/reset-password',
    ])
      expect([...fixed, ...params]).not.toContain(p);
    expect(r.GUEST_PATHS).toEqual(['/login', '/forgot-password']);
    expect(fixed.every((p) => p.startsWith('/') && !p.includes(':'))).toBe(true);
  });

  it('matches an address to its page: the fixed page before the record page, query and trailing slash ignored', async () => {
    const r = await load<RoutesApi>('routes.mjs');
    const patterns = r.compilePatterns(r.parseRoutes(router));
    expect(r.matchRoute('/tasks/board', patterns)?.pattern).toBe('/tasks/board');
    expect(r.matchRoute('/tasks/abc123', patterns)?.pattern).toBe('/tasks/:id');
    expect(r.matchRoute('/tickets/65f0?tab=x#y', patterns)?.pattern).toBe('/tickets/:id');
    expect(r.matchRoute('/notifications/', patterns)?.pattern).toBe('/notifications');
    expect(r.matchRoute('/no-such-page/at-all', patterns)).toBeNull();
  });

  it('names every area of the router in Arabic', async () => {
    const r = await load<RoutesApi>('routes.mjs');
    const { static: fixed, params } = r.parseRoutes(router);
    const areas = new Set([...fixed, ...params].map(r.areaOf));
    for (const a of areas) expect(r.areaName(a), a).toMatch(/[\u0600-\u06FF]/);
  });
});

interface UtilApi {
  assertLoopbackUrl(url: string): void;
  assertLocalMongo(uri: string): void;
  totp(secret: string, at?: number, digits?: number): string;
  departmentOfArea(area: string): string | null;
  refusalTexts(locale: unknown): string[];
}

describe('check:mobile — this machine only, and the second factor', () => {
  it('refuses a server or a database that is not this machine', async () => {
    const u = await load<UtilApi>('util.mjs');
    for (const ok of ['http://localhost:5200', 'http://127.0.0.1:5220', 'http://[::1]:5200'])
      expect(() => u.assertLoopbackUrl(ok)).not.toThrow();
    for (const bad of [
      'https://staging.example.com',
      'http://localhost.evil.com',
      'http://10.0.0.5:5200',
      'not a url',
    ])
      expect(() => u.assertLoopbackUrl(bad)).toThrow();
    for (const ok of [
      'mongodb://127.0.0.1:27117/eayni?directConnection=true',
      'mongodb://localhost/x',
      'mongodb://u:p@127.0.0.1/x',
    ])
      expect(() => u.assertLocalMongo(ok)).not.toThrow();
    for (const bad of [
      'mongodb+srv://c.mongodb.net/x',
      'mongodb://db.example.com/x',
      'mongodb://127.0.0.1@evil.com/x',
    ])
      expect(() => u.assertLocalMongo(bad)).toThrow();
  });

  it('computes the RFC 6238 codes (SHA-1 test vectors)', async () => {
    const u = await load<UtilApi>('util.mjs');
    const key = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
    expect(u.totp(key, 59_000, 8)).toBe('94287082');
    expect(u.totp(key, 1_111_111_109_000, 8)).toBe('07081804');
    expect(u.totp(key, 59_000)).toBe('287082');
  });

  it("reads the app's refusal messages from the locale", async () => {
    const u = await load<UtilApi>('util.mjs');
    const texts = u.refusalTexts(ar);
    expect(texts).toContain(ar.errors.forbidden);
    expect(texts).toContain(ar.statusPage.forbiddenTitle);
    expect(texts).toContain(ar.bd.common.membersOnly);
    expect(texts.every((t) => t.length >= 8 && !t.includes('{{'))).toBe(true);
  });

  it('knows which department owns an area, by its code', async () => {
    const u = await load<UtilApi>('util.mjs');
    expect(u.departmentOfArea('bd')).toBe('business_development');
    expect(u.departmentOfArea('it')).toBe('it');
    expect(u.departmentOfArea('sustainability')).toBe('sustainability');
    expect(u.departmentOfArea('tasks')).toBeNull();
    expect(u.departmentOfArea('')).toBeNull();
  });
});

describe('check:mobile — the report', () => {
  const ok: Metrics = { overflowPx: 0, smallCount: 0, wideTables: 0, culprits: [], small: [], tables: [] };
  const results = [
    {
      status: 'measured',
      path: '/ops',
      pattern: '/ops',
      area: 'ops',
      account: 'a@x',
      widths: { 375: { ...ok, overflowPx: 120, culprits: ['div «x» (500px)'] }, 390: ok },
    },
    {
      status: 'measured',
      path: '/ops/jobs',
      pattern: '/ops/jobs',
      area: 'ops',
      account: 'a@x',
      widths: { 375: ok, 390: ok },
    },
    {
      status: 'measured',
      path: '/sales',
      pattern: '/sales',
      area: 'sales',
      account: 'b@x',
      widths: { 375: { ...ok, smallCount: 3, small: ['button 30×30'] }, 390: ok },
    },
    {
      status: 'forbidden',
      path: '/admin/users',
      pattern: '/admin/users',
      area: 'admin',
      note: 'لا صلاحية',
      widths: {},
    },
  ];

  it('counts each page once per problem, at any width, worst area first', async () => {
    const rep = await load<ReportApi>('report.mjs');
    const rows = rep.summarize(results);
    expect(rows.map((r) => r.area)).toEqual(['ops', 'sales']);
    expect(rows[0]).toMatchObject({
      pages: 2,
      overflow: 1,
      small: 0,
      table: 0,
      clean: 1,
      state: 'يحتاج إصلاح',
    });
    expect(rows[1]).toMatchObject({ pages: 1, small: 1, clean: 0, state: 'أهداف لمس صغيرة' });
  });

  it('writes the areas, the pages with a problem, the pages not opened and the accounts', async () => {
    const rep = await load<ReportApi>('report.mjs');
    const md = rep.toMarkdown({
      results,
      accounts: [{ email: 'a@x', signature: 'employee · ops', signedIn: true, measured: 2 }],
      widths: [375, 390],
      startedAt: '2026-12-21T00:00:00.000Z',
      finishedAt: '2026-12-21T00:10:00.000Z',
      baseUrl: 'http://localhost:5200',
    });
    expect(md).toContain('| التشغيل | 2 | 1 | 0 | 0 | 1 | يحتاج إصلاح |');
    expect(md).toContain('`/ops` | a@x | 375 | 120px');
    expect(md).toContain('`/admin/users` | لا صلاحية');
    expect(md).toContain('| a@x | employee · ops | نعم | 2 |');
    expect(md).not.toContain('`/ops/jobs`');
  });

  it("lists the shell's small targets once, apart from the pages", async () => {
    const rep = await load<ReportApi>('report.mjs');
    const shell = { ...ok, shellSmall: ['button «فتح القائمة» 36×36'] };
    const md = rep.toMarkdown({
      results: [
        {
          status: 'measured',
          path: '/a',
          pattern: '/a',
          area: 'ops',
          account: 'a@x',
          widths: { 375: shell, 390: shell },
        },
        {
          status: 'measured',
          path: '/b',
          pattern: '/b',
          area: 'ops',
          account: 'a@x',
          widths: { 375: shell, 390: ok },
        },
      ],
      accounts: [],
      widths: [375, 390],
      startedAt: '2026-12-21T00:00:00.000Z',
      finishedAt: '2026-12-21T00:01:00.000Z',
      baseUrl: 'http://localhost:5200',
    });
    expect(md).toContain('| button «فتح القائمة» 36×36 | 2 |');
    expect(md).toContain('| التشغيل | 2 | 0 | 0 | 0 | 2 | سليم |');
  });
});
