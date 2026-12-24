import { Types, type QueryFilter } from 'mongoose';
import {
  COLLECTION_STATE_AR,
  FIN_REVENUE_REPORTS,
  INVOICE_SOURCE_AR,
  INVOICE_STATUS_AR,
  SALES_SERVICE_TYPE_AR,
  arabicSearchRegex,
  finReportFiltersSchema,
  isCalendarDay,
  type FinReportFilters,
  type InvoiceSource,
  type InvoiceStatus,
  type RoleAssignment,
  type SalesServiceType,
} from '@eayni/shared';
import { User } from '../../core/auth/model';
import type { AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden } from '../../core/http/errors';
import { registerExportResource, type ExportField } from '../../core/export/service';
import { effectivePermission, roleCodesOf } from '../../core/rbac/service';
import { userNames } from './access';
import { ISSUED, Invoice } from './invoices.model';
import { scopeFilter } from './invoices.service';
import { FinReceipt } from './receipts.model';
import { ageing } from './receipts.service';
import { revenueRows } from './revenue.service';

/**
 * «سجل الفواتير الصادرة» on the core export builder [FIN §7 ب «إمكانية تصدير سجل الفواتير إلى Excel»; DECISIONS §30, F5]:
 * the invoices Finance recorded, with the program's number beside the system's, filtered by issue date, state and
 * source. The scope is the caller's own `finance.invoices` export scope (Finance all; nobody else holds export).
 */
const plain = (key: string, labelAr: string): ExportField => ({ key, labelAr });
const money = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'money' });
const date = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'date' });
const sar = (h: number | null | undefined) => (typeof h === 'number' ? h / 100 : '');
const start = (d: string) => new Date(`${d}T00:00:00+03:00`);
const end = (d: string) => new Date(`${d}T23:59:59.999+03:00`);
const riyadhDay = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
const LABEL = new Map<string, string>(FIN_REVENUE_REPORTS.map((r) => [r.resource, r.labelAr]));
const NOTE_AR: Record<string, string> = { invoice: 'فاتورة', credit_note: 'إشعار دائن', debit_note: 'إشعار مدين' };
const serviceAr = (i: { serviceType?: string | null; source?: string | null }) =>
  i.serviceType ? (SALES_SERVICE_TYPE_AR[i.serviceType as SalesServiceType] ?? i.serviceType) : (INVOICE_SOURCE_AR[i.source as InvoiceSource] ?? '');

/**
 * Who reads customer revenue [FIN §12; DECISIONS §30 Q15 — F8]: the reach of the caller's own `finance.invoices` view —
 * Finance and the executive every invoice, the Sales manager their department's (and their own), a rep only their own;
 * nobody else. The money that came without an invoice (grants, donations, initiative revenue) is Finance's and the
 * executive's only (`all`).
 */
interface Reach {
  scope: QueryFilter<unknown>;
  all: boolean;
  req: AuthedRequest;
}
/** An oversight reader (Governance's hub — GOV §2) reads the revenue side as the executive does: every invoice. */
const OVERSIGHT_REACH: Reach = {
  scope: {},
  all: true,
  req: { auth: { user: { _id: new Types.ObjectId('000000000000000000000000'), roles: [{ role: 'executive' }], departmentId: null, displayNameAr: '' }, roleCodes: ['executive'], ip: '', userAgent: 'report', requestId: 'report', session: {} } } as unknown as AuthedRequest,
};
async function reachOf(userId: string, reader?: 'oversight'): Promise<Reach> {
  if (reader === 'oversight') return OVERSIGHT_REACH;
  const u = await User.findById(userId).select('roles departmentId displayNameAr').lean();
  if (!u) throw forbidden();
  const dept = u.departmentId ? String(u.departmentId) : undefined;
  const eff = await effectivePermission(u.roles as RoleAssignment[], dept, 'finance.invoices', 'view', userId);
  if (!eff) throw forbidden('تقارير الإيرادات لمن يقرأ الفواتير الصادرة: المالية والإدارة التنفيذية والمبيعات');
  const req = { auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], dept), ip: '', userAgent: 'report', requestId: 'report', session: {} } } as unknown as AuthedRequest;
  return { scope: scopeFilter(req, eff), all: eff.scope === 'all', req };
}
function filtersOf(raw: Record<string, unknown>): FinReportFilters {
  const p = finReportFiltersSchema.safeParse(raw);
  if (!p.success) throw badRequest('فلاتر التقرير غير صحيحة');
  if (p.data.from && p.data.to && p.data.from > p.data.to) throw badRequest('بداية الفترة بعد نهايتها');
  return p.data;
}
/** Issued invoices and notes in the caller's reach, issued in the period, narrowed by customer and project. */
function issuedFilter(r: Reach, f: FinReportFilters, extra: QueryFilter<unknown> = {}): QueryFilter<unknown> {
  const and: QueryFilter<unknown>[] = [{ deletedAt: null, ...ISSUED }, r.scope, extra];
  if (f.from || f.to) and.push({ issueDateTime: { ...(f.from ? { $gte: start(f.from) } : {}), ...(f.to ? { $lte: end(f.to) } : {}) } });
  if (f.customer?.trim()) {
    const rx = arabicSearchRegex(f.customer.trim());
    and.push({ $or: [{ 'customer.nameAr': rx }, { 'customer.legalNameAr': rx }] });
  }
  if (f.project?.trim()) {
    const rx = arabicSearchRegex(f.project.trim());
    and.push({ $or: [{ sourceNumber: rx }, { 'sourceRef.number': rx }, { originalNumber: rx }] });
  }
  return { $and: and };
}
const customerOf = (i: { customer?: { legalNameAr?: string | null; nameAr?: string | null } | null }) => i.customer?.legalNameAr || i.customer?.nameAr || '';
/** A credit note counts negative in every sum (DECISIONS §30 Q7). */
const signOf = (docType?: string | null) => (docType === 'credit_note' ? -1 : 1);

function register(resource: string, fields: ExportField[], query: (r: Reach, f: FinReportFilters, limit: number) => Promise<Record<string, unknown>[]>) {
  registerExportResource({
    resource,
    labelAr: LABEL.get(resource) ?? resource,
    permissionResource: 'finance.revenueReports',
    fields,
    query: async ({ filters, userId, limit, reader }) => query(await reachOf(userId, reader), filtersOf(filters), limit),
  });
}

let registered = false;
export function registerRevenueReports(): void {
  if (registered) return;
  registered = true;
  registerExportResource({
    resource: 'fin.invoices.register',
    labelAr: 'سجل الفواتير الصادرة',
    permissionResource: 'finance.invoices',
    fields: [
      plain('number', 'مرجع النظام'),
      plain('externalNumber', 'رقم الفاتورة في البرنامج المحاسبي'),
      plain('status', 'الحالة'),
      plain('kind', 'نوع الفاتورة'),
      date('issueDate', 'تاريخ الإصدار'),
      date('dueDate', 'تاريخ الاستحقاق'),
      plain('customer', 'العميل'),
      plain('customerVat', 'الرقم الضريبي للعميل'),
      plain('source', 'المصدر'),
      plain('sourceNumber', 'رقم المصدر'),
      money('subtotal', 'المبلغ قبل الضريبة'),
      money('vat', 'ضريبة القيمة المضافة'),
      money('total', 'الإجمالي'),
      money('collected', 'المحصل'),
      // Walk point 2: credit notes and customer credit settled on the invoice — total = collected + this + remaining.
      money('creditSettled', 'المسوّى بإشعار دائن'),
      plain('creditNotes', 'الإشعارات الدائنة'),
      money('remaining', 'المتبقي'),
      plain('collectionState', 'حالة التحصيل'),
      plain('owner', 'مسؤول المبيعات'),
    ],
    query: async ({ filters, authz, userId, limit }) => {
      const f: QueryFilter<unknown> = { deletedAt: null, docType: { $nin: ['credit_note', 'debit_note'] } };
      const status = typeof filters.status === 'string' && ['draft', 'issued', 'discarded'].includes(filters.status) ? filters.status : null;
      Object.assign(f, status ? { status } : ISSUED);
      // Days the calendar has (DECISIONS §38); anything else is no bound, as a malformed day never was one.
      const from = typeof filters.from === 'string' && isCalendarDay(filters.from) ? filters.from : null;
      const to = typeof filters.to === 'string' && isCalendarDay(filters.to) ? filters.to : null;
      if (from || to) f.issueDateTime = { ...(from ? { $gte: new Date(`${from}T00:00:00+03:00`) } : {}), ...(to ? { $lte: new Date(`${to}T23:59:59.999+03:00`) } : {}) };
      if (typeof filters.source === 'string') f.source = filters.source;
      const scope = (authz as { scope?: string }).scope;
      if (scope && scope !== 'all') f.salesOwnerUserId = new Types.ObjectId(userId);
      const rows = await Invoice.find(f).sort({ issueDateTime: 1, createdAt: 1 }).limit(limit).lean();
      const owners = await userNames(rows.map((r) => r.salesOwnerUserId));
      return rows.map((r) => ({
        number: r.number ?? '',
        externalNumber: r.externalNumber ?? '',
        status: INVOICE_STATUS_AR[(r.status ?? 'issued') as InvoiceStatus],
        kind: r.kind === 'simplified' ? 'ضريبية مبسطة' : 'ضريبية',
        issueDate: r.issueDateTime ?? '',
        dueDate: r.dueDate ?? '',
        customer: r.customer?.legalNameAr ?? r.customer?.nameAr ?? '',
        customerVat: r.customer?.vatNumber ?? '',
        source: INVOICE_SOURCE_AR[r.source as InvoiceSource] ?? r.source,
        sourceNumber: r.sourceNumber ?? r.sourceRef?.number ?? '',
        subtotal: sar(r.subtotalHalalas),
        vat: sar(r.vatTotalHalalas),
        total: sar(r.totalHalalas),
        collected: (r.status ?? 'issued') === 'issued' ? sar(r.collectedHalalas) : '',
        creditSettled: (r.status ?? 'issued') === 'issued' ? sar((r.adjustments ?? []).reduce((x, a) => x + (a.amountHalalas ?? 0), 0)) : '',
        creditNotes: [...new Set((r.adjustments ?? []).map((a) => a.noteNumber).filter(Boolean))].join('، '),
        remaining: (r.status ?? 'issued') === 'issued' ? sar(r.remainingHalalas) : '',
        collectionState: (r.status ?? 'issued') === 'issued' ? (COLLECTION_STATE_AR[r.collectionState as keyof typeof COLLECTION_STATE_AR] ?? '') : '',
        owner: owners.get(String(r.salesOwnerUserId)) ?? '',
      }));
    },
  });

  // «تقرير الإيرادات — معرفة الإيرادات حسب الفترة والخدمة»: the register of F7 in the caller's reach, before VAT (Q4).
  register(
    'fin.report.revenue',
    [plain('kind', 'النوع'), plain('number', 'الرقم'), plain('externalNumber', 'رقم البرنامج المحاسبي'), date('date', 'التاريخ'), plain('customerNumber', 'رقم العميل'), plain('customer', 'العميل'), plain('reference', 'العقد أو المشروع'), plain('service', 'نوع الخدمة'), money('subtotal', 'المبلغ قبل الضريبة'), money('vat', 'الضريبة'), money('total', 'الإجمالي'), date('dueDate', 'تاريخ الاستحقاق'), money('collected', 'المبلغ المحصل'), money('remaining', 'المتبقي'), plain('state', 'حالة التحصيل')],
    async (r, f, limit) => {
      const rows = await revenueRows({ from: f.from, to: f.to }, { scope: r.scope, other: r.all });
      const crx = f.customer?.trim() ? arabicSearchRegex(f.customer.trim()) : null;
      const prx = f.project?.trim() ? arabicSearchRegex(f.project.trim()) : null;
      return rows
        .filter((x) => (!crx || crx.test(x.customerName)) && (!prx || prx.test(x.reference)))
        .reverse()
        .slice(0, limit)
        .map((x) => ({ kind: x.kindAr, number: x.number, externalNumber: x.externalNumber, date: x.date, customerNumber: x.customerNumber, customer: x.customerName, reference: x.reference, service: x.serviceAr, subtotal: sar(x.subtotalHalalas), vat: sar(x.vatHalalas), total: sar(x.totalHalalas), dueDate: x.dueDate ?? '', collected: sar(x.collectedHalalas), remaining: sar(x.remainingHalalas), state: x.stateAr }));
    },
  );

  // «تقرير الفواتير الصادرة — جميع الفواتير التي أصدرتها الجمعية»: invoices and notes, each with its own figures.
  register(
    'fin.report.outgoing',
    [plain('docType', 'نوع المستند'), plain('number', 'مرجع النظام'), plain('externalNumber', 'رقم البرنامج المحاسبي'), plain('original', 'على الفاتورة'), plain('kind', 'نوع الفاتورة'), date('issueDate', 'تاريخ الإصدار'), date('dueDate', 'تاريخ الاستحقاق'), plain('customer', 'العميل'), plain('customerVat', 'الرقم الضريبي للعميل'), plain('service', 'نوع الخدمة'), plain('sourceNumber', 'رقم المصدر'), money('subtotal', 'المبلغ قبل الضريبة'), money('vat', 'ضريبة القيمة المضافة'), money('total', 'الإجمالي'), money('collected', 'المحصل'), money('remaining', 'المتبقي'), plain('collectionState', 'حالة التحصيل'), plain('sent', 'أُرسلت للعميل'), plain('owner', 'مسؤول المبيعات')],
    async (r, f, limit) => {
      const rows = await Invoice.find(issuedFilter(r, f)).sort({ issueDateTime: 1, _id: 1 }).limit(limit).lean();
      const owners = await userNames(rows.map((x) => x.salesOwnerUserId));
      return rows.map((x) => {
        const sign = signOf(x.docType);
        const credit = x.docType === 'credit_note';
        return {
          docType: NOTE_AR[x.docType ?? 'invoice'],
          number: x.number ?? '',
          externalNumber: x.externalNumber ?? '',
          original: x.originalExternalNumber || x.originalNumber || '',
          kind: x.kind === 'simplified' ? 'ضريبية مبسطة' : 'ضريبية',
          issueDate: x.issueDateTime ?? '',
          dueDate: credit ? '' : (x.dueDate ?? ''),
          customer: customerOf(x),
          customerVat: x.customer?.vatNumber ?? '',
          service: serviceAr(x),
          sourceNumber: x.sourceNumber ?? x.sourceRef?.number ?? '',
          subtotal: sar(sign * x.subtotalHalalas),
          vat: sar(sign * x.vatTotalHalalas),
          total: sar(sign * x.totalHalalas),
          collected: credit ? '' : sar(x.collectedHalalas),
          remaining: credit ? '' : sar(x.remainingHalalas),
          collectionState: credit ? '' : (COLLECTION_STATE_AR[x.collectionState as keyof typeof COLLECTION_STATE_AR] ?? ''),
          sent: (x.sendLog ?? []).length ? 'نعم' : 'لا',
          owner: owners.get(String(x.salesOwnerUserId)) ?? '',
        };
      });
    },
  );

  // «تقرير التحصيل — المبالغ المحصلة والمتأخرة»: per customer and Sales owner — what the receipts of the period brought
  // (net of reversals), what is late today, and the average days from issue to full collection [SAL §11].
  register(
    'fin.report.collection',
    [plain('customer', 'العميل'), plain('owner', 'مسؤول المبيعات'), plain('receipts', 'عدد سندات القبض'), money('collected', 'المحصل في الفترة'), plain('collectedInvoices', 'فواتير حُصّلت بالكامل في الفترة'), plain('avgDays', 'متوسط مدة التحصيل (يوم)'), plain('overdueCount', 'فواتير متأخرة'), money('overdue', 'المتأخر'), money('remaining', 'المتبقي على العميل')],
    async (r, f) => collectionRows(r, f),
  );

  // «تقرير العملاء»: per customer — what was invoiced in the period (notes included, with VAT), what was collected,
  // and today's remainder, late amount and unused credit.
  register(
    'fin.report.customers',
    [plain('customer', 'العميل'), plain('vatNumber', 'الرقم الضريبي'), plain('invoices', 'عدد الفواتير في الفترة'), money('invoiced', 'المفوتر في الفترة (شامل الضريبة)'), money('collected', 'المحصل في الفترة'), money('remaining', 'المتبقي'), money('overdue', 'منه متأخر'), money('credit', 'رصيد دائن للعميل')],
    async (r, f) => customerRows(r, f),
  );

  // «تقرير أعمار الذمم»: today's remainder per customer by the owner's buckets (Q13); one row per customer and bucket.
  register(
    'fin.report.ageing',
    [plain('customer', 'العميل'), plain('bucket', 'الفئة'), money('amount', 'المبلغ'), money('customerTotal', 'إجمالي المتبقي على العميل'), plain('provisional', 'الفئات')],
    async (r, f) => {
      const a = await ageing(r.req, { asOf: f.to, groupBy: 'customer' } as never);
      const crx = f.customer?.trim() ? arabicSearchRegex(f.customer.trim()) : null;
      const note = a.bucketsProvisional ? 'لم يحدد المالك فئات الأعمار بعد («مؤقت»)' : '';
      return a.rows
        .filter((g) => !crx || crx.test(g.labelAr))
        .flatMap((g) => [
          ...(g.notDueHalalas ? [{ customer: g.labelAr, bucket: 'غير مستحق بعد', amount: sar(g.notDueHalalas), customerTotal: sar(g.totalHalalas), provisional: note }] : []),
          ...a.bucketsAr.map((b, k) => ({ customer: g.labelAr, bucket: b, amount: sar(g.buckets[k]), customerTotal: sar(g.totalHalalas), provisional: note })).filter((_, k) => g.buckets[k] > 0),
        ]);
    },
  );
}

/** The receipts of the period on invoices and debit notes in the caller's reach, net of reversals, by target id. */
async function receiptsOn(r: Reach, f: FinReportFilters) {
  const rows = await FinReceipt.find({ 'allocations.targetType': { $in: ['invoice', 'debit_note'] }, ...(f.from || f.to ? { receivedAt: { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) } } : {}) })
    .select('kind allocations')
    .lean();
  const ids = [...new Set(rows.flatMap((x) => x.allocations.map((a) => String(a.targetId))))];
  const reach = new Set((await Invoice.find({ $and: [{ _id: { $in: ids } }, r.scope] }).select('_id').lean()).map((i) => String(i._id)));
  const net = new Map<string, { amount: number; receipts: number }>();
  for (const x of rows)
    for (const a of x.allocations) {
      if (!reach.has(String(a.targetId))) continue;
      const g = net.get(String(a.targetId)) ?? { amount: 0, receipts: 0 };
      g.amount += x.kind === 'reversal' ? -a.amountHalalas : a.amountHalalas;
      g.receipts += x.kind === 'reversal' ? 0 : 1;
      net.set(String(a.targetId), g);
    }
  return net;
}
const today = () => riyadhDay(new Date());

async function collectionRows(r: Reach, f: FinReportFilters) {
  const net = await receiptsOn(r, f);
  const crx = f.customer?.trim() ? arabicSearchRegex(f.customer.trim()) : null;
  const open = await Invoice.find({ $and: [{ deletedAt: null, ...ISSUED, docType: { $ne: 'credit_note' } }, r.scope, { $or: [{ _id: { $in: [...net.keys()] } }, { remainingHalalas: { $gt: 0 } }] }] })
    .select('customerId customer salesOwnerUserId issueDateTime dueDate remainingHalalas collectionState payments')
    .lean();
  const owners = await userNames(open.map((i) => i.salesOwnerUserId));
  const now = start(today());
  const from = f.from ? start(f.from) : null;
  const to = f.to ? end(f.to) : null;
  const groups = new Map<string, { customer: string; owner: string; receipts: number; collected: number; days: number[]; overdueCount: number; overdue: number; remaining: number }>();
  for (const i of open) {
    const customer = customerOf(i);
    if (crx && !crx.test(customer)) continue;
    const key = `${String(i.customerId)}|${String(i.salesOwnerUserId ?? '')}`;
    const g = groups.get(key) ?? { customer, owner: owners.get(String(i.salesOwnerUserId)) ?? 'بلا مسؤول مبيعات', receipts: 0, collected: 0, days: [], overdueCount: 0, overdue: 0, remaining: 0 };
    const n = net.get(String(i._id));
    if (n) {
      g.collected += n.amount;
      g.receipts += n.receipts;
    }
    g.remaining += i.remainingHalalas;
    if (i.remainingHalalas > 0 && i.dueDate < now) {
      g.overdueCount += 1;
      g.overdue += i.remainingHalalas;
    }
    // «متوسط مدة التحصيل»: an invoice collected in full whose last receipt falls in the period (SAL §11's rule).
    const paid = (i.payments ?? []).map((p) => new Date(p.paidAt).getTime());
    if (i.collectionState === 'collected' && paid.length) {
      const last = new Date(Math.max(...paid));
      if ((!from || last >= from) && (!to || last <= to)) g.days.push(Math.max(0, Math.round((last.getTime() - new Date(i.issueDateTime).getTime()) / 86_400_000)));
    }
    groups.set(key, g);
  }
  return [...groups.values()]
    .filter((g) => g.collected || g.remaining || g.days.length)
    .sort((a, b) => b.collected - a.collected || b.remaining - a.remaining)
    .map((g) => ({ customer: g.customer, owner: g.owner, receipts: g.receipts, collected: sar(g.collected), collectedInvoices: g.days.length, avgDays: g.days.length ? Math.round(g.days.reduce((s, d) => s + d, 0) / g.days.length) : '', overdueCount: g.overdueCount, overdue: sar(g.overdue), remaining: sar(g.remaining) }));
}

async function customerRows(r: Reach, f: FinReportFilters) {
  const [period, net] = await Promise.all([Invoice.find(issuedFilter(r, f)).select('customerId customer docType totalHalalas').lean(), receiptsOn(r, f)]);
  const crx = f.customer?.trim() ? arabicSearchRegex(f.customer.trim()) : null;
  const now = await Invoice.find({ $and: [{ deletedAt: null, ...ISSUED }, r.scope, { $or: [{ remainingHalalas: { $gt: 0 } }, { creditAvailableHalalas: { $gt: 0 } }, { _id: { $in: [...net.keys()] } }] }] })
    .select('customerId customer docType dueDate remainingHalalas creditAvailableHalalas')
    .lean();
  const day0 = start(today());
  const groups = new Map<string, { customer: string; vatNumber: string; invoices: number; invoiced: number; collected: number; remaining: number; overdue: number; credit: number }>();
  const g = (i: { customerId?: unknown; customer?: { legalNameAr?: string | null; nameAr?: string | null; vatNumber?: string | null } | null }) => {
    const key = String(i.customerId);
    const x = groups.get(key) ?? { customer: customerOf(i), vatNumber: i.customer?.vatNumber ?? '', invoices: 0, invoiced: 0, collected: 0, remaining: 0, overdue: 0, credit: 0 };
    groups.set(key, x);
    return x;
  };
  for (const i of period) {
    const x = g(i);
    if ((i.docType ?? 'invoice') === 'invoice') x.invoices += 1;
    x.invoiced += signOf(i.docType) * i.totalHalalas;
  }
  for (const i of now) {
    const x = g(i);
    if (i.docType === 'credit_note') x.credit += i.creditAvailableHalalas ?? 0;
    else {
      x.remaining += i.remainingHalalas;
      if (i.remainingHalalas > 0 && i.dueDate < day0) x.overdue += i.remainingHalalas;
      x.collected += net.get(String(i._id))?.amount ?? 0;
    }
  }
  return [...groups.values()]
    .filter((x) => !crx || crx.test(x.customer))
    .filter((x) => x.invoices || x.invoiced || x.collected || x.remaining || x.credit)
    .sort((a, b) => b.invoiced - a.invoiced || b.remaining - a.remaining)
    .map((x) => ({ customer: x.customer, vatNumber: x.vatNumber, invoices: x.invoices, invoiced: sar(x.invoiced), collected: sar(x.collected), remaining: sar(x.remaining), overdue: sar(x.overdue), credit: sar(x.credit) }));
}

