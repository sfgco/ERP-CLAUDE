import { Types } from 'mongoose';
import {
  FIN_PAYMENT_METHOD_AR,
  FIN_PAYMENT_STATE_AR,
  FIN_REPORTS,
  FIN_REQUEST_STATE_AR,
  FIN_SOURCE_TYPE_AR,
  arabicSearchRegex,
  finPaymentState,
  finReportFiltersSchema,
  type FinExpenseType,
  type FinPaymentMethod,
  type FinReportFilters,
  type FinRequestState,
  type FinSourceType,
  type FinTaxCategory,
} from '@eayni/shared';
import { User } from '../../core/auth/model';
import { badRequest, forbidden } from '../../core/http/errors';
import { registerExportResource, type ExportField } from '../../core/export/service';
import { getSetting } from '../../core/settings/service';
import { FINANCE_ROLES, departmentNames, hasRole, managedDepartmentIds } from './access';
import { FinCase, type FinCaseDoc } from './cases.model';
import { syncCases } from './cases.service';
import { ISSUED, Invoice } from './invoices.model';
import { paidOf, remainingOf } from './ledger';
import { FinCostCentre } from './requests.model';
import { FinPayment } from './payments.model';
import { FinReceipt } from './receipts.model';

/**
 * «التقارير المالية» [FIN §9, §14.8; DECISIONS §29 Q18] on the core export builder (field picker, preview, Excel, a
 * printable page for PDF): the expense side of the spec's list. The revenue side — «تقرير الإيرادات», «تقرير الفواتير
 * الصادرة», «تقرير التحصيل», customers and ageing — is in `revenueReports.ts` (F8). Three reports here read both sides
 * for Finance and the executive (F8, DECISIONS §30 Q15): the VAT report adds the output side and the indicative
 * difference, the projects report adds each project's revenue, and the monthly and annual summaries carry revenue
 * before VAT (Q4), the money that came without an invoice and the receipts of the period. «قابلة للفلترة حسب التاريخ
 * والقسم والمشروع والمورد».
 *
 * Who reads what [FIN §12, §13]: the Finance roles everything; the executive everything except payroll, settlements
 * and salary advances; a department manager only their own department — whatever filter they send.
 */
type Row = Record<string, unknown>;
type Case = FinCaseDoc & { _id: Types.ObjectId };
const HR_SOURCES: FinSourceType[] = ['hr_payroll_run', 'hr_settlement', 'hr_advance'];
const REGISTER: FinRequestState[] = ['approved', 'awaiting_payment', 'paid', 'closed'];
const LABEL = new Map<string, string>(FIN_REPORTS.map((r) => [r.resource, r.labelAr]));
const plain = (key: string, labelAr: string): ExportField => ({ key, labelAr });
const money = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'money' });
const date = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'date' });
const sar = (halalas: number | null | undefined) => (typeof halalas === 'number' ? halalas / 100 : '');
const start = (day: string) => new Date(`${day}T00:00:00+03:00`);
const end = (day: string) => new Date(`${day}T23:59:59.999+03:00`);

interface Scope {
  finance: boolean;
  /** Department ids a non-reader is held to; null = every department. */
  departmentIds: Types.ObjectId[] | null;
  revenue: boolean;
}
async function scopeOf(userId: string, reader?: 'oversight'): Promise<Scope> {
  // An oversight reader (Governance's hub) reads as the executive: every department, payroll files aside [GOV §2].
  if (reader === 'oversight') return { finance: false, departmentIds: null, revenue: true };
  const u = await User.findById(userId).select('roles departmentId').lean();
  if (!u) throw forbidden();
  const finance = hasRole(u as never, ...FINANCE_ROLES);
  if (finance || hasRole(u as never, 'executive')) return { finance, departmentIds: null, revenue: true };
  const managed = managedDepartmentIds(u as never);
  if (!managed.length) throw forbidden('التقارير المالية للمالية والإدارة التنفيذية ومديري الأقسام');
  return { finance: false, departmentIds: managed.map((d) => new Types.ObjectId(d)), revenue: false };
}
function filtersOf(raw: Record<string, unknown>): FinReportFilters {
  const p = finReportFiltersSchema.safeParse(raw);
  if (!p.success) throw badRequest('فلاتر التقرير غير صحيحة');
  if (p.data.from && p.data.to && p.data.from > p.data.to) throw badRequest('بداية الفترة بعد نهايتها');
  return p.data;
}
/** The files a caller may read, narrowed by the report's filters; `on` is the date the period applies to. */
function where(s: Scope, f: FinReportFilters, on: 'approvedAt' | 'receivedAt' | null, extra: Row = {}): Row {
  const and: Row[] = [extra];
  if (!s.finance) and.push({ sourceType: { $nin: HR_SOURCES } });
  if (s.departmentIds) and.push({ departmentId: { $in: s.departmentIds } });
  if (f.department) and.push({ departmentCode: f.department });
  if (f.project?.trim()) and.push({ projectLabel: arabicSearchRegex(f.project.trim()) });
  if (f.supplier?.trim()) and.push({ 'payee.name': arabicSearchRegex(f.supplier.trim()) });
  if (on && (f.from || f.to)) and.push({ [on]: { ...(f.from ? { $gte: start(f.from) } : {}), ...(f.to ? { $lte: end(f.to) } : {}) } });
  return { $and: and };
}
/** What was approved for payment — the expense register's own rule (a custody hand-over is not an expense, Q13). */
const APPROVED: Row = { kind: 'payable', approvedHalalas: { $ne: null }, finState: { $in: REGISTER }, requestTypeCode: { $ne: 'custody' } };

async function lookups() {
  const [depts, types, taxes, centres] = await Promise.all([
    departmentNames(),
    getSetting('finance.expenseTypes') as Promise<FinExpenseType[]>,
    getSetting('finance.taxCategories') as Promise<FinTaxCategory[]>,
    FinCostCentre.find({}).select('code nameAr').lean(),
  ]);
  return {
    dept: new Map([...depts].map(([, d]) => [d.code, d.nameAr])),
    type: new Map(types.map((t) => [t.code, t.nameAr])),
    tax: new Map(taxes.map((t) => [t.code, t.nameAr])),
    centre: new Map(centres.map((c) => [String(c._id), c.nameAr])),
  };
}
const approvedCases = async (s: Scope, f: FinReportFilters, limit: number) => (await FinCase.find(where(s, f, 'approvedAt', APPROVED)).sort({ approvedAt: 1, _id: 1 }).limit(limit).lean()) as unknown as Case[];
const stateOf = (c: Case) => FIN_PAYMENT_STATE_AR[finPaymentState(c.approvedHalalas, paidOf(c))];

function register(resource: string, fields: ExportField[], query: (s: Scope, f: FinReportFilters, limit: number) => Promise<Row[]>) {
  registerExportResource({
    resource,
    labelAr: LABEL.get(resource) ?? resource,
    permissionResource: 'finance.reports',
    fields,
    query: async ({ filters, userId, limit, reader }) => {
      const s = await scopeOf(userId, reader);
      await syncCases();
      return query(s, filtersOf(filters), limit);
    },
  });
}

/** Sums of approved files grouped by a key — for the supplier, department and project reports. */
function grouped(cases: Case[], keyOf: (c: Case) => string | null) {
  const out = new Map<string, { count: number; approved: number; paid: number }>();
  for (const c of cases) {
    const key = keyOf(c);
    if (key === null) continue;
    const g = out.get(key) ?? { count: 0, approved: 0, paid: 0 };
    g.count += 1;
    g.approved += c.approvedHalalas ?? 0;
    g.paid += Math.min(paidOf(c), c.approvedHalalas ?? 0);
    out.set(key, g);
  }
  return out;
}
const groupFields = (key: string, labelAr: string): ExportField[] => [plain(key, labelAr), plain('count', 'عدد المصروفات'), money('approved', 'المبلغ المعتمد'), money('paid', 'المدفوع'), money('remaining', 'المتبقي')];
const groupRows = (g: Map<string, { count: number; approved: number; paid: number }>, key: string) =>
  [...g].sort((a, b) => b[1].approved - a[1].approved).map(([name, x]) => ({ [key]: name, count: x.count, approved: sar(x.approved), paid: sar(x.paid), remaining: sar(x.approved - x.paid) }));

/**
 * The revenue lines per period key — for the monthly and annual summaries (F8): revenue before VAT by issue date
 * (invoices and debit notes less credit notes, Q4), the money that came without an invoice by the day it arrived, and
 * the receipts on invoices of the period net of reversals — all from Finance's own registers, never the phase-0 copy.
 */
async function revenueBy(keyLength: 7 | 4, f: FinReportFilters) {
  const issued = await Invoice.aggregate<{ _id: string; net: number; count: number }>([
    { $match: { deletedAt: null, ...ISSUED, ...(f.from || f.to ? { issueDateTime: { ...(f.from ? { $gte: start(f.from) } : {}), ...(f.to ? { $lte: end(f.to) } : {}) } } : {}) } },
    {
      $group: {
        _id: { $substrCP: [{ $dateToString: { date: '$issueDateTime', format: '%Y-%m-%d', timezone: 'Asia/Riyadh' } }, 0, keyLength] },
        net: { $sum: { $cond: [{ $eq: ['$docType', 'credit_note'] }, { $multiply: ['$subtotalHalalas', -1] }, '$subtotalHalalas'] } },
        count: { $sum: { $cond: [{ $in: ['$docType', ['credit_note', 'debit_note']] }, 0, 1] } },
      },
    },
  ]);
  const receipts = await FinReceipt.aggregate<{ _id: { k: string; other: boolean }; sum: number }>([
    { $match: f.from || f.to ? { receivedAt: { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) } } : {} },
    { $unwind: '$allocations' },
    {
      $group: {
        _id: { k: { $substrCP: ['$receivedAt', 0, keyLength] }, other: { $in: ['$allocations.targetType', ['grant', 'donation', 'initiative']] } },
        sum: { $sum: { $cond: [{ $eq: ['$kind', 'reversal'] }, { $multiply: ['$allocations.amountHalalas', -1] }, '$allocations.amountHalalas'] } },
      },
    },
  ]);
  const of = (other: boolean) => new Map(receipts.filter((x) => x._id.other === other).map((x) => [x._id.k, x.sum]));
  return { issued: new Map(issued.map((x) => [x._id, x])), collected: of(false), other: of(true) };
}

/** «ملخص مالي شامل» per month or per year: what arrived, what was approved, what was paid, and the register's revenue. */
async function summary(keyLength: 7 | 4, s: Scope, f: FinReportFilters): Promise<Row[]> {
  const key = (expr: unknown) => ({ $substrCP: [{ $dateToString: { date: expr, format: '%Y-%m-%d', timezone: 'Asia/Riyadh' } }, 0, keyLength] });
  const [received, approved, payments, revenue] = await Promise.all([
    FinCase.aggregate<{ _id: string; count: number }>([{ $match: where(s, f, 'receivedAt') }, { $group: { _id: key('$receivedAt'), count: { $sum: 1 } } }]),
    FinCase.aggregate<{ _id: string; count: number; net: number; vat: number; total: number }>([
      { $match: where(s, f, 'approvedAt', APPROVED) },
      { $group: { _id: key('$approvedAt'), count: { $sum: 1 }, net: { $sum: { $ifNull: ['$figures.netHalalas', '$approvedHalalas'] } }, vat: { $sum: { $ifNull: ['$figures.vatHalalas', 0] } }, total: { $sum: '$approvedHalalas' } } },
    ]),
    // Payments belong to the month they were made in, whenever their file was approved.
    FinPayment.aggregate<{ _id: { k: string; kind: string }; sum: number }>([
      { $match: { ...(f.from || f.to ? { paidAt: { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) } } : {}) } },
      { $lookup: { from: FinCase.collection.name, localField: 'caseId', foreignField: '_id', as: 'file' } },
      { $unwind: '$file' },
      { $replaceRoot: { newRoot: { $mergeObjects: ['$file', { payKind: '$kind', payAmount: '$amountHalalas', payDay: '$paidAt' }] } } },
      { $match: where(s, f, null) },
      { $group: { _id: { k: { $substrCP: ['$payDay', 0, keyLength] }, kind: '$payKind' }, sum: { $sum: '$payAmount' } } },
    ]),
    s.revenue && !f.department && !f.project && !f.supplier ? revenueBy(keyLength, f) : Promise.resolve(null),
  ]);
  const paid = new Map<string, number>();
  for (const p of payments) paid.set(p._id.k, (paid.get(p._id.k) ?? 0) + (p._id.kind === 'reversal' ? -p.sum : p.sum));
  const keys = new Set<string>([...received.map((x) => x._id), ...approved.map((x) => x._id), ...paid.keys(), ...(revenue ? [...revenue.issued.keys(), ...revenue.collected.keys(), ...revenue.other.keys()] : [])]);
  const rec = new Map(received.map((x) => [x._id, x.count]));
  const app = new Map(approved.map((x) => [x._id, x]));
  return [...keys].sort().map((k) => ({
    period: k,
    received: rec.get(k) ?? 0,
    approvedCount: app.get(k)?.count ?? 0,
    net: sar(app.get(k)?.net ?? 0),
    vat: sar(app.get(k)?.vat ?? 0),
    approved: sar(app.get(k)?.total ?? 0),
    paid: sar(paid.get(k) ?? 0),
    // Empty, not zero, when the caller does not read the register or narrowed the report to a department.
    revenue: revenue ? sar(revenue.issued.get(k)?.net ?? 0) : '',
    otherRevenue: revenue ? sar(revenue.other.get(k) ?? 0) : '',
    collected: revenue ? sar(revenue.collected.get(k) ?? 0) : '',
  }));
}
const summaryFields = (label: string): ExportField[] => [
  plain('period', label),
  plain('received', 'الفواتير الواردة'),
  plain('approvedCount', 'عدد المعتمد'),
  money('net', 'المعتمد قبل الضريبة'),
  money('vat', 'ضريبة المدخلات'),
  money('approved', 'إجمالي المصروفات المعتمدة'),
  money('paid', 'المدفوع في الفترة'),
  money('revenue', 'الإيرادات قبل الضريبة (فواتير وإشعارات)'),
  money('otherRevenue', 'إيرادات بلا فاتورة (منح وتبرعات ومبادرات)'),
  money('collected', 'المحصل من العملاء (سندات القبض)'),
];

/** Output VAT per tax category (or rate when the category is not set) of the invoices and notes issued in the period. */
async function outputVat(f: FinReportFilters) {
  const rows = await Invoice.aggregate<{ _id: { c: string; r: number }; lines: number; net: number; vat: number }>([
    { $match: { deletedAt: null, ...ISSUED, ...(f.from || f.to ? { issueDateTime: { ...(f.from ? { $gte: start(f.from) } : {}), ...(f.to ? { $lte: end(f.to) } : {}) } } : {}) } },
    { $unwind: '$lines' },
    { $addFields: { sign: { $cond: [{ $eq: ['$docType', 'credit_note'] }, -1, 1] } } },
    { $group: { _id: { c: { $ifNull: ['$lines.taxCategory', ''] }, r: { $ifNull: ['$lines.vatRateBp', 0] } }, lines: { $sum: 1 }, net: { $sum: { $multiply: ['$sign', { $ifNull: ['$lines.lineTotalHalalas', 0] }] } }, vat: { $sum: { $multiply: ['$sign', { $ifNull: ['$lines.vatHalalas', 0] }] } } } },
  ]);
  return rows.map((x) => ({ category: x._id.c, rateBp: x._id.r, lines: x.lines, net: x.net, vat: x.vat })).sort((a, b) => b.rateBp - a.rateBp || a.category.localeCompare(b.category));
}

/**
 * Each project's revenue in the period, keyed like the expense side's `projectRef` (`type:id`): a Sales contract's
 * invoices and notes (before VAT, a credit note negative; collected as the invoices show it), an initiative's invoice
 * and the receipts on its revenue, a grant's receipts — net of reversals.
 */
async function projectRevenue(f: FinReportFilters) {
  const { revenueInitiatives, grantLabels } = await import('../sustainability/financePort');
  const out = new Map<string, { label: string; revenue: number; collected: number }>();
  const add = (key: string, label: string, revenue: number, collected: number) => {
    const x = out.get(key) ?? { label, revenue: 0, collected: 0 };
    x.revenue += revenue;
    x.collected += collected;
    out.set(key, x);
  };
  const inv = await Invoice.find({ deletedAt: null, ...ISSUED, $or: [{ contractId: { $ne: null } }, { 'sourceRef.type': 'initiative' }], ...(f.from || f.to ? { issueDateTime: { ...(f.from ? { $gte: start(f.from) } : {}), ...(f.to ? { $lte: end(f.to) } : {}) } } : {}) })
    .select('docType contractId sourceNumber sourceRef subtotalHalalas collectedHalalas')
    .lean();
  const rcts = await FinReceipt.find({ 'allocations.targetType': { $in: ['grant', 'initiative'] }, ...(f.from || f.to ? { receivedAt: { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) } } : {}) })
    .select('kind allocations')
    .lean();
  const initiatives = await revenueInitiatives([...inv.filter((i) => i.sourceRef?.type === 'initiative').map((i) => i.sourceRef?.id), ...rcts.flatMap((r) => r.allocations.filter((a) => a.targetType === 'initiative').map((a) => a.targetId))]);
  const grants = await grantLabels(rcts.flatMap((r) => r.allocations.filter((a) => a.targetType === 'grant').map((a) => a.targetId)));
  for (const i of inv) {
    const sign = i.docType === 'credit_note' ? -1 : 1;
    const collected = i.docType === 'credit_note' ? 0 : (i.collectedHalalas ?? 0);
    if (i.contractId) add(`sales_contract:${String(i.contractId)}`, i.sourceNumber ?? '', sign * i.subtotalHalalas, collected);
    else {
      const ini = initiatives.get(String(i.sourceRef?.id));
      if (ini) add(`sustainability_initiative:${ini.initiativeId}`, ini.label, sign * i.subtotalHalalas, collected);
    }
  }
  for (const r of rcts)
    for (const a of r.allocations) {
      const amount = r.kind === 'reversal' ? -a.amountHalalas : a.amountHalalas;
      if (a.targetType === 'grant') add(`sustainability_grant:${String(a.targetId)}`, grants.get(String(a.targetId)) ?? a.number, amount, amount);
      else if (a.targetType === 'initiative') {
        const ini = initiatives.get(String(a.targetId));
        if (ini) add(`sustainability_initiative:${ini.initiativeId}`, ini.label, amount, amount);
      }
    }
  if (f.project?.trim()) {
    const rx = arabicSearchRegex(f.project.trim());
    for (const [k, v] of out) if (!rx.test(v.label)) out.delete(k);
  }
  return out;
}

let registered = false;
export function registerFinanceReports(): void {
  if (registered) return;
  registered = true;

  // «تقرير المصروفات — متابعة المصروفات حسب القسم والتصنيف»: one row per classified line of an approved file.
  register(
    'fin.report.expenses',
    [plain('number', 'رقم المصروف'), date('date', 'تاريخ المصروف'), plain('source', 'المصدر'), plain('department', 'القسم'), plain('expenseType', 'نوع المصروف'), plain('costCentre', 'مركز التكلفة'), plain('payee', 'المورد'), plain('project', 'المشروع'), plain('description', 'الوصف'), money('net', 'المبلغ قبل الضريبة'), money('vat', 'قيمة الضريبة'), money('total', 'الإجمالي'), plain('paymentState', 'حالة الدفع')],
    async (s, f, limit) => {
      const [cases, L] = await Promise.all([approvedCases(s, f, limit), lookups()]);
      return cases.flatMap((c) => {
        const base = { number: c.number, date: c.approvedAt ?? '', source: FIN_SOURCE_TYPE_AR[c.sourceType as FinSourceType], department: L.dept.get(c.departmentCode ?? '') ?? '', payee: c.payee?.name ?? '', project: c.projectLabel ?? '', paymentState: stateOf(c) };
        // A file whose figures are the source's own (a payroll run, an advance) has no lines: one row, unclassified.
        if (!c.lines?.length) return [{ ...base, expenseType: '', costCentre: '', description: c.title ?? '', net: sar(c.figures?.netHalalas ?? c.approvedHalalas), vat: sar(c.figures?.vatHalalas ?? 0), total: sar(c.approvedHalalas) }];
        return c.lines.map((l) => ({ ...base, expenseType: L.type.get(l.expenseTypeCode) ?? l.expenseTypeCode, costCentre: l.costCentreId ? (L.centre.get(String(l.costCentreId)) ?? '') : '', description: l.description || c.title || '', net: sar(l.netHalalas), vat: sar(l.vatHalalas), total: sar(l.netHalalas + l.vatHalalas) }));
      });
    },
  );

  // «تقرير الفواتير الواردة — جميع فواتير الموردين والأقسام»: everything that reached Finance in the period, in any state.
  register(
    'fin.report.incoming',
    [plain('number', 'رقم الطلب'), plain('source', 'المصدر'), plain('department', 'القسم'), plain('payee', 'المورد'), plain('supplierInvoiceNumber', 'رقم فاتورة المورد'), date('receivedAt', 'تاريخ الاستلام'), date('dueDate', 'تاريخ الاستحقاق'), money('claimed', 'الإجمالي حسب القسم'), money('financeTotal', 'الإجمالي حسب المالية'), money('approved', 'المبلغ المعتمد'), plain('state', 'الحالة'), plain('reviewer', 'المراجع')],
    async (s, f, limit) => {
      const [cases, L] = await Promise.all([FinCase.find(where(s, f, 'receivedAt')).sort({ receivedAt: 1, _id: 1 }).limit(limit).lean() as unknown as Promise<Case[]>, lookups()]);
      return cases.map((c) => ({
        number: c.number,
        source: FIN_SOURCE_TYPE_AR[c.sourceType as FinSourceType],
        department: L.dept.get(c.departmentCode ?? '') ?? '',
        payee: c.payee?.name ?? '',
        supplierInvoiceNumber: c.supplierInvoiceNumber ?? '',
        receivedAt: c.receivedAt,
        dueDate: c.dueDate ?? '',
        claimed: sar(c.sourceAmountHalalas),
        financeTotal: sar(c.figures?.totalHalalas),
        approved: sar(c.approvedHalalas),
        state: FIN_REQUEST_STATE_AR[c.finState as FinRequestState],
        reviewer: c.reviewerName ?? '',
      }));
    },
  );

  // «تقرير المدفوعات — ما تم دفعه والمتبقي»: the ledger rows of the period, each beside what its file still owes.
  register(
    'fin.report.payments',
    [plain('number', 'رقم السداد'), plain('kind', 'النوع'), date('paidAt', 'تاريخ السداد الفعلي'), plain('sourceNumber', 'رقم الطلب'), plain('source', 'المصدر'), plain('department', 'القسم'), plain('payee', 'المورد'), money('amount', 'المبلغ'), plain('method', 'طريقة الدفع'), plain('reference', 'رقم المرجع'), money('approved', 'المبلغ المعتمد'), money('remaining', 'المتبقي على الطلب'), plain('by', 'سجّله')],
    async (s, f, limit) => {
      const files = (await FinCase.find(where(s, f, null)).select('_id approvedHalalas paidHalalas custody departmentCode').lean()) as unknown as Case[];
      const byId = new Map(files.map((c) => [String(c._id), c]));
      const [rows, L] = await Promise.all([
        FinPayment.find({ caseId: { $in: files.map((c) => c._id) }, ...(f.from || f.to ? { paidAt: { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) } } : {}) })
          .sort({ paidAt: 1, at: 1 })
          .limit(limit)
          .lean(),
        lookups(),
      ]);
      return rows.map((p) => {
        const c = byId.get(String(p.caseId));
        return {
          number: p.number,
          kind: p.kind === 'reversal' ? `عكس للسداد ${p.reverses?.number ?? ''}`.trim() : 'سداد',
          paidAt: p.paidAt,
          sourceNumber: p.sourceNumber,
          source: FIN_SOURCE_TYPE_AR[p.sourceType as FinSourceType],
          department: L.dept.get(p.departmentCode ?? '') ?? '',
          payee: p.payeeName ?? '',
          amount: sar(p.kind === 'reversal' ? -p.amountHalalas : p.amountHalalas),
          method: p.method ? FIN_PAYMENT_METHOD_AR[p.method as FinPaymentMethod] : '',
          reference: p.reference ?? '',
          approved: sar(c?.approvedHalalas),
          remaining: c ? sar(remainingOf(c)) : '',
          by: p.byName ?? '',
        };
      });
    },
  );

  // «تقرير ضريبة القيمة المضافة — ملخص المبالغ الخاضعة للضريبة والضريبة حسب التصنيف»: the input side of phase 1 and,
  // for Finance and the executive with no department, project or supplier filter, the output side of the invoices and
  // notes issued in the period (a credit note negative) and the difference — an indication only: the return is filed
  // by Finance in ZATCA's portal, not here (DECISIONS §30 Q15).
  register(
    'fin.report.vat',
    [plain('side', 'الجهة'), plain('taxCategory', 'التصنيف الضريبي'), plain('recoverable', 'ضريبة قابلة للاسترداد'), plain('lines', 'عدد البنود'), money('net', 'المبلغ قبل الضريبة'), money('vat', 'قيمة الضريبة')],
    async (s, f, limit) => {
      const [cases, L] = await Promise.all([approvedCases(s, f, limit), lookups()]);
      const g = new Map<string, { category: string; recoverable: boolean; lines: number; net: number; vat: number }>();
      for (const c of cases)
        for (const l of c.lines ?? []) {
          const key = `${l.taxCategory}|${l.vatRecoverable ? 1 : 0}`;
          const x = g.get(key) ?? { category: l.taxCategory, recoverable: !!l.vatRecoverable, lines: 0, net: 0, vat: 0 };
          x.lines += 1;
          x.net += l.netHalalas;
          x.vat += l.vatHalalas;
          g.set(key, x);
        }
      const input = [...g.values()]
        .sort((a, b) => a.category.localeCompare(b.category) || Number(b.recoverable) - Number(a.recoverable))
        .map((x) => ({ side: 'مدخلات', taxCategory: L.tax.get(x.category) ?? x.category, recoverable: x.recoverable ? 'نعم' : 'لا', lines: x.lines, net: sar(x.net), vat: sar(x.vat) }));
      if (!s.revenue || f.department || f.project || f.supplier) return input;
      const out = await outputVat(f);
      if (!out.length) return input;
      const outVat = out.reduce((t, x) => t + x.vat, 0);
      const inVat = [...g.values()].filter((x) => x.recoverable).reduce((t, x) => t + x.vat, 0);
      return [
        ...out.map((x) => ({ side: 'مخرجات', taxCategory: L.tax.get(x.category) ?? (x.category || `نسبة ${x.rateBp / 100}٪`), recoverable: '', lines: x.lines, net: sar(x.net), vat: sar(x.vat) })),
        ...input,
        { side: 'الفرق (إرشادي)', taxCategory: 'ضريبة المخرجات ناقص ضريبة المدخلات القابلة للاسترداد', recoverable: '', lines: '', net: '', vat: sar(outVat - inVat) },
      ];
    },
  );

  // «تقرير الموردين — إجمالي التعاملات والمبالغ المستحقة لكل مورد».
  register('fin.report.suppliers', groupFields('supplier', 'المورد'), async (s, f, limit) => groupRows(grouped(await approvedCases(s, f, limit), (c) => (c.payee?.kind === 'supplier' && c.payee?.name ? c.payee.name : null)), 'supplier'));

  // «تقرير الأقسام — مصروفات كل قسم خلال الفترة».
  register('fin.report.departments', groupFields('department', 'القسم'), async (s, f, limit) => {
    const [cases, L] = await Promise.all([approvedCases(s, f, limit), lookups()]);
    return groupRows(grouped(cases, (c) => L.dept.get(c.departmentCode ?? '') ?? c.departmentCode ?? ''), 'department');
  });

  // «تقرير المشاريع — الإيرادات والمصروفات لكل مشروع»: the expense side by the project a file names; for Finance and the
  // executive (no department or supplier filter) each project's revenue beside it — a contract's invoices, an
  // initiative's invoice and receipts, a grant's receipts — on the same row when the expense names the same record (F8).
  register('fin.report.projects', [...groupFields('project', 'المشروع'), money('revenue', 'الإيرادات قبل الضريبة'), money('collected', 'المحصل')], async (s, f, limit) => {
    const cases = await approvedCases(s, f, limit);
    const keyOf = (c: Case) => (c.projectRef?.id ? `${c.projectRef.type}:${c.projectRef.id}` : c.projectLabel ? `label:${c.projectLabel}` : null);
    const labels = new Map<string, string>();
    for (const c of cases) {
      const k = keyOf(c);
      if (k && c.projectLabel) labels.set(k, c.projectLabel);
    }
    const spent = grouped(cases, keyOf);
    const earned = s.revenue && !f.department && !f.supplier ? await projectRevenue(f) : new Map<string, { label: string; revenue: number; collected: number }>();
    const keys = new Set([...spent.keys(), ...earned.keys()]);
    return [...keys]
      .map((k) => {
        const x = spent.get(k) ?? { count: 0, approved: 0, paid: 0 };
        const r = earned.get(k);
        return { project: labels.get(k) ?? r?.label ?? k, count: x.count, approved: sar(x.approved), paid: sar(x.paid), remaining: sar(x.approved - x.paid), revenue: r ? sar(r.revenue) : sar(0), collected: r ? sar(r.collected) : sar(0), _sort: x.approved + (r?.revenue ?? 0) };
      })
      .sort((a, b) => b._sort - a._sort)
      .map(({ _sort, ...row }) => (void _sort, row));
  });

  register('fin.report.monthly', summaryFields('الشهر'), (s, f) => summary(7, s, f));
  register('fin.report.annual', summaryFields('السنة'), (s, f) => summary(4, s, f));
}
