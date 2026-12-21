import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FILTER_CARD, TAP, TAP_BOX, TAP_ROW } from '@/pages/ops/_ui';

/**
 * M2 «صفحات الميدان (التشغيل والحضور)» [CLAUDE.md golden rule 9; OPS §7; HR §3.4; DECISIONS §46 M2]: the pages the
 * field staff, the driver and the Operations desk use, fitted to a phone below the `md` width and unchanged from it up.
 * As in M1 the web tests run without a DOM: the choices are locked on the pages' source. The pages themselves were
 * rendered in a headless browser at 375, 390 and 1280 px (the desktop screenshots identical to main's).
 */
const web = join(__dirname, '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
const ops = (f: string) => read(`pages/ops/${f}`);
/**
 * The source without its layout: no whitespace, no trailing comma before a closing bracket. A check of a snippet holds
 * however Prettier wraps the line (review of 2026-12-21).
 */
const flat = (src: string) => src.replace(/\s+/g, '').replace(/,([)\]}])/g, '$1');
const has = (src: string, snippet: string, msg?: string) => expect(flat(src), msg).toContain(flat(snippet));
const lacks = (src: string, snippet: string, msg?: string) =>
  expect(flat(src), msg).not.toContain(flat(snippet));

const M2_FILES = [
  'pages/ops/VisitsPages.tsx',
  'pages/ops/IntakePages.tsx',
  'pages/ops/ContainersPages.tsx',
  'pages/ops/VehiclesPages.tsx',
  'pages/ops/WeightsPages.tsx',
  'pages/ops/ManagementPages.tsx',
  'pages/ops/CalendarPage.tsx',
  'pages/ops/JobPage.tsx',
  'pages/ops/JobVisits.tsx',
  'pages/ops/JobScrapTasks.tsx',
  'pages/ops/JobContact.tsx',
  'pages/ops/VisitResources.tsx',
  'pages/ops/MonthlyReportPage.tsx',
  'pages/ops/_ui.tsx',
  'pages/me/AttendancePage.tsx',
];

describe('M2 — the phone classes change nothing from md up', () => {
  it('every helper class is a phone-only class (max-md:)', () => {
    for (const cls of [TAP, TAP_BOX, TAP_ROW, FILTER_CARD]) {
      const parts = cls.split(/\s+/);
      expect(parts.length).toBeGreaterThan(0);
      for (const p of parts) expect(p, cls).toMatch(/^max-md:/);
    }
    // A link or small button: 44 x 44 at least on a phone.
    expect(TAP).toContain('max-md:min-h-11');
    expect(TAP).toContain('max-md:min-w-11');
    expect(TAP_BOX).toContain('max-md:size-11');
  });

  it('no page of the slice uses a breakpoint other than md for its phone layout', () => {
    for (const f of M2_FILES) expect(read(f), f).not.toMatch(/\bmax-sm:|\bmax-lg:/);
  });
});

describe('M2 — the list pages fold their filters behind «تصفية»', () => {
  it('visits, intake, containers, vehicles, daily weights and the calendar use FilterBar with a count', () => {
    for (const f of [
      'VisitsPages.tsx',
      'IntakePages.tsx',
      'ContainersPages.tsx',
      'VehiclesPages.tsx',
      'WeightsPages.tsx',
      'CalendarPage.tsx',
    ]) {
      const src = ops(f);
      has(src, "import { FilterBar } from '@/shared/ui/FilterBar';", f);
      expect(src, f).toMatch(/<FilterBar[\s\S]*?active=\{activeFilterCount\(/);
      expect(src, f).toMatch(/onClear=\{/);
    }
  });

  it('a filter card steps aside on a phone, so «تصفية» stands on the page', () => {
    for (const f of ['VisitsPages.tsx', 'IntakePages.tsx', 'ContainersPages.tsx'])
      has(ops(f), '<Card className={FILTER_CARD}>', f);
    // Its border, background, shadow and padding — on a phone only.
    expect(FILTER_CARD).toBe('max-md:border-0 max-md:bg-transparent max-md:shadow-none max-md:[&>div]:p-0');
  });

  it("today's period of the daily weights is not counted as a filter", () => {
    has(
      ops('WeightsPages.tsx'),
      "activeFilterCount(f, { ignore: ['includeCorrected'], defaults: { from: today, to: today } })",
    );
  });

  it('in the phone sheet the date range says which box is «من» and which «إلى»; from md up no label shows', () => {
    const ui = ops('_ui.tsx');
    has(ui, '<span className="text-sm font-medium text-slate-700 md:hidden">{label}</span>');
    has(ops('VisitsPages.tsx'), "<SheetLabel label={t('ops.visits.from')}>");
    has(ops('VisitsPages.tsx'), "<SheetLabel label={t('ops.visits.to')}>");
    has(ops('WeightsPages.tsx'), "<SheetLabel label={t('sus.reports.from')}>");
    has(ops('WeightsPages.tsx'), "<SheetLabel label={t('sus.reports.to')}>");
  });

  it('clearing the daily weights keeps the box under the table that shows the corrected rows', () => {
    has(
      ops('WeightsPages.tsx'),
      'new URLSearchParams({ from: today, to: today, ...(f.includeCorrected ? { includeCorrected: f.includeCorrected } : {}) })',
    );
  });

  it('the calendar keeps its period and arrows in view; only the filters fold', () => {
    const src = flat(ops('CalendarPage.tsx'));
    const bar = src.indexOf('<FilterBar');
    for (const before of ['stepDay(day, range, -1)', '<DateInput className="max-w-44" value={day}']) {
      expect(src.indexOf(flat(before)), before).toBeGreaterThan(-1);
      expect(src.indexOf(flat(before)), before).toBeLessThan(bar);
    }
  });
});

describe('M2 — dialogs and forms keep their buttons at the bottom of a phone', () => {
  it('no dialog or form row of the slice is a hand-made «flex justify-end gap-2» any more', () => {
    for (const f of M2_FILES) lacks(read(f), '<div className="flex justify-end gap-2">', f);
    for (const f of [
      'VisitsPages.tsx',
      'ContainersPages.tsx',
      'VehiclesPages.tsx',
      'WeightsPages.tsx',
      'JobPage.tsx',
      'JobVisits.tsx',
      'JobScrapTasks.tsx',
      'JobContact.tsx',
      'VisitResources.tsx',
    ])
      has(ops(f), '<FormActions>', f);
  });

  it('«أوزان الجمعيات والمبادرات»: the link button fills its half of the bar on a phone', () => {
    has(ops('WeightsPages.tsx'), '<Button variant="secondary" className="max-md:w-full">');
  });
});

describe('M2 — date fields', () => {
  it('every left-to-right date field of the slice is the shared DateInput', () => {
    for (const f of M2_FILES) expect(read(f), f).not.toMatch(/<Input\s+type="date"\s+dir="ltr"/);
    has(ops('VisitsPages.tsx'), '<DateInput value={day}');
    has(ops('ManagementPages.tsx'), '<DateInput className="max-w-44" value={from}');
  });
});

describe('M2 — touch targets of 44px on a phone', () => {
  it('«مهامي اليوم»: the visit number opens the visit with a 44px target', () => {
    has(
      ops('VisitsPages.tsx'),
      `className={cx('font-mono text-sm text-brand-700 hover:underline', TAP)} dir="ltr"`,
    );
  });

  it('the visit: «فتح الطلب» and the contact phone', () => {
    const src = ops('VisitsPages.tsx');
    has(src, "<Link to={jobPath(v)} className={cx('text-sm text-brand-700 hover:underline', TAP)}>");
    has(src, "className={cx('text-brand-700', TAP)}>{v.contact.phone}</a>");
  });

  it("a container row's checkbox sits in a 44px label", () => {
    has(
      ops('ContainersPages.tsx'),
      '<label className={TAP_BOX}><input type="checkbox" aria-label={c.number}',
    );
  });

  it('the checkboxes of the reports and of the weights export are 44px rows', () => {
    has(ops('ManagementPages.tsx'), 'className={`flex items-center gap-1 text-sm ${TAP_ROW}`}');
    expect(ops('WeightsPages.tsx').match(/\$\{TAP_ROW\}/g)?.length).toBe(3);
  });

  it('the monthly report: every figure that opens its records, its links and its note buttons', () => {
    const src = ops('MonthlyReportPage.tsx');
    has(
      src,
      "className={cx('tabular min-h-8 font-semibold text-brand-700 hover:underline', TAP, 'max-md:justify-center')}",
    );
    expect(src).not.toMatch(/className="[^"]*min-h-8[^"]*"/);
    expect(flat(src).match(/,TAP\)/g)?.length).toBeGreaterThanOrEqual(7);
  });

  it('a removed file and a link in a row of Operations are 44px targets', () => {
    has(ops('_ui.tsx'), 'className={`shrink-0 text-red-700 hover:underline ${TAP}`}');
    for (const f of [
      'ContainersPages.tsx',
      'VehiclesPages.tsx',
      'VisitResources.tsx',
      'CalendarPage.tsx',
      'JobPage.tsx',
    ])
      expect(flat(ops(f)), f).toMatch(/className=\{cx\('[^']*hover:underline',TAP\)\}/);
  });

  it('attendance: «هذا الشهر / آخر 30 يوماً» are pressed buttons of 44px on a phone', () => {
    const src = read('pages/me/AttendancePage.tsx');
    has(src, 'aria-pressed={range === k}');
    has(src, "'rounded-md px-2.5 py-1 max-md:min-h-11 max-md:px-3.5'");
  });
});

describe('M2 — phone cards show what the field needs first', () => {
  it('attendance: the day, its state and the two punches', () => {
    has(read('pages/me/AttendancePage.tsx'), '<Table primary={[0, 1, 2, 3]}');
  });

  it('vehicles, deliveries, daily weights and the team performance name their card columns', () => {
    has(ops('VehiclesPages.tsx'), '<Table primary={[0, 1, 5, 6]}');
    has(ops('VehiclesPages.tsx'), '<Table primary={[0, 2, 4, 6, 7]}');
    has(ops('WeightsPages.tsx'), '<Table primary={[0, 1, 3, 6]}');
    has(ops('ManagementPages.tsx'), '<Table primary={[0, 1, 2, 3, 9]}');
  });
});
