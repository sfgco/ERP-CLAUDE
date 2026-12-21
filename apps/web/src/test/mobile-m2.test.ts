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
      expect(src, f).toContain("import { FilterBar } from '@/shared/ui/FilterBar';");
      expect(src, f).toMatch(/<FilterBar[\s\S]*?active=\{activeFilterCount\(/);
      expect(src, f).toMatch(/onClear=\{/);
    }
  });

  it('a filter card steps aside on a phone, so «تصفية» stands on the page', () => {
    for (const f of ['VisitsPages.tsx', 'IntakePages.tsx', 'ContainersPages.tsx'])
      expect(ops(f), f).toContain('<Card className={FILTER_CARD}>');
    // Its border, background, shadow and padding — on a phone only.
    expect(FILTER_CARD).toBe('max-md:border-0 max-md:bg-transparent max-md:shadow-none max-md:[&>div]:p-0');
  });

  it("today's period of the daily weights is not counted as a filter", () => {
    expect(ops('WeightsPages.tsx')).toContain(
      "activeFilterCount(f, { ignore: ['includeCorrected'], defaults: { from: today, to: today } })",
    );
  });

  it('the calendar keeps its period and arrows in view; only the filters fold', () => {
    const src = ops('CalendarPage.tsx');
    const bar = src.indexOf('<FilterBar');
    expect(src.indexOf('stepDay(day, range, -1)')).toBeLessThan(bar);
    expect(src.indexOf('<DateInput className="max-w-44" value={day}')).toBeLessThan(bar);
  });
});

describe('M2 — dialogs and forms keep their buttons at the bottom of a phone', () => {
  it('no dialog or form row of the slice is a hand-made «flex justify-end gap-2» any more', () => {
    for (const f of M2_FILES) expect(read(f), f).not.toContain('<div className="flex justify-end gap-2">');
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
      expect(ops(f), f).toContain('<FormActions>');
  });

  it('«أوزان الجمعيات والمبادرات»: the link button fills its half of the bar on a phone', () => {
    expect(ops('WeightsPages.tsx')).toContain('<Button variant="secondary" className="max-md:w-full">');
  });
});

describe('M2 — date fields', () => {
  it('every left-to-right date field of the slice is the shared DateInput', () => {
    for (const f of M2_FILES) expect(read(f), f).not.toMatch(/<Input\s+type="date"\s+dir="ltr"/);
    expect(ops('VisitsPages.tsx')).toContain('<DateInput value={day}');
    expect(ops('ManagementPages.tsx')).toContain('<DateInput className="max-w-44" value={from}');
  });
});

describe('M2 — touch targets of 44px on a phone', () => {
  it('«مهامي اليوم»: the visit number opens the visit with a 44px target', () => {
    expect(ops('VisitsPages.tsx')).toContain(
      "className={cx('font-mono text-sm text-brand-700 hover:underline', TAP)} dir=\"ltr\"",
    );
  });

  it('the visit: «فتح الطلب» and the contact phone', () => {
    const src = ops('VisitsPages.tsx');
    expect(src).toContain("<Link to={jobPath(v)} className={cx('text-sm text-brand-700 hover:underline', TAP)}>");
    expect(src).toContain("className={cx('text-brand-700', TAP)}>{v.contact.phone}</a>");
  });

  it("a container row's checkbox sits in a 44px label", () => {
    expect(ops('ContainersPages.tsx')).toMatch(
      /<label className=\{TAP_BOX\}>\s*<input type="checkbox" aria-label=\{c\.number\}/,
    );
  });

  it('the checkboxes of the reports and of the weights export are 44px rows', () => {
    expect(ops('ManagementPages.tsx')).toContain('className={`flex items-center gap-1 text-sm ${TAP_ROW}`}');
    expect(ops('WeightsPages.tsx').match(/\$\{TAP_ROW\}/g)?.length).toBe(3);
  });

  it('the monthly report: every figure that opens its records, its links and its note buttons', () => {
    const src = ops('MonthlyReportPage.tsx');
    expect(src).toContain("className={cx('tabular min-h-8 font-semibold text-brand-700 hover:underline', TAP, 'max-md:justify-center')}");
    expect(src).not.toMatch(/className="[^"]*min-h-8[^"]*"/);
    expect(src.match(/, TAP\)/g)?.length).toBeGreaterThanOrEqual(7);
  });

  it('a removed file and a link in a row of Operations are 44px targets', () => {
    expect(ops('_ui.tsx')).toContain('className={`shrink-0 text-red-700 hover:underline ${TAP}`}');
    for (const f of ['ContainersPages.tsx', 'VehiclesPages.tsx', 'VisitResources.tsx', 'CalendarPage.tsx', 'JobPage.tsx'])
      expect(ops(f), f).toMatch(/className=\{cx\('[^']*hover:underline', TAP\)\}/);
  });

  it('attendance: «هذا الشهر / آخر 30 يوماً» are pressed buttons of 44px on a phone', () => {
    const src = read('pages/me/AttendancePage.tsx');
    expect(src).toContain('aria-pressed={range === k}');
    expect(src).toContain("'rounded-md px-2.5 py-1 max-md:min-h-11 max-md:px-3.5'");
  });
});

describe('M2 — phone cards show what the field needs first', () => {
  it('attendance: the day, its state and the two punches', () => {
    expect(read('pages/me/AttendancePage.tsx')).toContain('<Table primary={[0, 1, 2, 3]}');
  });

  it('vehicles, deliveries, daily weights and the team performance name their card columns', () => {
    expect(ops('VehiclesPages.tsx')).toContain('<Table primary={[0, 1, 5, 6]}');
    expect(ops('VehiclesPages.tsx')).toContain('<Table primary={[0, 2, 4, 6, 7]}');
    expect(ops('WeightsPages.tsx')).toContain('<Table primary={[0, 1, 3, 6]}');
    expect(ops('ManagementPages.tsx')).toContain('<Table primary={[0, 1, 2, 3, 9]}');
  });
});
