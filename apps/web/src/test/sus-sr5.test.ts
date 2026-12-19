import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SUS_MONTHLY_ROWS, SUS_MONTHLY_ROW_AR } from '@eayni/shared';
import ar from '../locales/ar/common.json';

/**
 * SR5, web side [SUS §11; DECISIONS §43 Q10–Q17]: «التقرير الشهري» is a tab of «التقارير ومؤشرات الأداء», served by the
 * router, with the template's columns and rows; the annual report offers its Excel.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const loc = ar as unknown as {
  nav: Record<string, string>;
  sus: {
    monthly: { cols: Record<string, string> } & Record<string, unknown>;
    annual: Record<string, string>;
  };
};

describe('SR5 — «التقرير الشهري»', () => {
  it('is a tab of the reports, behind the reports grant, and a route of the router', () => {
    expect(read('pages/sustainability/_ui.tsx')).toContain(
      "{ to: '/sustainability/monthly-report', label: 'nav.susMonthlyReport', resource: 'sustainability.reports' }",
    );
    expect(read('router.tsx')).toContain(
      "{ path: '/sustainability/monthly-report', element: <MonthlyReportPage /> }",
    );
    expect(read('pages/sustainability/MonthlyReportPage.tsx')).toContain('<SusTabs group="reports" />');
    expect(loc.nav.susMonthlyReport).toBe('التقرير الشهري');
  });
  it("the template's columns, in Arabic, and its six rows with no impact row", () => {
    expect(Object.values(loc.sus.monthly.cols)).toEqual([
      'البند',
      'المستهدف الشهري',
      'المحقق الفعلي',
      'نسبة الإنجاز',
      'تفاصيل المواد',
      'نوع المادة',
      'الوزن',
      'الإيراد',
      'موقع الشاهد',
      'ملاحظات',
    ]);
    expect(SUS_MONTHLY_ROWS.map((k) => SUS_MONTHLY_ROW_AR[k])).toEqual([
      'التوعية والمبادرات',
      'الفعاليات المجتمعية',
      'الشراكات المجتمعية',
      'أوزان الجمعيات',
      'أوزان بقية الجهات',
      'الإيراد الشهري',
    ]);
    expect(JSON.stringify(SUS_MONTHLY_ROW_AR)).not.toContain('الأثر');
  });
  it('«تصدير Excel» on the month and on the annual report', () => {
    expect(loc.sus.monthly.excel).toBe('تصدير Excel');
    expect(loc.sus.annual.excel).toBe('تصدير Excel');
    expect(read('pages/sustainability/MonthlyReportPage.tsx')).toContain(
      '/sustainability/reports/monthly/xlsx',
    );
    expect(read('pages/sustainability/CommunityPages.tsx')).toContain(
      '/sustainability/annual-report/${year}/xlsx',
    );
  });
});
