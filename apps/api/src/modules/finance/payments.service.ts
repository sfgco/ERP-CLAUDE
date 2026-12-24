import { Types, type ClientSession } from 'mongoose';
import {
  FIN_PAYMENT_METHOD_AR,
  FIN_PAYMENT_STATE_AR,
  FIN_REQUEST_STATE_AR,
  FIN_SOURCE_TYPES,
  FIN_SOURCE_TYPE_AR,
  arabicSearchRegex,
  finPaymentState,
  isCalendarDay,
  strictDateSchema,
  type FinDuesQuery,
  type FinExpenseListQuery,
  type FinExpenseType,
  type FinPayingAccount,
  type FinPaymentInput,
  type FinPaymentListQuery,
  type FinPaymentMethod,
  type FinRequestState,
  type FinSourceType,
  zodIssues,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { claimAttachments } from '../../core/files/service';
import { notify } from '../../core/notifications/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { applyTransition, getWorkflow } from '../../core/workflow/engine';
import { withTransaction, type FilterOf, type Id } from '../../db';
import { OID, departmentNames, departmentSideUserIds, finReach, financeUserIds, logRequestEvent, userNames, type FinReach } from './access';
import { assertFinanceStep } from './authority';
import { FinCase, type FinCaseDoc } from './cases.model';
import { logCaseEvent, syncCases, syncOne } from './cases.service';
import { CUSTODY_TYPE, custodyPaidInSession, custodyReversedInSession } from './custody.service';
import { ledgerFinState, paidOf, remainingOf } from './ledger';
import { FinPayment, type FinPaymentDoc } from './payments.model';
import type { FinPaidInfo } from './ports';
import { FinRequest } from './requests.model';
import { portOf } from './sources';
import { orderHasAccepted } from '../procurement/share';
import { FIN_REQUEST_WORKFLOW } from './workflows';

/**
 * Payments, the expense register and the dues [FIN §6, §13, §15 step 6; DECISIONS §29 Q4, Q8, Q15, Q17]. Every payment
 * on any source — a department request, a Marketing expense, a payroll run, a final settlement, a salary advance — is
 * one append-only ledger row, whichever page asked for it. Nothing is paid before it is approved, nothing is paid twice
 * or beyond the approved amount, and the approver never records the payment.
 */
type Case = FinCaseDoc & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
type Payment = FinPaymentDoc & { _id: Types.ObjectId };
export const HR_SOURCES: FinSourceType[] = ['hr_payroll_run', 'hr_settlement', 'hr_advance'];
const SETTLING: FinRequestState[] = ['approved', 'awaiting_payment', 'paid'];
const OWED: FinRequestState[] = ['approved', 'awaiting_payment'];
const REGISTER: FinRequestState[] = ['approved', 'awaiting_payment', 'paid', 'closed'];
const REQUEST = 'fin_request';
export const PAID_EXPR = { $add: [{ $ifNull: ['$paidHalalas', 0] }, { $ifNull: ['$custody.settledHalalas', 0] }] };
const LEFT_EXPR = { $subtract: [{ $ifNull: ['$approvedHalalas', 0] }, PAID_EXPR] };

const assertType = (t: string): FinSourceType => {
  if (!(FIN_SOURCE_TYPES as readonly string[]).includes(t)) throw notFound();
  return t as FinSourceType;
};
const addDays = (day: string, n: number) => riyadhDate(new Date(new Date(`${day}T12:00:00+03:00`).getTime() + n * 86_400_000));

/** One step of the department request's own workflow that the ledger takes itself [FIN §5]. */
export async function moveRequestInSession(req: AuthedRequest, requestId: string, transition: 'await_payment' | 'mark_paid' | 'reopen_payment', session: ClientSession | undefined, note?: string): Promise<FinRequestState | null> {
  const d = await FinRequest.findOne({ _id: requestId, deletedAt: null }).session(session ?? null).lean();
  if (!d) return null;
  const def = await getWorkflow(FIN_REQUEST_WORKFLOW);
  const res = await applyTransition({
    def,
    record: { _id: d._id, number: d.number, state: d.state, stateEnteredAt: d.stateEnteredAt, dueAt: d.dueAt, closedAt: d.closedAt },
    recordType: REQUEST,
    transition,
    actor: actorFrom(req),
    actorRelations: ['system'],
    reason: note,
    departmentId: String(d.departmentId),
    now: new Date(),
    session,
    persist: async (fields, s) => (await FinRequest.updateOne({ _id: d._id, state: d.state, deletedAt: null }, { $set: fields }, { session: s })).modifiedCount === 1,
  });
  const to = res.to as FinRequestState;
  await FinCase.updateOne({ sourceType: REQUEST, sourceId: requestId }, { $set: { state: to, stateAr: FIN_REQUEST_STATE_AR[to], finState: to } }, { session });
  await logRequestEvent(req, { requestId: d._id, type: transition, note }, session);
  return to;
}

async function payingAccounts(): Promise<FinPayingAccount[]> {
  return ((await getSetting('finance.payingAccounts')) as FinPayingAccount[]).filter((a) => a.active);
}

/** The file and the rules every payment passes, whichever page asked [FIN §12 — Q4 rule 3]. */
async function payable(req: AuthedRequest, sourceType: string, sourceId: string): Promise<{ r: FinReach; type: FinSourceType; c: Case }> {
  const type = assertType(sourceType);
  const r = await finReach(req);
  if (!r.finance) throw forbidden('يسجل السداد موظفو المالية');
  const c = (await syncOne(type, sourceId)) as Case | null;
  if (!c) throw notFound();
  if (c.kind !== 'payable') throw badRequest('هذا الملف للاعتماد فقط؛ لا يُسدَّد من المالية');
  if (c.closedAt || c.finState === 'closed') throw badRequest('الملف مغلق ومؤرشف؛ لا يقبل أي تغيير');
  if (typeof c.approvedHalalas !== 'number' || !SETTLING.includes(c.finState as FinRequestState)) throw badRequest('لا يُسجَّل السداد قبل الاعتماد');
  await assertFinanceStep(req.auth.user, { sourceType: type, sourceId, step: 'pay', creatorUserIds: c.creatorUserIds ?? [], approverUserId: c.approvedByUserId });
  return { r, type, c };
}

const infoOf = (c: Pick<Case, 'approvedHalalas' | 'custody'>, paidHalalas: number, reversed: boolean, p: Pick<Payment, 'number' | 'amountHalalas' | 'paidAt' | 'method' | 'reference' | 'proofAttachmentId'>): FinPaidInfo => {
  const approved = c.approvedHalalas ?? 0;
  const total = paidHalalas + (c.custody?.settledHalalas ?? 0);
  return { paidHalalas, approvedHalalas: approved, full: approved > 0 && total >= approved, reversed, last: { number: p.number, amountHalalas: p.amountHalalas, paidAt: p.paidAt, method: p.method ?? '', reference: p.reference ?? '', proofAttachmentId: p.proofAttachmentId ? String(p.proofAttachmentId) : null } };
};

/** The reversal row and everything that follows it on the file, in one transaction. A row is never edited. */
async function writeReversal(req: AuthedRequest, c: Case, p: Payment, reason: string): Promise<Payment> {
  return withTransaction(async (session) => {
    const res = await FinCase.updateOne({ _id: c._id, closedAt: null, paidHalalas: { $gte: p.amountHalalas } }, { $inc: { paidHalalas: -p.amountHalalas } }, { session });
    if (res.modifiedCount !== 1) throw conflict('تغيّر ملف السداد؛ حدّث الصفحة وأعد المحاولة');
    const now = new Date();
    let row: Payment;
    try {
      [row] = (await FinPayment.create(
        [
          {
            number: await nextNumber('finPayment', session),
            caseId: c._id,
            sourceType: c.sourceType,
            sourceId: c.sourceId,
            sourceNumber: c.number,
            departmentCode: c.departmentCode ?? '',
            payeeName: c.payee?.name ?? '',
            supplierInvoiceNumber: c.supplierInvoiceNumber ?? '',
            kind: 'reversal',
            amountHalalas: p.amountHalalas,
            paidAt: riyadhDate(now),
            method: p.method ?? '',
            reference: p.reference ?? '',
            payingAccountCode: p.payingAccountCode ?? '',
            payingAccountAr: p.payingAccountAr ?? '',
            reverses: { paymentId: p._id, number: p.number, reason },
            byUserId: req.auth.user._id,
            byName: req.auth.user.displayNameAr,
            at: now,
          },
        ],
        { session },
      )) as unknown as Payment[];
    } catch (err) {
      if ((err as { code?: number }).code === 11000) throw conflict('عُكست هذه الدفعة من قبل');
      throw err;
    }
    const paidNow = (c.paidHalalas ?? 0) - p.amountHalalas;
    // P4: the «دفعة مقدمة للمورد» mark stays while an advance stands on the request.
    if (c.sourceType === REQUEST && p.advance?.reason) {
      const reversedIds = (await FinPayment.find({ caseId: c._id, kind: 'reversal' }).select('reverses.paymentId').session(session ?? null).lean()).map((x) => x.reverses?.paymentId);
      const standing = await FinPayment.countDocuments({ caseId: c._id, kind: 'payment', 'advance.reason': { $nin: [null, ''] }, _id: { $nin: [...reversedIds, p._id] } }).session(session ?? null);
      if (!standing) await FinRequest.updateOne({ _id: c.sourceId }, { $pull: { flags: 'supplier_advance' } }, { session });
    }
    if (c.sourceType === REQUEST) {
      if (c.requestTypeCode === CUSTODY_TYPE) await custodyReversedInSession(req, c.sourceId, { number: row.number, amountHalalas: p.amountHalalas }, session);
      if (c.finState === 'paid') await moveRequestInSession(req, c.sourceId, 'reopen_payment', session, reason);
    } else await FinCase.updateOne({ _id: c._id }, { $set: { finState: ledgerFinState(c.finState as FinRequestState, c.kind, c.approvedHalalas, paidNow + (c.custody?.settledHalalas ?? 0)) } }, { session });
    await logCaseEvent(req, c._id, 'payment_reversed', { note: reason, data: { number: row.number, reverses: p.number, amountHalalas: p.amountHalalas } }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'finance.payments', resourceId: String(row._id), after: { number: row.number, kind: 'reversal', reverses: p.number, amountHalalas: p.amountHalalas, sourceNumber: c.number, reason } }, session);
    await publish({ type: 'finance.payment.reversed', aggregateType: 'fin_payment', aggregateId: String(row._id), actorUserId: String(req.auth.user._id), payload: { number: row.number, reverses: p.number, sourceType: c.sourceType, sourceId: c.sourceId, sourceNumber: c.number, amountHalalas: p.amountHalalas, paidHalalas: paidNow } }, session);
    return row;
  });
}

async function refreshLastPaid(caseId: Id): Promise<void> {
  const reversed = (await FinPayment.find({ caseId, kind: 'reversal' }).select('reverses.paymentId').lean()).map((x) => x.reverses?.paymentId);
  const last = await FinPayment.findOne({ caseId, kind: 'payment', _id: { $nin: reversed } }).sort({ paidAt: -1 }).select('paidAt').lean();
  await FinCase.updateOne({ _id: caseId }, { $set: { lastPaidAt: last?.paidAt ?? null } });
}

/**
 * «يسجل الدفع ويرفق الإثبات» [FIN §3 step 10, §6 ب, §15 step 6]. A partial payment is its own row; the row is written
 * only while the amount left covers it, in the same transaction — two people paying the same invoice at once cannot
 * both succeed (409).
 */
export async function recordPayment(req: AuthedRequest, sourceType: string, sourceId: string, input: FinPaymentInput) {
  const { type, c } = await payable(req, sourceType, sourceId);
  const me = req.auth.user;
  // Each refusal says its own reason, in the headline and on its field (`details[].path`) — never a generic «غير مكتملة».
  const problems: { path: string; message: string }[] = [];
  if (input.paidAt > riyadhDate(new Date())) problems.push({ path: 'paidAt', message: 'تاريخ السداد في المستقبل' });
  // «إثبات الدفع» for every payment (Q8) — payroll and settlements included.
  if ((await getSetting('finance.paymentProofRequired')) && !input.proofAttachmentId) problems.push({ path: 'proofAttachmentId', message: 'إثبات الدفع مطلوب' });
  const account = input.payingAccountCode ? (await payingAccounts()).find((a) => a.code === input.payingAccountCode) : null;
  if (input.payingAccountCode && !account) problems.push({ path: 'payingAccountCode', message: 'حساب الدفع غير موجود في قائمة حسابات الدفع' });
  const left = remainingOf(c);
  if (left > 0 && input.amountHalalas > left) problems.push({ path: 'amountHalalas', message: `المبلغ أكبر من المتبقي على الطلب (${(left / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س)` });
  // P4 [PRC §6; DECISIONS §31 Q13]: a supplier is paid on a purchase order once something was accepted on it — before
  // that only as «دفعة مقدمة للمورد», with Finance's reason, matched later against the receipts and the invoice.
  const advance = await advanceNeeded(type, sourceId);
  const advanceReason = input.advanceReason?.trim() ?? '';
  if (advance && !advanceReason) problems.push({ path: 'advanceReason', message: 'لا استلام مقبول على أمر الشراء بعد؛ سجّل «دفعة مقدمة للمورد» مع السبب' });
  if (problems.length) throw badRequest(problems.map((p) => p.message).join('؛ '), problems);
  if (left <= 0) throw conflict('سُدِّد هذا الملف بالكامل؛ لا يُسدَّد مرتين');

  const paidNow = (c.paidHalalas ?? 0) + input.amountHalalas;
  const row = await withTransaction(async (session) => {
    // The guard against paying twice: the amount is taken from what is left in one conditional write.
    const res = await FinCase.updateOne({ _id: c._id, closedAt: null, approvedHalalas: c.approvedHalalas, $expr: { $gte: [LEFT_EXPR, input.amountHalalas] } }, { $inc: { paidHalalas: input.amountHalalas }, $set: { lastPaidAt: input.paidAt } }, { session });
    if (res.modifiedCount !== 1) throw conflict('تغيّر المتبقي على هذا الملف؛ حدّث الصفحة — لا يُسدَّد أكثر من المبلغ المعتمد');
    const now = new Date();
    const [p] = (await FinPayment.create(
      [
        {
          number: await nextNumber('finPayment', session),
          caseId: c._id,
          sourceType: type,
          sourceId,
          sourceNumber: c.number,
          departmentCode: c.departmentCode ?? '',
          payeeName: c.payee?.name ?? '',
          supplierInvoiceNumber: c.supplierInvoiceNumber ?? '',
          kind: 'payment',
          amountHalalas: input.amountHalalas,
          paidAt: input.paidAt,
          method: input.method,
          reference: input.reference ?? '',
          payingAccountCode: account?.code ?? '',
          payingAccountAr: account?.labelAr ?? '',
          proofAttachmentId: input.proofAttachmentId,
          note: input.note ?? '',
          ...(advance ? { advance: { reason: advanceReason } } : {}),
          byUserId: me._id,
          byName: me.displayNameAr,
          at: now,
        },
      ],
      { session },
    )) as unknown as Payment[];
    if (input.proofAttachmentId) {
      const owner = portOf(type).proofOwnerType;
      await claimAttachments([input.proofAttachmentId], owner ?? 'fin_payment', owner ? sourceId : String(p._id), me._id, session);
    }
    const info = infoOf(c, paidNow, false, p);
    if (advance) await FinRequest.updateOne({ _id: sourceId }, { $addToSet: { flags: 'supplier_advance' } }, { session });
    if (type === REQUEST) {
      const d = await FinRequest.findById(sourceId).select('state departmentId payee description').session(session ?? null).lean();
      // «عهدة»: the money is now in the employee's hand (Q13).
      if (d && c.requestTypeCode === CUSTODY_TYPE)
        await custodyPaidInSession(req, { requestId: d._id, number: c.number, departmentId: d.departmentId, departmentCode: c.departmentCode ?? '', holderEmployeeId: d.payee?.employeeId, holderName: d.payee?.nameSnapshot ?? c.payee?.name ?? '', purpose: (d.description ?? '').slice(0, 200) }, { number: p.number, amountHalalas: p.amountHalalas, paidAt: p.paidAt }, session);
      if (info.full) await moveRequestInSession(req, sourceId, 'mark_paid', session);
      else if (d?.state === 'approved') await moveRequestInSession(req, sourceId, 'await_payment', session);
    } else await FinCase.updateOne({ _id: c._id }, { $set: { finState: ledgerFinState(c.finState as FinRequestState, c.kind, c.approvedHalalas, paidNow + (c.custody?.settledHalalas ?? 0)) } }, { session });
    await logCaseEvent(req, c._id, 'payment', { note: advance ? `دفعة مقدمة للمورد: ${advanceReason}` : (input.note ?? ''), data: { number: p.number, amountHalalas: p.amountHalalas, paidAt: p.paidAt, method: p.method } }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'finance.payments', resourceId: String(p._id), after: { number: p.number, sourceNumber: c.number, amountHalalas: p.amountHalalas, paidAt: p.paidAt, method: p.method, reference: p.reference, payingAccountCode: p.payingAccountCode } }, session);
    await publish({ type: 'finance.payment.recorded', aggregateType: 'fin_payment', aggregateId: String(p._id), actorUserId: String(me._id), payload: { number: p.number, sourceType: type, sourceId, sourceNumber: c.number, departmentCode: c.departmentCode ?? '', amountHalalas: p.amountHalalas, paidHalalas: paidNow, approvedHalalas: c.approvedHalalas, full: info.full } }, session);
    if (type === REQUEST && info.full) await publish({ type: 'finance.request.paid', aggregateType: REQUEST, aggregateId: sourceId, actorUserId: String(me._id), payload: { number: c.number, departmentId: c.departmentId ? String(c.departmentId) : null, paidHalalas: paidNow } }, session);
    return p;
  });

  // The source moves its own state and refreshes its read copies. If it cannot, the payment is taken back by a
  // reversal row — the ledger and the source never disagree silently.
  const info = infoOf(c, paidNow, false, row);
  if (type !== REQUEST) {
    try {
      await portOf(type).paid?.(req, sourceId, info);
    } catch (err) {
      const fresh = (await FinCase.findById(c._id).lean()) as unknown as Case;
      await writeReversal(req, fresh, row, 'تعذر تسجيل السداد في سجل المصدر');
      await refreshLastPaid(c._id);
      throw err;
    }
  }
  await syncOne(type, sourceId);
  // «تم سداد الطلب المالي»: the department is told when its request is fully paid [FIN §15 step 6].
  if (type === REQUEST && info.full && c.departmentId) {
    const d = await FinRequest.findById(sourceId).select('requesterUserId sentByUserId purchaseRef').lean();
    // P4: Procurement's own invoices are followed on its invoices page, not the department's.
    const purchase = !!d?.purchaseRef?.raised;
    const ids = [...new Set([...(purchase ? [] : await departmentSideUserIds(c.departmentId)), String(d?.requesterUserId ?? ''), String(d?.sentByUserId ?? '')])].filter((u) => u && u !== String(me._id));
    await notify({ userIds: ids, type: 'finance.request.paid', bodyAr: `${c.number} — ${c.title ?? ''}`, link: purchase ? '/procurement/invoices' : `/financial-requests/${sourceId}`, data: { requestId: sourceId, number: c.number } });
  }
  return { payment: (await paymentRows([row]))[0], paidHalalas: paidNow, remainingHalalas: Math.max(0, left - input.amountHalalas), full: info.full };
}

/**
 * The Riyadh day of a source page's «تاريخ السداد» (DECISIONS §38): a day the calendar has is taken as it is; a date or a
 * date-time is read by the shared strict date rule, so `2026-02-30` is refused on `paidAt` instead of becoming 2 March.
 */
function paidDayOf(paidAt: string | Date): string {
  if (typeof paidAt === 'string' && isCalendarDay(paidAt)) return paidAt;
  const read = strictDateSchema.safeParse(paidAt);
  if (!read.success) {
    const message = zodIssues(read.error.issues)[0]?.message ?? '';
    throw badRequest(message, [{ path: 'paidAt', message }]);
  }
  return riyadhDate(read.data);
}

/**
 * The payment steps the source pages already had (Marketing «تم الصرف», payroll «تسجيل الصرف», the settlement's
 * payment) are doors into the same ledger: what is left is paid by bank transfer unless the page says otherwise.
 */
export async function recordSourcePayment(req: AuthedRequest, sourceType: FinSourceType, sourceId: string, input: { amountHalalas?: number; paidAt?: string | Date | null; method?: FinPaymentMethod; reference?: string; proofAttachmentId?: string; note?: string }) {
  const c = (await syncOne(sourceType, sourceId)) as Case | null;
  if (!c) throw notFound();
  const day = input.paidAt ? paidDayOf(input.paidAt) : riyadhDate(new Date());
  return recordPayment(req, sourceType, sourceId, { amountHalalas: input.amountHalalas ?? Math.max(1, remainingOf(c)), paidAt: day, method: input.method ?? 'bank_transfer', reference: input.reference?.trim() || undefined, proofAttachmentId: input.proofAttachmentId, note: input.note?.trim() || undefined });
}

/** «عكس السداد»: a payment recorded by mistake is taken back by a new row that names it and says why. */
export async function reversePayment(req: AuthedRequest, paymentId: string, reason: string) {
  if (!OID.test(paymentId)) throw notFound();
  const p = (await FinPayment.findById(paymentId).lean()) as unknown as Payment | null;
  if (!p) throw notFound();
  const { type, c } = await payable(req, p.sourceType, p.sourceId);
  if (p.kind !== 'payment') throw badRequest('لا يُعكس قيد العكس');
  if (await FinPayment.exists({ kind: 'reversal', 'reverses.paymentId': p._id })) throw conflict('عُكست هذه الدفعة من قبل');
  const row = await writeReversal(req, c, p, reason.trim());
  await refreshLastPaid(c._id);
  if (type !== REQUEST) await portOf(type).paid?.(req, p.sourceId, infoOf(c, (c.paidHalalas ?? 0) - p.amountHalalas, true, row));
  await syncOne(type, p.sourceId);
  return { payment: (await paymentRows([row]))[0] };
}

// ------------------------------------------------------------------------------------------------
// Reading: the ledger, the payments of one file
// ------------------------------------------------------------------------------------------------
async function paymentRows(rows: Payment[], showProof = true) {
  if (!rows.length) return [];
  const ids = rows.map((p) => p._id);
  const [reversals, names] = await Promise.all([FinPayment.find({ kind: 'reversal', 'reverses.paymentId': { $in: ids } }).select('number reverses').lean(), userNames(rows.filter((p) => !p.byName).map((p) => p.byUserId))]);
  const reversedBy = new Map(reversals.map((x) => [String(x.reverses?.paymentId), x.number]));
  return rows.map((p) => ({
    _id: String(p._id),
    number: p.number,
    kind: p.kind as 'payment' | 'reversal',
    sourceType: p.sourceType as FinSourceType,
    sourceTypeAr: FIN_SOURCE_TYPE_AR[p.sourceType as FinSourceType],
    sourceId: p.sourceId,
    sourceNumber: p.sourceNumber,
    departmentCode: p.departmentCode ?? '',
    payeeName: p.payeeName ?? '',
    supplierInvoiceNumber: p.supplierInvoiceNumber ?? '',
    amountHalalas: p.amountHalalas,
    paidAt: p.paidAt,
    method: p.method ?? '',
    methodAr: p.method ? FIN_PAYMENT_METHOD_AR[p.method as FinPaymentMethod] : '',
    reference: p.reference ?? '',
    payingAccountAr: p.payingAccountAr ?? '',
    proofAttachmentId: showProof && p.proofAttachmentId ? String(p.proofAttachmentId) : null,
    note: p.note ?? '',
    adopted: !!p.adopted,
    advanceReason: p.advance?.reason ?? '',
    reverses: p.reverses?.paymentId ? { number: p.reverses.number ?? '', reason: p.reverses.reason ?? '' } : null,
    reversedBy: reversedBy.get(String(p._id)) ?? null,
    byName: p.byName || names.get(String(p.byUserId ?? '')) || '',
    at: p.at,
  }));
}

/** What one file's page shows about its payments, and whether the caller may record one. */
export async function casePayments(req: AuthedRequest, r: FinReach, c: Case) {
  const hide = HR_SOURCES.includes(c.sourceType as FinSourceType) && !r.finance;
  const rows = hide ? [] : ((await FinPayment.find({ caseId: c._id }).sort({ at: 1 }).lean()) as unknown as Payment[]);
  const settling = c.kind === 'payable' && typeof c.approvedHalalas === 'number' && SETTLING.includes(c.finState as FinRequestState) && !c.closedAt;
  let blockedAr: string | undefined;
  if (settling && r.finance) {
    try {
      await assertFinanceStep(req.auth.user, { sourceType: c.sourceType as FinSourceType, sourceId: c.sourceId, step: 'pay', creatorUserIds: c.creatorUserIds ?? [], approverUserId: c.approvedByUserId });
    } catch (err) {
      blockedAr = (err as Error).message;
    }
  }
  const may = settling && r.finance && !blockedAr;
  return {
    payments: await paymentRows(rows, r.reader),
    paymentState: c.kind === 'payable' && typeof c.approvedHalalas === 'number' && !hide ? finPaymentState(c.approvedHalalas, paidOf(c)) : null,
    custody: c.custody?.custodyId ? { custodyId: String(c.custody.custodyId), number: c.custody.number ?? '', settledHalalas: c.custody.settledHalalas ?? 0 } : null,
    lastPaidAt: c.lastPaidAt ?? null,
    canPay: may && remainingOf(c) > 0,
    canReverse: may,
    payBlockedAr: settling && r.finance ? (blockedAr ?? '') : '',
    payingAccounts: r.finance ? (await payingAccounts()).map((a) => ({ code: a.code, labelAr: a.labelAr })) : [],
    proofRequired: !!(await getSetting('finance.paymentProofRequired')),
    advanceRequired: settling && r.finance ? await advanceNeeded(c.sourceType as FinSourceType, c.sourceId) : false,
  };
}

/** P4 [DECISIONS §31 Q13]: a supplier invoice on a purchase order with nothing accepted on it yet. */
async function advanceNeeded(type: FinSourceType, sourceId: string): Promise<boolean> {
  if (type !== REQUEST) return false;
  const ref = (await FinRequest.findById(sourceId).select('purchaseRef').lean())?.purchaseRef;
  return !!ref?.orderId && !(await orderHasAccepted(ref.orderId));
}

const readerScope = (r: FinReach): Record<string, unknown>[] => (r.finance ? [] : [{ sourceType: { $nin: HR_SOURCES } }]);
function assertReader(r: FinReach) {
  if (!r.reader) throw forbidden('سجلات المالية لموظفي المالية ومديرها والإدارة التنفيذية');
}

/** «المدفوعات» [FIN §6 ب]: the ledger, newest first; «البحث حسب المورد أو رقم الفاتورة أو القسم». */
export async function listPayments(req: AuthedRequest, q: FinPaymentListQuery) {
  const r = await finReach(req);
  assertReader(r);
  await syncCases();
  const and: Record<string, unknown>[] = [...readerScope(r)];
  if (q.source) and.push({ sourceType: q.source });
  if (q.department) and.push({ departmentCode: q.department });
  if (q.method) and.push({ method: q.method });
  if (q.from) and.push({ paidAt: { $gte: q.from } });
  if (q.to) and.push({ paidAt: { $lte: q.to } });
  if (q.q?.trim()) {
    const rx = arabicSearchRegex(q.q.trim());
    and.push({ $or: [{ number: rx }, { sourceNumber: rx }, { payeeName: rx }, { supplierInvoiceNumber: rx }, { reference: rx }] });
  }
  const f = and.length ? { $and: and } : {};
  const [rows, total, sums] = await Promise.all([
    FinPayment.find(f)
      .sort({ at: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    FinPayment.countDocuments(f),
    FinPayment.aggregate<{ _id: string; sum: number }>([{ $match: f }, { $group: { _id: '$kind', sum: { $sum: '$amountHalalas' } } }]),
  ]);
  const sum = (k: string) => sums.find((s) => s._id === k)?.sum ?? 0;
  const depts = new Map([...(await departmentNames())].map(([, d]) => [d.code, d.nameAr]));
  return {
    items: (await paymentRows(rows as unknown as Payment[])).map((p) => ({ ...p, departmentAr: depts.get(p.departmentCode) ?? '' })),
    total,
    page: q.page,
    limit: q.limit,
    totals: { paidHalalas: sum('payment'), reversedHalalas: sum('reversal'), netHalalas: sum('payment') - sum('reversal') },
    sources: FIN_SOURCE_TYPES.filter((s) => r.finance || !HR_SOURCES.includes(s)).map((s) => ({ code: s, labelAr: FIN_SOURCE_TYPE_AR[s] })),
    departments: [...depts].map(([code, nameAr]) => ({ code, nameAr })),
  };
}

// ------------------------------------------------------------------------------------------------
// «سجل المصروفات» [FIN §6 أ] — a view over the approved payable files (Q15)
// ------------------------------------------------------------------------------------------------
const stateExpr = (s: 'unpaid' | 'partially_paid' | 'paid') => (s === 'unpaid' ? { $lte: [PAID_EXPR, 0] } : s === 'paid' ? { $and: [{ $gt: [PAID_EXPR, 0] }, { $lte: [LEFT_EXPR, 0] }] } : { $and: [{ $gt: [PAID_EXPR, 0] }, { $gt: [LEFT_EXPR, 0] }] });

export function expenseFilter(r: FinReach, q: Partial<FinExpenseListQuery>): Record<string, unknown> {
  // An expense is what was approved for payment; a custody is cash in an employee's hand, not yet an expense (Q13).
  const and: Record<string, unknown>[] = [{ kind: 'payable', approvedHalalas: { $ne: null }, finState: { $in: REGISTER }, requestTypeCode: { $ne: CUSTODY_TYPE } }, ...readerScope(r)];
  if (q.expenseType) and.push({ 'lines.expenseTypeCode': q.expenseType });
  if (q.department) and.push({ departmentCode: q.department });
  if (q.source) and.push({ sourceType: q.source });
  // An aggregation does not cast: the id is given as the id it is.
  if (q.partyId) and.push({ 'payee.partyId': new Types.ObjectId(q.partyId) });
  if (q.paymentState) and.push({ $expr: stateExpr(q.paymentState) });
  if (q.from) and.push({ approvedAt: { $gte: new Date(`${q.from}T00:00:00+03:00`) } });
  if (q.to) and.push({ approvedAt: { $lte: new Date(`${q.to}T23:59:59.999+03:00`) } });
  if (q.q?.trim()) {
    const rx = arabicSearchRegex(q.q.trim());
    and.push({ $or: [{ number: rx }, { title: rx }, { 'payee.name': rx }, { supplierInvoiceNumber: rx }, { projectLabel: rx }] });
  }
  return { $and: and };
}

export async function moneyTotals(f: Record<string, unknown>) {
  const [t] = await FinCase.aggregate<{ approved: number; paid: number; count: number }>([{ $match: f }, { $group: { _id: null, approved: { $sum: { $ifNull: ['$approvedHalalas', 0] } }, paid: { $sum: PAID_EXPR }, count: { $sum: 1 } } }]);
  const approved = t?.approved ?? 0;
  const paid = t?.paid ?? 0;
  return { count: t?.count ?? 0, approvedHalalas: approved, paidHalalas: paid, remainingHalalas: approved - paid };
}

async function moneyRows(rows: Case[], today: string) {
  const [depts, types, payments] = await Promise.all([
    departmentNames(),
    getSetting('finance.expenseTypes') as Promise<FinExpenseType[]>,
    FinPayment.find({ caseId: { $in: rows.map((c) => c._id) }, kind: 'payment' }).select('caseId method proofAttachmentId number paidAt').sort({ at: 1 }).lean(),
  ]);
  const deptAr = new Map([...depts].map(([, d]) => [d.code, d.nameAr]));
  const typeAr = new Map(types.map((t) => [t.code, t.nameAr]));
  return rows.map((c) => {
    const mine = payments.filter((p) => String(p.caseId) === String(c._id));
    const paid = paidOf(c);
    const state = finPaymentState(c.approvedHalalas, paid);
    return {
      _id: String(c._id),
      sourceType: c.sourceType as FinSourceType,
      sourceTypeAr: FIN_SOURCE_TYPE_AR[c.sourceType as FinSourceType],
      sourceId: c.sourceId,
      /** «رقم المصروف»: the request's own number (Q15). */
      number: c.number,
      date: c.approvedAt ?? null,
      expenseTypes: [...new Set((c.lines ?? []).map((l) => typeAr.get(l.expenseTypeCode) ?? l.expenseTypeCode))],
      departmentCode: c.departmentCode ?? '',
      departmentAr: deptAr.get(c.departmentCode ?? '') ?? '',
      payeeName: c.payee?.name ?? '',
      title: c.title ?? '',
      supplierInvoiceNumber: c.supplierInvoiceNumber ?? '',
      projectLabel: c.projectLabel ?? '',
      approvedHalalas: c.approvedHalalas ?? 0,
      paidHalalas: paid,
      remainingHalalas: remainingOf(c),
      paymentState: state,
      paymentStateAr: FIN_PAYMENT_STATE_AR[state],
      methods: [...new Set(mine.map((p) => (p.method ? FIN_PAYMENT_METHOD_AR[p.method as FinPaymentMethod] : '')).filter(Boolean))],
      proofAttachmentIds: mine.map((p) => (p.proofAttachmentId ? String(p.proofAttachmentId) : '')).filter(Boolean),
      fromCustody: c.custody?.number ?? '',
      lastPaidAt: c.lastPaidAt ?? null,
      dueDate: c.dueDate ?? null,
      overdue: OWED.includes(c.finState as FinRequestState) && !!c.dueDate && c.dueDate < today && remainingOf(c) > 0,
      finState: c.finState as FinRequestState,
      finStateAr: FIN_REQUEST_STATE_AR[c.finState as FinRequestState],
    };
  });
}

export async function listExpenses(req: AuthedRequest, q: FinExpenseListQuery) {
  const r = await finReach(req);
  assertReader(r);
  await syncCases();
  const f = expenseFilter(r, q);
  const [rows, totals, types, depts] = await Promise.all([
    FinCase.find(f)
      .sort({ approvedAt: -1, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    moneyTotals(f),
    getSetting('finance.expenseTypes') as Promise<FinExpenseType[]>,
    departmentNames(),
  ]);
  return {
    items: await moneyRows(rows as unknown as Case[], riyadhDate(new Date())),
    total: totals.count,
    page: q.page,
    limit: q.limit,
    /** The totals of the whole list the filters describe — every number is the sum of the rows it opens. */
    totals,
    expenseTypes: types.filter((t) => t.active).map((t) => ({ code: t.code, nameAr: t.nameAr })),
    sources: FIN_SOURCE_TYPES.filter((s) => (r.finance || !HR_SOURCES.includes(s)) && s !== 'sales_request' && s !== 'mkt_ticket' && s !== 'prc_request').map((s) => ({ code: s, labelAr: FIN_SOURCE_TYPE_AR[s] })),
    departments: [...depts].map(([, d]) => ({ code: d.code, nameAr: d.nameAr })),
  };
}

// ------------------------------------------------------------------------------------------------
// «المستحقات» [FIN §6 ب «المبلغ المطلوب، المدفوع، المتبقي … الفواتير المتأخرة»]
// ------------------------------------------------------------------------------------------------
export function duesFilter(r: FinReach, q: Partial<FinDuesQuery>, today: string, soonDays: number | null): Record<string, unknown> {
  const and: Record<string, unknown>[] = [{ kind: 'payable', approvedHalalas: { $ne: null }, finState: { $in: OWED }, $expr: { $gt: [LEFT_EXPR, 0] } }, ...readerScope(r)];
  if (q.view === 'overdue') and.push({ dueDate: { $ne: null, $lt: today } });
  // «تستحق قريباً» needs the alert days; while they are empty the list is empty (Q17).
  if (q.view === 'due_soon') and.push(soonDays ? { dueDate: { $gte: today, $lte: addDays(today, soonDays) } } : { _id: null });
  if (q.department) and.push({ departmentCode: q.department });
  if (q.source) and.push({ sourceType: q.source });
  if (q.q?.trim()) {
    const rx = arabicSearchRegex(q.q.trim());
    and.push({ $or: [{ number: rx }, { title: rx }, { 'payee.name': rx }, { supplierInvoiceNumber: rx }] });
  }
  return { $and: and };
}
export const soonDaysOf = async () => {
  const days = (await getSetting('finance.dueAlertDaysBefore')) as number[];
  return days.length ? Math.max(...days) : null;
};

export async function listDues(req: AuthedRequest, q: FinDuesQuery) {
  const r = await finReach(req);
  assertReader(r);
  await syncCases();
  const today = riyadhDate(new Date());
  const soon = await soonDaysOf();
  const f = duesFilter(r, q, today, soon);
  const [rows, totals, overdue, dueSoon, all, depts] = await Promise.all([
    // Dated dues first, the nearest date on top; the undated after them.
    FinCase.aggregate<Case>([{ $match: f }, { $addFields: { undated: { $cond: [{ $ifNull: ['$dueDate', false] }, 0, 1] } } }, { $sort: { undated: 1, dueDate: 1, approvedAt: 1, _id: 1 } }, { $skip: (q.page - 1) * q.limit }, { $limit: q.limit }]),
    moneyTotals(f),
    moneyTotals(duesFilter(r, { view: 'overdue' }, today, soon)),
    moneyTotals(duesFilter(r, { view: 'due_soon' }, today, soon)),
    moneyTotals(duesFilter(r, {}, today, soon)),
    departmentNames(),
  ]);
  return {
    items: await moneyRows(rows, today),
    total: totals.count,
    page: q.page,
    limit: q.limit,
    totals,
    cards: { all: { count: all.count, remainingHalalas: all.remainingHalalas }, overdue: { count: overdue.count, remainingHalalas: overdue.remainingHalalas }, dueSoon: { count: dueSoon.count, remainingHalalas: dueSoon.remainingHalalas } },
    /** «لم تُحدد القاعدة»: no «تستحق قريباً» list while the alert days are empty (Q17). */
    dueSoonDays: soon,
    sources: FIN_SOURCE_TYPES.filter((s) => (r.finance || !HR_SOURCES.includes(s)) && s !== 'sales_request' && s !== 'mkt_ticket' && s !== 'prc_request').map((s) => ({ code: s, labelAr: FIN_SOURCE_TYPE_AR[s] })),
    departments: [...depts].map(([, d]) => ({ code: d.code, nameAr: d.nameAr })),
    finance: r.finance,
  };
}

/**
 * «تنبيهات … قبل موعد الاستحقاق وبعد تجاوز موعد الاستحقاق» [FIN §13]. Before the date: once per offset of
 * `finance.dueAlertDaysBefore` — silent while that list is empty (Q17). After the date: once, on the invoice's own due
 * date — it needs no rule.
 */
export async function runDueAlerts(now = new Date()): Promise<{ dueSoon: number; overdue: number }> {
  await syncCases();
  const today = riyadhDate(now);
  const offsets = ((await getSetting('finance.dueAlertDaysBefore')) as number[]).slice().sort((a, b) => a - b);
  const owed: FilterOf<typeof FinCase> = { kind: 'payable', approvedHalalas: { $ne: null }, finState: { $in: OWED }, $expr: { $gt: [LEFT_EXPR, 0] } };
  const finance = await financeUserIds();
  const label = (rows: { number: string }[]) => `${rows.length} — ${rows.slice(0, 5).map((c) => c.number).join('، ')}${rows.length > 5 ? ' …' : ''}`;

  const late = await FinCase.find({ ...owed, dueDate: { $ne: null, $lt: today }, overdueNotifiedAt: null }).select('number').limit(500).lean();
  if (late.length) {
    await notify({ userIds: finance, type: 'finance.payable.overdue', bodyAr: label(late), link: '/finance/payables?view=overdue', data: { count: late.length } });
    await FinCase.updateMany({ _id: { $in: late.map((c) => c._id) } }, { $set: { overdueNotifiedAt: now } });
  }
  let soon: { _id: unknown; number: string; pending: number[] }[] = [];
  if (offsets.length) {
    const max = offsets[offsets.length - 1];
    const near = await FinCase.find({ ...owed, dueDate: { $gte: today, $lte: addDays(today, max) } }).select('number dueDate dueAlertsSent').limit(500).lean();
    soon = near
      .map((c) => {
        const left = Math.round((new Date(`${c.dueDate}T12:00:00+03:00`).getTime() - new Date(`${today}T12:00:00+03:00`).getTime()) / 86_400_000);
        return { _id: c._id, number: c.number, pending: offsets.filter((o) => left <= o && !(c.dueAlertsSent ?? []).includes(o)) };
      })
      .filter((c) => c.pending.length);
    if (soon.length) {
      await notify({ userIds: finance, type: 'finance.payable.due_soon', bodyAr: label(soon), link: '/finance/payables?view=due_soon', data: { count: soon.length } });
      for (const c of soon) await FinCase.updateOne({ _id: c._id }, { $addToSet: { dueAlertsSent: { $each: c.pending } } });
    }
  }
  return { dueSoon: soon.length, overdue: late.length };
}

/** Record access for a payment's proof: the Finance roles and the executive [FIN §13 «الحسابات البنكية»]. */
export async function canAccessPaymentFiles(req: AuthedRequest): Promise<boolean> {
  return (await finReach(req)).reader;
}
