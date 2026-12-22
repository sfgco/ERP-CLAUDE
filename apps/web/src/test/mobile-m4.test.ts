import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as salesTap from '../pages/sales/_mobile';
import {
  TAP as CS_TAP,
  TAP_BLOCK as CS_TAP_BLOCK,
  TAP_H as CS_TAP_H,
  TAP_ROW as CS_TAP_ROW,
} from '../pages/cs/_ui';
import { cardLayout, isStatusLabel, rowPlan } from '@/shared/ui/mobile';

/**
 * M4 «المبيعات وخدمة العملاء على الجوال» [CLAUDE.md golden rule 9; SAL §16; CS §6.4, §6.13; DECISIONS §46 M4]: the
 * pages under pages/sales and pages/cs fit a phone below `md` and stay as they were from it up. Without a DOM the
 * choices are checked on the helpers and the pages' source; the pages were measured in a headless browser at 375 px
 * (no target under 44px, no sideways scroll) and compared with `main` at 768 and 1280 px.
 */
const web = join(__dirname, '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
/** The source without spaces and line breaks (and trailing commas), so a Prettier pass cannot break a check. */
const flat = (src: string) => src.replace(/\s+/g, '').replace(/,([)\]}])/g, '$1');
const files = (dir: string): string[] =>
  readdirSync(join(web, dir)).flatMap((f) => {
    const p = `${dir}/${f}`;
    if (statSync(join(web, p)).isDirectory()) return files(p);
    return /\.tsx?$/.test(f) && !f.endsWith('.test.ts') ? [p] : [];
  });
const pages = [...files('pages/sales'), ...files('pages/cs')];

describe('M4 — phone classes only below md', () => {
  it('every helper class of Sales and Customer Service is a max-md: class', () => {
    const all = [...Object.values(salesTap), CS_TAP, CS_TAP_BLOCK, CS_TAP_H, CS_TAP_ROW];
    expect(all.length).toBeGreaterThan(8);
    for (const v of all) for (const c of String(v).split(/\s+/)) expect(c, String(v)).toMatch(/^max-md:/);
    expect(salesTap.TAP).toBe(CS_TAP);
    expect(salesTap.TAP).toContain('max-md:min-h-11');
    expect(salesTap.TAP).toContain('max-md:min-w-11');
  });

  it('no small height class is left without its 44px phone height', () => {
    for (const f of pages) {
      const lines = read(f).split('\n');
      lines.forEach((line, i) => {
        if (!/\bmin-h-(8|9|10)\b/.test(line) || f.endsWith('_mobile.ts')) return;
        const near = lines.slice(i, i + 3).join('\n');
        expect(near, `${f}:${i + 1}`).toMatch(/TAP_H|TAP\b|max-md:min-h-11/);
      });
    }
  });

  it('the dashboards’ shared «تحديث» is 44px on a phone (one class in KpiDelta)', () => {
    expect(read('shared/ui/KpiDelta.tsx')).toContain('disabled:opacity-60 max-md:min-h-11');
  });
});

describe('M4 — filters behind «تصفية»', () => {
  it('the list pages fold their filter rows into FilterBar', () => {
    for (const f of [
      'pages/sales/CustomersPage.tsx',
      'pages/sales/PipelinePage.tsx',
      'pages/sales/LeadsPage.tsx',
      'pages/sales/requests/RequestsPage.tsx',
      'pages/sales/pricing/QuotesPage.tsx',
      'pages/sales/pricing/ContractsPage.tsx',
      'pages/cs/InboxPage.tsx',
      'pages/cs/LeadsPage.tsx',
      'pages/cs/TransfersPages.tsx',
      'pages/cs/CustomersPages.tsx',
      'pages/cs/SharePages.tsx',
      'pages/cs/ManagementPages.tsx',
    ]) {
      const src = read(f);
      expect(src, f).toContain('<FilterBar');
      expect(src, f).toMatch(/active=\{activeFilterCount\(/);
    }
  });

  it('a drill-down from a dashboard is the banner’s, and an incoming list’s «all» is no filter', () => {
    expect(read('pages/sales/CustomersPage.tsx')).toContain("ignore: ['sort', 'view', ...DRILL]");
    expect(read('pages/sales/PipelinePage.tsx')).toContain("ignore: ['view', 'opportunity', ...DRILL]");
    expect(read('pages/cs/TransfersPages.tsx')).toContain(
      "activeFilterCount(sp, { defaults: { open: 'all' } })",
    );
    expect(read('pages/cs/ManagementPages.tsx')).toContain(
      "activeFilterCount(sp, { defaults: { open: 'true' } })",
    );
  });
});

describe('M4 — the table cards', () => {
  it('the hand-made phone lists of Sales are retired: the shared table cards do the same', () => {
    for (const f of [
      'pages/sales/CustomersPage.tsx',
      'pages/sales/requests/RequestsPage.tsx',
      'pages/sales/pricing/DiscountMatrixPage.tsx',
    ]) {
      const src = read(f);
      expect(src, f).not.toContain('hidden md:block');
      expect(src, f).not.toMatch(/<ul className="[^"]*md:hidden/);
    }
    // A request's card still opens the request by a real link (unstyled, so the desktop row is unchanged).
    expect(read('pages/sales/requests/RequestsPage.tsx')).toContain(
      '<Link to={`/sales/requests/${r._id}`} onClick={(e) => e.stopPropagation()}>',
    );
  });

  it('Customer Service keeps its lg phone lists: they show from 768 to 1023 px as well', () => {
    for (const f of ['pages/cs/InboxPage.tsx', 'pages/cs/LeadsPage.tsx', 'pages/cs/TransfersPages.tsx'])
      expect(read(f), f).toContain('lg:hidden');
  });

  it('the cards name the important columns: amounts and states, not only the first three', () => {
    const wanted: [string, string][] = [
      ['pages/sales/PipelinePage.tsx', 'primary={[1, 2, 4, 7]}'],
      ['pages/sales/requests/RequestsPage.tsx', 'primary={[1, 2, 4, 5, 6]}'],
      ['pages/sales/pricing/DiscountMatrixPage.tsx', 'primary={[1, 2, 3, 5]}'],
      ['pages/sales/pricing/PriceListPage.tsx', 'primary={[0, 3, 4, 6]}'],
      ['pages/sales/pricing/QuotesPage.tsx', 'primary={[0, 1, 3, 5]}'],
      ['pages/sales/pricing/QuoteLinesTable.tsx', 'primary={[1, 2, 3, internal ? 8 : 7]}'],
      ['pages/sales/pricing/ContractsPage.tsx', 'primary={[0, 1, 4, 5, 6]}'],
      ['pages/sales/management/SalesAchievedPage.tsx', 'primary={[0, 2, 3, 5]}'],
      ['pages/sales/management/SalesKpiPage.tsx', 'primary={[0, 1, 2, 5]}'],
      ['pages/sales/management/SalesTargetsPage.tsx', 'primary={[0, 1, 3, 4, 6]}'],
      ['pages/sales/management/SalesTasksPage.tsx', 'primary={[1, 3, 4]}'],
      ['pages/sales/management/SalesDashboardPage.tsx', 'primary={[0, 1, 2, 3]}'],
      ['pages/sales/management/PerformanceReportPanel.tsx', 'primary={[0, 1, 2, 3]}'],
      ['pages/sales/CustomersPage.tsx', 'primary={cardColumns}'],
      ['pages/cs/CustomersPages.tsx', 'primary={[0, 1, 3, 6]}'],
      ['pages/cs/SharePages.tsx', 'primary={[0, 1, 3, 5]}'],
      ['pages/cs/ManagementPages.tsx', 'primary={[0, 1, 4, 5, 6]}'],
    ];
    for (const [f, p] of wanted) expect(read(f), f).toContain(p);
    // The pipeline: the opportunity heads the card, its customer, value and stage follow; the number waits.
    const pipeline = cardLayout(
      ['#', 'الفرصة', 'العميل', 'الخدمة', 'القيمة', 'المسؤول', 'المتابعة', 'المرحلة'],
      {
        primary: [1, 2, 4, 7],
      },
    );
    expect(pipeline.roles).toEqual([
      'detail',
      'title',
      'primary',
      'detail',
      'primary',
      'detail',
      'detail',
      'primary',
    ]);
  });

  it('columns not side by side: «عرض التفاصيل» comes after the last shown one, not in the middle (shared, M4)', () => {
    // Sales customers, manager: checkbox, number, name, city, status, owner, last contact, next follow-up, tags.
    const l = cardLayout(
      ['', '#', 'الاسم', 'المدينة', 'الحالة', 'المسؤول', 'آخر تواصل', 'المتابعة', 'الوسوم'],
      {
        primary: [2, 4, 5, 7],
      },
    );
    expect(l.roles).toEqual([
      'lead',
      'detail',
      'title',
      'detail',
      'primary',
      'primary',
      'detail',
      'primary',
      'detail',
    ]);
    const plan = rowPlan(
      l.roles.map(() => ({ span: 1, managed: true })),
      l,
    );
    expect(plan.findIndex((p) => p.toggle)).toBe(7);
    expect(read('shared/ui/index.tsx')).toMatch(/\{children\}\n\s*<\/td>\n\s*\{toggle && ctx && \(/);
  });

  it('the status rule of M1 keeps a contract’s state and a request’s holder apart', () => {
    const words = { status: 'الحالة', word: 'حالة' };
    expect(isStatusLabel('حالة العقد', words)).toBe(true);
    expect(isStatusLabel('القسم المسؤول حاليًا', words)).toBe(false);
  });
});

describe('M4 — forms, dialogs and dates', () => {
  it('no dialog or form keeps a hand-drawn save row: FormActions everywhere', () => {
    // Any `flex justify-end` row, with or without a gap or a margin; only the four single buttons followed by more
    // content keep their place (DECISIONS §46 M4 «Buttons at the bottom»).
    const kept: Record<string, number> = {
      'pages/sales/PipelinePage.tsx': 2,
      'pages/sales/LeadsPage.tsx': 2,
    };
    for (const f of pages) {
      const rows = read(f).match(/<div className="[^"]*\bflex justify-end\b[^"]*">/g) ?? [];
      expect(rows.length, f).toBe(kept[f] ?? 0);
    }
    for (const f of [
      'pages/sales/CustomerPage.tsx',
      'pages/sales/CustomersPage.tsx',
      'pages/sales/NewCustomerDialog.tsx',
      'pages/sales/pricing/QuotePage.tsx',
      'pages/sales/pricing/QuotesPage.tsx',
      'pages/sales/pricing/PriceListPage.tsx',
      'pages/sales/pricing/ContractsPage.tsx',
      'pages/sales/requests/RequestDetailPage.tsx',
      'pages/sales/requests/NewRequestPage.tsx',
      'pages/sales/management/SalesTargetsPage.tsx',
      'pages/sales/management/SalesLibraryPage.tsx',
      'pages/sales/management/PerformanceReportPanel.tsx',
      'pages/cs/ConversationPage.tsx',
      'pages/cs/InboxPage.tsx',
      'pages/cs/TransfersPages.tsx',
      'pages/cs/CustomersPages.tsx',
      'pages/cs/LeadsPage.tsx',
      'pages/cs/ManagementPages.tsx',
      'pages/cs/CustomerPicker.tsx',
      'pages/sales/CustomerDocuments.tsx',
      'pages/cs/CsSettingsPage.tsx',
      'pages/cs/SharePages.tsx',
    ])
      expect(read(f), f).toContain('<FormActions');
    // The lone «إرسال» of a contract's certificate, and the dialogs' lone «إغلاق» rows keep their margin.
    expect(flat(read('pages/sales/pricing/ContractsPage.tsx'))).toMatch(
      /<FormActions><ButtononClick=\{\(\)=>act\.mutate\(\{path:`certificates\/\$\{sendCert!\.certId\}\/send`/,
    );
    for (const f of [
      'pages/sales/management/SalesTargetsPage.tsx',
      'pages/sales/management/PerformanceReportPanel.tsx',
      'pages/sales/management/SalesLibraryPage.tsx',
    ])
      expect(read(f), f).toContain('<FormActions className="mt-4">');
  });

  it('a left-to-right date field is DateInput; one without dir="ltr" keeps its direction from md up', () => {
    for (const f of pages) {
      const src = read(f);
      expect(src, f).not.toMatch(/<Input[^>]*type="(date|datetime-local|month)"[^>]*dir="ltr"/);
      expect(src, f).not.toMatch(/<Input\s+type="(date|datetime-local|month)"\s+dir="ltr"/);
    }
    expect(read('pages/sales/pricing/DiscountMatrixPage.tsx')).toContain('<DateInput');
    expect(read('pages/sales/management/period.tsx')).toContain('<DateInput');
    // Customer Service's new transfer keeps its plain date field (no dir="ltr" before M4).
    expect(read('pages/cs/TransfersPages.tsx')).toContain('<Input type="date" value={f.targetDate}');
  });
});

describe('M4 — the small targets the audit listed are 44px on a phone', () => {
  it('Sales', () => {
    const customer = read('pages/sales/CustomerPage.tsx');
    expect(customer).toContain('className={`text-xs text-brand-700 hover:underline ${TAP}`}');
    expect(customer).toMatch(/'whitespace-nowrap rounded-md px-3 py-1\.5',\s*TAP_H,/);
    expect(read('pages/sales/LeadsPage.tsx')).toMatch(/'rounded-md px-2\.5 py-1\.5',\s*SWITCH,/);
    expect(read('pages/sales/PipelinePage.tsx')).toMatch(/'rounded-md px-2\.5 py-1\.5',\s*SWITCH,/);
    expect(read('pages/sales/management/SalesTasksPage.tsx')).toMatch(
      /'min-h-9 rounded-md px-3 text-sm',\s*TAP_H,/,
    );
    expect(read('pages/sales/management/SalesLibraryPage.tsx')).toContain(
      '<Link to="/reports" className={`text-brand-700 hover:underline ${TAP}`}>',
    );
    expect(read('pages/sales/management/SalesKpiPage.tsx')).toContain('hover:underline ${TAP}');
    expect(read('pages/sales/management/SalesReportsPage.tsx')).toMatch(
      /'w-full rounded-md px-2 py-1\.5 text-start text-sm',\s*TAP_H,/,
    );
    expect(read('pages/sales/pricing/QuotePage.tsx')).toContain('hover:underline ${TAP}');
    expect(read('pages/sales/requests/RequestDetailPage.tsx')).toContain(
      'className={`text-brand-700 hover:underline ${TAP}`}',
    );
    expect(read('pages/sales/CustomersPage.tsx')).toContain('<label className={TAP_BOX}>');
  });

  it('Customer Service', () => {
    expect(read('pages/cs/CsHomePage.tsx')).toContain(
      'className={`text-sm text-brand-700 hover:underline ${TAP}`}',
    );
    expect(read('pages/cs/CsHomePage.tsx')).toContain('hover:text-brand-700 ${TAP_H}');
    expect(read('pages/cs/LeadsPage.tsx')).toContain(
      'mt-1 inline-block text-xs text-brand-700 hover:underline tabular ${TAP}',
    );
    expect(read('pages/cs/SharePages.tsx')).toContain(
      'className={`text-sm text-brand-700 hover:underline ${TAP}`}',
    );
    expect(read('pages/cs/ManagementPages.tsx')).toContain(
      '<Link to="/cs/reactivation" className={`text-sm text-brand-700 hover:underline ${TAP}`}>',
    );
    expect(read('pages/cs/ManagementPages.tsx')).toContain(
      'className={`flex items-center gap-1 text-sm ${TAP_ROW}`}',
    );
    expect(read('pages/cs/CsSettingsPage.tsx')).toContain(
      'className={`flex items-center gap-2 text-sm ${TAP_ROW}`}',
    );
    expect(read('pages/cs/TransfersPages.tsx')).toContain(
      'className={`text-brand-700 hover:underline tabular ${TAP}`}',
    );
    expect(read('pages/cs/ConversationPage.tsx')).toContain(
      'className={`font-medium text-brand-700 hover:underline ${TAP}`}',
    );
  });
});

describe('M4 review — the opened card, the meta link, the share log', () => {
  it('an opened card starts with its checkbox and heading, even when a hidden column comes first (shared)', () => {
    const css = flat(read('styles.css'));
    const phone = css.slice(css.indexOf('@mediascreenand(width<48rem){'));
    expect(phone).toContain(".ui-table>tbody>tr>td[data-col='lead']{order:-2;}");
    expect(phone).toContain(".ui-table>tbody>tr>td[data-col='title']{order:-1;}");
    // A hidden number between the checkbox and the name no longer breaks the heading's centring.
    expect(phone).toContain(
      ".ui-table>tbody>tr>td[data-col='lead']~td[data-col='title']{align-self:center;}",
    );
    expect(phone).not.toContain("td[data-col='lead']+td[data-col='title']");
    // Outside the phone block nothing orders the cells: the desktop table keeps its columns.
    expect(css.slice(0, css.indexOf('@mediascreenand(width<48rem){'))).not.toContain('order:');
  });

  it('a visit’s linked record in its meta line is a 44px target on a phone', () => {
    expect(read('pages/sales/management/SalesTasksPage.tsx')).toContain(
      '<Link to={href} className={`hover:underline ${TAP}`}>',
    );
  });

  it('the share log’s own «مسح التصفية» (the customer only) shows from md up; on a phone the sheet has one', () => {
    expect(flat(read('pages/cs/SharePages.tsx'))).toContain(
      '<Buttonvariant="ghost"className="max-md:hidden"onClick={()=>set(\'customerId\',\'\')}>',
    );
  });
});
