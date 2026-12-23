import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FILTER_CARD, TAP, TAP_BUTTON } from '@/pages/_phone';

/**
 * M9 «الصفحات الباقية» [CLAUDE.md golden rule 9; LEG §1; FIN §3; EP §14; DECISIONS §46 M9]: Legal Affairs, the team
 * board, the department financial requests, employee reports, the profile, discussions, the weekly summary, sign-in
 * and the administration, fitted to a phone below the `md` width and unchanged from it up. As in M1 and M2 the web
 * tests run without a DOM: the choices are locked on the pages' source, layout-insensitive (Prettier may rewrap them).
 */
const web = join(__dirname, '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
const flat = (src: string) => src.replace(/\s+/g, '').replace(/,([)\]}])/g, '$1');
const has = (src: string, snippet: string, msg?: string) => expect(flat(src), msg).toContain(flat(snippet));
const lacks = (src: string, snippet: string, msg?: string) =>
  expect(flat(src), msg).not.toContain(flat(snippet));

const M9_FILES = [
  'pages/_phone.tsx',
  'pages/legal/_ui.tsx',
  'pages/legal/InboundPages.tsx',
  'pages/legal/MailPages.tsx',
  'pages/legal/RequestActions.tsx',
  'pages/legal/RequestsPages.tsx',
  'pages/legal/ResendPage.tsx',
  'pages/legal/SummaryPages.tsx',
  'pages/manager/TeamAttendancePage.tsx',
  'pages/manager/TeamPage.tsx',
  'pages/finance/RequestsPage.tsx',
  'pages/finance/RequestFormPage.tsx',
  'pages/finance/RequestPage.tsx',
  'pages/finance/StatementsPages.tsx',
  'pages/me/FinanceTab.tsx',
  'pages/me/OffboardingPage.tsx',
  'pages/me/PayslipsPage.tsx',
  'pages/me/PerformancePage.tsx',
  'pages/me/ProfilePage.tsx',
  'pages/me/ProfileTabs.tsx',
  'pages/me/SecurityPage.tsx',
  'pages/me/WarningsTab.tsx',
  'pages/auth/LoginPage.tsx',
  'pages/auth/ForgotPasswordPage.tsx',
  'pages/discussions/DiscussionsPage.tsx',
  'pages/insights/WeeklySummaryPage.tsx',
  'pages/reports/ReportsListPage.tsx',
  'pages/reports/ReportDetailPage.tsx',
  'pages/reports/RequestReportDialog.tsx',
  'pages/requests/NewRequestDialog.tsx',
  'pages/requests/_form.tsx',
  'pages/admin/AuditPage.tsx',
  'pages/admin/BranchesPage.tsx',
  'pages/admin/DepartmentsPage.tsx',
  'pages/admin/HolidaysPage.tsx',
  'pages/admin/MasterDataPage.tsx',
  'pages/admin/UsersPage.tsx',
];

describe('M9 — the phone classes change nothing from md up', () => {
  it('every helper class is a phone-only class (max-md:), and a target is 44px', () => {
    for (const cls of [TAP, TAP_BUTTON, FILTER_CARD]) {
      for (const p of cls.split(/\s+/)) expect(p, cls).toMatch(/^max-md:/);
    }
    expect(TAP).toContain('max-md:min-h-11');
    expect(TAP).toContain('max-md:min-w-11');
    expect(TAP_BUTTON).toBe('max-md:min-h-11');
  });

  it('no page of the slice uses a breakpoint other than md for its phone layout', () => {
    for (const f of M9_FILES) expect(read(f), f).not.toMatch(/\bmax-sm:|\bmax-lg:/);
  });

  it('the visible label of a date box in a sheet shows on a phone only', () => {
    has(
      read('pages/_phone.tsx'),
      '<span className="text-sm font-medium text-slate-700 md:hidden">{label}</span>',
    );
  });
});

describe('M9 — the list pages fold their filters behind «تصفية»', () => {
  it('Legal requests: the archive filters, the state tiles counted and cleared', () => {
    const src = read('pages/legal/RequestsPages.tsx');
    has(src, '<Card className={FILTER_CARD}>');
    has(src, '<FilterBar active={activeFilterCount(filters)}');
    has(src, 'setParams(new URLSearchParams(), { replace: true }); setPage(1);');
  });

  it('the department financial requests: a search form; a statement or party drill-down is kept', () => {
    const src = read('pages/finance/RequestsPage.tsx');
    has(src, '<FilterBar as="form"');
    has(
      src,
      "active={activeFilterCount(sp, { ignore: ['statementId', 'partyId'], defaults: { view: 'all' } })}",
    );
    has(src, "for (const k of ['statementId', 'partyId']) if (sp.get(k)) next.set(k, sp.get(k)!);");
  });

  it('the statements, the team attendance, employee reports and the audit log', () => {
    has(
      read('pages/finance/StatementsPages.tsx'),
      '<FilterBar className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4" active={activeFilterCount(sp)}',
    );
    const team = read('pages/manager/TeamAttendancePage.tsx');
    has(team, 'className="grid gap-2 sm:col-span-3 sm:grid-cols-3"'); // three cells of the page's four, as before
    has(
      team,
      'activeFilterCount({ from, to, exceptionsOnly }, { defaults: { from: riyadhToday(), to: riyadhToday() } })',
    );
    const reports = read('pages/reports/ReportsListPage.tsx');
    has(reports, 'active={activeFilterCount({ type, q, from, to })}');
    has(reports, "<SheetLabel label={t('reports.periodFrom')}>");
    has(reports, "<SheetLabel label={t('reports.periodTo')}>");
    // Review 6: «كل الإجراءات» only widens the default, so it is not counted.
    has(
      read('pages/admin/AuditPage.tsx'),
      "activeFilterCount({ modules, action: action === ALL_ACTIONS ? '' : action }, { defaults: { action: ALL_BUT_VIEWS } })",
    );
  });

  it('review 1: the discussions fold their state, kind and «المفتوحة فقط» behind «تصفية»; the views stay on the page', () => {
    const src = read('pages/discussions/DiscussionsPage.tsx');
    has(src, '<FilterBar className="md:contents" active={activeFilterCount(params, { ignore: [\'view\'] })}');
    has(src, "for (const k of ['state', 'kind', 'open']) next.delete(k);");
    // The views' tablist is before the bar (outside the sheet); the two selects and the checkbox inside it.
    const f = flat(src);
    const bar = f.indexOf(flat('<FilterBar'));
    const end = f.indexOf(flat('</FilterBar>'));
    expect(f.indexOf(flat('role="tablist"'))).toBeLessThan(bar);
    for (const inside of [
      "onChange={(e) => set('state', e.target.value)}",
      "onChange={(e) => set('kind', e.target.value)}",
      "t('discussions.openOnly')",
    ]) {
      const at = f.indexOf(flat(inside));
      expect(at, inside).toBeGreaterThan(bar);
      expect(at, inside).toBeLessThan(end);
    }
    has(src, '<label className="flex items-center gap-2 text-sm max-md:min-h-11">');
  });
});

describe('M9 — a form ends in FormActions (sticky at the bottom on a phone)', () => {
  const rows: [string, number][] = [
    ['pages/legal/InboundPages.tsx', 2],
    ['pages/legal/RequestActions.tsx', 1],
    ['pages/legal/RequestsPages.tsx', 1],
    ['pages/legal/ResendPage.tsx', 1],
    ['pages/finance/RequestFormPage.tsx', 1],
    ['pages/finance/RequestPage.tsx', 1],
    ['pages/finance/StatementsPages.tsx', 1],
    ['pages/me/FinanceTab.tsx', 1],
    ['pages/me/OffboardingPage.tsx', 1],
    ['pages/me/ProfilePage.tsx', 1],
    ['pages/me/SecurityPage.tsx', 1],
    ['pages/me/WarningsTab.tsx', 1],
    ['pages/discussions/DiscussionsPage.tsx', 3],
    ['pages/reports/ReportDetailPage.tsx', 1],
    ['pages/reports/RequestReportDialog.tsx', 1],
    ['pages/admin/BranchesPage.tsx', 2],
    ['pages/admin/DepartmentsPage.tsx', 1],
    ['pages/admin/MasterDataPage.tsx', 1],
    ['pages/admin/UsersPage.tsx', 2],
  ];
  it.each(rows)('%s', (f, n) => {
    const src = read(f);
    expect((src.match(/<FormActions[\s>]/g) ?? []).length, f).toBeGreaterThanOrEqual(n);
    // No hand-made end-of-form row is left: any `flex justify-end` div, with or without more classes.
    expect(src, f).not.toMatch(/<div className="flex (flex-wrap )?justify-end[^"]*">/);
  });

  it('a lone send button keeps its place at the start from md up', () => {
    for (const f of [
      'pages/legal/InboundPages.tsx',
      'pages/legal/RequestActions.tsx',
      'pages/legal/RequestsPages.tsx',
    ])
      has(read(f), '<FormActions className="md:justify-start">', f);
  });

  it('a cancel button inside a link fills its half of the bar on a phone', () => {
    has(
      read('pages/finance/RequestFormPage.tsx'),
      '<Button type="button" variant="secondary" className="max-md:w-full">',
    );
  });
});

describe('M9 — 44px targets outside the tables', () => {
  it('links outside running text and small buttons', () => {
    has(
      read('pages/legal/_ui.tsx'),
      '<Link to={to} className={`${cls} text-brand-700 hover:underline ${TAP}`}>',
    );
    has(
      read('pages/legal/_ui.tsx'),
      'className={`min-h-9 px-3 py-1 ${TAP_BUTTON}`} onClick={() => downloadAttachment(f.attachmentId)}',
    );
    // Review 3: padding, not `TAP` — an inline-flex summary loses its disclosure marker. `py-3` (12 + 20 + 12 = 44):
    // the final phone audit (run 51225041839) measured `py-2.5` at 40px.
    has(
      read('pages/legal/RequestsPages.tsx'),
      '<summary className="cursor-pointer text-brand-700 max-md:py-3">',
    );
    lacks(
      read('pages/legal/RequestsPages.tsx'),
      '<summary className={`cursor-pointer text-brand-700 ${TAP}`}>',
    );
    has(
      read('pages/manager/TeamAttendancePage.tsx'),
      'className={`self-end pb-2 text-sm text-brand-700 hover:underline ${TAP} max-md:pb-0`}',
    );
    has(read('pages/manager/TeamPage.tsx'), 'className={`text-sm text-brand-700 hover:underline ${TAP}`}');
    has(
      read('pages/auth/LoginPage.tsx'),
      '<Link to="/forgot-password" className={`text-brand-700 hover:underline ${TAP}`}>',
    );
    has(
      read('pages/auth/ForgotPasswordPage.tsx'),
      '<Link to="/login" className={`text-brand-700 hover:underline ${TAP}`}>',
    );
    has(
      read('pages/reports/ReportDetailPage.tsx'),
      'className={`text-sm text-brand-700 hover:underline ${TAP}`}',
    );
    has(read('pages/insights/WeeklySummaryPage.tsx'), 'className={`text-brand-700 hover:underline ${TAP}`}');
    has(
      read('pages/finance/StatementsPages.tsx'),
      'className={`text-brand-700 hover:underline ${TAP}`} onClick={() => downloadAttachment(s.file!.attachmentId)}',
    );
    for (const f of [
      'pages/discussions/DiscussionsPage.tsx',
      'pages/legal/InboundPages.tsx',
      'pages/legal/MailPages.tsx',
    ])
      has(read(f), '`min-h-9 px-3 py-1 ${TAP_BUTTON}`', f);
  });

  it('toggles, pills and checkbox rows', () => {
    has(
      read('pages/me/ProfileTabs.tsx'),
      "'inline-flex min-h-10 items-center rounded-full border px-3.5 text-sm font-medium transition max-md:min-h-11'",
    );
    has(read('pages/me/SecurityPage.tsx'), "'min-h-10 rounded-md px-3.5 max-md:min-h-11'");
    has(read('pages/discussions/DiscussionsPage.tsx'), "'min-h-9 rounded-md px-3 text-sm max-md:min-h-11'");
    has(
      read('pages/insights/WeeklySummaryPage.tsx'),
      "'rounded-full border px-3 py-1 text-sm max-md:min-h-11'",
    );
    has(read('pages/reports/ReportsListPage.tsx'), 'rounded-md px-2.5 py-1.5 max-md:min-h-11');
    has(
      read('pages/legal/SummaryPages.tsx'),
      '<label key={x.key} className="flex items-center gap-1 text-sm max-md:min-h-11">',
    );
    expect((read('pages/requests/_form.tsx').match(/gap-2 text-sm max-md:min-h-11/g) ?? []).length).toBe(3);
    expect(
      (read('pages/finance/RequestFormPage.tsx').match(/flex items-center gap-2 max-md:min-h-11/g) ?? [])
        .length,
    ).toBe(2);
  });
});

describe('M9 — phone cards show the figures that matter', () => {
  it('names the card columns where the key ones are not the first three', () => {
    has(read('pages/manager/TeamAttendancePage.tsx'), 'primary={[0, 1, 2, 5, 6]}'); // worked and late
    has(read('pages/manager/TeamPage.tsx'), 'primary={[0, 1, 2, 3, 4]}'); // open tasks and pending requests
    has(read('pages/finance/StatementsPages.tsx'), 'primary={[0, 1, 2, 6, 8]}'); // the total and the state
    // Review 4: a statement's invoices — number, supplier, total, status.
    has(
      read('pages/finance/StatementsPages.tsx'),
      "<Table primary={[0, 1, 4, 5]} head={[t('fin.requests.number'), t('fin.fields.supplier'),",
    );
    has(read('pages/legal/MailPages.tsx'), 'primary={[0, 1, 3]}'); // the delivery state
  });
});

describe('M9 — date fields go through DateInput', () => {
  it('every left-to-right date box of the slice', () => {
    for (const f of [
      'pages/legal/SummaryPages.tsx',
      'pages/manager/TeamAttendancePage.tsx',
      'pages/finance/RequestFormPage.tsx',
      'pages/finance/StatementsPages.tsx',
      'pages/me/OffboardingPage.tsx',
      'pages/reports/ReportsListPage.tsx',
      'pages/reports/RequestReportDialog.tsx',
      'pages/admin/HolidaysPage.tsx',
    ]) {
      const src = read(f);
      has(src, '<DateInput', f);
      expect(src, f).not.toMatch(/type="(date|month)"\s+dir="ltr"|dir="ltr"\s+type="(date|month)"/);
    }
    has(read('pages/finance/StatementsPages.tsx'), '<DateInput type="month" className="w-40"');
  });

  it('a date box with no visible label is told apart in the sheet', () => {
    lacks(read('pages/reports/ReportsListPage.tsx'), '<Input type="date"');
  });
});

describe('M9 — the independent review (2026-12-23)', () => {
  it('review 2: checkbox labels, record links and the supplier results are 44px on a phone', () => {
    has(
      read('pages/finance/StatementsPages.tsx'),
      '<label className="flex items-center gap-2 text-sm max-md:min-h-11"> <input type="checkbox" checked={declaredEmpty}',
    );
    for (const f of [
      'pages/admin/DepartmentsPage.tsx',
      'pages/admin/PositionsPage.tsx',
      'pages/admin/UnitsPage.tsx',
    ])
      has(
        read(f),
        '<label className="flex items-center gap-2 text-sm max-md:min-h-11"> <input type="checkbox" {...form.register(\'active\')} />',
        f,
      );
    const req = read('pages/finance/RequestPage.tsx');
    has(
      req,
      '<Link className={`text-brand-700 underline ${TAP}`} to={`/finance/custodies/${r.custody._id}`}>',
    );
    has(
      req,
      '<Link className={`text-brand-700 underline ${TAP}`} to={`/finance/custodies/${r.openedCustody._id}`}>',
    );
    const profile = read('pages/me/ProfilePage.tsx');
    has(
      profile,
      'className={`text-brand-700 underline ${TAP}`} onClick={() => downloadAttachment(e.secondment!.reportAttachmentId!)}',
    );
    has(profile, '<Link to="/tasks/secondments" className={`text-brand-700 underline ${TAP}`}>');
    has(
      read('pages/me/OffboardingPage.tsx'),
      '<a className={`text-brand-700 underline ${TAP}`} href={`/api/v1/files/${o.experienceCertificate.attachmentId}/download`}',
    );
    has(
      read('pages/finance/RequestFormPage.tsx'),
      'text-start text-sm hover:bg-slate-50 max-md:min-h-11 max-md:py-3" onClick={() => up({ partyId: s._id',
    );
  });

  it('review 5: a long attachment name of a report wraps inside its button', () => {
    has(
      read('pages/reports/ReportDetailPage.tsx'),
      '<Button key={a._id} variant="secondary" className="max-w-full" onClick={() => downloadAttachment(a._id)}>',
    );
    has(
      read('pages/reports/ReportDetailPage.tsx'),
      '<span className="min-w-0 break-all">{a.originalName}</span>',
    );
  });
});
