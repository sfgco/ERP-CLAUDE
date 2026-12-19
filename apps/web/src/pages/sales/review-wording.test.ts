import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ar from '@/locales/ar/common.json';

/**
 * The reviewer's notes of 2026-12-15, slice R1 — wording [SAL §13; DECISIONS §42]:
 * no build-phase wording on a Sales screen, and no ordinals on the dashboard's group titles.
 */

const here = fileURLToPath(new URL('.', import.meta.url));
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts')) out.push(p);
  }
  return out;
}
const salesPages = walk(here);

/** Every string of a locale subtree, with its dotted key. */
function strings(node: unknown, path: string, out: Array<[string, string]> = []): Array<[string, string]> {
  if (typeof node === 'string') out.push([path, node]);
  else if (node && typeof node === 'object')
    for (const [k, v] of Object.entries(node)) strings(v, path ? `${path}.${k}` : k, out);
  return out;
}

const ORDINALS = /^(أولاً|ثانياً|ثالثاً|رابعاً|خامساً)\s*[:：]/;
/** A build phase or slice named to the user — «المرحلة الثانية», «شريحة لاحقة», «المراحل التالية». */
const BUILD_PHASE =
  /المراحل التالية|شريحة لاحقة|مرحلة لاحقة|المرحلة (الأولى|الثانية|الثالثة|الرابعة|الخامسة)/;

describe('Sales review R1 — the Sales home', () => {
  it('has no «المراحل التالية» card: the page and the locale no longer carry its keys', () => {
    const home = readFileSync(join(here, 'SalesHomePage.tsx'), 'utf8');
    expect(home).not.toMatch(/nextSlices/);
    expect(ar.sales.home).not.toHaveProperty('nextSlices');
    expect(ar.sales.home).not.toHaveProperty('nextSlicesHint');
  });

  it('labels each card once (R9): no pair of cards says the same thing', () => {
    for (const key of [
      'customers',
      'followUpsDue',
      'openOpportunities',
      'overdueOpportunities',
      'leads',
      'unassignedOf',
      'openTasks',
      'lateTasks',
    ])
      expect(ar.sales.home).toHaveProperty(key);
    // «عملائي» / «عملاء القسم» and «مسندون إليّ» / «بلا موظف» were two cards each; now one card follows the filter.
    for (const key of ['myCustomers', 'deptCustomers', 'leadsForMe', 'unassignedLeads'])
      expect(ar.sales.home).not.toHaveProperty(key);
  });
});

describe('Sales review R1 — the dashboard', () => {
  const groups = ar.sales.dashboard.groups;

  it('titles its five groups without ordinals, in the order of SAL §13', () => {
    expect([
      groups.sales,
      groups.customers,
      groups.opportunities,
      groups.employees,
      groups.collection,
    ]).toEqual([
      'مؤشرات المبيعات',
      'مؤشرات العملاء',
      'مؤشرات الفرص البيعية',
      'مؤشرات الموظفين',
      'مؤشرات التحصيل',
    ]);
    for (const title of Object.values(groups)) expect(title).not.toMatch(ORDINALS);
  });

  it('still draws the five groups in that order', () => {
    const page = readFileSync(join(here, 'management', 'SalesDashboardPage.tsx'), 'utf8');
    const order = ['sales', 'customers', 'opportunities', 'employees', 'collection'].map((g) =>
      page.indexOf(`sales.dashboard.groups.${g}`),
    );
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe('Sales review R1 — no build phase is named to a Sales user', () => {
  it('nothing under the Sales locale names a phase or a slice of the build', () => {
    const offenders = strings(ar.sales, 'sales')
      .filter(([, text]) => BUILD_PHASE.test(text))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it('no Sales page writes such a sentence itself', () => {
    const offenders = salesPages.filter((p) => BUILD_PHASE.test(readFileSync(p, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('the unused portal note «يُفعَّل في شريحة لاحقة من المرحلة الأولى» is gone', () => {
    expect(ar.dashboard).not.toHaveProperty('phaseNote');
  });
});

/**
 * Slice R10 — the representative's view [SAL §8.3, §13, §15; DECISIONS §42 Q35–Q38]. What a representative is sent is
 * decided and tested on the server (`sales-r10.test.ts`); here: the pages draw a block only when it was sent.
 */
describe('Sales review R10 — the pages draw only what the server sent', () => {
  const dashboard = readFileSync(join(here, 'management', 'SalesDashboardPage.tsx'), 'utf8');
  const kpi = readFileSync(join(here, 'management', 'SalesKpiPage.tsx'), 'utf8');

  it('the dashboard: the budget block, the employees group and the card «إجمالي الإيرادات» are conditional', () => {
    expect(dashboard).toMatch(/\{d\.budget && \(/);
    expect(dashboard).toMatch(/\{d\.employees && \(/);
    expect(dashboard).toMatch(/\{d\.sales\.revenue && </);
  });

  it('«مؤشرات الأداء»: the revenue cell is conditional; the two counts and the target’s last change are drawn', () => {
    expect(kpi).toMatch(/\{b\.revenue && </);
    expect(kpi).toMatch(/b\.openTasks && </);
    expect(kpi).toMatch(/b\.scheduledMeetings && \(/);
    expect(kpi).toMatch(/d\.targetChange && \(/);
    expect(ar.sales.kpi.targetLastChange).toBe('آخر تعديل للمستهدف');
  });

  it('«العملاء»: three filters side by side — «حالة العميل», «الفرص البيعية», «العملاء المحتملون»', () => {
    const customers = readFileSync(join(here, 'CustomersPage.tsx'), 'utf8');
    const order = [
      'sales.customers.allStatuses',
      'sales.customers.opportunityFilter',
      'sales.customers.referredFromCs',
    ].map((key) => customers.indexOf(key));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(ar.sales.customers.opportunityFilter).toBe('الفرص البيعية');
    expect(ar.sales.customers.hasOpenOpportunity).toBe('له فرصة مفتوحة');
    expect(ar.sales.customers.referredFromCs).toMatch(/^العملاء المحتملون/);
  });
});
