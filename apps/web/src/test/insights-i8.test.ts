import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { StaleAnswer } from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import { StaleList, stalePath } from '../shared/ui/StaleCard';

/**
 * I8 — «الطلبات الواقفة», web side [DECISIONS §45 Q6–Q9, Q27; INSIGHTS_PLAN §3.5]: the screen draws the server's rows and
 * counts nothing itself; a row held elsewhere is marked «عند <القسم>»; every department's dashboard carries the card.
 */
const answer = (over: Partial<StaleAnswer> = {}): StaleAnswer => ({
  enabled: true,
  businessDays: 3,
  count: 1,
  elsewhere: 1,
  page: 1,
  limit: 50,
  computedAt: '2026-12-19T09:00:00.000Z',
  items: [
    {
      source: 'sales_request',
      id: 'a1',
      number: 'CSR-2026-00001',
      typeAr: 'بيع حاويات',
      stateAr: 'بانتظار التشغيل',
      enteredAt: '2026-12-01T09:00:00.000Z',
      businessDays: 12,
      responsibleAr: 'غير مسند — التشغيل',
      holder: 'ops',
      holderAr: 'التشغيل',
      owner: 'sales',
      link: '/sales/requests/a1',
    },
  ],
  ...over,
});
const render = (a: StaleAnswer, department?: string) =>
  renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(StaleList, { answer: a, department, onPage: () => {} })),
  );

describe('I8 — «الطلبات الواقفة» on the web', () => {
  it('the drill-down link keeps the department and the page', () => {
    expect(stalePath()).toBe('/insights/stale');
    expect(stalePath('sales')).toBe('/insights/stale?department=sales');
    expect(stalePath('sales', 2)).toBe('/insights/stale?department=sales&page=2');
  });

  it("a row held by another department is marked «عند <القسم>»; on its holder's list it is not", () => {
    expect(render(answer(), 'sales')).toContain('عند التشغيل');
    expect(render(answer(), 'ops')).not.toContain('عند التشغيل');
    const html = render(answer(), 'sales');
    expect(html).toContain('CSR-2026-00001');
    expect(html).toContain('/sales/requests/a1');
    expect(html).toContain('غير مسند — التشغيل');
    expect(html).toContain('12 يوم عمل');
  });

  it('nothing stuck: one line, no table', () => {
    const html = render(answer({ items: [], count: 0, elsewhere: 0 }));
    expect(html).toContain(ar.stale.empty);
    expect(html).not.toContain('<table');
  });

  it('every department dashboard carries the card, and the two pages are routes', () => {
    const src = (p: string) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
    for (const [file, code] of [
      ['pages/sales/management/SalesDashboardPage.tsx', 'sales'],
      ['pages/dashboards/HrDashboardPage.tsx', 'hr'],
      ['pages/cs/ManagementPages.tsx', 'cs'],
      ['pages/ops/ManagementPages.tsx', 'ops'],
      ['pages/finance/ManagementPages.tsx', 'finance'],
      ['pages/procurement/DashboardPages.tsx', 'procurement'],
      ['pages/marketing/MarketingDashboardPage.tsx', 'marketing'],
      ['pages/sustainability/ImpactPages.tsx', 'sustainability'],
      ['pages/it/DashboardPages.tsx', 'it'],
    ] as const)
      expect(src(file), file).toContain(`<StaleCard department="${code}" />`);
    const router = src('router.tsx');
    expect(router).toContain("path: '/insights/stale'");
    expect(router).toContain("path: '/governance/stale'");
    expect(src('pages/governance/HomePage.tsx')).toContain('<GovStaleCard />');
  });
});
