import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as mktUi from '@/pages/marketing/_ui';
import {
  TAP as SUS_TAP,
  TAP_GROUP,
  TAP_LINE as SUS_TAP_LINE,
  TAP_ROW as SUS_TAP_ROW,
} from '@/pages/sustainability/_ui';

/**
 * M6 «التنمية المستدامة والتسويق» [CLAUDE.md golden rule 9; SUS §13; MKT §13; DECISIONS §46 M6]: the Sustainability and
 * Marketing pages fitted to a phone below the `md` width and unchanged from it up. As in M1 and M2 the web tests run
 * without a DOM: the choices are locked on the pages' source. The source checks ignore line breaks and spacing, so a
 * Prettier pass cannot break them.
 */
const web = join(__dirname, '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
const sus = (f: string) => read(`pages/sustainability/${f}`);
const mkt = (f: string) => read(`pages/marketing/${f}`);
/** The source without its layout: no whitespace, no trailing comma before a closing bracket. */
const flat = (src: string) => src.replace(/\s+/g, '').replace(/,([)\]}])/g, '$1');
const has = (src: string, snippet: string, msg?: string) => expect(flat(src), msg).toContain(flat(snippet));
const lacks = (src: string, snippet: string, msg?: string) =>
  expect(flat(src), msg).not.toContain(flat(snippet));

const SUS_FILES = [
  'CommunityPages.tsx',
  'EntitiesPage.tsx',
  'GrantsPages.tsx',
  'ImpactPages.tsx',
  'MonthlyReportPage.tsx',
  'OutcomesPages.tsx',
  'PartnershipsPages.tsx',
  'RequestsPages.tsx',
  'SustainabilityHomePage.tsx',
  '_ui.tsx',
].map((f) => `pages/sustainability/${f}`);
const MKT_FILES = [
  'CampaignFilesPanel.tsx',
  'CampaignsPage.tsx',
  'ContentPage.tsx',
  'GrowthPages.tsx',
  'MarketingDashboardPage.tsx',
  'MarketingHomePage.tsx',
  'MarketingKpiPage.tsx',
  'MarketingReportsPage.tsx',
  'MarketingTasksPage.tsx',
  'PlansPage.tsx',
  'ProjectAnalysisTab.tsx',
  'ProjectFileTabs.tsx',
  'ProjectFolders.tsx',
  'ProjectPage.tsx',
  'ProjectsPage.tsx',
  'RequestsPages.tsx',
  'SocialPages.tsx',
  'TeamFilesPanel.tsx',
  '_ui.tsx',
].map((f) => `pages/marketing/${f}`);
const M6_FILES = [...SUS_FILES, ...MKT_FILES];

describe('M6 — the phone classes change nothing from md up', () => {
  it('every helper class of both departments is a phone-only class (max-md:)', () => {
    const helpers = [SUS_TAP, TAP_GROUP, SUS_TAP_LINE, SUS_TAP_ROW, mktUi.TAP, mktUi.TAP_LINE, mktUi.TAP_ROW];
    for (const cls of helpers) {
      const parts = cls.split(/\s+/);
      expect(parts.length).toBeGreaterThan(0);
      for (const p of parts) expect(p, cls).toMatch(/^max-md:/);
    }
    // A link or small button: 44 x 44 at least on a phone.
    for (const tap of [SUS_TAP, mktUi.TAP]) {
      expect(tap).toContain('max-md:min-h-11');
      expect(tap).toContain('max-md:min-w-11');
    }
    // A record number and its name keep their space when the link becomes a flex box.
    expect(TAP_GROUP).toContain('max-md:gap-x-1');
  });

  it('Marketing exports only the three helpers it uses', () => {
    expect(Object.keys(mktUi).sort()).toEqual(['TAP', 'TAP_LINE', 'TAP_ROW']);
  });

  it('no page of the slice uses a breakpoint other than md for its phone layout', () => {
    for (const f of M6_FILES) expect(read(f), f).not.toMatch(/\bmax-sm:|\bmax-lg:/);
  });
});

describe('M6 — the list pages fold their filters behind «تصفية»', () => {
  const lists: [string, string][] = [
    [
      'pages/sustainability/CommunityPages.tsx',
      'activeFilterCount({ year: f.year, state: f.state }, { defaults: { year: riyadhToday().slice(0, 4) } })',
    ],
    [
      'pages/sustainability/EntitiesPage.tsx',
      'activeFilterCount({ q: f.q, sector: f.sector, region: f.region })',
    ],
    [
      'pages/sustainability/ImpactPages.tsx',
      "activeFilterCount(f, { defaults: { from: yearStart(), to: riyadhToday(), groupBy: 'month' } })",
    ],
    [
      'pages/sustainability/PartnershipsPages.tsx',
      'activeFilterCount({ state: f.state, q: f.q, reviewDue: f.reviewDue })',
    ],
    [
      'pages/sustainability/RequestsPages.tsx',
      "activeFilterCount(f, { defaults: { open: incoming ? 'true' : '' } })",
    ],
    ['pages/marketing/CampaignsPage.tsx', 'activeFilterCount({ projectId, state, period, reportDue })'],
    ['pages/marketing/ContentPage.tsx', 'activeFilterCount(params)'],
    ['pages/marketing/GrowthPages.tsx', 'activeFilterCount(filters)'],
    [
      'pages/marketing/PlansPage.tsx',
      'activeFilterCount({ kind, year, state, month }, { defaults: { year: String(now.year) } })',
    ],
    ['pages/marketing/ProjectsPage.tsx', 'activeFilterCount({ q: search, state, mine })'],
    ['pages/marketing/RequestsPages.tsx', "activeFilterCount(values, { ignore: ['tab'] })"],
  ];

  it('each uses FilterBar with the count of what is set and a way to clear it', () => {
    for (const [f, count] of lists) {
      const src = read(f);
      has(src, "import { FilterBar } from '@/shared/ui/FilterBar';", f);
      has(src, `active={${count}}`, f);
      expect(src, f).toMatch(/<FilterBar[\s\S]*?onClear=\{/);
    }
  });

  it("the default year, period and «open» of a list are not counted as filters (they are the page's own view)", () => {
    // The incoming requests open on «المفتوحة»: clearing keeps that view.
    has(sus('RequestsPages.tsx'), "if (incoming) next.set('open', 'true');");
    // The search box is uncontrolled: clearing empties it too.
    has(sus('RequestsPages.tsx'), "if (search.current) search.current.value = '';");
  });

  it("a filter set from outside the sheet is counted and cleared (§46 M2): the partnerships' state tiles", () => {
    has(sus('PartnershipsPages.tsx'), "next.delete('state'); next.delete('q'); next.delete('reviewDue');");
  });

  it('the requests list lines up «تصفية» and «تسجيل …» on a phone, the desktop row unchanged', () => {
    has(sus('RequestsPages.tsx'), '<div className="mb-3 flex flex-wrap items-end gap-2 max-md:items-start">');
  });
});

describe('M6 — tabs, matrices and the hand-made phone list', () => {
  it("a department's tab links are 44px high on a phone", () => {
    has(
      sus('_ui.tsx'),
      'rounded-lg border px-3 py-1.5 text-sm max-md:inline-flex max-md:min-h-11 max-md:items-center',
    );
    has(
      sus('PartnershipsPages.tsx'),
      'rounded-lg border px-3 py-1.5 text-sm max-md:inline-flex max-md:min-h-11 max-md:items-center',
    );
  });

  it("Marketing's page tabs are the shared Tabs (a project, the expenses)", () => {
    has(mkt('ProjectPage.tsx'), "import { Tabs } from '@/shared/ui/Tabs';");
    has(mkt('RequestsPages.tsx'), "import { Tabs } from '@/shared/ui/Tabs';");
    for (const f of ['ProjectPage.tsx', 'RequestsPages.tsx'])
      expect(mkt(f), f).not.toMatch(/className="[^"]*border-b-2 px-3 py-2/);
  });

  it('the monthly report stays a matrix that scrolls sideways inside its own box', () => {
    has(
      sus('MonthlyReportPage.tsx'),
      '<div className="overflow-x-auto rounded-xl border border-slate-200 bg-white max-md:overscroll-x-contain">',
    );
    // The analysis matrix of a Marketing project keeps its sideways scroll too.
    has(mkt('ProjectAnalysisTab.tsx'), '<Table cards={false}');
  });

  it('the requests list keeps its one-tap phone cards, switching at md like every shared component', () => {
    const src = sus('RequestsPages.tsx');
    has(src, '<ul className="space-y-2 md:hidden">');
    has(src, '<div className="hidden md:block">');
    lacks(src, 'sm:hidden');
    lacks(src, 'hidden sm:block');
  });
});

describe('M6 — phone cards show what matters first', () => {
  it('Sustainability names its card columns where the first three are not the point', () => {
    has(sus('CommunityPages.tsx'), '<Table primary={[0, 1, 2, 7, 8]}');
    has(sus('GrantsPages.tsx'), '<Table primary={[0, 1, 3, 6, 7]}');
    has(sus('OutcomesPages.tsx'), '<Table primary={[0, 1, 2, 4]}');
    has(sus('OutcomesPages.tsx'), '<Table primary={[0, 1, 4, 5, 6]}');
    // The impact factors: a card per material with every indicator's factor.
    has(
      sus('ImpactPages.tsx'),
      '<Table primary={[0, ...d.indicators.filter((i) => i.active).map((_, n) => n + 1)]}',
    );
  });

  it('Marketing names its card columns: campaigns, expenses, KPIs, the dashboard and the analysis', () => {
    has(mkt('CampaignsPage.tsx'), '<Table primary={[0, 1, 3, 5, 6]}');
    // The dashboard's projects keep «حالة المؤشر» (achieved / below / exceeded, MKT §13) on the card.
    has(mkt('MarketingDashboardPage.tsx'), '<Table primary={[0, 1, 2, 4, 5]}');
    has(mkt('MarketingKpiPage.tsx'), '<Table primary={[0, 1, 2, 3, 4]}');
    has(mkt('RequestsPages.tsx'), '<Table primary={[0, 1, 3, 6]}');
    // The procurement tickets: number, subject, «الحاجة بتاريخ» and the state.
    has(mkt('RequestsPages.tsx'), '<Table primary={[0, 1, 4, 6]}');
    has(mkt('ProjectAnalysisTab.tsx'), '<Table primary={[0, 1, 2, 3, 5]}');
    has(mkt('GrowthPages.tsx'), '<Table primary={[0, ...MKT_TRACKING_METRICS.map((_, n) => n + 1)]}');
  });
});

describe('M6 — dialogs and forms keep their buttons at the bottom of a phone', () => {
  it('no dialog or form row of the slice is a hand-made «flex justify-end gap-2» any more', () => {
    for (const f of M6_FILES)
      expect(flat(read(f)), f).not.toMatch(/className="flexjustify-endgap-2(pt-\d)?"/);
    for (const f of SUS_FILES.filter((x) => !/(MonthlyReport|SustainabilityHome|_ui)/.test(x)))
      has(read(f), '<FormActions', f);
    for (const f of [
      'CampaignsPage.tsx',
      'ContentPage.tsx',
      'GrowthPages.tsx',
      'MarketingTasksPage.tsx',
      'PlansPage.tsx',
      'ProjectPage.tsx',
      'RequestsPages.tsx',
      'SocialPages.tsx',
    ])
      has(mkt(f), '<FormActions', f);
  });
});

describe('M6 — date fields', () => {
  it('every left-to-right date, month and date-time field of the slice is the shared DateInput', () => {
    for (const f of M6_FILES)
      expect(flat(read(f)), f).not.toMatch(/<Input[^>]*type="(date|datetime-local|month)"[^>]*dir="ltr"/);
    has(sus('MonthlyReportPage.tsx'), '<DateInput className="max-w-40" type="month"');
    has(mkt('MarketingTasksPage.tsx'), '<DateInput type="datetime-local" value={f.dueAt}');
  });
});

describe('M6 — touch targets of 44px on a phone', () => {
  it('the Sustainability home: «التقويم» and the upcoming initiatives', () => {
    const src = sus('SustainabilityHomePage.tsx');
    has(src, "className={cx('text-sm text-brand-700 hover:underline', TAP)}");
    has(src, "className={cx('min-w-0 truncate font-medium text-brand-700 hover:underline', TAP_LINE)}");
  });

  it("an entity: its counts open their lists, its records' links are 44px", () => {
    const src = sus('EntitiesPage.tsx');
    has(
      src,
      "<Link className={cx('text-brand-700 hover:underline tabular', TAP)} to={`/sustainability/initiatives?entityId=${e._id}`}>",
    );
    expect(flat(src).match(/TAP_GROUP\)/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it("the monthly report's links and note buttons; a picked file's «إزالة»", () => {
    const src = sus('MonthlyReportPage.tsx');
    has(src, "className={cx('mt-1 text-xs text-brand-700 hover:underline', TAP)}");
    has(sus('_ui.tsx'), 'className={`shrink-0 text-red-700 hover:underline ${TAP}`}');
  });

  it('the Marketing home: «الكل» and the lists of projects and tasks', () => {
    const src = mkt('MarketingHomePage.tsx');
    has(src, `<Link to="/marketing/projects" className={cx('text-sm text-brand-700 hover:underline', TAP)}>`);
    has(src, "className={cx('min-w-0 truncate font-medium text-brand-700 hover:underline', TAP_LINE)}");
  });

  it('the checkbox rows of the filters, the reports and the forms are 44px', () => {
    for (const f of [
      'CampaignsPage.tsx',
      'MarketingReportsPage.tsx',
      'ProjectsPage.tsx',
      'RequestsPages.tsx',
      'SocialPages.tsx',
    ])
      expect(flat(mkt(f)), f).toMatch(/<label(key=\{[^}]*\})?className=\{cx\('flex[^']*',TAP_ROW\)\}>/);
    has(sus('ImpactPages.tsx'), "className={cx('flex items-center gap-1.5 text-sm', TAP_ROW)}");
  });

  it("a report list's buttons are 44px rows in both departments", () => {
    has(mkt('MarketingReportsPage.tsx'), "'w-full rounded-md px-2 py-1.5 text-start text-sm', TAP_ROW,");
    has(sus('ImpactPages.tsx'), "'w-full rounded-md px-2 py-1.5 text-start text-sm', TAP_ROW,");
  });

  it('the Marketing task calendar: «لوحة مهام القسم» and its items', () => {
    const src = mkt('MarketingTasksPage.tsx');
    has(
      src,
      "'rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50', TAP, 'max-md:justify-center'",
    );
    has(
      src,
      "'block w-full truncate rounded-md border-s-4 bg-slate-50 px-1.5 py-1 text-start text-xs hover:bg-slate-100', TAP_ROW,",
    );
  });
});
