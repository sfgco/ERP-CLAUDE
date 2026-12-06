import { FIN_REQUEST_STATE_AR, type FinCompletionAnswerInput, type FinRequestState, type FinRequestType } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { applyTransition, getWorkflow } from '../../core/workflow/engine';
import { withTransaction } from '../../db';
import { departmentNames, departmentSideUserIds, executiveUserIds, finReach, financeUserIds, logRequestEvent } from './access';
import { assertFinanceStep, requiredApproval, type FinStep } from './authority';
import { FinCase, FinCompletion } from './cases.model';
import { logCaseEvent, syncOne } from './cases.service';
import { CUSTODY_TYPE, assertCustodyCeiling, settleFromCustodyInSession } from './custody.service';
import { moveRequestInSession } from './payments.service';
import { FinRequest } from './requests.model';
import { RECORD, applyAttachments, getRequest, load, relationsFor, sendProblems, side, supplierKeyOf, type Doc } from './requests.service';
import { refreshStatementState } from './statements.service';
import { FIN_REQUEST_WORKFLOW } from './workflows';

/**
 * The Finance steps on a department request [FIN §5, §12, §15 steps 3–5; DECISIONS §29 Q3, Q4]: review, «طلب استكمال»
 * and its answer, sending to the approver, the decision. The request keeps its number, attachments and log (golden
 * rule 6); the request and Finance's file change in one transaction with the stage log, the audit row and the event.
 */
export const FINANCE_STEPS = ['start_review', 'request_completion', 'submit_for_approval', 'return_to_review', 'approve', 'reject', 'close'] as const;
export type FinanceStepCode = (typeof FINANCE_STEPS)[number];
export const STEP_OF: Record<FinanceStepCode, FinStep> = { start_review: 'review', request_completion: 'review', submit_for_approval: 'review', return_to_review: 'review', approve: 'approve', reject: 'reject', close: 'review' };
const EVENT: Partial<Record<FinanceStepCode, string>> = { request_completion: 'finance.request.needs_completion', approve: 'finance.request.approved', reject: 'finance.request.rejected', close: 'finance.request.closed' };

export async function financeStep(req: AuthedRequest, id: string, input: { action: string; reason?: string; note?: string }): Promise<void> {
  if (!(FINANCE_STEPS as readonly string[]).includes(input.action)) throw badRequest('إجراء غير معروف');
  const action = input.action as FinanceStepCode;
  const { r, d } = await load(req, id);
  const me = req.auth.user;
  const dept = (await departmentNames([d.departmentId])).get(String(d.departmentId));
  const ownFinance = dept?.code === 'finance';
  const c = await syncOne('fin_request', id);
  if (!c) throw notFound();
  const { grant } = await assertFinanceStep(me, { sourceType: 'fin_request', sourceId: id, step: STEP_OF[action], creatorUserIds: [d.requesterUserId, d.sentByUserId], ownFinance });
  const reason = input.reason?.trim();
  const total = c.figures?.totalHalalas;
  const now = new Date();
  const caseSet: Record<string, unknown> = {};
  let step: Record<string, unknown> | null = null;
  const unset: Record<string, ''> = {};

  if (action === 'start_review') Object.assign(caseSet, { reviewerUserId: me._id, reviewerName: me.displayNameAr });
  if (action === 'submit_for_approval') {
    // «تحويل للاعتماد» only when Finance's figures, the classification and the supplier are complete (plan §4.1).
    const problems: { path: string; message: string }[] = [];
    if (!c.lines?.length || typeof total !== 'number') problems.push({ path: 'lines', message: 'أدخل أرقام المالية والتصنيف أولاً' });
    if (d.payee?.kind !== 'employee' && d.supplier?.proposed?.name && !d.supplier?.partyId) problems.push({ path: 'supplierPartyId', message: 'المورد غير مسجل: أضفه إلى سجل الجهات واربط الطلب به' });
    if (problems.length) throw badRequest('الطلب غير جاهز للاعتماد', problems);
    const authority = await requiredApproval('fin_request', total, ownFinance);
    Object.assign(caseSet, { 'approval.requiredRole': authority.role ?? '', 'approval.unset': authority.unset });
  }
  if (action === 'approve') {
    if (typeof total !== 'number') throw badRequest('لا تُعتمد فاتورة بلا أرقام المالية');
    // «عهدة» (Q13): what one employee may hold has a ceiling — checked only while the owner has set it.
    if (d.typeCode === CUSTODY_TYPE) await assertCustodyCeiling(d.payee?.employeeId, total);
    Object.assign(caseSet, { approvedHalalas: total, approvedByUserId: me._id, approvedAt: now });
  }
  // «مغلق» [FIN §5]: a paid request is closed and archived; from then on nothing on it changes.
  if (action === 'close') Object.assign(caseSet, { closedAt: now });
  if (action === 'approve' || action === 'reject' || action === 'return_to_review')
    step = { role: c.approval?.requiredRole || (r.financeManager ? 'finance_manager' : 'executive'), byUserId: me._id, byName: me.displayNameAr, at: now, decision: action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'returned', note: reason ?? input.note?.trim() ?? '' };
  // A rejected invoice frees its number: the department may raise it again, corrected [FIN §4].
  if (action === 'reject') unset.dupKey = '';

  const def = await getWorkflow(FIN_REQUEST_WORKFLOW);
  let to = d.state as FinRequestState;
  await withTransaction(async (session) => {
    const res = await applyTransition({
      def,
      record: { _id: d._id, number: d.number, state: d.state, stateEnteredAt: d.stateEnteredAt, dueAt: d.dueAt, closedAt: d.closedAt },
      recordType: RECORD,
      transition: action,
      actor: actorFrom(req),
      actorRelations: [...relationsFor(req, r, d), ...grant],
      reason,
      departmentId: String(d.departmentId),
      now,
      session,
      persist: async (fields, s) => (await FinRequest.updateOne({ _id: d._id, state: d.state, deletedAt: null }, { $set: fields, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { session: s })).modifiedCount === 1,
    });
    to = res.to as FinRequestState;
    // The file's mirror moves with the request, in the same transaction.
    await FinCase.updateOne({ _id: c._id }, { $set: { ...caseSet, state: to, stateAr: FIN_REQUEST_STATE_AR[to], finState: to }, ...(step ? { $push: { 'approval.steps': step } } : {}) }, { session });
    // F3 [FIN §5, §6 ب]: an approved invoice waits for its payment — «بانتظار السداد» — unless the employee already
    // paid it from a custody: then the custody's balance goes down and there is nothing left to pay (Q13).
    if (action === 'approve' && typeof total === 'number') {
      if (d.custodyId) {
        const cu = await settleFromCustodyInSession(req, d.custodyId, { requestId: id, number: d.number, departmentId: d.departmentId }, total, session);
        await FinCase.updateOne({ _id: c._id }, { $set: { custody: { custodyId: cu.custodyId, number: cu.number, settledHalalas: total } } }, { session });
        to = (await moveRequestInSession(req, id, 'mark_paid', session, `تُسدَّد من العهدة ${cu.number}`)) ?? to;
      } else to = (await moveRequestInSession(req, id, 'await_payment', session)) ?? to;
    }
    if (action === 'request_completion') await FinCompletion.create([{ requestId: d._id, kind: 'request', text: reason ?? '', byUserId: me._id, byName: me.displayNameAr, at: now }], { session });
    await logRequestEvent(req, { requestId: d._id, type: action, note: reason }, session);
    await logCaseEvent(req, c._id, `step:${action}`, { note: reason ?? '' }, session);
    await recordAudit(
      actorFrom(req),
      { action: action === 'approve' ? 'approve' : action === 'reject' ? 'reject' : 'transition', resource: 'finance.requests', resourceId: id, before: { state: d.state }, after: { state: to, ...(action === 'approve' ? { approvedHalalas: total } : {}), ...(reason ? { reason } : {}) } },
      session,
    );
    await publish({ type: EVENT[action] ?? 'finance.request.updated', aggregateType: RECORD, aggregateId: id, actorUserId: r.userId, payload: { number: d.number, departmentId: String(d.departmentId), state: to, transition: action, ...(action === 'approve' ? { approvedHalalas: total } : {}) } }, session);
  });
  const after = await syncOne('fin_request', id);
  await refreshStatementState(d.statementId);

  // «إرسال التنبيهات» [FIN §13, §15 steps 4–5]
  // P4: a supplier invoice Procurement raised is answered by Procurement — its people, on its invoices page.
  const purchase = !!d.purchaseRef?.raised;
  const link = purchase ? '/procurement/invoices' : `/financial-requests/${id}`;
  const body = `${d.number} — ${dept?.nameAr ?? ''}${reason ? `: ${reason}` : ''}`;
  const others = (ids: string[]) => [...new Set(ids)].filter((u) => u !== r.userId);
  const departmentSide = async () => others([...(purchase ? [] : await departmentSideUserIds(d.departmentId)), String(d.requesterUserId), String(d.sentByUserId ?? '')].filter(Boolean));
  if (action === 'request_completion') await notify({ userIds: await departmentSide(), type: 'finance.request.needs_completion', bodyAr: body, link, data: { requestId: id, number: d.number } });
  if (action === 'submit_for_approval') {
    const role = after?.approval?.requiredRole;
    const approvers = role === 'executive' ? await executiveUserIds() : await financeUserIds(true);
    // Whoever cannot decide it is not asked to: its creators and the one who entered the figures.
    const barred = new Set([String(d.requesterUserId), String(d.sentByUserId ?? ''), String(c.figures?.enteredByUserId ?? '')]);
    await notify({ userIds: others(approvers).filter((u) => !barred.has(u)), type: 'finance.request.awaiting_approval', bodyAr: body, link: `/finance/review/fin_request/${id}`, data: { requestId: id, number: d.number } });
  }
  if (action === 'approve' || action === 'reject') await notify({ userIds: await departmentSide(), type: 'finance.request.decided', titleAr: action === 'approve' ? 'اعتمدت المالية الطلب المالي' : 'رفضت المالية الطلب المالي', bodyAr: body, link, data: { requestId: id, number: d.number } });
  if (action === 'return_to_review' && c.reviewerUserId) await notify({ userIds: others([String(c.reviewerUserId)]), type: 'finance.request.decided', titleAr: 'أُعيد الطلب المالي إلى المراجعة', bodyAr: body, link: `/finance/review/fin_request/${id}`, data: { requestId: id, number: d.number } });
}

/**
 * «يرسل طلب استكمال للقسم … يستكمل القسم» [FIN §15 step 4; Q5]: the manager or a delegate answers — after editing the
 * request's own data if that was what Finance asked for — and the request returns to «تحت المراجعة».
 */
export async function answerCompletion(req: AuthedRequest, id: string, input: FinCompletionAnswerInput, opts?: { purchase: Doc }) {
  // P4: Procurement answers for the invoices it raised (`purchase.service.ts`, after its own role check).
  const { r, d } = opts?.purchase ? { r: await finReach(req), d: opts.purchase } : await load(req, id);
  if (!opts?.purchase && !side(r, d)) throw forbidden('يرد على طلب الاستكمال القسمُ الذي رفع الطلب');
  if (d.state !== 'needs_completion') throw badRequest('لا يوجد طلب استكمال مفتوح على هذا الطلب');
  const have = new Set((d.attachments ?? []).map((a) => String(a.attachmentId)));
  const next = [...(d.attachments ?? []).map((a) => ({ attachmentId: String(a.attachmentId), kind: a.kind })), ...input.attachments.filter((a) => !have.has(a.attachmentId))];
  // The department may have corrected its data: what sending needs is checked again, and so is the invoice number.
  const types = (await getSetting('finance.requestTypes')) as FinRequestType[];
  const problems = sendProblems({ ...d, attachments: next } as never, types.find((t) => t.code === d.typeCode));
  if (problems.length) throw badRequest(`بيانات الطلب ${d.number} غير مكتملة`, problems);
  const key = supplierKeyOf(d);
  const dupKey = key && d.invoiceNumberNorm ? `${key}|${d.invoiceNumberNorm}` : null;
  if (dupKey) {
    const same = await FinRequest.findOne({ dupKey, _id: { $ne: d._id } }).select('number').lean();
    if (same) throw conflict(`رقم الفاتورة ${d.supplierInvoiceNumber} مسجل لهذا المورد في الطلب ${same.number}`, { kind: 'duplicate_invoice', number: same.number });
  }
  const def = await getWorkflow(FIN_REQUEST_WORKFLOW);
  const me = req.auth.user;
  const now = new Date();
  try {
    await withTransaction(async (session) => {
      const attachments = await applyAttachments(req, d, next as never, session);
      await applyTransition({
        def,
        record: { _id: d._id, number: d.number, state: d.state, stateEnteredAt: d.stateEnteredAt, dueAt: d.dueAt, closedAt: d.closedAt },
        recordType: RECORD,
        transition: 'answer_completion',
        actor: actorFrom(req),
        actorRelations: opts?.purchase ? ['fin_sender'] : relationsFor(req, r, d),
        reason: input.text,
        departmentId: String(d.departmentId),
        now,
        session,
        persist: async (fields, ses) =>
          (await FinRequest.updateOne({ _id: d._id, state: 'needs_completion', deletedAt: null }, { $set: { ...fields, attachments, supplierKey: key, ...(dupKey ? { dupKey } : {}) }, $addToSet: { answeredByUserIds: me._id }, ...(dupKey ? {} : { $unset: { dupKey: '' } }) }, { session: ses })).modifiedCount === 1,
      });
      await FinCompletion.create([{ requestId: d._id, kind: 'answer', text: input.text, attachmentIds: input.attachments.map((a) => a.attachmentId), byUserId: me._id, byName: me.displayNameAr, at: now }], { session });
      await logRequestEvent(req, { requestId: d._id, type: 'answer_completion', note: input.text }, session);
      await recordAudit(actorFrom(req), { action: 'transition', resource: 'finance.requests', resourceId: id, before: { state: d.state }, after: { state: 'under_review', answer: input.text, files: input.attachments.length } }, session);
      await publish({ type: 'finance.request.completed', aggregateType: RECORD, aggregateId: id, actorUserId: r.userId, payload: { number: d.number, departmentId: String(d.departmentId) } }, session);
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw conflict(`رقم الفاتورة ${d.supplierInvoiceNumber} مسجل لهذا المورد في طلب آخر`, { kind: 'duplicate_invoice' });
    throw err;
  }
  const c = await syncOne('fin_request', id);
  const dept = (await departmentNames([d.departmentId])).get(String(d.departmentId))?.nameAr ?? '';
  // The reviewer who asked is told; when nobody holds the file, every Finance user is.
  const to = c?.reviewerUserId ? [String(c.reviewerUserId)] : await financeUserIds();
  await notify({ userIds: to.filter((u) => u !== r.userId), type: 'finance.request.completed', bodyAr: `${d.number} — ${dept}: ${input.text}`, link: `/finance/review/fin_request/${id}`, data: { requestId: id, number: d.number } });
  return opts?.purchase ? null : getRequest(req, id);
}
