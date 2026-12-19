import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';

/**
 * I4 — the previous period on the other dashboards, web side [DECISIONS §45 «I4 built»; INSIGHTS_PLAN §3.2]: HR (and the
 * direct-manager board), Procurement, IT, Marketing, Sustainability, Governance and Business Development show the
 * server's change, «لقطة حالية», «آخر تحديث» and «تحديث»; nothing is computed on the screen.
 */
const repo = join(fileURLToPath(new URL('..', import.meta.url)), '..', '..', '..');
const read = (p: string) => readFileSync(join(repo, p), 'utf8');

const PAGES = [
  'apps/web/src/pages/dashboards/HrDashboardPage.tsx',
  'apps/web/src/pages/dashboards/ManagerDashboardPage.tsx',
  'apps/web/src/pages/procurement/DashboardPages.tsx',
  'apps/web/src/pages/it/DashboardPages.tsx',
  'apps/web/src/pages/sustainability/ImpactPages.tsx',
  'apps/web/src/pages/governance/HomePage.tsx',
  'apps/web/src/pages/bd/insights.tsx',
];

describe('I4 — the dashboards of the slice', () => {
  it.each(PAGES)('%s shows the change and «آخر تحديث» with «تحديث»', (file) => {
    const src = read(file);
    expect(src).toContain('<KpiDelta');
    expect(src).toContain('<DashboardFreshness');
    expect(src).toContain("cache: 'no-store'");
  });

  it('Marketing: both pages refresh; the shared card shows the change and «آخر إدخال»', () => {
    for (const file of [
      'apps/web/src/pages/marketing/MarketingDashboardPage.tsx',
      'apps/web/src/pages/marketing/MarketingKpiPage.tsx',
      'apps/web/src/pages/bd/HomePage.tsx',
    ]) {
      const src = read(file);
      expect(src, file).toContain('<DashboardFreshness');
      expect(src, file).toContain("cache: 'no-store'");
    }
    const card = read('apps/web/src/pages/marketing/KpiCards.tsx');
    expect(card).toContain('<KpiDelta');
    expect(card).toContain('untilEnd={card.untilEnd}');
    expect(card).toContain('<LastEntry at={card.enteredAt}');
    expect(read('apps/web/src/pages/sustainability/ImpactPages.tsx')).toContain(
      '<LastEntry at={c.enteredAt}',
    );
  });

  it("Governance's and Business Development's changes follow their pages' Arabic-Indic digits (DECISIONS §41.4)", () => {
    expect(read('apps/web/src/pages/governance/HomePage.tsx')).toContain('digits="arab"');
    expect(read('apps/web/src/pages/bd/insights.tsx')).toContain('digits="arab"');
  });

  it('only the existing 120 s refreshes stay (Q22): IT and Procurement keep theirs, none is added', () => {
    expect(read('apps/web/src/pages/it/DashboardPages.tsx').match(/refetchInterval/g)).toHaveLength(1);
    expect(read('apps/web/src/pages/procurement/DashboardPages.tsx').match(/refetchInterval/g)).toHaveLength(
      1,
    );
    for (const file of [
      'apps/web/src/pages/dashboards/HrDashboardPage.tsx',
      'apps/web/src/pages/dashboards/ManagerDashboardPage.tsx',
      'apps/web/src/pages/marketing/MarketingDashboardPage.tsx',
      'apps/web/src/pages/sustainability/ImpactPages.tsx',
      'apps/web/src/pages/governance/HomePage.tsx',
      'apps/web/src/pages/bd/HomePage.tsx',
      'apps/web/src/pages/bd/insights.tsx',
    ])
      expect(read(file), file).not.toContain('refetchInterval');
  });
});

describe('I4 — the words are in the Arabic file', () => {
  const c = (ar as { dash: { compare: Record<string, string> } }).dash.compare;
  it('«آخر إدخال» with its time, and the line of a period compared at its end', () => {
    expect(c.lastEntry).toContain('آخر إدخال');
    expect(c.lastEntry).toContain('{{time}}');
    expect(c.untilEnd).toBe('تُقارن بالفترة السابقة بعد اكتمال الفترة');
  });
  it('the shared component renders both', () => {
    const src = read('apps/web/src/shared/ui/KpiDelta.tsx');
    expect(src).toContain("t('dash.compare.untilEnd')");
    expect(src).toContain("t('dash.compare.lastEntry'");
  });
});
