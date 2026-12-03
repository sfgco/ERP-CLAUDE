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

/**
 * «التقارير المالية» [FIN §9, §14.8; DECISIONS §29 Q18] on the core export builder (field picker, preview, Excel, a
 * printable page for PDF): the expense side of the spec's list. «تقرير الإيرادات», «تقرير الفواتير الصادرة» and
 * «تقرير التحصيل» come with revenue in phase 2; the monthly and annual summaries carry the revenue lines of the
 * phase-0 invoice register, marked as such. «قابلة للفلترة حسب التاريخ والقسم والمشروع والمورد».
 *
 * Who reads what [FIN §12, §13]: the Finance roles everything; the executive everything except payroll, settlements
 * and salary advances; a department manager only their own department — whatever filter they send.
 */
type Row = Record<string, unknown>;
type Case = FinCaseDoc & { _id: unknown };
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
async function scopeOf(userId: string): Promise<Scope> {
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
    query: async ({ filters, userId, limit }) => {
      const s = await scopeOf(userId);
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

/** The revenue lines of the phase-0 invoice register per period key — for the monthly and annual summaries. */
async function revenueBy(keyLength: 7 | 4, f: FinReportFilters) {
  const issued = await Invoice.aggregate<{ _id: string; total: number; count: number }>([
    { $match: { deletedAt: null, ...ISSUED, docType: { $nin: ['credit_note', 'debit_note'] }, ...(f.from || f.to ? { issueDateTime: { ...(f.from ? { $gte: start(f.from) } : {}), ...(f.to ? { $lte: end(f.to) } : {}) } } : {}) } },
    { $group: { _id: { $substrCP: [{ $dateToString: { date: '$issueDateTime', format: '%Y-%m-%d', timezone: 'Asia/Riyadh' } }, 0, keyLength] }, total: { $sum: '$totalHalalas' }, count: { $sum: 1 } } },
  ]);
  const collected = await Invoice.aggregate<{ _id: string; total: number }>([
    { $match: { deletedAt: null, ...ISSUED } },
    { $unwind: '$payments' },
    { $match: f.from || f.to ? { 'payments.paidAt': { ...(f.from ? { $gte: start(f.from) } : {}), ...(f.to ? { $lte: end(f.to) } : {}) } } : {} },
    { $group: { _id: { $substrCP: [{ $dateToString: { date: '$payments.paidAt', format: '%Y-%m-%d', timezone: 'Asia/Riyadh' } }, 0, keyLength] }, total: { $sum: '$payments.amountHalalas' } } },
  ]);
  return { issued: new Map(issued.map((x) => [x._id, x])), collected: new Map(collected.map((x) => [x._id, x.total])) };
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
  const keys = new Set<string>([...received.map((x) => x._id), ...approved.map((x) => x._id), ...paid.keys(), ...(revenue ? [...revenue.issued.keys(), ...revenue.collected.keys()] : [])]);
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
    revenue: revenue ? sar(revenue.issued.get(k)?.total ?? 0) : '',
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
  money('revenue', 'الإيرادات — من سجل الفواتير الصادرة'),
  money('collected', 'المحصل — من سجل الفواتير الصادرة'),
];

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

  // «تقرير ضريبة القيمة المضافة — ملخص المبالغ الخاضعة للضريبة والضريبة حسب التصنيف»: the input side of phase 1.
  register(
    'fin.report.vat',
    [plain('taxCategory', 'التصنيف الضريبي'), plain('recoverable', 'ضريبة قابلة للاسترداد'), plain('lines', 'عدد البنود'), money('net', 'المبلغ قبل الضريبة'), money('vat', 'قيمة الضريبة')],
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
      return [...g.values()].sort((a, b) => a.category.localeCompare(b.category) || Number(b.recoverable) - Number(a.recoverable)).map((x) => ({ taxCategory: L.tax.get(x.category) ?? x.category, recoverable: x.recoverable ? 'نعم' : 'لا', lines: x.lines, net: sar(x.net), vat: sar(x.vat) }));
    },
  );

  // «تقرير الموردين — إجمالي التعاملات والمبالغ المستحقة لكل مورد».
  register('fin.report.suppliers', groupFields('supplier', 'المورد'), async (s, f, limit) => groupRows(grouped(await approvedCases(s, f, limit), (c) => (c.payee?.kind === 'supplier' && c.payee?.name ? c.payee.name : null)), 'supplier'));

  // «تقرير الأقسام — مصروفات كل قسم خلال الفترة».
  register('fin.report.departments', groupFields('department', 'القسم'), async (s, f, limit) => {
    const [cases, L] = await Promise.all([approvedCases(s, f, limit), lookups()]);
    return groupRows(grouped(cases, (c) => L.dept.get(c.departmentCode ?? '') ?? c.departmentCode ?? ''), 'department');
  });

  // «تقرير المشاريع — الإيرادات والمصروفات لكل مشروع»: the expense side; a project's revenue comes with phase 2.
  register('fin.report.projects', groupFields('project', 'المشروع'), async (s, f, limit) => groupRows(grouped(await approvedCases(s, f, limit), (c) => c.projectLabel || null), 'project'));

  register('fin.report.monthly', summaryFields('الشهر'), (s, f) => summary(7, s, f));
  register('fin.report.annual', summaryFields('السنة'), (s, f) => summary(4, s, f));
}
