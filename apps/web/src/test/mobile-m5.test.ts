import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as hrUi from '@/pages/hr/_ui';
import { TAP as FIN_TAP, TAP_LINE, TAP_ROW as FIN_TAP_ROW } from '@/pages/finance/_ui';

/**
 * M5 «الموارد البشرية والمالية» [CLAUDE.md golden rule 9; HR §5; FIN §2; DECISIONS §46 M5]: the pages under
 * `pages/hr/` and `pages/finance/` (Finance's own screens — the department's «الطلبات المالية» are M9), the HR
 * dashboard and the HR request's page, fitted to a phone below the `md` width and unchanged from it up. As in M1 and
 * M2 the web tests run without a DOM: the choices are locked on the pages' source.
 */
const web = join(__dirname, '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
const hr = (f: string) => read(`pages/hr/${f}`);
const fin = (f: string) => read(`pages/finance/${f}`);
/** The source without its layout: a check of a snippet holds however Prettier wraps the line (as M2). */
const flat = (src: string) => src.replace(/\s+/g, '').replace(/,([)\]}])/g, '$1');
const has = (src: string, snippet: string, msg?: string) => expect(flat(src), msg).toContain(flat(snippet));
const lacks = (src: string, snippet: string, msg?: string) =>
  expect(flat(src), msg).not.toContain(flat(snippet));

const HR_FILES = [
  'AppraisalPage.tsx',
  'AttendancePage.tsx',
  'DisciplinePage.tsx',
  'EmployeeAttendanceTabs.tsx',
  'EmployeeH3aTabs.tsx',
  'EmployeeH3bTabs.tsx',
  'EmployeePage.tsx',
  'EmployeesPage.tsx',
  'ExpiringPage.tsx',
  'ExportPage.tsx',
  'GoalDialog.tsx',
  'HrHomePage.tsx',
  'ImprovementPlanPage.tsx',
  'JobChangesPage.tsx',
  'LeaveBalancesPage.tsx',
  'OffboardingDetailPage.tsx',
  'OffboardingPage.tsx',
  'OfferPage.tsx',
  'OrgChartPage.tsx',
  'PayrollPage.tsx',
  'PayrollRunPage.tsx',
  'PerformancePage.tsx',
  'ProfileChangesPage.tsx',
  'RecruitmentPage.tsx',
  'RequisitionPage.tsx',
  'SecondmentsPage.tsx',
  'ShiftsPage.tsx',
  'TrainingCoursePage.tsx',
  'TrainingPage.tsx',
  '_ui.tsx',
].map((f) => `pages/hr/${f}`);
const FIN_FILES = [
  'InboxPage.tsx',
  'InvoicesPages.tsx',
  'ManagementPages.tsx',
  'PartiesPages.tsx',
  'PaymentsPages.tsx',
  'ReceiptsPages.tsx',
  'RevenuePage.tsx',
  'ReviewPage.tsx',
  'SettingsPage.tsx',
  'SettlementsPage.tsx',
  '_ui.tsx',
].map((f) => `pages/finance/${f}`);
const M5_FILES = [
  ...HR_FILES,
  ...FIN_FILES,
  'pages/dashboards/HrDashboardPage.tsx',
  'pages/requests/RequestDetailPage.tsx',
];

describe('M5 — the phone classes change nothing from md up', () => {
  it("every helper class of HR's and Finance's screens is a phone-only class (max-md:)", () => {
    const helpers = [...Object.values(hrUi), FIN_TAP, FIN_TAP_ROW, TAP_LINE];
    expect(helpers.length).toBeGreaterThanOrEqual(9);
    for (const cls of helpers) {
      expect(typeof cls).toBe('string');
      for (const p of String(cls).split(/\s+/)) expect(p, String(cls)).toMatch(/^max-md:/);
    }
    // A link or small button: 44 x 44 at least on a phone; a lone box: a 44px square.
    for (const tap of [hrUi.TAP, FIN_TAP]) {
      expect(tap).toContain('max-md:min-h-11');
      expect(tap).toContain('max-md:min-w-11');
    }
    expect(hrUi.TAP_BOX).toContain('max-md:size-11');
    expect(hrUi.TAP_ROW).toBe('max-md:min-h-11');
    expect(FIN_TAP_ROW).toBe('max-md:min-h-11');
  });

  it('no page of the slice uses a breakpoint other than md for its phone layout', () => {
    for (const f of M5_FILES) expect(read(f), f).not.toMatch(/\bmax-sm:|\bmax-lg:/);
  });

  it('the shared dashboard bar row is 44px on a phone only', () => {
    has(
      read('pages/dashboards/_ui.tsx'),
      'className="block rounded px-1 hover:bg-slate-50 max-md:grid max-md:min-h-11 max-md:items-center"',
    );
  });
});

describe('M5 — the offer page no longer runs off a phone', () => {
  it("a long value (the applicant's e-mail) breaks inside its line", () => {
    expect(hrUi.WRAP_ANY).toBe('max-md:min-w-0 max-md:[overflow-wrap:anywhere]');
    has(hr('OfferPage.tsx'), "<dd className={cx('text-slate-900', WRAP_ANY)}>");
  });
});

describe('M5 — list filters fold behind «تصفية»', () => {
  const usesFilterBar = (src: string, f: string) => {
    has(src, "import { FilterBar } from '@/shared/ui/FilterBar';", f);
    expect(src, f).toMatch(/<FilterBar[\s\S]*?active=\{activeFilterCount\(/);
    expect(src, f).toMatch(/onClear=\{/);
  };

  it('HR: attendance (today is the default, not a filter) and employees', () => {
    usesFilterBar(hr('AttendancePage.tsx'), 'AttendancePage');
    has(hr('AttendancePage.tsx'), '{ defaults: { from: riyadhToday(), to: riyadhToday() } }');
    has(hr('AttendancePage.tsx'), "<Card className={cx('mt-3', FILTER_CARD)}>");
    usesFilterBar(hr('EmployeesPage.tsx'), 'EmployeesPage');
  });

  it('Finance: invoices, receipts, revenue and the four lists of payments', () => {
    for (const f of ['InvoicesPages.tsx', 'ReceiptsPages.tsx', 'RevenuePage.tsx', 'PaymentsPages.tsx'])
      usesFilterBar(fin(f), f);
    expect(fin('PaymentsPages.tsx').match(/<FilterBar/g)?.length).toBe(4);
  });

  it('Finance: the search forms — inbox, archive, parties — are FilterBar forms, so a search closes the sheet', () => {
    for (const f of ['InboxPage.tsx', 'ManagementPages.tsx', 'PartiesPages.tsx']) {
      usesFilterBar(fin(f), f);
      expect(fin(f), f).toMatch(/<FilterBar\s+as="form"/);
    }
  });

  it('a tile or a tab above the list is not a filter; a dashboard drill-down keeps its own banner', () => {
    has(fin('InboxPage.tsx'), "const INBOX_TILES = ['queue', 'mine', 'late'];");
    has(fin('InboxPage.tsx'), 'activeFilterCount(sp, { ignore: INBOX_TILES })');
    has(fin('PaymentsPages.tsx'), "activeFilterCount(sp, { ignore: ['view'] })");
    has(fin('InvoicesPages.tsx'), "activeFilterCount(sp, { ignore: ['tab', ...DRILL] })");
    has(
      fin('InvoicesPages.tsx'),
      "for (const k of ['tab', ...DRILL]) for (const v of sp.getAll(k)) next.append(k, v);",
    );
    // Revenue: the kind buttons stay on the page and the dashboard's «side» has its own clear.
    has(fin('RevenuePage.tsx'), "activeFilterCount({ q: val('q'), from: val('from'), to: val('to') })");
  });
});

describe('M5 — tabs, forms and dates', () => {
  it("the employee's file and performance use the shared Tabs, no hand-made tab row is left", () => {
    has(hr('EmployeePage.tsx'), '<Tabs items={tabs} value={tab} onChange={setTab} />');
    has(
      hr('PerformancePage.tsx'),
      '<Tabs items={tabs} value={tab} onChange={setTab} className="mb-4 mt-3" />',
    );
    for (const f of HR_FILES) expect(read(f), f).not.toContain('role="tablist"');
  });

  it('no dialog or form row of the slice is a hand-made «flex justify-end gap-2» any more', () => {
    for (const f of M5_FILES) lacks(read(f), '<div className="flex justify-end gap-2">', f);
    for (const f of [
      'EmployeesPage.tsx',
      'EmployeePage.tsx',
      'OfferPage.tsx',
      'AttendancePage.tsx',
      'PerformancePage.tsx',
    ])
      has(hr(f), '<FormActions>', f);
    for (const f of ['InvoicesPages.tsx', 'PartiesPages.tsx', 'ReceiptsPages.tsx', 'PaymentsPages.tsx'])
      has(fin(f), '<FormActions>', f);
  });

  it('every left-to-right date field of the slice is the shared DateInput, the archive month too', () => {
    for (const f of M5_FILES) {
      expect(read(f), f).not.toMatch(/<Input\s+type="date"\s+dir="ltr"/);
      expect(read(f), f).not.toMatch(/<Input\s+dir="ltr"\s+type="date"/);
    }
    has(fin('ManagementPages.tsx'), '<DateInput type="month" aria-label={t(\'fin.archive.month\')}');
  });
});

describe('M5 — touch targets of 44px on a phone', () => {
  it('«رجوع» and the record links outside the tables', () => {
    has(hr('OfferPage.tsx'), "className={cx('text-sm text-brand-700 hover:underline', TAP)}");
    has(
      read('pages/requests/RequestDetailPage.tsx'),
      "className={cx('text-sm text-brand-700 hover:underline', TAP)}",
    );
    has(hr('EmployeePage.tsx'), "className={cx('text-sm text-brand-700 hover:underline', TAP)}");
    has(
      fin('ManagementPages.tsx'),
      'className={cx(\'tabular text-sm text-brand-700 hover:underline\', TAP)} dir="ltr"',
    );
  });

  it("the org chart's fold arrow is a 44px square", () => {
    has(hr('OrgChartPage.tsx'), "className={cx('text-slate-500', TAP_BOX)}");
  });

  it('the small switch rows say which one is pressed and are 44px high', () => {
    for (const f of ['ExpiringPage.tsx', 'JobChangesPage.tsx']) expect(hr(f), f).toContain('${TAP_PILL}');
    const dash = read('pages/dashboards/HrDashboardPage.tsx');
    has(dash, 'aria-pressed={period === k}');
    expect(dash).toContain('${TAP_PILL}');
  });

  it('pick lists in dialogs and the export: a party, a donor, an employee, a chosen chip, «إغلاق» of a cycle', () => {
    has(fin('InvoicesPages.tsx'), 'onClick={() => setParty(p)}');
    expect(flat(fin('InvoicesPages.tsx'))).toMatch(
      /hover:border-brand-300',TAP_ROW\)\}onClick=\{\(\)=>setParty\(p\)\}/,
    );
    expect(flat(fin('ReceiptsPages.tsx'))).toMatch(
      /hover:border-brand-300',TAP_ROW\)\}onClick=\{\(\)=>setDonor\(p\)\}/,
    );
    const exp = hr('ExportPage.tsx');
    has(
      exp,
      'className={`flex w-full items-center justify-between px-3 py-1.5 text-start hover:bg-slate-50 ${TAP_ROW}`}',
    );
    has(exp, 'hover:bg-brand-100 ${TAP} max-md:px-3`}');
    has(exp, 'className={`text-xs text-slate-500 underline ${TAP}`}');
    has(
      hr('PerformancePage.tsx'),
      "className={cx('text-slate-600 hover:underline', TAP)} onClick={() => closeCycle.mutate(c._id)}",
    );
  });

  it("the Finance dashboard's lines that open their lists are 44px rows", () => {
    has(fin('ManagementPages.tsx'), "className={cx('block rounded hover:bg-slate-50', TAP_LINE)}");
  });

  it('checkbox rows are 44px high', () => {
    // EmployeesPage.tsx no longer has a checkbox row: «حساب البوابة» is a select since the invitations [DECISIONS §49].
    for (const f of ['OfferPage.tsx', 'AttendancePage.tsx']) expect(hr(f), f).toContain('${TAP_ROW}');
    has(hr('EmployeesPage.tsx'), "<Select {...form.register('accountMode')}>");
  });
});

describe('M5 — phone cards show what matters first', () => {
  it('payroll, receipts, statements, notes and the ready-to-invoice list name their card columns', () => {
    has(hr('PayrollPage.tsx'), '<Table primary={[0, 1, 2, 6]}');
    has(hr('PayrollRunPage.tsx'), '<Table primary={[0, 1, 4]}');
    has(fin('ReceiptsPages.tsx'), '<Table primary={[0, 1, 2, 3, 6]}');
    expect(fin('ReceiptsPages.tsx').match(/<Table primary=\{\[0, 1, 4, 5, 6\]\}/g)?.length).toBe(2);
    has(fin('InvoicesPages.tsx'), '<Table primary={[0, 2, 4, 7, 8]}');
    has(fin('InvoicesPages.tsx'), '<Table primary={[0, 1, 2, 4]}');
    has(fin('InvoicesPages.tsx'), "primary={tab === 'issued' ? [0, 2, 6, 9, 10] : [0, 2, 6, 7]}");
  });

  it('the ageing table stays a matrix that scrolls inside its box', () => {
    has(fin('ReceiptsPages.tsx'), '<Table cards={false} head={[t(`fin.rct.ageing.groups.${params.groupBy}`)');
  });
});

describe('M5 review (2026-12-23) — what the independent review found', () => {
  it('no row at the end of a form or dialog of the slice is a hand-made «justify-end» row: each is FormActions', () => {
    for (const f of M5_FILES) expect(read(f), f).not.toMatch(/<div className="[^"]*\bjustify-end\b[^"]*">/);
    const count = (src: string) => src.match(/<FormActions[\s>]/g)?.length ?? 0;
    expect(count(hr('RequisitionPage.tsx'))).toBeGreaterThanOrEqual(7);
    expect(count(hr('OffboardingDetailPage.tsx'))).toBeGreaterThanOrEqual(7);
    expect(count(hr('OfferPage.tsx'))).toBeGreaterThanOrEqual(4);
    for (const f of ['OffboardingPage.tsx', 'EmployeesPage.tsx', 'AttendancePage.tsx'])
      expect(count(hr(f)), f).toBeGreaterThanOrEqual(1);
    has(hr('EmployeeH3bTabs.tsx'), '<FormActions className="sm:col-span-3">');
    for (const f of ['SettlementsPage.tsx', 'ReviewPage.tsx'])
      expect(count(fin(f)), f).toBeGreaterThanOrEqual(1);
    // The invoice's mail dialog as the receipts' statement dialog: open the mail, confirm it went, close.
    has(
      fin('InvoicesPages.tsx'),
      '<FormActions> <a href={sent.mailto}> <Button className="max-md:w-full">{t(\'fin.inv.openMail\')}</Button>',
    );
  });

  it('leave balances: the year, type, department and search fold behind «تصفية»; this year and annual leave are defaults', () => {
    const src = hr('LeaveBalancesPage.tsx');
    has(src, "import { FilterBar } from '@/shared/ui/FilterBar';");
    has(src, "<Card className={cx('mt-3', FILTER_CARD)}>");
    has(
      src,
      "active={activeFilterCount({ year, leaveType, departmentId, q }, { defaults: { year: thisYear, leaveType: 'annual' } })}",
    );
    has(src, "setYear(thisYear); setLeaveType('annual'); setDepartmentId(''); setQ('');");
  });

  it('the bold figure of a row stays on the phone card: the balance, the net salary, the deadline and the net paid', () => {
    has(hr('LeaveBalancesPage.tsx'), "t('leave.balance'), '']} primary={[0, 1, 5]}>");
    has(hr('EmployeeAttendanceTabs.tsx'), "t('leave.balance')]} primary={[0, 4]}>");
    has(hr('EmployeeH3aTabs.tsx'), "t('payroll.attendanceShort'), '']} primary={[0, 3]}>");
    // The status column is named too: a page's `primary` turns M1's every-status rule off.
    has(fin('SettlementsPage.tsx'), "t('common.status'), '']} primary={[0, 1, 4, 5, 7]}>");
  });

  it("the HR dashboard's request links keep the space before their count on a phone (inline-flex drops it)", () => {
    const dash = read('pages/dashboards/HrDashboardPage.tsx');
    expect(flat(dash).match(/TAP,'max-md:gap-1'\)/g)?.length).toBe(2);
  });

  it("Finance's date boxes in the filter sheet carry their words above them on a phone (M2's SheetLabel)", () => {
    has(fin('_ui.tsx'), '<span className="text-sm font-medium text-slate-700 md:hidden">{label}</span>');
    expect(fin('InboxPage.tsx').match(/<SheetLabel label=/g)?.length).toBe(2);
    expect(fin('ManagementPages.tsx').match(/<SheetLabel label=/g)?.length).toBe(3);
    expect(fin('PaymentsPages.tsx').match(/<SheetLabel label=/g)?.length).toBe(4);
  });

  it('the requests list shared by HR, the manager and the employee: «مسح الفلاتر» is a 44px target', () => {
    const src = read('pages/requests/RequestsListPage.tsx');
    has(src, "import { TAP } from '../hr/_ui';");
    has(src, "className={cx('text-brand-700 hover:underline', TAP)}> {t('requests.clearFilters')}");
  });
});
