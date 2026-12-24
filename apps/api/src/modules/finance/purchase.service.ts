import type { ClientSession } from 'mongoose';
import { FIN_REQUEST_STATE_AR, normalizeInvoiceNumber, type FinCompletionAnswerInput, type FinRequestState, type FinRequestType } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { nextNumber } from '../../core/numbering/service';
import { Party } from '../../core/parties/model';
import { getSetting } from '../../core/settings/service';
import { getWorkflow, initWorkflow } from '../../core/workflow/engine';
import { withTransaction, type FieldsOf } from '../../db';
import { OID, departmentNames, finReach, logRequestEvent } from './access';
import { syncOne } from './cases.service';
import { FinRequest } from './requests.model';
import { applyAttachments, sendInSession, tellFinanceReceived, type Doc } from './requests.service';
import { answerCompletion } from './review.service';
import { FIN_REQUEST_WORKFLOW } from './workflows';

/**
 * The supplier invoice raised from a purchase order [PRC §6, §10.5; FIN §3, §11, §13; DECISIONS §31 Q13–Q15, §30 Q14].
 * It is a FIN §3 request — «فاتورة مورد», `FRQ-…`, for the department that needed the goods — prepared and sent by
 * Procurement and carrying the order's reference (`purchaseRef`). Finance reviews, approves and pays it exactly like any
 * other request; its rules stand (the invoice-number block, the warning on the same amount, segregation of duties).
 * Called by `modules/procurement` only, after its own role check: these functions check no Procurement rule.
 */
export const PURCHASE_INVOICE_TYPE = 'supplier_invoice';

export interface PurchaseOrderRef {
  orderId: string;
  orderNumber: string;
  sourceType: string;
  sourceId: string;
  sourceNumber: string;
  departmentId: string;
  partyId: string;
  title: string;
}
export interface PurchaseInvoiceFields {
  supplierInvoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  netHalalas: number;
  vatRateBp: number;
  vatHalalas: number;
  totalHalalas: number;
  invoiceAttachmentId: string;
  receiptIds: string[];
  notes?: string;
  unmatchedReason?: string;
}
export interface PurchaseMatchFacts {
  matched: boolean;
  /** «مطابق», «مطابق للمستلم — أمر الشراء مفتوح» or «غير مطابق» — kept as it stood when the invoice left Procurement. */
  state: string;
  differences: string[];
}

const refOf = (o: PurchaseOrderRef) => ({ orderId: o.orderId, orderNumber: o.orderNumber, sourceType: o.sourceType, sourceId: o.sourceId, sourceNumber: o.sourceNumber });

async function activeSupplier(partyId: string, session?: ClientSession) {
  const p = await Party.findOne({ _id: partyId, deletedAt: null, roles: 'supplier' }).select('legalNameAr status').session(session ?? null).lean();
  if (!p) throw badRequest('مورد أمر الشراء غير موجود في سجل الجهات');
  if (p.status !== 'active') throw badRequest('مورد أمر الشراء غير نشط في السجل الموحد؛ لا تُرفع له فاتورة');
  return p;
}
/** «يمنع النظام تكرار رقم الفاتورة للمورد نفسه» [FIN §4] — answered before anything is written, drafts included. */
async function assertNewInvoiceNumber(partyId: string, invoiceNumber: string, exceptId?: string) {
  const norm = normalizeInvoiceNumber(invoiceNumber);
  const same = await FinRequest.findOne({
    _id: { $ne: exceptId ?? null },
    deletedAt: null,
    $or: [{ dupKey: `p:${partyId}|${norm}` }, { state: 'draft', 'supplier.partyId': partyId, invoiceNumberNorm: norm }],
  })
    .select('number')
    .lean();
  if (same) throw conflict(`رقم الفاتورة ${invoiceNumber} مسجل لهذا المورد في الطلب ${same.number}`, { kind: 'duplicate_invoice', number: same.number });
  return norm;
}

/** Procurement asks first, so a repeated number is named before anything about the match. */
export async function checkPurchaseInvoiceNumber(partyId: string, invoiceNumber: string): Promise<void> {
  await assertNewInvoiceNumber(partyId, invoiceNumber);
}

/** «رفع الفاتورة للمالية»: the request is prepared as a draft — the Procurement manager sends it. */
export async function raisePurchaseInvoice(req: AuthedRequest, o: PurchaseOrderRef, f: PurchaseInvoiceFields): Promise<{ id: string; number: string }> {
  const types = (await getSetting('finance.requestTypes')) as FinRequestType[];
  if (!types.some((t) => t.code === PURCHASE_INVOICE_TYPE && t.active)) throw badRequest('نوع «فاتورة مورد» غير مفعّل في إعدادات المالية');
  const party = await activeSupplier(o.partyId);
  const norm = await assertNewInvoiceNumber(o.partyId, f.supplierInvoiceNumber);
  const def = await getWorkflow(FIN_REQUEST_WORKFLOW);
  const me = req.auth.user;
  return withTransaction(async (session) => {
    const wf = await initWorkflow<FieldsOf<typeof FinRequest>['state']>(def);
    const number = await nextNumber('financialRequest', session);
    const [made] = await FinRequest.create(
      [
        {
          number,
          departmentId: o.departmentId,
          requesterUserId: me._id,
          ...wf,
          state: 'draft',
          priority: 'normal',
          typeCode: PURCHASE_INVOICE_TYPE,
          payee: { kind: 'supplier', nameSnapshot: party.legalNameAr },
          supplier: { partyId: o.partyId, nameSnapshot: party.legalNameAr },
          supplierInvoiceNumber: f.supplierInvoiceNumber,
          invoiceNumberNorm: norm,
          invoiceDate: f.invoiceDate,
          dueDate: f.dueDate,
          description: `فاتورة مورد — أمر الشراء ${o.orderNumber} (${o.sourceNumber})${o.title ? ` — ${o.title}` : ''}`.slice(0, 500),
          claimed: { netHalalas: f.netHalalas, vatRateBp: f.vatRateBp, vatHalalas: f.vatHalalas, totalHalalas: f.totalHalalas },
          purchaseRef: { ...refOf(o), raised: true, receiptIds: f.receiptIds, notes: f.notes ?? '', unmatchedReason: f.unmatchedReason ?? '' },
        },
      ],
      { session },
    );
    const attachments = await applyAttachments(req, made.toObject() as unknown as Doc, [{ attachmentId: f.invoiceAttachmentId, kind: 'invoice' }], session);
    await FinRequest.updateOne({ _id: made._id }, { $set: { attachments } }, { session });
    await logRequestEvent(req, { requestId: made._id, type: 'created', note: `من أمر الشراء ${o.orderNumber}` }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'finance.requests', resourceId: String(made._id), after: { number, departmentId: o.departmentId, purchaseOrder: o.orderNumber, supplierInvoiceNumber: f.supplierInvoiceNumber, totalHalalas: f.totalHalalas } }, session);
    return { id: String(made._id), number };
  });
}

/** A request Procurement raised, still on its order. */
export async function loadPurchaseInvoice(id: string, orderId?: string): Promise<Doc> {
  if (!OID.test(id)) throw notFound();
  const d = (await FinRequest.findOne({ _id: id, deletedAt: null, 'purchaseRef.raised': true, ...(orderId ? { 'purchaseRef.orderId': orderId } : {}) }).lean()) as unknown as Doc | null;
  if (!d) throw notFound();
  return d;
}

/**
 * «إرسال للمالية»: the match is written as it stood when it left Procurement, with Procurement's reason when it did not
 * match; then the request goes through Finance's own sending — duplicate block, same-amount warning, cut-off.
 */
export async function sendPurchaseInvoice(req: AuthedRequest, id: string, opts: { match: PurchaseMatchFacts; unmatchedReason?: string; duplicateConfirmReason?: string; lateReason?: string; note?: string }) {
  const d = await loadPurchaseInvoice(id);
  if (d.state !== 'draft') throw badRequest('أُرسلت الفاتورة إلى المالية من قبل');
  await activeSupplier(String(d.supplier?.partyId ?? ''));
  const r = await finReach(req);
  const flags = [...new Set([...(d.flags ?? []).filter((x) => x !== 'purchase_unmatched'), ...(opts.match.matched ? [] : ['purchase_unmatched'])])];
  const sent = await withTransaction(async (session) => {
    await FinRequest.updateOne(
      { _id: d._id, state: 'draft' },
      { $set: { 'purchaseRef.matchedAtSend': opts.match.matched, 'purchaseRef.matchStateAtSend': opts.match.state, 'purchaseRef.differencesAtSend': opts.match.differences, 'purchaseRef.unmatchedReason': opts.match.matched ? '' : (opts.unmatchedReason ?? d.purchaseRef?.unmatchedReason ?? ''), flags } },
      { session },
    );
    return sendInSession(req, r, { ...d, flags }, { duplicateConfirmReason: opts.duplicateConfirmReason, lateReason: opts.lateReason, note: opts.note, relations: ['fin_sender'] }, session);
  });
  const dept = (await departmentNames([d.departmentId])).get(String(d.departmentId))?.nameAr ?? '';
  await tellFinanceReceived(r.userId, [sent], dept);
  return sent;
}

/** «يحتاج استكمال»: Procurement answers what Finance asked, on the same request. */
export async function answerPurchaseCompletion(req: AuthedRequest, id: string, input: FinCompletionAnswerInput) {
  const d = await loadPurchaseInvoice(id);
  await answerCompletion(req, id, input, { purchase: d });
}

/** A draft never sent is removed (soft delete) — nothing that reached Finance is ever deleted. */
export async function removePurchaseDraft(req: AuthedRequest, id: string) {
  const d = await loadPurchaseInvoice(id);
  if (d.state !== 'draft') throw badRequest('لا تُحذف فاتورة بعد إرسالها للمالية');
  await withTransaction(async (session) => {
    const res = await FinRequest.updateOne({ _id: d._id, state: 'draft', deletedAt: null }, { $set: { deletedAt: new Date() } }, { session });
    if (!res.modifiedCount) throw conflict('تغيّرت حالة الفاتورة، حدّث الصفحة وأعد المحاولة');
    await recordAudit(actorFrom(req), { action: 'delete', resource: 'finance.requests', resourceId: String(d._id), before: { number: d.number, state: d.state, purchaseOrder: d.purchaseRef?.orderNumber } }, session);
  });
}

/**
 * «ربط طلب مالي قائم بأمر الشراء» (plan §2.2): a supplier invoice a department already raised is linked, never
 * re-created — the same supplier only, and no amount is copied either way.
 */
export async function linkPurchaseInvoice(req: AuthedRequest, o: PurchaseOrderRef, input: { requestNumber: string; receiptIds: string[]; unmatchedReason?: string }, matchFor: (claimed: { totalHalalas: number; vatRateBp: number | null }) => PurchaseMatchFacts) {
  const d = (await FinRequest.findOne({ number: input.requestNumber.trim().toUpperCase(), deletedAt: null }).lean()) as unknown as Doc | null;
  const field = (message: string) => badRequest(message, [{ path: 'requestNumber', message }]);
  if (!d || d.state === 'draft') throw field('لا يوجد طلب مالي مرسل بهذا الرقم');
  const types = (await getSetting('finance.requestTypes')) as FinRequestType[];
  const type = types.find((t) => t.code === d.typeCode);
  if (d.payee?.kind === 'employee' || !type || type.payeeKind !== 'supplier' || !type.invoiceRequired) throw field('الطلب ليس فاتورة مورد');
  if (['cancelled', 'rejected'].includes(d.state)) throw field(`الطلب ${FIN_REQUEST_STATE_AR[d.state as FinRequestState]}؛ لا يُربط`);
  if (d.purchaseRef?.orderId) throw conflict(`الطلب ${d.number} مربوط بأمر الشراء ${d.purchaseRef.orderNumber}`);
  if (!d.supplier?.partyId) throw field('مورد الطلب غير مسجل في سجل الجهات بعد؛ تربطه المالية أولاً');
  if (String(d.supplier.partyId) !== o.partyId) throw field('مورد الطلب غير مورد أمر الشراء');
  // The match takes the department's own total — read, never copied.
  const match = matchFor({ totalHalalas: d.claimed?.totalHalalas ?? 0, vatRateBp: typeof d.claimed?.vatRateBp === 'number' ? d.claimed.vatRateBp : null });
  const flags = [...new Set([...(d.flags ?? []).filter((x) => x !== 'purchase_unmatched'), ...(match.matched ? [] : ['purchase_unmatched'])])];
  await withTransaction(async (session) => {
    const res = await FinRequest.updateOne(
      { _id: d._id, 'purchaseRef.orderId': null },
      {
        $set: {
          purchaseRef: { ...refOf(o), raised: false, receiptIds: input.receiptIds, notes: '', unmatchedReason: match.matched ? '' : (input.unmatchedReason ?? ''), matchedAtSend: match.matched, matchStateAtSend: match.state, differencesAtSend: match.differences, linkedByUserId: req.auth.user._id, linkedAt: new Date() },
          flags,
        },
      },
      { session },
    );
    if (!res.modifiedCount) throw conflict('رُبط الطلب بأمر شراء آخر؛ حدّث الصفحة');
    await logRequestEvent(req, { requestId: d._id, type: 'purchase_linked', note: `أمر الشراء ${o.orderNumber}` }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.requests', resourceId: String(d._id), before: { purchaseRef: null }, after: { purchaseOrder: o.orderNumber, receiptIds: input.receiptIds } }, session);
  });
  await syncOne('fin_request', String(d._id));
  return { id: String(d._id), number: d.number };
}
