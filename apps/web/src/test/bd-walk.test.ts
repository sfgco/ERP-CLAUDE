import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ar from '../locales/ar/common.json';
import { arNum, arPlain, kpiValue, pct, sar } from '../pages/bd/_format';

/**
 * The owner's walk of Business Development, 2026-12-09 [BD; DECISIONS §35 «after the walk»] — the web's points:
 *  1. «مؤشرات الأداء»: every value in Arabic-Indic digits (the counts showed 1 and 0).
 *  2. «مؤشرات الأداء»: the same period picker as «لوحة متابعة الأداء» instead of a free-text period.
 *  3. «الاطلاع على الإدارات»: a wide table scrolls inside its card, never the whole page.
 *  4. «الفرص والشراكات»: a warning when the entity already has an opportunity open or handed over.
 * The web tests run without a DOM: the helpers are checked on their output and the pages on their source. The layout of
 * point 3 was also measured in a headless browser at 1440, 1024, 820, 768, 390 and 360 px (docs/BD.md).
 */
const bd = join(__dirname, '..', 'pages', 'bd');
const src = (...p: string[]) => readFileSync(join(__dirname, '..', ...p), 'utf8');
const latin = /[0-9]/;
const t = (k: string) => {
  const v = k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown>)?.[p], ar);
  return typeof v === 'string' ? v : k;
};

describe('BD walk, point 1 — every figure in Arabic-Indic digits', () => {
  it('the KPI values: counts, percents, riyals and «no data» — never a Latin digit', () => {
    for (const actual of [0, 1, 7, 1203]) expect(kpiValue({ unit: 'count', actual }, t), String(actual)).not.toMatch(latin);
    expect(kpiValue({ unit: 'count', actual: 1 }, t)).toBe('١');
    expect(kpiValue({ unit: 'count', actual: 0 }, t)).toBe('٠');
    expect(kpiValue({ unit: 'bp', actual: 6000 }, t)).toBe(`٦٠${t('bd.common.percent')}`);
    expect(kpiValue({ unit: 'halalas', actual: 1_500_000 }, t)).toBe(`١٥٬٠٠٠ ${t('bd.common.sar')}`);
    expect(kpiValue({ unit: 'count', actual: null }, t)).toBe(t('bd.kpi.noData'));
    for (const s of [arNum(42), arPlain(2026), sar(12_345), pct(1250)]) expect(s).not.toMatch(latin);
    expect(arPlain(2026)).toBe('٢٠٢٦'); // a year, a version, days: no grouping
  });

  it('no BD page prints a raw number: the KPI card, the pager, project counts and percents, weights, versions and shown values go through the formatters', () => {
    const insights = readFileSync(join(bd, 'insights.tsx'), 'utf8');
    expect(insights).toContain('kpiValue(k, t)');
    expect(insights).not.toMatch(/String\(k\.actual\)/);
    expect(insights).toContain("t('bd.common.total', { n: arNum(total) })");
    const projects = readFileSync(join(bd, 'ProjectsPages.tsx'), 'utf8');
    expect(projects).not.toMatch(/\{ n: (p\.progress|list\.data\.late) \}/);
    expect(projects).toContain('arNum(list.data.counts[s] ?? 0)');
    expect(readFileSync(join(bd, 'registers.tsx'), 'utf8')).toContain('{arNum(a.weight)}');
    expect(readFileSync(join(bd, 'growth.tsx'), 'utf8')).toContain('{arNum(v.version)}');
    expect(readFileSync(join(bd, 'RegisterPages.tsx'), 'utf8')).toMatch(/typeof v === 'number' \? arPlain\(v\)/);
    // No BD page formats with a bare toLocaleString or String(number) for display any more.
    for (const f of readdirSync(bd).filter((x) => x.endsWith('.tsx'))) expect(readFileSync(join(bd, f), 'utf8'), f).not.toMatch(/toLocaleString\(/);
  });
});

describe('BD walk, point 2 — «مؤشرات الأداء» takes the period from the same picker as «لوحة متابعة الأداء»', () => {
  it('period type, then month, quarter or year; no free-text period', () => {
    const insights = readFileSync(join(bd, 'insights.tsx'), 'utf8');
    const page = insights.slice(insights.indexOf('export function BdKpiPage'), insights.indexOf('// ---- «التنبيهات الذكية»'));
    expect(page).toContain('<PeriodPicker current={q.data?.period ?? period}');
    expect(page).not.toMatch(/<Input value=\{period\}/);
    expect(insights).toContain("import { PeriodPicker } from '../governance/HomePage';");
    expect((ar as { bd: { kpi: Record<string, unknown> } }).bd.kpi).not.toHaveProperty('periodHint');
    // The picker is Governance's own: monthly / quarterly / yearly.
    const gov = src('pages', 'governance', 'HomePage.tsx');
    expect(gov).toMatch(/export function PeriodPicker/);
    expect(gov).toContain("(['monthly', 'quarterly', 'yearly'] as const)");
  });
});

describe('BD walk, point 3 — a wide table scrolls inside its card, on desktop and phone', () => {
  it('the shell\'s content column can shrink below its content, so the table\'s own scroller does the scrolling', () => {
    const shell = src('shared', 'layout', 'AppShell.tsx');
    expect(shell).toContain('lg:grid-cols-[260px_minmax(0,1fr)]');
    expect(shell).not.toContain('lg:grid-cols-[260px_1fr]');
    expect(shell).toContain('<div className="flex min-h-dvh min-w-0 flex-col">');
    // The table's own scroller (DECISIONS §46 M1: on a phone each row is a card instead; `cards={false}` keeps the scroll).
    expect(src('shared', 'ui', 'index.tsx')).toMatch(
      /<div className=\{cards \? 'overflow-x-auto' : '-mx-4 overflow-x-auto sm:mx-0'\}>\s*<table/,
    );
  });
});

describe('BD walk, point 4 — the same entity twice: a warning on the form and on the record, never a refusal', () => {
  it('the form asks the server while the name is typed; the record lists the entity\'s other live opportunities', () => {
    const growth = readFileSync(join(bd, 'growth.tsx'), 'utf8');
    expect(growth).toContain('/bd/growth/same-party?partyName=');
    expect(growth).toContain("formNotice: (values) => <SamePartyNotice partyName={values.partyName ?? ''} />");
    expect(growth).toContain('<SamePartyList items={(rec.sameParty as SameParty[]) ?? []} titleKey="bd.growth.samePartyRecord" />');
    expect(readFileSync(join(bd, 'RegisterPages.tsx'), 'utf8')).toContain('{cfg.formNotice && <div className="mt-3">{cfg.formNotice(values)}</div>}');
    for (const k of ['samePartyForm', 'samePartyRecord', 'samePartyHint']) expect(t(`bd.growth.${k}`), k).toMatch(/[؀-ۿ]/);
    // A warning, not an error: the save button stays.
    expect(growth).toMatch(/<Alert kind="warning">/);
  });
});
