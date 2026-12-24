import { Types } from 'mongoose';
import { COLLECTION_STATE_AR, PRC_MATCH_AR, type FinSourceType, type PrcMatchState } from '@eayni/shared';
import { FinCase, FinCompletion } from './cases.model';
import { syncCases } from './cases.service';
import { ISSUED, Invoice } from './invoices.model';
import { HR_SOURCES, PAID_EXPR } from './payments.service';
import { FinPayment } from './payments.model';
import { FinRequest } from './requests.model';
import type { Id } from '../../db';

/**
 * What Finance lets Customer Service see of a customer's invoices [CS §6.6 «آخر فاتورة وحالتها»; DECISIONS §27 Q3]:
 * number, issue and due dates, total and collection state. Lines, payments, the legal snapshot, tax data and the ZATCA
 * record stay in Finance. Called by `modules/cs` only, after its policy check.
 */
/**
 * Procurement P3 [PRC §5; docs/PRC_PLAN.md §7.3]: the amount Finance approved on a source's file — the ceiling of its
 * purchase order. Null while Finance has not approved it.
 */
export async function approvedFigure(sourceType: FinSourceType, sourceId: unknown): Promise<number | null> {
  const c = await FinCase.findOne({ sourceType, sourceId: String(sourceId), approvedAt: { $ne: null } }).select('figuresFrom figures sourceAmountHalalas').lean();
  if (!c) return null;
  return c.figuresFrom === 'source' ? (c.sourceAmountHalalas ?? null) : (c.figures?.totalHalalas ?? null);
}

export async function lastInvoiceForShare(customerId: Id) {
  const i = await Invoice.findOne({ customerId, deletedAt: null, ...ISSUED, docType: { $nin: ['credit_note', 'debit_note'] } }).sort({ issueDateTime: -1 }).lean();
  if (!i) return null;
  return {
    _id: String(i._id),
    number: i.number,
    externalNumber: i.externalNumber,
    issueDateTime: i.issueDateTime,
    dueDate: i.dueDate,
    totalHalalas: i.totalHalalas,
    collectionState: i.collectionState,
    collectionStateAr: COLLECTION_STATE_AR[i.collectionState as keyof typeof COLLECTION_STATE_AR] ?? i.collectionState,
    hasFile: !!i.pdfAttachmentId,
  };
}
/** The issued invoice file — only for a caller the policy allows (`invoice_file`). */
export async function invoiceFileForShare(customerId: Id, invoiceId: string): Promise<{ attachmentIds: string[]; number: string } | null> {
  const i = await Invoice.findOne({ _id: invoiceId, customerId, deletedAt: null, ...ISSUED }).select('number pdfAttachmentId').lean();
  return i ? { number: i.number, attachmentIds: i.pdfAttachmentId ? [String(i.pdfAttachmentId)] : [] } : null;
}

/** The latest invoice issued to each customer — «فاتورة صادرة» counts as activity [CS §6.2; DECISIONS §27 Q8]. */
export async function invoiceActivity(customerIds: readonly unknown[]): Promise<{ customerId: string; at: Date; kind: 'invoice' }[]> {
  if (!customerIds.length) return [];
  // `aggregate` does not cast like `find`: the ids must be ObjectIds.
  customerIds = customerIds.map((id) => new Types.ObjectId(String(id)));
  const rows = await Invoice.aggregate<{ _id: unknown; at: Date }>([{ $match: { customerId: { $in: customerIds }, deletedAt: null, ...ISSUED } }, { $group: { _id: '$customerId', at: { $max: '$issueDateTime' } } }]);
  return rows.map((r) => ({ customerId: String(r._id), at: r.at, kind: 'invoice' as const }));
}

/**
 * What Finance approved and paid for a department or for one project [SAL §8.3 «المبالغ المصروفة», SUS §12
 * «المصروفات», MKT §8.2; golden rule 5; DECISIONS §29 Q19] — the expense register's own rule, so the figure another
 * department shows is the total Finance's register shows with the same filter: files approved for payment, a custody
 * hand-over is not an expense, and payroll, settlements and advances are never part of a department's figure.
 * `null` when Finance has nothing approved for it — the caller shows «لا توجد بيانات» rather than a zero it cannot stand behind.
 */
export async function spentFacts(q: { departmentId?: string; projectRef?: { type: string; id: string }; from?: string; to?: string }): Promise<{ count: number; approvedHalalas: number; paidHalalas: number } | null> {
  if (!q.departmentId && !q.projectRef) return null;
  await syncCases();
  const [t] = await FinCase.aggregate<{ count: number; approved: number; paid: number }>([
    {
      $match: {
        kind: 'payable',
        approvedHalalas: { $ne: null },
        finState: { $in: ['approved', 'awaiting_payment', 'paid', 'closed'] },
        requestTypeCode: { $ne: 'custody' },
        sourceType: { $nin: HR_SOURCES },
        // An aggregation does not cast: the id is given as the id it is.
        ...(q.departmentId ? { departmentId: new Types.ObjectId(q.departmentId) } : {}),
        ...(q.projectRef ? { 'projectRef.type': q.projectRef.type, 'projectRef.id': q.projectRef.id } : {}),
        ...(q.from || q.to ? { approvedAt: { ...(q.from ? { $gte: new Date(`${q.from}T00:00:00+03:00`) } : {}), ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999+03:00`) } : {}) } } : {}),
      },
    },
    { $group: { _id: null, count: { $sum: 1 }, approved: { $sum: '$approvedHalalas' }, paid: { $sum: { $min: [PAID_EXPR, '$approvedHalalas'] } } } },
  ]);
  return t ? { count: t.count, approvedHalalas: t.approved, paidHalalas: t.paid } : null;
}

/**
 * F8 [SUS §13; FIN §7 أ; DECISIONS §30 Q15]: how much of an invoice Finance has collected — what Sustainability shows
 * beside an initiative's approved revenue. The amounts and state only; the receipts, proofs and payer stay in Finance.
 */
export async function collectionForShare(invoiceIds: readonly unknown[]): Promise<Map<string, { collectedHalalas: number; remainingHalalas: number; stateAr: string }>> {
  const ids = [...new Set(invoiceIds.filter(Boolean).map(String))].filter((id) => /^[0-9a-f]{24}$/i.test(id));
  if (!ids.length) return new Map();
  const rows = await Invoice.find({ _id: { $in: ids }, deletedAt: null, ...ISSUED }).select('collectedHalalas remainingHalalas collectionState').lean();
  return new Map(rows.map((i) => [String(i._id), { collectedHalalas: i.collectedHalalas ?? 0, remainingHalalas: i.remainingHalalas ?? 0, stateAr: COLLECTION_STATE_AR[i.collectionState as keyof typeof COLLECTION_STATE_AR] ?? '' }]));
}

/**
 * Procurement P4 [PRC §6, §10.5; DECISIONS §31 Q13–Q15]: the supplier invoices on purchase orders — what Procurement
 * shows of each (Finance's state, the amounts, the payments and «دفعة مقدمة للمورد») and the open completion request.
 * Model reads only; Procurement maps the state to PRC §6's words.
 */
export interface PurchaseInvoiceRow {
  _id: string;
  number: string;
  orderId: string;
  orderNumber: string;
  sourceNumber: string;
  state: string;
  raised: boolean;
  supplierName: string;
  supplierInvoiceNumber: string;
  invoiceDate: string | null;
  dueDate: string | null;
  totalHalalas: number;
  receiptIds: string[];
  notes: string;
  unmatchedReason: string;
  matchedAtSend: boolean | null;
  matchStateAtSend: PrcMatchState | null;
  differencesAtSend: string[];
  vatRateBp: number | null;
  sentAt: Date | null;
  approvedHalalas: number | null;
  paidHalalas: number;
  invoiceAttachmentId: string | null;
  completionAsk: string;
  payments: { number: string; amountHalalas: number; paidAt: string; advanceReason: string; reversed: boolean }[];
  createdAt: Date;
}
type PurchaseDoc = {
  _id: Types.ObjectId;
  number: string;
  state: string;
  supplier?: { nameSnapshot?: string | null } | null;
  supplierInvoiceNumber?: string | null;
  invoiceDate?: string | null;
  dueDate?: string | null;
  claimed?: { totalHalalas?: number | null; vatRateBp?: number | null } | null;
  attachments?: { attachmentId: unknown; kind: string }[];
  sentAt?: Date | null;
  createdAt: Date;
  purchaseRef?: { orderId?: unknown; orderNumber?: string | null; sourceNumber?: string | null; raised?: boolean | null; receiptIds?: unknown[]; notes?: string | null; unmatchedReason?: string | null; matchedAtSend?: boolean | null; matchStateAtSend?: string | null; differencesAtSend?: string[] } | null;
};
async function purchaseRows(docs: PurchaseDoc[]): Promise<PurchaseInvoiceRow[]> {
  if (!docs.length) return [];
  const ids = docs.map((d) => String(d._id));
  const [cases, pays, asks] = await Promise.all([
    FinCase.find({ sourceType: 'fin_request', sourceId: { $in: ids } }).select('sourceId approvedHalalas paidHalalas').lean(),
    FinPayment.find({ sourceType: 'fin_request', sourceId: { $in: ids } }).sort({ at: 1 }).lean(),
    FinCompletion.find({ requestId: { $in: docs.map((d) => d._id) }, kind: 'request' }).sort({ at: -1 }).lean(),
  ]);
  const caseOf = new Map(cases.map((c) => [String(c.sourceId), c]));
  const reversed = new Set(pays.filter((p) => p.kind === 'reversal').map((p) => String(p.reverses?.paymentId)));
  const askOf = new Map<string, string>();
  for (const a of asks) if (!askOf.has(String(a.requestId))) askOf.set(String(a.requestId), a.text ?? '');
  return docs.map((d) => {
    const c = caseOf.get(String(d._id));
    const ref = d.purchaseRef ?? {};
    return {
      _id: String(d._id),
      number: d.number,
      orderId: String(ref.orderId ?? ''),
      orderNumber: ref.orderNumber ?? '',
      sourceNumber: ref.sourceNumber ?? '',
      state: d.state,
      raised: !!ref.raised,
      supplierName: d.supplier?.nameSnapshot ?? '',
      supplierInvoiceNumber: d.supplierInvoiceNumber ?? '',
      invoiceDate: d.invoiceDate ?? null,
      dueDate: d.dueDate ?? null,
      totalHalalas: d.claimed?.totalHalalas ?? 0,
      receiptIds: (ref.receiptIds ?? []).map(String),
      notes: ref.notes ?? '',
      unmatchedReason: ref.unmatchedReason ?? '',
      matchedAtSend: typeof ref.matchedAtSend === 'boolean' ? ref.matchedAtSend : null,
      matchStateAtSend: ref.matchStateAtSend && ref.matchStateAtSend in PRC_MATCH_AR ? (ref.matchStateAtSend as PrcMatchState) : null,
      differencesAtSend: ref.differencesAtSend ?? [],
      vatRateBp: typeof d.claimed?.vatRateBp === 'number' ? d.claimed.vatRateBp : null,
      sentAt: d.sentAt ?? null,
      approvedHalalas: typeof c?.approvedHalalas === 'number' ? c.approvedHalalas : null,
      paidHalalas: c?.paidHalalas ?? 0,
      invoiceAttachmentId: (() => {
        const a = (d.attachments ?? []).find((x) => x.kind === 'invoice');
        return a ? String(a.attachmentId) : null;
      })(),
      completionAsk: d.state === 'needs_completion' ? (askOf.get(String(d._id)) ?? '') : '',
      payments: pays
        .filter((p) => p.kind === 'payment' && String(p.sourceId) === String(d._id))
        .map((p) => ({ number: p.number, amountHalalas: p.amountHalalas, paidAt: p.paidAt, advanceReason: p.advance?.reason ?? '', reversed: reversed.has(String(p._id)) })),
      createdAt: d.createdAt,
    };
  });
}
/** The invoices of these orders, raised by Procurement or linked to them. */
export async function purchaseInvoicesOf(orderIds: readonly unknown[]): Promise<PurchaseInvoiceRow[]> {
  if (!orderIds.length) return [];
  const docs = await FinRequest.find({ 'purchaseRef.orderId': { $in: orderIds.map(String) }, deletedAt: null }).sort({ createdAt: 1 }).lean();
  return purchaseRows(docs as unknown as PurchaseDoc[]);
}
/** «صفحة رفع الفواتير والمستندات للمالية» [PRC §10.5]: the invoices in some of Finance's states, newest first. */
export async function purchaseInvoiceList(q: { states: string[]; search?: string; page: number; limit: number }): Promise<{ items: PurchaseInvoiceRow[]; total: number }> {
  const f: Record<string, unknown> = { 'purchaseRef.orderId': { $ne: null }, deletedAt: null, state: { $in: q.states } };
  const s = q.search?.trim();
  if (s) f.$or = [{ number: s.toUpperCase() }, { 'purchaseRef.orderNumber': s.toUpperCase() }, { 'purchaseRef.sourceNumber': s.toUpperCase() }, { supplierInvoiceNumber: s }, { 'supplier.nameSnapshot': { $regex: s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') } }];
  const [docs, total] = await Promise.all([
    FinRequest.find(f)
      .sort({ updatedAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    FinRequest.countDocuments(f),
  ]);
  return { items: await purchaseRows(docs as unknown as PurchaseDoc[]), total };
}
/** Counts per Finance state of the invoices on purchase orders — the page's tabs. */
export async function purchaseInvoiceCounts(): Promise<Map<string, number>> {
  const rows = await FinRequest.aggregate<{ _id: string; n: number }>([{ $match: { 'purchaseRef.orderId': { $ne: null }, deletedAt: null } }, { $group: { _id: '$state', n: { $sum: 1 } } }]);
  return new Map(rows.map((r) => [r._id, r.n]));
}

/** P5 [PRC §7 «الفواتير المرفوعة للمالية»]: the supplier invoices on orders that reached Finance, and their total. */
export async function sentPurchaseInvoiceTotals(): Promise<{ sent: number; sentHalalas: number }> {
  const [row] = await FinRequest.aggregate<{ n: number; total: number }>([{ $match: { 'purchaseRef.orderId': { $ne: null }, deletedAt: null, state: { $ne: 'draft' } } }, { $group: { _id: null, n: { $sum: 1 }, total: { $sum: '$claimed.totalHalalas' } } }]);
  return { sent: row?.n ?? 0, sentHalalas: row?.total ?? 0 };
}
/** P5: the orders with at least one invoice at Finance — a department's «invoiced» filter. */
export async function sentPurchaseOrderIds(): Promise<string[]> {
  return ((await FinRequest.distinct('purchaseRef.orderId', { 'purchaseRef.orderId': { $ne: null }, deletedAt: null, state: { $ne: 'draft' } })) as unknown[]).map(String);
}
