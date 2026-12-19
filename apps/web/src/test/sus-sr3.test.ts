import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';

/**
 * SR3, web side [SUS §5; DECISIONS §43 Q7 (a)]: what left the department's menu is a tab of its entry's page, on every
 * page of the entry, so an old link or a notice opens the same page on its tab.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(`../pages/sustainability/${p}`, import.meta.url)), 'utf8');
const count = (src: string, group: string) => src.split(`<SusTabs group="${group}" />`).length - 1;

describe('SR3 — the tabs inside the entries', () => {
  it('«المبادرات»: initiatives and free destruction requests', () => {
    expect(count(read('RequestsPages.tsx'), 'initiatives')).toBe(2);
  });
  it('«التقارير ومؤشرات الأداء»: the dashboard, the reports, the impact factors and the annual report', () => {
    expect(count(read('ImpactPages.tsx'), 'reports')).toBe(3);
    expect(count(read('CommunityPages.tsx'), 'reports')).toBe(1);
  });
  it('«الشهادات والإيرادات»: the revenue and the certificates (not on Finance’s view of the revenue)', () => {
    const src = read('OutcomesPages.tsx');
    expect(count(src, 'outcomes')).toBe(2);
    expect(src).toContain('{!finance && <SusTabs group="outcomes" />}');
  });
  it('«الشراكات والمسؤولية المجتمعية» keeps its four tabs; «الجهات» is its own entry', () => {
    const src = read('PartnershipsPages.tsx');
    for (const to of ['/sustainability/partnerships', '/sustainability/agreements', '/sustainability/grants', '/sustainability/leads']) expect(src).toContain(`to: '${to}'`);
    expect(src).not.toContain("{ to: '/sustainability/partners', label");
  });
  it('the labels are in the locale', () => {
    const loc = ar as unknown as { nav: Record<string, string>; sus: { tabs: Record<string, string> } };
    expect(loc.nav.susKpiReports).toBe('التقارير ومؤشرات الأداء');
    expect(loc.nav.susCertsRevenue).toBe('الشهادات والإيرادات');
    for (const k of ['initiatives', 'reports', 'outcomes', 'revenue']) expect(loc.sus.tabs[k], k).toBeTruthy();
  });
});
