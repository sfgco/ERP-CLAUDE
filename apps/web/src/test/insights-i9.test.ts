import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import type { WeeklySummaryDto } from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import { WeeklySummaryCard, figureValue, weeklyPath } from '../pages/insights/WeeklySummaryPage';
import { GROUPS, type NavContext } from '../shared/layout/portalNav';
import { PreferencesProvider } from '../lib/preferences';

/**
 * I9 — «الملخص الأسبوعي», web side [DECISIONS §45 Q14 (a), Q30; INSIGHTS_PLAN §3.6]: the screen draws the text the server
 * wrote beside its facts, each line opening its card; it writes and counts nothing itself.
 */
const summary: WeeklySummaryDto = {
  id: 's1',
  department: 'ops',
  departmentAr: 'التشغيل',
  week: { from: '2026-12-13', to: '2026-12-19' },
  writer: 'rules',
  writtenAt: '2026-12-20T03:00:00.000Z',
  lines: [
    { text: 'ارتفع الزيارات المنفذة بنسبة 20٪ عن الأسبوع السابق', link: '/ops/visits?state=done' },
    { text: 'أكثر الأوقات ازدحامًا هذا الأسبوع: الأحد الساعة 9:00 (4)', link: '/ops/dashboard' },
  ],
  facts: {
    department: 'ops',
    departmentAr: 'التشغيل',
    week: { from: '2026-12-13', to: '2026-12-19' },
    previous: { from: '2026-12-06', to: '2026-12-12' },
    figures: [
      {
        key: 'visitsDone',
        labelAr: 'الزيارات المنفذة',
        unit: 'count',
        value: 12,
        compare: { previous: 10, change: 20, changeKind: 'pct', trend: 'up', tone: 'neutral' },
        link: '/ops/visits?state=done',
      },
      {
        key: 'weightsKg',
        labelAr: 'إجمالي الأوزان المستلمة',
        unit: 'kg',
        value: 1500,
        compare: { previous: null, change: null, changeKind: 'pct', trend: null, tone: 'neutral' },
        link: null,
      },
    ],
    stale: { businessDays: 3, count: 2, link: '/insights/stale?department=ops' },
    busiest: [{ day: 0, hour: 9, count: 4 }],
    busiestLink: '/ops/dashboard',
  },
};

describe('I9 — «الملخص الأسبوعي» on the web', () => {
  it('the page address keeps the department and the page', () => {
    expect(weeklyPath()).toBe('/insights/weekly');
    expect(weeklyPath('ops')).toBe('/insights/weekly?department=ops');
    expect(weeklyPath('cs', 2)).toBe('/insights/weekly?department=cs&page=2');
  });

  it('the text sits beside its facts; each line and each figure opens its card', () => {
    const html = renderToStaticMarkup(
      createElement(
        PreferencesProvider,
        null,
        createElement(MemoryRouter, null, createElement(WeeklySummaryCard, { summary })),
      ),
    );
    expect(html).toContain('التشغيل');
    expect(html).toContain('ارتفع الزيارات المنفذة بنسبة 20٪ عن الأسبوع السابق');
    expect(html).toContain('href="/ops/dashboard"');
    expect(html).toContain('href="/ops/visits?state=done"');
    expect(html).toContain('href="/insights/stale?department=ops"');
    expect(html).toContain(ar.weekly.facts);
    expect(html).toContain('1,500 كغ');
  });

  it('figures are shown as their cards show them', () => {
    const u = ar.weekly.units;
    expect(figureValue({ value: null, unit: 'count' }, u)).toBe('—');
    expect(figureValue({ value: 123456, unit: 'halalas' }, u)).toBe('1,234.6 ر.س');
    expect(figureValue({ value: 4550, unit: 'bp' }, u)).toBe('45.5٪');
    expect(figureValue({ value: 2.5, unit: 'hours' }, u)).toBe('2.5 ساعة');
    // IT's «متوسط تقييم الخدمة» (part 2): the 1–5 average, bare, as its card shows it.
    expect(figureValue({ value: 4.2, unit: 'rating' }, u)).toBe('4.2');
  });

  it('the menu entry is in the groups of Operations, Customer Service, Procurement, IT, Sales, Finance and HR for their manager and the executive', () => {
    const ctx = (roles: string[], department: string): NavContext => ({
      can: () => false,
      scope: () => undefined,
      hasRole: (...r: string[]) => r.some((x) => roles.includes(x)),
      department,
      employee: true,
      team: false,
      teamInbox: 0,
      meta: {},
    });
    const entries = (c: NavContext, code: string) =>
      GROUPS.find((g) => g.code === code)!
        .items.filter((i) => i.show(c))
        .map((i) => i.to);
    expect(entries(ctx(['ops_manager'], 'ops'), 'ops')).toContain('/insights/weekly');
    expect(entries(ctx(['cs_manager'], 'cs'), 'cs')).toContain('/insights/weekly');
    // Part 2: Procurement's and IT's groups, for their manager and the executive.
    expect(entries(ctx(['procurement_manager'], 'procurement'), 'procurement')).toContain('/insights/weekly');
    expect(entries(ctx(['it_manager'], 'it'), 'it')).toContain('/insights/weekly');
    expect(entries(ctx(['executive'], 'it'), 'it')).toContain('/insights/weekly');
    expect(entries(ctx(['it_staff'], 'it'), 'it')).not.toContain('/insights/weekly');
    expect(entries(ctx(['procurement_staff'], 'procurement'), 'procurement')).not.toContain(
      '/insights/weekly',
    );
    // Part 3a: the groups of Sales, Finance and HR, for their manager and the executive.
    expect(entries(ctx(['sales_manager'], 'sales'), 'sales')).toContain('/insights/weekly');
    expect(entries(ctx(['finance_manager'], 'finance'), 'finance')).toContain('/insights/weekly');
    expect(entries(ctx(['department_manager'], 'finance'), 'finance')).toContain('/insights/weekly');
    expect(entries(ctx(['hr_manager'], 'hr'), 'hr')).toContain('/insights/weekly');
    expect(entries(ctx(['department_manager'], 'hr'), 'hr')).toContain('/insights/weekly');
    for (const code of ['sales', 'finance', 'hr'])
      expect(entries(ctx(['executive'], code), code)).toContain('/insights/weekly');
    expect(entries(ctx(['sales_rep'], 'sales'), 'sales')).not.toContain('/insights/weekly');
    expect(entries(ctx(['finance_staff'], 'finance'), 'finance')).not.toContain('/insights/weekly');
    expect(entries(ctx(['hr_officer'], 'hr'), 'hr')).not.toContain('/insights/weekly');
    // Another department's manager does not read Finance's or HR's.
    expect(entries(ctx(['department_manager'], 'sales'), 'finance')).not.toContain('/insights/weekly');
    expect(entries(ctx(['department_manager'], 'sales'), 'hr')).not.toContain('/insights/weekly');
    expect(entries(ctx(['system_admin'], 'hr'), 'hr')).not.toContain('/insights/weekly');
    expect(entries(ctx(['executive'], 'ops'), 'ops')).toContain('/insights/weekly');
    expect(entries(ctx(['ops_staff'], 'ops'), 'ops')).not.toContain('/insights/weekly');
    expect(entries(ctx(['system_admin'], 'cs'), 'cs')).not.toContain('/insights/weekly');
    expect(typeof ar.nav.weeklySummary).toBe('string');
  });
});
