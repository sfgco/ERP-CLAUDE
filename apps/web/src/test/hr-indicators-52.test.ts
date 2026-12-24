import { describe, expect, it, vi } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AppraisalHrIndicators } from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import type * as ApiModule from '@/lib/api';
import { PreferencesProvider } from '@/lib/preferences';
import { ToastProvider } from '@/shared/ui/Toast';
import { AttendancePage, urlPeriod } from '@/pages/me/AttendancePage';
import { HrIndicatorsCard } from '@/pages/hr/HrIndicatorsCard';

/**
 * «مؤشرات الموارد البشرية» on the appraisal [HR §3.7, §3.4; DECISIONS §52 ي], the review's web items:
 *  - the employee's own attendance link carries the appraisal's period, and «الحضور والانصراف» opens its history on it;
 *  - a reader who may not see the attendance (Governance — GOV-r ب) gets a card that says so, with no attendance count.
 */
const asked = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({
    loading: false,
    user: {
      id: 'u-1',
      email: 'someone@eayni.local',
      displayNameAr: 'حساب تجريبي',
      roles: [{ role: 'employee' }],
      permissions: [],
      status: 'active',
      mfaEnabled: false,
      mfaRequired: false,
      hasEmployeeFile: true,
      employeeId: 'e-1',
    },
    mfa: 'none',
    mustChangePassword: false,
    refresh: async () => {},
    login: async () => 'none',
    logout: async () => {},
    can: () => true,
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

/** Server-renders `el` at `url` with `data` in the cache, then runs every enabled query: the endpoints it would ask. */
async function open(el: ReactElement, url: string, data: [readonly unknown[], unknown][] = []) {
  asked.length = 0;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const [key, value] of data) qc.setQueryData(key, value);
  const html = renderToStaticMarkup(
    h(
      QueryClientProvider,
      { client: qc },
      h(PreferencesProvider, null, h(ToastProvider, null, h(MemoryRouter, { initialEntries: [url] }, el))),
    ),
  );
  for (const q of qc.getQueryCache().getAll()) {
    if ((q.options as { enabled?: boolean }).enabled === false) continue;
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
  return { html, asked: [...asked] };
}

const summary = {
  scheduledDays: 0,
  presentDays: 0,
  lateDays: 0,
  absentDays: 0,
  leaveDays: 0,
  remoteDays: 0,
  missingPunchDays: 0,
  earlyLeaveDays: 0,
  workedMinutes: 0,
  lateMinutes: 0,
  overtimeMinutes: 0,
  overtimeApprovedMinutes: 0,
};
const ME = {
  today: '2026-12-24',
  now: '2026-12-24T09:00:00+03:00',
  day: {
    _id: 'd-1',
    employeeId: 'e-1',
    day: '2026-12-24',
    status: 'present',
    scheduled: true,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    workedMinutes: 0,
    overtimeMinutes: 0,
    overtimeApprovedMinutes: 0,
    permissionMinutes: 0,
    punchCount: 0,
    flags: [],
    final: false,
  },
  schedule: null,
  sites: [],
  exception: null,
  punches: [],
  nextPunch: 'in',
  month: { ...summary, from: '2026-12-01', to: '2026-12-24' },
  provisional: false,
};

describe('DECISIONS §52 ي — the appraisal period on «الحضور والانصراف»', () => {
  it('reads a period from the address only when both ends are Riyadh days in order', () => {
    expect(urlPeriod('2026-03-01', '2026-03-31')).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(urlPeriod('2026-03-31', '2026-03-01')).toBeNull();
    expect(urlPeriod('2026-03-01', null)).toBeNull();
    expect(urlPeriod('2026-3-1', '2026-03-31')).toBeNull();
    expect(urlPeriod(null, null)).toBeNull();
  });

  it('opens the history on the period, pressed, and asks the days of that period', async () => {
    const { html, asked: paths } = await open(
      h(AttendancePage),
      '/me/profile/attendance?from=2026-03-01&to=2026-03-31',
      [[['attendance', 'me'], ME]],
    );
    expect(paths).toContain('/hr/attendance/me/days?from=2026-03-01&to=2026-03-31');
    expect(html).toMatch(/aria-pressed="true"[^>]*>الفترة /);
    expect(html).toContain(ar.attendance.month);
  });

  it('without a period it stays on this month, with the two choices only', async () => {
    const { html, asked: paths } = await open(h(AttendancePage), '/me/profile/attendance', [
      [['attendance', 'me'], ME],
    ]);
    const daysAsked = paths.filter((p) => p.startsWith('/hr/attendance/me/days?'));
    expect(daysAsked).toHaveLength(1);
    expect(daysAsked[0]).toMatch(/^\/hr\/attendance\/me\/days\?from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}$/);
    expect(html).not.toContain('الفترة ');
  });
});

describe('DECISIONS §52 ي — a reader who may not see the attendance', () => {
  const body = (over: Partial<AppraisalHrIndicators>): AppraisalHrIndicators => ({
    appraisalId: 'a-1',
    period: { from: '2026-03-01', to: '2026-03-31' },
    reader: 'direct_manager',
    indicators: [{ key: 'disciplinaryActions', value: 1, unit: 'actions', link: null, breakdown: [] }],
    attendanceShown: false,
    weights: {},
    score: null,
    provisional: true,
    ...over,
  });

  it('the card says the attendance is not shown and gives no attendance-days count', async () => {
    const { html } = await open(
      h(HrIndicatorsCard, { appraisalId: 'a-1' }),
      '/hr/performance/appraisals/a-1',
      [[['perf', 'appraisal', 'a-1', 'hr-indicators'], body({})]],
    );
    expect(html).toContain(ar.performance.hrIndicators.attendanceHidden);
    expect(html).not.toContain('يوم حضور محسوب');
    expect(html).not.toContain(ar.performance.hrIndicators.keys.lateDays);
  });

  it('HR and the direct manager who may see it keep the count of computed days', async () => {
    const { html } = await open(
      h(HrIndicatorsCard, { appraisalId: 'a-1' }),
      '/hr/performance/appraisals/a-1',
      [
        [
          ['perf', 'appraisal', 'a-1', 'hr-indicators'],
          body({ reader: 'hr', attendanceShown: true, attendanceDays: 31 }),
        ],
      ],
    );
    expect(html).toContain('31 يوم حضور محسوب');
    expect(html).not.toContain(ar.performance.hrIndicators.attendanceHidden);
  });
});
