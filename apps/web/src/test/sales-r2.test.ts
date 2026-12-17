import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SALES_PERFORMANCE_NOTE_KINDS,
  SALES_PERIOD_MAX_MONTHS,
  SALES_REPORTS,
  salesPeriodMonths,
} from '@eayni/shared';

const src = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const ar = JSON.parse(src('locales/ar/common.json')) as Record<string, unknown>;
const has = (key: string) =>
  typeof key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], ar) ===
  'string';

const PAGES = [
  'pages/sales/management/period.tsx',
  'pages/sales/management/PerformanceReportPanel.tsx',
  'pages/sales/management/SalesDashboardPage.tsx',
  'pages/sales/management/SalesKpiPage.tsx',
  'pages/sales/management/SalesAchievedPage.tsx',
];

/**
 * R2 on the web side [SAL §11, §13; DECISIONS §42 Q5–Q12, Q55]. The API test proves the figures; here the screens are
 * held to one period control, to Arabic copy for every label they ask for, and to the report's own screen.
 */
describe('Sales periods and «تقرير أداء القسم» [SAL §13; DECISIONS §42]', () => {
  it('a period is a month, a quarter, a year or a range of months, month by month', () => {
    expect(salesPeriodMonths({}, '2026-12')).toEqual({ kind: 'month', months: ['2026-12'] });
    expect(salesPeriodMonths({ period: '2026-Q4' }, '2026-12')).toEqual({
      kind: 'quarter',
      months: ['2026-10', '2026-11', '2026-12'],
    });
    expect(salesPeriodMonths({ period: '2026' }, '2026-12').months).toHaveLength(12);
    expect(salesPeriodMonths({ from: '2025-11', to: '2026-02' }, '2026-12')).toEqual({
      kind: 'range',
      months: ['2025-11', '2025-12', '2026-01', '2026-02'],
    });
    // One month written as a range is that month.
    expect(salesPeriodMonths({ from: '2026-03', to: '2026-03' }, '2026-12').kind).toBe('month');
    expect(SALES_PERIOD_MAX_MONTHS).toBe(24);
  });

  it('the dashboard, the KPIs, the achieved documents and the report share the one period control', () => {
    for (const p of PAGES.slice(1)) {
      const page = src(p);
      expect(page, p).toContain('<SalesPeriodControl');
      expect(page, p).toContain('useSalesPeriod()');
    }
  });

  it('every label these screens ask for is in the Arabic file', () => {
    const keys = new Set<string>();
    for (const p of PAGES)
      for (const m of src(p).matchAll(
        /'(sales\.(?:period|performance|dashboard|kpi|achieved)\.[A-Za-z0-9_.]+)'/g,
      ))
        keys.add(m[1]);
    for (const c of ['current', 'month', 'quarter', 'year', 'range']) keys.add(`sales.period.choices.${c}`);
    for (const n of ['1', '2', '3', '4']) keys.add(`sales.period.quarters.${n}`);
    for (const k of SALES_PERFORMANCE_NOTE_KINDS) {
      keys.add(`sales.performance.kinds.${k}`);
      keys.add(`sales.performance.hints.${k}`);
    }
    expect(keys.size).toBeGreaterThan(40);
    expect([...keys].filter((k) => !has(k))).toEqual([]);
  });

  it('the collection cards say their scope in the owner’s words [Q55]', () => {
    const d = (ar.sales as { dashboard: Record<string, string> }).dashboard;
    expect(d.basisMonth).toBe('فواتير الشهر');
    expect(d.basisOpen).toBe('كل ما لم يُسدَّد حتى اليوم');
    const page = src('pages/sales/management/SalesDashboardPage.tsx');
    for (const card of ['invoices', 'paid', 'unpaid', 'overdue'])
      expect(page).toContain(`caption={basis(d.collection.${card})}`);
  });

  it('the report is in «التقارير», opens from its address and keeps its own screen', () => {
    expect(SALES_REPORTS.map((r) => r.code)).toContain('performance');
    // Not the first of the list: the reports page still opens on the report it opened on before.
    expect(SALES_REPORTS[0].code).not.toBe('performance');
    const page = src('pages/sales/management/SalesReportsPage.tsx');
    expect(page).toContain("params.get('report')");
    expect(page).toContain('<PerformanceReportPanel />');
    expect(src('pages/sales/management/SalesDashboardPage.tsx')).toContain(
      "/sales/reports?${new URLSearchParams({ report: 'performance', ...periodQuery(period) })}",
    );
  });

  it('the report types no figure: its only inputs are the two texts, saved as versions', () => {
    const panel = src('pages/sales/management/PerformanceReportPanel.tsx');
    expect(panel.match(/<Textarea/g)).toHaveLength(1);
    expect(panel).not.toMatch(/<Input|type="number"/);
    expect(panel).toContain("api('/sales/management/performance/notes', { method: 'POST', body })");
    // The note is saved for the period on screen, never for the clock's month.
    expect(panel).toMatch(
      /w\.firstMonth === w\.lastMonth\s*\? \{ period: w\.firstMonth \}\s*: \{ from: w\.firstMonth, to: w\.lastMonth \}/,
    );
  });
});

/**
 * The owner's walk of 2026-12-16 [SAL §10.4; DECISIONS §42 Q56]: two lists on «العملاء» both read «كل التصنيفات». The
 * tags filter's first option is his own word, «كل الوسوم», and did not wait; the rest of Q56 is R12's.
 */
describe('«كل الوسوم» on the tags filter [SAL §10.4; DECISIONS §42 Q56]', () => {
  it('the tags filter and the classification filter no longer read the same', () => {
    const sales = ar.sales as { tags: Record<string, string>; customers: Record<string, string> };
    expect(sales.tags.all).toBe('كل الوسوم');
    expect(sales.customers.allClassifications).toBe('كل التصنيفات');
    const page = src('pages/sales/CustomersPage.tsx');
    expect(page).toContain('<option value="">{t(\'sales.tags.all\')}</option>');
    expect(page).toContain('<option value="">{t(\'sales.customers.allClassifications\')}</option>');
  });
});
