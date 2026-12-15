import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIN_EXPENSE_TYPES,
  DEFAULT_FIN_REQUEST_TYPES,
  DEFAULT_FIN_TAX_CATEGORIES,
  FIN_APPROVER_ROLE_AR,
  FIN_CASE_FLAGS,
  FIN_CASE_FLAG_AR,
  FIN_CASE_KIND_AR,
  FIN_CUSTODY_STATE_AR,
  FIN_DASHBOARD_CARD_AR,
  FIN_REPORTS,
  FIN_REVENUE_REPORTS,
  FIN_ALL_REPORT_ORDER,
  FIN_PAYMENT_METHOD_AR,
  FIN_PAYMENT_STATE_AR,
  FIN_INBOX_QUEUES,
  FIN_INBOX_QUEUE_AR,
  FIN_INBOX_QUEUE_STATES,
  FIN_REQUEST_STATES,
  FIN_SOURCE_TYPES,
  FIN_SOURCE_TYPE_AR,
  FIN_ATTACHMENT_KIND_AR,
  FIN_PRIORITY_AR,
  FIN_REQUEST_STATE_AR,
  FIN_STATEMENT_PERIOD_AR,
  FIN_STATEMENT_STATE_AR,
  NOTIFICATION_TITLES_AR,
  NOTIFICATION_TYPES,
  NUMBER_PREFIXES,
  PARTY_ROLE_AR,
  PARTY_STATUS_AR,
  SETTING_DEFINITIONS,
  finPeriodOf,
  normalizeInvoiceNumber,
  vatOf,
} from '@eayni/shared';
import { webBadgeLabel } from '../../test/webLocale';

/**
 * Finance hygiene [FIN §13 «تنبيهات»; DECISIONS §29]: every notification the module relies on is registered, titled in
 * Arabic, labelled in the web and emitted by the API. The same file pins the spec's lists verbatim and the values the
 * owner has not given — nothing invented, nothing flagged or late on an empty rule. A pure source check (no database).
 */
const TYPES: [string, string][] = [
  ['finance.request.received', 'تنبيهات عند وصول فاتورة جديدة [FIN §13]; يرسل إشعاراً للمالية [FIN §15]'],
  ['finance.request.withdrawn', 'سحب القسم طلبه قبل القرار [Q23]'],
  ['finance.statement.received', 'كشف فواتير مجمع — إرسال للمالية [FIN §4 ب]'],
  ['finance.delegate.named', 'الموظف المفوض [FIN §12; Q5]'],
  ['finance.authority.changed', 'مصفوفة الصلاحيات المالية [FIN §12; Q3]'],
  ['finance.party.bank_change', 'تغيير بيانات بنكية بانتظار الاعتماد [FIN §8; Q9]'],
  // F2
  ['finance.request.needs_completion', 'تنبيهات عند طلب الاستكمال [FIN §13]'],
  ['finance.request.completed', 'رد القسم على طلب الاستكمال [FIN §15 step 4]'],
  ['finance.request.awaiting_approval', 'بانتظار الاعتماد: ينتظر موافقة صاحب الصلاحية [FIN §5]'],
  ['finance.request.decided', 'اعتماد أو رفض أو إعادة [FIN §15 step 4]'],
  ['finance.review.late', 'تجاوز مدة المراجعة — صامت ما دامت المدة فارغة [Q17]'],
  // F3
  ['finance.request.paid', 'إشعار القسم بعد السداد [FIN §15 step 6]'],
  ['finance.payable.due_soon', 'تنبيهات قبل موعد الاستحقاق — صامت ما دامت الأيام فارغة [FIN §13; Q17]'],
  ['finance.payable.overdue', 'تنبيهات بعد تجاوز موعد الاستحقاق [FIN §13]'],
  ['finance.custody.overdue', 'عهدة تجاوزت مهلة التسوية — صامت ما دامت المهلة فارغة [Q13]'],
];

const API_SRC = join(__dirname, '..', '..');
const WEB_LOCALE = join(API_SRC, '..', '..', 'web', 'src', 'locales', 'ar', 'common.json');
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(readFileSync(p, 'utf8'));
  }
  return out;
}

describe('Finance notifications and verbatim lists [FIN §3–§6, §8, §13]', () => {
  const code = sources(API_SRC).join('\n');
  const locale = JSON.parse(readFileSync(WEB_LOCALE, 'utf8')) as { notifications: { types: Record<string, unknown> }; fin: { pay: { states: Record<string, string>; methods: Record<string, string> }; custody: { states: Record<string, string> }; states: Record<string, string>; priorities: Record<string, string>; flags: Record<string, string>; inbox: { queues: Record<string, string> } } };

  it.each(TYPES)('%s — %s: registered, titled in Arabic, labelled in the web, emitted by the API', (type) => {
    expect(NOTIFICATION_TYPES as readonly string[]).toContain(type);
    expect(NOTIFICATION_TITLES_AR[type as (typeof NOTIFICATION_TYPES)[number]]).toMatch(/[؀-ۿ]/);
    expect(webBadgeLabel(locale.notifications.types, type), `web badge label for ${type}`).toMatch(/[؀-ۿ]/);
    expect(code.includes(`'${type}'`), `no API code emits ${type}`).toBe(true);
  });

  it('«حالات المراجعة» of §5 in the spec\'s words and order, plus «ملغي» (Q23); the web shows the same words', () => {
    expect(Object.values(FIN_REQUEST_STATE_AR)).toEqual(['مسودة', 'مرسل للمالية', 'تحت المراجعة', 'يحتاج استكمال', 'بانتظار الاعتماد', 'معتمد', 'مرفوض', 'بانتظار السداد', 'مدفوع', 'مغلق', 'ملغي']);
    expect(locale.fin.states).toEqual(FIN_REQUEST_STATE_AR);
    expect(Object.values(FIN_PRIORITY_AR)).toEqual(['عادي', 'عاجل', 'عاجل جداً']);
    expect(locale.fin.priorities).toEqual(FIN_PRIORITY_AR);
  });

  it('«نوع الطلب» of §3, «نوع المصروف» of §6 and the attachment kinds of §3 verbatim', () => {
    expect(DEFAULT_FIN_REQUEST_TYPES.map((x) => x.nameAr)).toEqual(['فاتورة مورد', 'مصروف تشغيلي', 'عهدة', 'تعويض', 'اشتراك', 'أخرى']);
    expect(DEFAULT_FIN_REQUEST_TYPES.filter((x) => x.payeeKind === 'employee').map((x) => x.code)).toEqual(['custody', 'reimbursement']);
    expect(DEFAULT_FIN_EXPENSE_TYPES.map((x) => x.nameAr)).toEqual(['تشغيلي', 'إداري', 'تسويقي', 'صيانة', 'رواتب', 'أخرى']);
    // Q1: the external account codes stay empty until the owner names the accounting program.
    expect(DEFAULT_FIN_EXPENSE_TYPES.every((x) => x.externalCode === '')).toBe(true);
    expect(Object.values(FIN_ATTACHMENT_KIND_AR).slice(0, 4)).toEqual(['الفاتورة', 'عرض السعر', 'أمر الشراء', 'محضر الاستلام']);
  });

  it('«كشف فواتير مجمع» of §4 ب: the two periods and the four states verbatim; the party lists of §8', () => {
    expect(Object.values(FIN_STATEMENT_PERIOD_AR)).toEqual(['أسبوعي', 'شهري']);
    expect(Object.values(FIN_STATEMENT_STATE_AR)).toEqual(['مسودة', 'مرسل', 'تحت المراجعة', 'مكتمل']);
    expect(PARTY_ROLE_AR).toMatchObject({ customer: 'عميل', supplier: 'مورد' });
    expect(PARTY_STATUS_AR).toEqual({ active: 'نشطة', inactive: 'غير نشطة' });
    expect(NUMBER_PREFIXES).toMatchObject({ financialRequest: 'FRQ', finStatement: 'FST', finPayment: 'PMT' });
  });

  it('what the owner has not given stays empty and provisional (DECISIONS §29 Q3, Q4, Q6, Q8, Q10–Q14, Q16, Q17)', () => {
    const def = (key: string) => SETTING_DEFINITIONS[key as keyof typeof SETTING_DEFINITIONS];
    expect(def('finance.authorityMatrix')).toMatchObject({ default: [], provisional: true });
    expect(def('finance.sod')).toMatchObject({ default: { reviewerMayPay: true }, provisional: true });
    expect(def('finance.taxCategories')).toMatchObject({ provisional: true });
    expect(DEFAULT_FIN_TAX_CATEGORIES.map((x) => [x.code, x.rateBp])).toEqual([['standard', 1500], ['zero_rated', 0], ['exempt', 0], ['out_of_scope', 0]]);
    expect(def('finance.payingAccounts').default).toEqual([]);
    expect(def('finance.statementPeriods').default).toEqual({});
    expect(def('finance.dueAlertDaysBefore').default).toEqual([]);
    for (const key of ['finance.monthlyCutoffDay', 'finance.reviewSlaBusinessDays', 'finance.duplicateWarnDays', 'finance.archiveRetentionYears', 'finance.custodyCeilingHalalas', 'finance.custodySettleWithinDays']) expect(def(key).default, key).toBeNull();
    // Q8: paying accounts carry a label only — no setting stores an IBAN of the cooperative.
    expect(Object.keys(SETTING_DEFINITIONS).filter((k) => k.startsWith('finance.') && /iban|bank/i.test(k))).toEqual([]);
  });

  it('the helpers shared by the API and the web: invoice numbers, VAT and statement periods', () => {
    expect(normalizeInvoiceNumber(' inv - ١٠٠١ ')).toBe('INV1001');
    expect(normalizeInvoiceNumber('INV/1001')).toBe(normalizeInvoiceNumber('inv 1001'));
    expect(vatOf(100_000, 1500)).toBe(15_000);
    expect(vatOf(333, 1500)).toBe(50);
    // The week runs Sunday to Saturday (the weekend is Friday–Saturday); the month is the calendar month.
    expect(finPeriodOf('weekly', '2026-12-02')).toEqual({ from: '2026-11-29', to: '2026-12-05' });
    expect(finPeriodOf('weekly', '2026-11-29')).toEqual({ from: '2026-11-29', to: '2026-12-05' });
    expect(finPeriodOf('monthly', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });

  it('F2 — the inbox: its queues cover every FIN §5 state once, the flags and queue names are the same words in the API and the web', () => {
    // Every state a file can be in belongs to exactly one queue; «مسودة» never reaches Finance.
    const queued = FIN_INBOX_QUEUES.filter((q) => q !== 'all').flatMap((q) => FIN_INBOX_QUEUE_STATES[q]);
    expect([...queued].sort()).toEqual(FIN_REQUEST_STATES.filter((x) => x !== 'draft').sort());
    expect([...FIN_INBOX_QUEUE_STATES.all].sort()).toEqual([...queued].sort());
    for (const q of FIN_INBOX_QUEUES) expect(locale.fin.inbox.queues[q], q).toBe(FIN_INBOX_QUEUE_AR[q]);
    for (const f of FIN_CASE_FLAGS) expect(locale.fin.flags[f], f).toBe(FIN_CASE_FLAG_AR[f]);
    expect(FIN_CASE_FLAG_AR.authority_unset).toBe('حدود الاعتماد غير محددة');
    // «مدير المالية» and «الإدارة التنفيذية» in the words of FIN §12.
    expect(FIN_APPROVER_ROLE_AR).toEqual({ finance_manager: 'مدير المالية', executive: 'الإدارة التنفيذية' });
    expect(Object.keys(FIN_CASE_KIND_AR)).toEqual(['payable', 'approval_only']);
    // One source type per record that reaches Finance [FIN §11]; Procurement joined with its module (Q20; DECISIONS §31 Q7).
    expect([...FIN_SOURCE_TYPES]).toEqual(['fin_request', 'mkt_expense', 'mkt_ticket', 'sales_request', 'hr_payroll_run', 'hr_settlement', 'hr_advance', 'customer_refund', 'prc_request']);
    for (const t of FIN_SOURCE_TYPES) expect(FIN_SOURCE_TYPE_AR[t]).toMatch(/[؀-ۿ]/);
    // The guard of FIN §12 is called from inside every source service — no page can go round it.
    for (const file of ['sales/requests.service.ts', 'marketing/requests.service.ts', 'hr/payroll.service.ts', 'hr/requests.service.ts', 'procurement/requests.service.ts'])
      expect(readFileSync(join(API_SRC, 'modules', file), 'utf8'), file).toContain('assertFinanceStep(');
  });

  it('F3 — «حالة الدفع» and «طريقة الدفع» of §6 verbatim; one ledger behind every payment door', () => {
    expect(Object.values(FIN_PAYMENT_STATE_AR)).toEqual(['غير مدفوع', 'مدفوع جزئياً', 'مدفوع']);
    expect(Object.values(FIN_PAYMENT_METHOD_AR)).toEqual(['تحويل بنكي', 'بطاقة', 'نقدي', 'أخرى']);
    expect(locale.fin.pay.states).toEqual(FIN_PAYMENT_STATE_AR);
    expect(locale.fin.pay.methods).toEqual(FIN_PAYMENT_METHOD_AR);
    expect(locale.fin.custody.states).toEqual(FIN_CUSTODY_STATE_AR);
    expect(locale.fin.flags.from_custody).toBe('تُسدَّد من العهدة');
    // «ربط كل دفعة بالفاتورة الأصلية لمنع تكرار السداد» [FIN §13]: the pages other departments already pay from
    // write through the ledger — none of them keeps a payment of its own.
    for (const file of ['marketing/requests.service.ts', 'hr/payroll.routes.ts', 'hr/offboarding.routes.ts'])
      expect(readFileSync(join(API_SRC, 'modules', file), 'utf8'), file).toContain('recordSourcePayment(');
    // The ledger is append-only: no code path updates or deletes one of its rows.
    const finance = sources(join(API_SRC, 'modules', 'finance')).join('\n');
    expect(finance).not.toMatch(/FinPayment\.(updateOne|updateMany|findOneAndUpdate|findByIdAndUpdate|deleteOne|deleteMany|findOneAndDelete|findByIdAndDelete)\(/);
    expect(finance).not.toMatch(/FinCustodyEvent\.(updateOne|updateMany|findOneAndUpdate|deleteOne|deleteMany)\(/);
    // Q8, Q13, Q17: proof on by default; the ceiling, the deadline and the alert days wait for the owner.
    const def = (key: string) => SETTING_DEFINITIONS[key as keyof typeof SETTING_DEFINITIONS];
    expect(def('finance.paymentProofRequired').default).toBe(true);
  });

  it('F4 — the ten cards of §2 and the report names of §9 verbatim; the export batches are append-only; no account code of any program is shipped', () => {
    expect(Object.values(FIN_DASHBOARD_CARD_AR)).toEqual(['الفواتير الواردة', 'بانتظار المراجعة', 'الفواتير الناقصة', 'الفواتير المعتمدة', 'بانتظار السداد', 'الفواتير المدفوعة', 'إجمالي الإيرادات', 'إجمالي المصروفات', 'المستحقات', 'التقارير']);
    // The twelve reports of §9: nine of phase 1, the three of the revenue side in F8 (Q18) — none dropped, none renamed —
    // plus the customers and ageing reports and the invoice register of phase 2 (Q15).
    const phase2 = FIN_REVENUE_REPORTS.map((r) => r.labelAr).filter((l) => !['تقرير العملاء', 'تقرير أعمار الذمم', 'سجل الفواتير الصادرة'].includes(l));
    expect(new Set(FIN_ALL_REPORT_ORDER)).toEqual(new Set([...FIN_REPORTS, ...FIN_REVENUE_REPORTS].map((r) => r.resource)));
    expect([...FIN_REPORTS.map((r) => r.labelAr), ...phase2].sort()).toEqual(
      ['تقرير الإيرادات', 'تقرير المصروفات', 'تقرير الفواتير الواردة', 'تقرير الفواتير الصادرة', 'تقرير المدفوعات', 'تقرير التحصيل', 'تقرير ضريبة القيمة المضافة', 'تقرير الموردين', 'تقرير الأقسام', 'تقرير المشاريع', 'التقرير الشهري', 'التقرير السنوي'].sort(),
    );
    expect(NUMBER_PREFIXES.finLedgerExport).toBe('FLX');
    const page = (locale as unknown as { fin: Record<string, { title: string }>; nav: Record<string, string> });
    expect([page.fin.dash.title, page.fin.reports.title, page.fin.archive.title]).toEqual(['لوحة التحكم المالية', 'التقارير المالية', 'الأرشيف الإلكتروني']);
    expect(page.nav.finDashboard).toBe('لوحة التحكم المالية');
    const finance = sources(join(API_SRC, 'modules', 'finance')).join('\n');
    expect(finance).not.toMatch(/FinLedgerExport(Line)?\.(updateOne|updateMany|findOneAndUpdate|findByIdAndUpdate|deleteOne|deleteMany|findOneAndDelete|findByIdAndDelete)\(/);
    // Q1: the accounting program is not named yet — every shipped expense type has an empty external code.
    expect(DEFAULT_FIN_EXPENSE_TYPES.every((t) => t.externalCode === '')).toBe(true);
    // Q16: the retention period waits for the owner; the archive service never deletes.
    expect(SETTING_DEFINITIONS['finance.archiveRetentionYears' as keyof typeof SETTING_DEFINITIONS].default).toBeNull();
    expect(readFileSync(join(API_SRC, 'modules', 'finance', 'archive.service.ts'), 'utf8')).not.toMatch(/\.(deleteOne|deleteMany|updateOne|updateMany)\(/);
  });
});
