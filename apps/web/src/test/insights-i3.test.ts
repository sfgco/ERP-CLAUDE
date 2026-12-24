import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KpiComparison } from '@eayni/shared';
import ar from '../locales/ar/common.json';
import { DELTA_TONE_CLASS, deltaView, signed } from '../shared/ui/kpiDeltaView';

/**
 * I3 — the previous period on KPI cards, web side [DECISIONS §45 Q1, Q2, Q20–Q22; INSIGHTS_PLAN §3.2]: the screen shows
 * the server's comparison as it is — the arrow, the change and its colour — and never computes one itself.
 */
const cmp = (c: Partial<KpiComparison>): KpiComparison => ({
  previous: 10,
  change: 20,
  changeKind: 'pct',
  trend: 'up',
  tone: 'good',
  ...c,
});
const LTR = (s: string) => `\u2066${s}\u2069`;

describe('I3 — what a card shows under its value', () => {
  it('«لقطة حالية» on a card that counts now, whatever else it carries', () => {
    expect(deltaView(cmp({}), 5, true)).toEqual({ kind: 'snapshot' });
  });

  it('nothing without a comparison or without a figure', () => {
    expect(deltaView(undefined, 5)).toEqual({ kind: 'none' });
    expect(deltaView(null, 5)).toEqual({ kind: 'none' });
    expect(deltaView(cmp({}), null)).toEqual({ kind: 'none' });
  });

  it('no arrow when the previous value is 0 or empty: «لا توجد قيمة سابقة للمقارنة»', () => {
    expect(deltaView(cmp({ previous: 0, change: null, trend: null, tone: 'neutral' }), 5)).toEqual({
      kind: 'no_previous',
    });
  });

  it('«بدون تغيير» at no change', () => {
    expect(deltaView(cmp({ change: 0, trend: 'flat', tone: 'neutral' }), 5)).toEqual({ kind: 'flat' });
  });

  it('the arrow, the sign and the tone the server gave; points for rates', () => {
    expect(deltaView(cmp({}), 12)).toEqual({
      kind: 'change',
      arrow: 'up',
      tone: 'good',
      label: LTR('+20'),
      unitKey: 'pct',
    });
    expect(deltaView(cmp({ change: -33.3, trend: 'down', tone: 'good' }), 30)).toMatchObject({
      arrow: 'down',
      tone: 'good',
      label: LTR('-33.3'),
    });
    expect(deltaView(cmp({ change: 3, changeKind: 'points' }), 43)).toMatchObject({
      unitKey: 'points',
      label: LTR('+3'),
    });
    expect(
      deltaView(cmp({ change: -1, changeKind: 'points', trend: 'down', tone: 'bad' }), 39),
    ).toMatchObject({ unitKey: 'point', tone: 'bad' });
  });

  it("the page's digits: Arabic-Indic on Customer Service", () => {
    expect(signed(12.5, 'arab')).toBe(LTR('+١٢٫٥'));
    expect(signed(-4)).toBe(LTR('-4'));
  });

  it('green for «جيد», red for «سيئ», grey without a declared direction', () => {
    expect(DELTA_TONE_CLASS).toEqual({
      good: 'text-emerald-700',
      bad: 'text-red-700',
      neutral: 'text-slate-500',
    });
  });
});

describe("I3 — the words are the owner's, in the Arabic file", () => {
  const c = (ar as { dash: { compare: Record<string, string> } }).dash.compare;
  it.each([
    ['snapshot', 'لقطة حالية'],
    ['noPrevious', 'لا توجد قيمة سابقة للمقارنة'],
    ['flat', 'بدون تغيير'],
    ['refresh', 'تحديث'],
  ])('%s', (key, text) => {
    expect(c[key]).toBe(text);
  });
  it('«آخر تحديث» and the two ranges of the tooltip', () => {
    expect(c.lastUpdated).toContain('آخر تحديث');
    expect(c.versus).toContain('{{current}}');
    expect(c.versus).toContain('{{previous}}');
    for (const key of ['pct', 'point', 'points', 'good', 'bad', 'range', 'refreshing', 'snapshotHint'])
      expect(c[key], key).toBeTruthy();
  });
});

describe('I3 — the four dashboards of the slice', () => {
  const repo = join(fileURLToPath(new URL('..', import.meta.url)), '..', '..', '..');
  const read = (p: string) => readFileSync(join(repo, p), 'utf8');
  it.each([
    'apps/web/src/pages/sales/management/SalesDashboardPage.tsx',
    'apps/web/src/pages/cs/ManagementPages.tsx',
    'apps/web/src/pages/ops/ManagementPages.tsx',
    'apps/web/src/pages/finance/ManagementPages.tsx',
  ])('%s shows the change, «آخر تحديث» and «تحديث»', (file) => {
    const src = read(file);
    expect(src).toContain('<KpiDelta');
    expect(src).toContain('<DashboardFreshness');
  });
  it('a dashboard is fetched with no-store, and only the existing 120 s refreshes stay (Q22)', () => {
    const sales = read('apps/web/src/pages/sales/management/_data.ts');
    expect(sales).toMatch(/sales\/management\/dashboard[^\n]*cache: 'no-store'/);
    for (const file of [
      'apps/web/src/pages/cs/ManagementPages.tsx',
      'apps/web/src/pages/finance/ManagementPages.tsx',
      'apps/web/src/pages/ops/ManagementPages.tsx',
    ])
      expect(read(file), file).toContain("cache: 'no-store'");
    expect(read('apps/web/src/pages/cs/ManagementPages.tsx')).not.toContain('refetchInterval');
    expect(read('apps/web/src/pages/finance/ManagementPages.tsx').match(/refetchInterval/g)).toBeNull();
  });
});
