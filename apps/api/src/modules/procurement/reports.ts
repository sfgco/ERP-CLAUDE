import { Types } from 'mongoose';
import { PRC_INVOICE_OF_FIN, PRC_INVOICE_STATE_AR, PRC_PHASE_AR, PRC_PRIORITY_AR, PRC_REPORTS, PRC_RETURN_REASON_AR, PRC_SOURCE_AR, prcReportFiltersSchema, type FinRequestState, type PrcPhase, type PrcPriority, type PrcReturnReason, type PrcSourceType } from '@eayni/shared';
import { Department } from '../../core/org/model';
import { Party } from '../../core/parties/model';
import { badRequest } from '../../core/http/errors';
import { registerExportResource, type ExportField } from '../../core/export/service';
import { riyadhDayEndOf, riyadhDayStartOf } from '../../core/dates/businessDays';
import { purchaseInvoiceList } from '../finance/share';
import { caseCards, caseFilter, lateOrderKeys } from './cases.service';
import { supplierFacts } from './evaluations.service';
import { PrcCase } from './model';
import { PrcOrder, PrcReceipt } from './orders.model';
import { PrcQuote } from './quotes.model';
import { cardOf, today, type Doc, type Row } from './supply.share';

/**
 * «تقارير مختصرة» [PRC §10.6; plan §7.11; Q22]: the seven reports on the core export builder (field picker, preview,
 * Excel, printable page for PDF). Permission `procurement.reports:export` — the Procurement manager and the executive,
 * scope «الكل». Filters: the period, the department, the supplier, the source. Every row is read from the record that
 * owns it; nothing is typed here.
 */
type R = Record<string, unknown>;
interface F {
  from?: string;
  to?: string;
  department?: string;
  supplier?: string;
  source?: PrcSourceType;
}
const plain = (key: string, labelAr: string): ExportField => ({ key, labelAr });
const date = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'date' });
const datetime = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'datetime' });
const money = (key: string, labelAr: string): ExportField => ({ key, labelAr, kind: 'money' });
const LABEL = new Map<string, string>(PRC_REPORTS.map((r) => [r.resource, r.labelAr]));
function filtersOf(raw: R): F {
  const p = prcReportFiltersSchema.safeParse(raw);
  if (!p.success) throw badRequest('فلاتر التقرير غير صحيحة');
  if (p.data.from && p.data.to && p.data.from > p.data.to) throw badRequest('بداية الفترة بعد نهايتها');
  return p.data as F;
}
const window = (f: F, field: string): R => (f.from || f.to ? { [field]: { ...(f.from ? { $gte: riyadhDayStartOf(f.from) } : {}), ...(f.to ? { $lte: riyadhDayEndOf(f.to) } : {}) } } : {});
const dayWindow = (f: F, field: string): R => (f.from || f.to ? { [field]: { ...(f.from ? { $gte: f.from } : {}), ...(f.to ? { $lte: f.to } : {}) } } : {});
const departmentIdOf = async (code?: string) => (code ? ((await Department.findOne({ code, deletedAt: null }).select('_id').lean())?._id ?? new Types.ObjectId()) : null);
const register = (resource: string, fields: ExportField[], query: (f: F, limit: number) => Promise<R[]>) =>
  registerExportResource({ resource, labelAr: LABEL.get(resource) ?? resource, permissionResource: 'procurement.reports', fields, query: ({ filters, limit }) => query(filtersOf(filters), limit) });
const yes = (b: unknown) => (b ? 'نعم' : '');

async function orderRows(f: F, extra: R, limit: number) {
  const dept = await departmentIdOf(f.department);
  return (await PrcOrder.find({ ...extra, ...(dept ? { departmentId: dept } : {}), ...(f.supplier ? { partyId: new Types.ObjectId(f.supplier) } : {}), ...(f.source ? { sourceType: f.source } : {}) })
    .sort({ issuedAt: 1 })
    .limit(limit)
    .lean()) as unknown as Doc[];
}

export function registerPrcReports(): void {
  // 1. «طلبات الشراء حسب القسم والنوع والحالة» — every file of the inbox, one per source.
  register(
    'procurement.report.requests',
    [plain('number', 'رقم الطلب'), plain('source', 'المصدر'), plain('department', 'القسم'), plain('type', 'النوع'), plain('title', 'الوصف'), plain('priority', 'الأولوية'), date('neededBy', 'تاريخ الحاجة'), datetime('arrivedAt', 'وصل إلى المشتريات'), plain('phase', 'المرحلة'), plain('state', 'حالة المصدر'), plain('buyer', 'المسؤول'), plain('decision', 'قرار المالية'), plain('late', 'متأخر')],
    async (f, limit) => {
      const late = await lateOrderKeys();
      const rows = await PrcCase.find({ ...caseFilter({ ...(f.source ? { source: f.source } : {}), ...(f.department ? { department: f.department } : {}) }, '', new Date(), late), ...window(f, 'arrivedAt') }).sort({ departmentCode: 1, arrivedAt: 1 }).limit(limit).lean();
      const cards = await caseCards(rows, new Date(), late);
      return cards.map((c, i) => ({ number: c.number, source: c.sourceAr, department: c.departmentAr, type: c.typeAr, title: c.title, priority: c.priority ? PRC_PRIORITY_AR[c.priority as PrcPriority] : '', neededBy: c.neededBy, arrivedAt: c.arrivedAt, phase: PRC_PHASE_AR[c.phase as PrcPhase], state: c.stateAr, buyer: c.buyerName, decision: rows[i].financeDecision === 'approved' ? 'معتمد' : rows[i].financeDecision === 'rejected' ? 'مرفوض' : '', late: c.late ? c.lateReasons.join('، ') : '' }));
    },
  );
  // 2. «عروض الأسعار والمقارنات» — every quote with its file, marks of the comparison and the recommendation.
  register(
    'procurement.report.quotes',
    [plain('file', 'رقم الطلب'), plain('source', 'المصدر'), plain('supplier', 'المورد'), plain('registered', 'مورد مسجل'), money('net', 'القيمة قبل الضريبة'), money('vat', 'الضريبة'), money('total', 'الإجمالي'), plain('deliveryDays', 'مدة التوريد (يوم)'), date('validUntil', 'صلاحية العرض'), plain('lowest', 'الأقل سعراً'), plain('recommended', 'الموصى به'), plain('replaced', 'صُحّح'), datetime('at', 'تاريخ الإدخال')],
    async (f, limit) => {
      const cases = await PrcCase.find({ ...(f.source ? { sourceType: f.source } : {}), ...(f.department ? { departmentCode: f.department } : {}) }).select('sourceType sourceId number recommendation').lean();
      const caseOf = new Map(cases.map((c) => [`${c.sourceType}:${String(c.sourceId)}`, c]));
      const quotes = await PrcQuote.find({ $or: cases.length ? cases.map((c) => ({ sourceType: c.sourceType, sourceId: c.sourceId })) : [{ _id: null }], ...window(f, 'at'), ...(f.supplier ? { 'supplier.partyId': new Types.ObjectId(f.supplier) } : {}) }).sort({ at: 1 }).limit(limit).lean();
      const replaced = new Set(quotes.filter((q) => q.supersedesId).map((q) => String(q.supersedesId)));
      const lowest = new Map<string, number>();
      for (const q of quotes) if (typeof q.totalHalalas === 'number' && !replaced.has(String(q._id))) {
        const k = `${q.sourceType}:${String(q.sourceId)}`;
        lowest.set(k, Math.min(lowest.get(k) ?? Infinity, q.totalHalalas));
      }
      return quotes.map((q) => {
        const k = `${q.sourceType}:${String(q.sourceId)}`;
        const c = caseOf.get(k);
        return { file: c?.number ?? '', source: PRC_SOURCE_AR[q.sourceType as PrcSourceType], supplier: q.supplierName, registered: yes(q.supplier?.partyId), net: q.netHalalas, vat: q.vatHalalas, total: q.totalHalalas, deliveryDays: q.deliveryDays ?? '', validUntil: q.validUntil, lowest: yes(typeof q.totalHalalas === 'number' && !replaced.has(String(q._id)) && q.totalHalalas === lowest.get(k)), recommended: yes(c?.recommendation?.quoteId && String(c.recommendation.quoteId) === String(q._id)), replaced: yes(replaced.has(String(q._id))), at: q.at };
      });
    },
  );
  // 3. «أوامر الشراء والتوريد»
  register(
    'procurement.report.orders',
    [plain('number', 'رقم أمر الشراء'), plain('version', 'النسخة'), plain('sourceNumber', 'رقم الطلب'), plain('source', 'المصدر'), plain('supplier', 'المورد'), money('total', 'إجمالي الأمر'), datetime('issuedAt', 'تاريخ الإصدار'), date('expected', 'تاريخ التوريد المتوقع'), plain('state', 'حالة التوريد'), plain('received', 'نسبة المستلم %')],
    async (f, limit) => {
      const orders = await orderRows(f, window(f, 'issuedAt'), limit);
      const rows = (await PrcReceipt.find({ orderId: { $in: orders.map((o) => o._id) } }).lean()) as unknown as Row[];
      return orders.map((o) => {
        const c = cardOf(o, rows.filter((x) => String(x.orderId) === String(o._id)), '');
        return { number: c.number, version: c.version, sourceNumber: c.sourceNumber, source: c.sourceAr, supplier: c.supplierName, total: c.totalHalalas, issuedAt: c.issuedAt, expected: c.expectedDeliveryDate, state: c.displayAr, received: c.receivedPercent };
      });
    },
  );
  // 4. «الاستلام والإرجاع» — every receipt and return row; what came, what was accepted, refused or sent back.
  register(
    'procurement.report.receipts',
    [plain('order', 'رقم أمر الشراء'), plain('sourceNumber', 'رقم الطلب'), plain('supplier', 'المورد'), plain('kind', 'النوع'), plain('seq', 'رقم المحضر'), date('day', 'التاريخ'), plain('received', 'المستلم'), plain('accepted', 'المقبول'), plain('rejected', 'المرفوض عند الاستلام'), plain('returned', 'المرتجع'), plain('reason', 'سبب الإرجاع'), plain('by', 'سجّله'), plain('confirmed', 'أكّده القسم'), plain('notes', 'ملاحظات')],
    async (f, limit) => {
      const orders = await orderRows(f, {}, 10_000);
      const byId = new Map(orders.map((o) => [String(o._id), o]));
      const rows = await PrcReceipt.find({ orderId: { $in: orders.map((o) => o._id) }, ...dayWindow(f, 'day') }).sort({ day: 1, seq: 1 }).limit(limit).lean();
      const sum = (r: (typeof rows)[number], k: 'received' | 'accepted' | 'rejected' | 'returned') => r.lines.reduce((s, l) => s + (l[k] ?? 0), 0);
      return rows.map((r) => {
        const o = byId.get(String(r.orderId))!;
        return { order: o.number, sourceNumber: o.sourceNumber, supplier: o.supplier?.legalNameAr ?? '', kind: r.kind === 'return' ? 'إرجاع' : r.via === 'operations' ? 'استلام (التشغيل)' : 'استلام', seq: r.seq, day: r.day, received: sum(r, 'received'), accepted: sum(r, 'accepted'), rejected: sum(r, 'rejected'), returned: sum(r, 'returned'), reason: r.reason ? PRC_RETURN_REASON_AR[r.reason as PrcReturnReason] : '', by: r.recordedByName ?? '', confirmed: r.confirmation?.byName ?? '', notes: [r.notes, r.reasonNote].filter(Boolean).join(' — ') };
      });
    },
  );
  // 5. «الفواتير المرفوعة للمالية» — Finance's own requests on the orders, in PRC §6's words.
  register(
    'procurement.report.invoices',
    [plain('number', 'رقم الطلب المالي'), plain('order', 'رقم أمر الشراء'), plain('sourceNumber', 'رقم الطلب'), plain('supplier', 'المورد'), plain('invoiceNumber', 'رقم الفاتورة'), date('invoiceDate', 'تاريخ الفاتورة'), money('total', 'قيمة الفاتورة'), plain('state', 'حالة المعاملة'), plain('origin', 'المصدر'), plain('matched', 'مطابق عند الإرسال'), plain('unmatchedReason', 'سبب عدم المطابقة'), money('paid', 'المصروف'), plain('advance', 'دفعة مقدمة للمورد')],
    async (f, limit) => {
      const orders = await orderRows(f, {}, 10_000);
      const ids = new Set(orders.map((o) => String(o._id)));
      const all = (await purchaseInvoiceList({ states: Object.keys(PRC_INVOICE_OF_FIN), page: 1, limit: 10_000 })).items;
      const within = (d: string | null) => (!f.from || (d ?? '') >= f.from) && (!f.to || (d ?? '') <= f.to);
      return all
        .filter((x) => ids.has(x.orderId) && within(x.invoiceDate))
        .slice(0, limit)
        .map((x) => ({ number: x.number, order: x.orderNumber, sourceNumber: x.sourceNumber, supplier: x.supplierName, invoiceNumber: x.supplierInvoiceNumber, invoiceDate: x.invoiceDate, total: x.totalHalalas, state: PRC_INVOICE_STATE_AR[PRC_INVOICE_OF_FIN[x.state as FinRequestState]], origin: x.raised ? 'المشتريات' : 'القسم (مربوطة)', matched: x.matchedAtSend === null ? '' : x.matchedAtSend ? 'نعم' : 'لا', unmatchedReason: x.unmatchedReason, paid: x.paidHalalas, advance: x.payments.filter((p) => p.advanceReason && !p.reversed).map((p) => `${p.number}: ${p.advanceReason}`).join('؛ ') }));
    },
  );
  // 6. «الموردون» — computed facts per supplier party, no score (Q16).
  register(
    'procurement.report.suppliers',
    [plain('supplier', 'المورد'), plain('status', 'الحالة في سجل الجهات'), plain('orders', 'أوامر الشراء'), plain('received', 'اكتمل استلامها'), plain('onTime', 'في الموعد'), plain('late', 'متأخرة'), plain('withReturns', 'عليها إرجاع'), plain('withRejections', 'فيها كميات مرفوضة'), plain('quotedDays', 'مدة التوريد المعروضة'), plain('actualDays', 'مدة التوريد الفعلية'), plain('evaluated', 'التقييمات'), plain('stop', 'توصيات بإيقاف التعامل')],
    async (f, limit) => {
      const parties = await Party.find({ roles: 'supplier', deletedAt: null, ...(f.supplier ? { _id: new Types.ObjectId(f.supplier) } : {}) }).select('legalNameAr status').sort({ legalNameAr: 1 }).limit(limit).lean();
      const out: R[] = [];
      for (const p of parties) {
        const { facts } = await supplierFacts(p._id);
        out.push({ supplier: p.legalNameAr, status: p.status === 'active' ? 'نشطة' : 'غير نشطة', orders: facts.orders, received: facts.received, onTime: facts.onTime, late: facts.lateReceived + facts.lateOpen, withReturns: facts.withReturns, withRejections: facts.withRejections, quotedDays: facts.avgQuotedDays ?? '', actualDays: facts.avgActualDays ?? '', evaluated: facts.evaluated, stop: facts.stopRecommendations });
      }
      return out;
    },
  );
  // 7. «التأخير وأسبابه» — files past a date the inbox watches, and orders past their expected day.
  register(
    'procurement.report.delays',
    [plain('kind', 'النوع'), plain('number', 'الرقم'), plain('sourceNumber', 'رقم الطلب'), plain('department', 'القسم'), plain('supplier', 'المورد'), date('due', 'الموعد'), plain('state', 'الحالة'), plain('reason', 'السبب')],
    async (f, limit) => {
      const late = await lateOrderKeys();
      const files = await PrcCase.find(caseFilter({ late: 'true', ...(f.source ? { source: f.source } : {}), ...(f.department ? { department: f.department } : {}) }, '', new Date(), late)).limit(limit).lean();
      const cards = await caseCards(files, new Date(), late);
      const orders = await orderRows(f, { supplyState: { $in: ['awaiting_supply', 'in_supply', 'partially_received'] }, expectedDeliveryDate: { $lt: today() } }, limit);
      return [
        ...cards.map((c) => ({ kind: 'طلب متأخر', number: c.number, sourceNumber: c.number, department: c.departmentAr, supplier: '', due: c.neededBy, state: c.phaseAr, reason: c.lateReasons.join('، ') })),
        ...orders.map((o) => ({ kind: 'أمر شراء متأخر', number: o.number, sourceNumber: o.sourceNumber, department: '', supplier: o.supplier?.legalNameAr ?? '', due: o.expectedDeliveryDate, state: 'متأخر', reason: 'تجاوز تاريخ التوريد المتوقع' })),
      ].slice(0, limit);
    },
  );
}
