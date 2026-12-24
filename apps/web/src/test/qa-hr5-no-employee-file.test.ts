import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../i18n';
import ar from '../locales/ar/common.json';
import type * as ApiModule from '@/lib/api';
import { PreferencesProvider } from '@/lib/preferences';
import { ToastProvider } from '@/shared/ui/Toast';
import { CanOpenProvider } from '@/shared/layout/guards';
import { DashboardPage } from '@/pages/DashboardPage';
import { ProfilePage } from '@/pages/me/ProfilePage';
import { MyFinanceTab } from '@/pages/me/FinanceTab';
import { MyCustodyTab } from '@/pages/me/CustodyTab';
import { MyWarningsTab } from '@/pages/me/WarningsTab';
import { AttendancePage } from '@/pages/me/AttendancePage';
import { MyPerformanceTab, MyRequestsTab } from '@/pages/me/ProfileTabs';
import { MyOffboardingPage } from '@/pages/me/OffboardingPage';
import { ReportsListPage } from '@/pages/reports/ReportsListPage';
import { hasEmployeeFile } from '@/lib/employeeFile';

/**
 * QA HR-5 (owner 2026-12-24) [EP §4, §5; DECISIONS §40 Q29]: an account with no employee file — the system admin — has no
 * «ملفي». Its menu tabs leave (portalNav.test.ts), its home has no file-backed card or quick action, and a «ملفي» page
 * opened by its address shows one line and asks the file's endpoints nothing: no 404 «لا يوجد ملف موظف» in the network.
 * An employee with a file keeps every one of them. `/auth/me` says which (`hasEmployeeFile`, HR's own lookup).
 *
 * A server render builds every query a page mounts into the query cache without fetching; running the queryFn of each
 * query the page left enabled gives the exact endpoints the browser would ask on that page.
 */

type Grant = { resource: string; actions: string[]; scope: string };
const me = vi.hoisted(() => ({
  hasFile: false as boolean | undefined,
  employeeId: undefined as string | undefined,
  grants: [] as { resource: string; actions: string[]; scope: string }[],
}));
const asked = vi.hoisted(() => [] as string[]);

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({
    loading: false,
    user: {
      id: 'u-1',
      email: 'someone@eayni.local',
      displayNameAr: 'حساب تجريبي',
      roles: [{ role: 'employee' }],
      permissions: me.grants,
      status: 'active',
      mfaEnabled: false,
      mfaRequired: false,
      hasEmployeeFile: me.hasFile,
      employeeId: me.employeeId,
    },
    mfa: 'none',
    mustChangePassword: false,
    refresh: async () => {},
    login: async () => 'none',
    logout: async () => {},
    can: (resource: string, action: string) =>
      me.grants.some((g) => g.resource === resource && g.actions.includes(action)),
  }),
}));
vi.mock('@/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof ApiModule>();
  return {
    ...real,
    get: vi.fn(async (path: string) => {
      asked.push(path);
      return {};
    }),
  };
});

// What the seed's «employee» role holds for the portal — the system admin holds it too, beside «system_admin».
const own = (...keys: string[]): Grant[] =>
  keys.map((k) => {
    const [resource, action] = k.split(':');
    return { resource: resource!, actions: [action!], scope: 'own' };
  });
const EMPLOYEE = own(
  'hr.requests:create',
  'hr.requests:view',
  'tickets:view',
  'hr.offboarding:create',
  'hr.attendance:create',
  'hr.payslips:view',
  'hr.goals:view',
  'hr.training:view',
  'hr.discipline:view',
  'hr.custody:view',
  'hr.reports:view',
  'hr.reports:create',
  'tasks:view',
  'calendar:view',
  'news:view',
);

/** The endpoints «ملفي» reads from the employee file; each answers 404/400 «لا يوجد ملف موظف» without one. */
const FILE_ENDPOINTS = [
  '/hr/me',
  '/hr/me/change-requests',
  '/hr/me/custody',
  '/hr/employees/me',
  '/hr/discipline/me',
  '/hr/attendance/me',
  '/hr/attendance/me/days',
  '/hr/payslips/me',
  '/hr/performance/me',
  '/hr/training/me',
  '/me/offboarding',
];

/** Server-renders a page, then runs the queryFn of every query it left enabled: the endpoints the page would ask. */
async function open(
  el: ReactElement,
  data: [readonly unknown[], unknown][] = [],
): Promise<{ html: string; asked: string[] }> {
  asked.length = 0;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const [key, value] of data) qc.setQueryData(key, value);
  const html = renderToStaticMarkup(
    h(
      QueryClientProvider,
      { client: qc },
      h(
        PreferencesProvider,
        null,
        h(ToastProvider, null, h(MemoryRouter, null, h(CanOpenProvider, null, el))),
      ),
    ),
  );
  for (const q of qc.getQueryCache().getAll()) {
    // The observer's `enabled` travels on the query's options (not in their type).
    const enabled = (q.options as { enabled?: boolean | ((query: unknown) => boolean) }).enabled;
    if ((typeof enabled === 'function' ? enabled(q) : enabled) === false) continue;
    const fn = q.options.queryFn;
    if (typeof fn !== 'function') continue;
    await Promise.resolve(
      fn({
        queryKey: q.queryKey,
        signal: new AbortController().signal,
        meta: undefined,
        client: qc,
      } as never),
    ).catch(() => undefined);
  }
  return { html, asked: asked.map((p) => p.split('?')[0]!) };
}
const fileCalls = (paths: string[]) => paths.filter((p) => FILE_ENDPOINTS.includes(p));

const PAGES: [string, () => ReactElement][] = [
  ['/me/profile/data', () => h(ProfilePage)],
  ['/me/profile/finance', () => h(MyFinanceTab)],
  ['/me/profile/requests', () => h(MyRequestsTab)],
  ['/me/profile/attendance', () => h(AttendancePage)],
  ['/me/profile/performance', () => h(MyPerformanceTab)],
  ['/me/profile/warnings', () => h(MyWarningsTab)],
  ['/me/profile/custody', () => h(MyCustodyTab)],
  ['/me/offboarding', () => h(MyOffboardingPage)],
];

describe('QA HR-5 — an account with no employee file has no «ملفي» [EP §4, §5; DECISIONS §40 Q29]', () => {
  beforeEach(() => {
    me.grants = EMPLOYEE;
    me.employeeId = undefined;
  });

  it('the home: no request to the file, no file-backed quick action; greeted by the account name', async () => {
    me.hasFile = false;
    const { html, asked: paths } = await open(h(DashboardPage));
    expect(fileCalls(paths)).toEqual([]);
    expect(html).not.toContain(`aria-label="${ar.dashboard.quickActions}"`);
    expect(html).not.toContain(ar.requests.new);
    expect(html).not.toContain(ar.reports.new);
    expect(html).toContain('حساب تجريبي');
    // The cards that need no file stay, and still ask their own endpoints.
    expect(paths).toEqual(expect.arrayContaining(['/tasks', '/notifications']));
  });

  it.each(PAGES)('%s opened by its address: one line, and nothing asked of the file', async (_to, page) => {
    me.hasFile = false;
    const { html, asked: paths } = await open(page());
    expect(fileCalls(paths)).toEqual([]);
    // «طلباتي» keeps the tickets I opened; every other page says there is no file.
    if (_to === '/me/profile/requests') expect(html).not.toContain(ar.nav.portal.lists.hrRequests);
    else expect(html).toContain(ar.profile.noFile);
  });

  it('an employee with a file keeps the home card, the quick actions and every page, which ask the file', async () => {
    me.hasFile = true;
    const home = await open(h(DashboardPage));
    expect(home.asked).toEqual(expect.arrayContaining(['/hr/me', '/hr/attendance/me']));
    expect(home.html).toContain(`aria-label="${ar.dashboard.quickActions}"`);
    expect(home.html).toContain(ar.requests.new);
    expect(home.html).toContain(ar.reports.new);
    const expected: Record<string, string[]> = {
      '/me/profile/data': ['/hr/me'],
      '/me/profile/finance': ['/hr/me', '/hr/payslips/me'],
      '/me/profile/requests': ['/me/offboarding'],
      '/me/profile/attendance': ['/hr/attendance/me', '/hr/attendance/me/days'],
      '/me/profile/performance': ['/hr/performance/me', '/hr/training/me'],
      '/me/profile/warnings': ['/hr/discipline/me'],
      '/me/profile/custody': ['/hr/me/custody'],
      '/me/offboarding': ['/me/offboarding'],
    };
    for (const [to, page] of PAGES) {
      const { html, asked: paths } = await open(page());
      expect(fileCalls(paths), to).toEqual(expect.arrayContaining(expected[to]!));
      expect(html, to).not.toContain(ar.profile.noFile);
    }
  });

  // A report the executive asked me for, so the «answer» door is drawn when it may be.
  const REQUESTED: [readonly unknown[], unknown][] = [
    [
      ['reports', 'requests', 'all'],
      { items: [{ _id: 'rq-1', type: 'weekly', managerName: 'الإدارة التنفيذية', note: 'تقرير تجريبي' }] },
    ],
  ];

  it('«التقارير»: no «رفع تقرير» and no «الرد» without a file (the server refuses the report); both with one', async () => {
    me.hasFile = false;
    const none = await open(h(ReportsListPage, { view: 'mine' }), REQUESTED);
    expect(none.html).toContain('تقرير تجريبي');
    expect(none.html).not.toContain(ar.reports.new);
    expect(none.html).not.toContain(ar.reports.answer);
    me.hasFile = true;
    const mine = await open(h(ReportsListPage, { view: 'mine' }), REQUESTED);
    expect(mine.html).toContain(ar.reports.new);
    expect(mine.html).toContain(ar.reports.answer);
  });

  it('an API that does not send `hasEmployeeFile` yet: the stored `employeeId` stands in, so «ملفي» is not hidden from everyone', async () => {
    expect(hasEmployeeFile({ hasEmployeeFile: undefined, employeeId: 'e-1' })).toBe(true);
    expect(hasEmployeeFile({ hasEmployeeFile: undefined, employeeId: undefined })).toBe(false);
    // Once the API sends it, its answer wins over the stored link.
    expect(hasEmployeeFile({ hasEmployeeFile: false, employeeId: 'e-1' })).toBe(false);
    expect(hasEmployeeFile(null)).toBe(false);
    me.hasFile = undefined;
    me.employeeId = 'e-1';
    const page = await open(h(ProfilePage));
    expect(fileCalls(page.asked)).toEqual(['/hr/me']);
    me.employeeId = undefined;
    expect(fileCalls((await open(h(ProfilePage))).asked)).toEqual([]);
  });
});
