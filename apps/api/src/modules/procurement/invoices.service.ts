import {
  PRC_ADVANCE_AR,
  PRC_INVOICE_OF_FIN,
  PRC_INVOICE_STATE_AR,
  PRC_INVOICE_VIEWS,
  PRC_INVOICE_VIEW_AR,
  PRC_MATCH_AR,
  PRC_SOURCE_AR,
  type FinCompletionAnswerInput,
  type FinRequestState,
  type PrcInvoiceInput,
  type PrcInvoiceLinkInput,
  type PrcInvoiceListQuery,
  type PrcInvoiceSendInput,
  type PrcInvoiceView,
  type PrcSourceType,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden } from '../../core/http/errors';
import { publish } from '../../core/outbox/service';
import { Department } from '../../core/org/model';
import { answerPurchaseCompletion, checkPurchaseInvoiceNumber, linkPurchaseInvoice, loadPurchaseInvoice, type PurchaseMatchFacts, type PurchaseOrderRef, raisePurchaseInvoice, removePurchaseDraft, sendPurchaseInvoice } from '../finance/purchase.service';
import { purchaseInvoiceCounts, purchaseInvoiceList, purchaseInvoicesOf, type PurchaseInvoiceRow } from '../finance/share';
import { logPrcEvent, prcReach } from './access';
import { acceptedValueOf, matchOf, matchTolerance, type MatchInvoice } from './match';
import { PrcOrder } from './orders.model';
import { reachOrder } from './orders.service';
import { cardOf, rowsOf, type Doc, type Row } from './supply.share';
import { evaluationOf } from './evaluations.service';

/**
 * «صفحة رفع الفواتير والمستندات للمالية» [PRC §6, §10.5; docs/PRC_PLAN.md §3.7, §7.5; DECISIONS §31 Q13–Q15]. A supplier
 * invoice is a FIN §3 request raised from its purchase order through Finance's own service: Procurement's employees
 * prepare it with PRC §6's fields, the Procurement manager sends it. «المطابقة» compares the order, what was accepted
 * and what was invoiced; an invoice that does not match leaves only with Procurement's written reason. Procurement shows
 * PRC §6's five words for Finance's states and never touches Finance's figures, decision or payments.
 */
const DEAD: string[] = ['cancelled', 'rejected'];
const VIEW_STATES: Record<Exclude<PrcInvoiceView, 'to_invoice'>, FinRequestState[]> = {
  new: ['draft'],
  under_review: ['sent', 'under_review', 'awaiting_approval'],
  needs_completion: ['needs_completion'],
  approved: ['approved', 'awaiting_payment'],
  rejected: ['rejected'],
  paid: ['paid', 'closed'],
  sent: ['sent', 'under_review', 'awaiting_approval', 'needs_completion', 'approved', 'awaiting_payment', 'rejected', 'paid', 'closed', 'cancelled'],
};
/** The live invoices of an order as the match reads them. */
const live = (invoices: PurchaseInvoiceRow[]): MatchInvoice[] => invoices.filter((i) => !DEAD.includes(i.state)).map((i) => ({ number: i.number, totalHalalas: i.totalHalalas, receiptIds: i.receiptIds, vatRateBp: i.vatRateBp }));
const liveTotal = (invoices: PurchaseInvoiceRow[], exceptId?: string) => invoices.filter((i) => !DEAD.includes(i.state) && i._id !== exceptId).reduce((s, i) => s + i.totalHalalas, 0);

async function departmentOf(o: Doc): Promise<string> {
  if (o.departmentId) return String(o.departmentId);
  const d = await Department.findOne({ code: 'procurement' }).select('_id').lean();
  if (!d) throw badRequest('قسم المشتريات غير معرّف في الهيكل');
  return String(d._id);
}
async function refOf(o: Doc): Promise<PurchaseOrderRef> {
  return { orderId: String(o._id), orderNumber: o.number, sourceType: o.sourceType, sourceId: String(o.sourceId), sourceNumber: o.sourceNumber, departmentId: await departmentOf(o), partyId: String(o.partyId), title: o.title ?? '' };
}
/** «محضر الاستلام» of an invoice: receipts of this order — required once the order has any. */
function assertReceipts(rows: Row[], ids: string[]) {
  const mine = new Set(rows.filter((x) => x.kind === 'receipt').map((x) => String(x._id)));
  if (ids.some((i) => !mine.has(i))) throw badRequest('محضر الاستلام ليس من هذا الأمر', [{ path: 'receiptIds', message: 'اختر من محاضر استلام أمر الشراء' }]);
  if (mine.size && !ids.length) throw badRequest('اختر محضر الاستلام الذي تغطيه الفاتورة', [{ path: 'receiptIds', message: 'محضر الاستلام مطلوب' }]);
}
function assertReason(m: PurchaseMatchFacts, reason?: string) {
  if (!m.matched && !reason?.trim()) throw badRequest(`الفاتورة غير مطابقة: ${m.differences.join('؛ ')} — اكتب سبب المشتريات`, [{ path: 'unmatchedReason', message: 'سبب عدم المطابقة مطلوب' }]);
}
function worker(x: Awaited<ReturnType<typeof reachOrder>>, manager = false) {
  if (!x.r.staff) throw forbidden('فواتير الموردين يرفعها قسم المشتريات');
  if (manager && !x.r.manager) throw forbidden('يرسل الفواتير إلى المالية مدير المشتريات');
  if (x.own) throw forbidden('لا يتولى موظف المشتريات طلباً رفعه أو أرسله');
}

function invoiceView(i: PurchaseInvoiceRow, rows: Row[], reader: boolean) {
  const prc = PRC_INVOICE_OF_FIN[i.state as FinRequestState] ?? 'under_review';
  const seq = new Map(rows.map((x) => [String(x._id), x.seq]));
  return {
    _id: i._id,
    number: i.number,
    orderId: i.orderId,
    orderNumber: i.orderNumber,
    sourceNumber: i.sourceNumber,
    state: i.state,
    prcState: prc,
    prcStateAr: PRC_INVOICE_STATE_AR[prc],
    raised: i.raised,
    supplierName: i.supplierName,
    supplierInvoiceNumber: i.supplierInvoiceNumber,
    invoiceDate: i.invoiceDate,
    dueDate: i.dueDate,
    totalHalalas: i.totalHalalas,
    receiptSeqs: i.receiptIds.map((r) => seq.get(r)).filter((n): n is number => typeof n === 'number'),
    notes: i.notes,
    unmatchedReason: i.unmatchedReason,
    matchedAtSend: i.matchedAtSend,
    matchStateAtSend: i.matchStateAtSend,
    matchAtSendAr: i.matchStateAtSend ? PRC_MATCH_AR[i.matchStateAtSend] : '',
    differencesAtSend: i.differencesAtSend,
    sentAt: i.sentAt,
    approvedHalalas: i.approvedHalalas,
    paidHalalas: i.paidHalalas,
    payments: i.payments.map((p) => ({ ...p, advanceAr: p.advanceReason ? PRC_ADVANCE_AR : '' })),
    completionAsk: i.completionAsk,
    invoiceAttachmentId: reader ? i.invoiceAttachmentId : null,
    link: `/procurement/orders/${i.orderId}`,
  };
}
export type PrcInvoiceCard = ReturnType<typeof invoiceView>;

/** The order's invoicing box: the match, its invoices, «دفعة مقدمة للمورد» and its cover, the evaluation. */
export async function invoicingOf(req: AuthedRequest, orderId: string) {
  const x = await reachOrder(req, orderId);
  const { r, o } = x;
  const [rows, invoices, tol] = await Promise.all([rowsOf(o._id), purchaseInvoicesOf([o._id]), matchTolerance()]);
  const match = matchOf(o, rows, live(invoices), tol);
  const advances = invoices.flatMap((i) => i.payments.filter((p) => p.advanceReason && !p.reversed).map((p) => ({ ...p, invoiceNumber: i.number })));
  const advanceHalalas = advances.reduce((s, p) => s + p.amountHalalas, 0);
  const accepted = acceptedValueOf(o, rows).totalHalalas;
  const finance = r.financeStaff || r.financeManager;
  const can = r.staff && !x.own;
  const evaluation = await evaluationOf(req, o, x);
  return {
    order: cardOf(o, rows, ''),
    partyId: String(o.partyId),
    match: { ...match, toleranceHalalas: tol },
    receipts: rows.filter((y) => y.kind === 'receipt').map((y) => ({ _id: String(y._id), seq: y.seq, day: y.day, invoiced: invoices.some((i) => !DEAD.includes(i.state) && i.receiptIds.includes(String(y._id))) })),
    invoices: invoices.map((i) => invoiceView(i, rows, r.reader || finance)),
    advance: advances.length
      ? { labelAr: PRC_ADVANCE_AR, paidHalalas: advanceHalalas, acceptedHalalas: accepted, covered: accepted >= advanceHalalas, uncoveredHalalas: Math.max(0, advanceHalalas - accepted), payments: advances }
      : null,
    evaluation,
    can: {
      raise: can && o.supplyState !== 'cancelled',
      link: can && r.manager && o.supplyState !== 'cancelled',
      send: can && r.manager,
      answer: can,
      remove: can,
    },
  };
}

export async function raiseInvoice(req: AuthedRequest, orderId: string, input: PrcInvoiceInput) {
  const x = await reachOrder(req, orderId);
  worker(x);
  const { o } = x;
  if (o.supplyState === 'cancelled') throw badRequest('أمر الشراء ملغي؛ لا تُرفع عليه فاتورة');
  await checkPurchaseInvoiceNumber(String(o.partyId), input.supplierInvoiceNumber);
  const [rows, invoices, tol] = await Promise.all([rowsOf(o._id), purchaseInvoicesOf([o._id]), matchTolerance()]);
  assertReceipts(rows, input.receiptIds);
  const m = matchOf(o, rows, [...live(invoices), { totalHalalas: input.totalHalalas, receiptIds: input.receiptIds, vatRateBp: input.vatRateBp }], tol);
  assertReason(m, input.unmatchedReason);
  const made = await raisePurchaseInvoice(req, await refOf(o), { ...input, unmatchedReason: m.matched ? '' : input.unmatchedReason?.trim() });
  await logPrcEvent(req, { sourceType: o.sourceType as PrcSourceType, sourceId: o.sourceId, type: 'invoice_raised', to: made.number, note: `${o.number} — ${input.supplierInvoiceNumber}` });
  return { ...(await invoicingOf(req, orderId)), raised: made };
}

async function invoiceReach(req: AuthedRequest, requestId: string) {
  const d = await loadPurchaseInvoice(requestId);
  const x = await reachOrder(req, String(d.purchaseRef!.orderId));
  return { d, x };
}

export async function sendInvoice(req: AuthedRequest, requestId: string, input: PrcInvoiceSendInput) {
  const { d, x } = await invoiceReach(req, requestId);
  worker(x, true);
  const { o } = x;
  const [rows, invoices, tol] = await Promise.all([rowsOf(o._id), purchaseInvoicesOf([o._id]), matchTolerance()]);
  const m = matchOf(o, rows, live(invoices), tol);
  const reason = input.unmatchedReason?.trim() || d.purchaseRef?.unmatchedReason || '';
  assertReason(m, reason);
  const sent = await sendPurchaseInvoice(req, requestId, { match: { matched: m.matched, state: m.state, differences: m.differences }, unmatchedReason: m.matched ? '' : reason, duplicateConfirmReason: input.duplicateConfirmReason, lateReason: input.lateReason, note: input.note });
  await logPrcEvent(req, { sourceType: o.sourceType as PrcSourceType, sourceId: o.sourceId, type: 'invoice_sent', to: d.number, note: m.matched ? m.labelAr : `${m.labelAr}: ${reason}` });
  await publish({ type: 'procurement.invoice.sent', aggregateType: 'prc_order', aggregateId: String(o._id), actorUserId: String(req.auth.user._id), payload: { orderId: String(o._id), orderNumber: o.number, requestId, number: sent.number, totalHalalas: sent.totalHalalas, matched: m.matched, matchState: m.state } });
  return invoicingOf(req, String(o._id));
}

export async function answerInvoice(req: AuthedRequest, requestId: string, input: FinCompletionAnswerInput) {
  const { d, x } = await invoiceReach(req, requestId);
  worker(x);
  await answerPurchaseCompletion(req, requestId, input);
  await logPrcEvent(req, { sourceType: x.o.sourceType as PrcSourceType, sourceId: x.o.sourceId, type: 'invoice_answered', to: d.number, note: input.text });
  return invoicingOf(req, String(x.o._id));
}

export async function removeInvoice(req: AuthedRequest, requestId: string) {
  const { x } = await invoiceReach(req, requestId);
  worker(x);
  await removePurchaseDraft(req, requestId);
  return invoicingOf(req, String(x.o._id));
}

export async function linkInvoice(req: AuthedRequest, orderId: string, input: PrcInvoiceLinkInput) {
  const x = await reachOrder(req, orderId);
  worker(x, true);
  const { o } = x;
  if (o.supplyState === 'cancelled') throw badRequest('أمر الشراء ملغي');
  const [rows, invoices, tol] = await Promise.all([rowsOf(o._id), purchaseInvoicesOf([o._id]), matchTolerance()]);
  assertReceipts(rows, input.receiptIds);
  const linked = await linkPurchaseInvoice(req, await refOf(o), input, (claimed) => {
    const m = matchOf(o, rows, [...live(invoices), { totalHalalas: claimed.totalHalalas, receiptIds: input.receiptIds, vatRateBp: claimed.vatRateBp }], tol);
    assertReason(m, input.unmatchedReason);
    return { matched: m.matched, state: m.state, differences: m.differences };
  });
  await logPrcEvent(req, { sourceType: o.sourceType as PrcSourceType, sourceId: o.sourceId, type: 'invoice_linked', to: linked.number, note: o.number });
  return invoicingOf(req, orderId);
}

// ---- The page ------------------------------------------------------------------------------------------------
/** Orders that hold accepted goods worth more than what was invoiced on them — «استلام بلا فاتورة». */
async function toInvoice(search?: string) {
  const f: Record<string, unknown> = { supplyState: { $in: ['partially_received', 'received'] } };
  const s = search?.trim();
  if (s) f.$or = [{ number: s.toUpperCase() }, { sourceNumber: s.toUpperCase() }, { 'supplier.legalNameAr': { $regex: s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') } }];
  const orders = (await PrcOrder.find(f).sort({ issuedAt: 1 }).limit(500).lean()) as unknown as Doc[];
  const invoices = await purchaseInvoicesOf(orders.map((o) => o._id));
  const out: { o: Doc; rows: Row[]; acceptedHalalas: number; invoicedHalalas: number }[] = [];
  for (const o of orders) {
    const rows = await rowsOf(o._id);
    const acceptedHalalas = acceptedValueOf(o, rows).totalHalalas;
    const invoicedHalalas = liveTotal(invoices.filter((i) => i.orderId === String(o._id)));
    if (acceptedHalalas > invoicedHalalas) out.push({ o, rows, acceptedHalalas, invoicedHalalas });
  }
  return out;
}

export async function listInvoices(req: AuthedRequest, q: PrcInvoiceListQuery) {
  const r = await prcReach(req);
  if (!r.reader) throw forbidden('صفحة الفواتير لقسم المشتريات والإدارة التنفيذية');
  const [counts, pending] = await Promise.all([purchaseInvoiceCounts(), toInvoice()]);
  const tabs = PRC_INVOICE_VIEWS.map((v) => ({ view: v, labelAr: PRC_INVOICE_VIEW_AR[v], count: v === 'to_invoice' ? pending.length : VIEW_STATES[v].reduce((s, st) => s + (counts.get(st) ?? 0), 0) }));
  if (q.view === 'to_invoice') {
    const all = q.q?.trim() ? await toInvoice(q.q) : pending;
    const page = all.slice((q.page - 1) * q.limit, q.page * q.limit);
    return {
      tabs,
      view: q.view,
      orders: page.map((p) => ({ ...cardOf(p.o, p.rows, ''), sourceAr: PRC_SOURCE_AR[p.o.sourceType as PrcSourceType], acceptedHalalas: p.acceptedHalalas, invoicedHalalas: p.invoicedHalalas })),
      invoices: [],
      total: all.length,
      page: q.page,
      limit: q.limit,
    };
  }
  const list = await purchaseInvoiceList({ states: VIEW_STATES[q.view], search: q.q, page: q.page, limit: q.limit });
  return { tabs, view: q.view, orders: [], invoices: list.items.map((i) => invoiceView(i, [], true)), total: list.total, page: q.page, limit: q.limit };
}
