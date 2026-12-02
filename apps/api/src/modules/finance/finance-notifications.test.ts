import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIN_EXPENSE_TYPES,
  DEFAULT_FIN_REQUEST_TYPES,
  DEFAULT_FIN_TAX_CATEGORIES,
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
  const locale = JSON.parse(readFileSync(WEB_LOCALE, 'utf8')) as { notifications: { types: Record<string, string> }; fin: { states: Record<string, string>; priorities: Record<string, string> } };

  it.each(TYPES)('%s — %s: registered, titled in Arabic, labelled in the web, emitted by the API', (type) => {
    expect(NOTIFICATION_TYPES as readonly string[]).toContain(type);
    expect(NOTIFICATION_TITLES_AR[type as (typeof NOTIFICATION_TYPES)[number]]).toMatch(/[؀-ۿ]/);
    expect(locale.notifications.types[type], `web badge label for ${type}`).toMatch(/[؀-ۿ]/);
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
});
