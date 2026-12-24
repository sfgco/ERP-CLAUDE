import { Types } from 'mongoose';
import { MKT_EXPENSE_STATE_AR, MKT_REQUEST_LOG_AR, MKT_TICKET_STATE_AR, type FinActionDescriptor, type FinRequestState, type MktExpenseState, type MktTicketState } from '@eayni/shared';
import { forbidden } from '../../core/http/errors';
import type { AuthedRequest } from '../../core/http/context';
import { availableTransitions, getWorkflow } from '../../core/workflow/engine';
import { Attachment } from '../../core/files/model';
import type { FinSourceDetail, FinSourcePort, FinSourceRow } from '../finance/ports';
import { MktEvent, MktExpense, MktProject, MktTicket, type MktExpenseDoc, type MktTicketDoc } from './model';
import { expenseAction, expenseLedgerChanged, getExpense, getTicket, ticketAction } from './requests.service';
import { MARKETING_EXPENSE_WORKFLOW, MARKETING_PROCUREMENT_WORKFLOW } from './workflows';

/**
 * The Marketing side of the Finance takeover [MKT §8.2, §10.2, FIN §11; DECISIONS §29 Q2, §25 Q3–Q6]. The expense
 * request (`FRQ-…`) and the procurement ticket (`PRQ-…`) stay Marketing's records with their own states, numbers and
 * logs; these ports let the Finance module read each as one row and apply the Finance transitions through the Marketing
 * service, which keeps every Marketing rule. An expense is paid by Finance (`payable`); on a ticket Finance only
 * approves one of Procurement's quotes (`approval_only`).
 */
const EXPENSE_FIN_STATE: Record<MktExpenseState, FinRequestState> = {
  new: 'draft',
  at_finance: 'under_review',
  finance_needs_info: 'needs_completion',
  approved: 'approved',
  rejected: 'rejected',
  paying: 'awaiting_payment',
  paid: 'paid',
  cancelled: 'cancelled',
};
function ticketFinState(t: Pick<MktTicketDoc, 'state'> & { finance?: { decision?: string | null; completionRequest?: string | null } | null }): FinRequestState {
  const s = t.state as MktTicketState;
  if (s === 'at_finance') return 'under_review';
  if (s === 'under_review' || s === 'new') return 'needs_completion';
  if (s === 'cancelled') return 'cancelled';
  if (s === 'rejected') return t.finance?.decision === 'rejected' ? 'rejected' : 'cancelled';
  return 'approved';
}
const EXPENSE_ACTIONS = ['finance_return', 'finance_approve', 'finance_reject'];
const TICKET_ACTIONS = ['finance_return', 'finance_approve', 'finance_reject'];
const STEP: Record<string, 'review' | 'approve' | 'reject'> = { finance_return: 'review', finance_approve: 'approve', finance_reject: 'reject' };

type Expense = MktExpenseDoc & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
type Ticket = MktTicketDoc & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
/**
 * Where the authority matrix names the executive, she decides in the Finance manager's seat (DECISIONS §29 Q3): the
 * file offers her the decisions of the workflow; the Finance module's guard says whether this one is hers.
 */
async function withSeat(req: AuthedRequest, workflow: string, state: string, own: { code: string; labelAr: string; requireReason: boolean }[]) {
  if (!req.auth.roleCodes.includes('executive') || req.auth.roleCodes.includes('finance_manager')) return own;
  const seat = availableTransitions(await getWorkflow(workflow), state, ['finance_manager']).filter((t) => (t.code === 'finance_approve' || t.code === 'finance_reject') && !own.some((a) => a.code === t.code));
  return [...own, ...seat.map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: !!t.requireReason }))];
}
const idList = (ids?: string[]) => (ids ? { _id: { $in: ids.filter((i) => Types.ObjectId.isValid(i)) } } : {});
const fileNames = async (ids: string[]) => new Map((await Attachment.find({ _id: { $in: ids } }).select('originalName').lean()).map((a) => [String(a._id), a.originalName]));
const logOf = (rows: { at: string | Date; byName: string; type: string; to: string | null; note: string }[]) => rows.map((e) => ({ at: new Date(e.at), byName: e.byName, labelAr: e.to ?? MKT_REQUEST_LOG_AR[e.type] ?? 'غير معروف', note: e.note }));

function expenseRow(e: Expense, projects?: Map<string, string>): FinSourceRow {
  return {
    sourceType: 'mkt_expense',
    sourceId: String(e._id),
    number: e.number,
    departmentCode: 'marketing',
    departmentId: String(e.departmentId),
    title: e.purpose.slice(0, 120),
    state: e.state,
    stateAr: MKT_EXPENSE_STATE_AR[e.state as MktExpenseState],
    finState: EXPENSE_FIN_STATE[e.state as MktExpenseState],
    kind: 'payable',
    receivedAt: e.submittedAt ?? e.createdAt,
    amountHalalas: e.amountHalalas,
    payee: { kind: 'supplier', name: '' },
    creatorUserIds: [e.requesterUserId, e.submittedByUserId].filter(Boolean).map(String),
    figuresFrom: 'entered',
    // «المشروع» of the expense — for Finance's «تقرير المشاريع» (F4): the link and the project's name.
    projectLabel: projects?.get(String(e.projectId)) ?? '',
    projectRef: e.projectId ? { type: 'marketing_project', id: String(e.projectId) } : null,
    // What this page recorded as paid before the ledger existed (F3) — adopted once.
    sourcePayment: e.finance?.paidAmountHalalas ? { amountHalalas: e.finance.paidAmountHalalas, paidAt: e.finance.paidAt ?? null, byUserId: e.finance.paidByUserId ? String(e.finance.paidByUserId) : null, reference: '', proofAttachmentId: e.finance.paymentProofAttachmentId ? String(e.finance.paymentProofAttachmentId) : null } : null,
    decision: e.finance?.decision ? { decision: e.finance.decision, byUserId: e.finance.decidedByUserId ? String(e.finance.decidedByUserId) : null, at: e.finance.decidedAt ?? null, approvedHalalas: e.finance.decision === 'approved' ? (e.finance.approvedAmountHalalas ?? e.amountHalalas) : null } : null,
    updatedAt: e.updatedAt,
  };
}

export const mktExpenseFinancePort: FinSourcePort = {
  sourceType: 'mkt_expense',
  // Marketing reads the proof on its own expense, as before [MKT §8.2.4].
  proofOwnerType: 'marketing_expense',
  paid: (req, id, info) => expenseLedgerChanged(req, id, info),
  async rows({ since, ids, limit = 500 }) {
    const docs = await MktExpense.find({ deletedAt: null, holdersInvolved: 'finance', ...idList(ids), ...(since ? { updatedAt: { $gte: since } } : {}) })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean();
    const projects = new Map((await MktProject.find({ _id: { $in: docs.map((d) => d.projectId) } }).select('nameAr').lean()).map((p) => [String(p._id), p.nameAr]));
    return (docs as unknown as Expense[]).map((e) => expenseRow(e, projects));
  },
  async detail(req, id): Promise<FinSourceDetail> {
    const view = await getExpense(req, id);
    const e = (await MktExpense.findById(id).lean()) as unknown as Expense;
    const names = await fileNames(view.attachmentIds);
    const actions: FinActionDescriptor[] = (await withSeat(req, MARKETING_EXPENSE_WORKFLOW, view.state, view.actions))
      .filter((a) => EXPENSE_ACTIONS.includes(a.code))
      .map((a) => ({
        code: a.code,
        labelAr: a.labelAr,
        requireReason: a.requireReason,
        kind: a.code === 'finance_return' ? ('review' as const) : ('decision' as const),
        step: STEP[a.code],
        fields:
          a.code === 'finance_approve'
            ? [
                { key: 'approvedAmountHalalas', kind: 'money' as const, labelAr: 'المبلغ المعتمد', required: false },
                { key: 'notes', kind: 'textarea' as const, labelAr: 'ملاحظات المالية', required: false },
              ]
            : [],
      }));
    const facts = [
      { labelAr: 'المشروع', value: view.projectName },
      ...(view.campaignName ? [{ labelAr: 'الحملة', value: view.campaignName }] : []),
      { labelAr: 'نوع الطلب', value: view.requestType },
      { labelAr: 'الغرض من المصروف', value: e.purpose },
      { labelAr: 'مقدم الطلب', value: e.requesterName },
      ...(view.finance.completionRequest ? [{ labelAr: 'طلب الاستكمال', value: view.finance.completionRequest }] : []),
      ...(view.finance.rejectionReason ? [{ labelAr: 'سبب الرفض', value: view.finance.rejectionReason }] : []),
    ];
    return {
      row: expenseRow(e, new Map([[String(e.projectId), view.projectName]])),
      facts,
      attachments: view.attachmentIds.map((a) => ({ attachmentId: a, labelAr: names.get(a) ?? 'مرفق' })),
      log: logOf(view.log),
      actions,
      sourceLink: `/marketing/expenses/${id}`,
      extra: { finance: view.finance },
    };
  },
  async act(req, id, input) {
    // Only the Finance decisions go through this port; Marketing's own steps stay on the Marketing page.
    if (!EXPENSE_ACTIONS.includes(input.action)) throw forbidden('هذا الإجراء من صلاحيات القسم المحيل');
    const approved = input.values.approvedAmountHalalas;
    await expenseAction(req, id, {
      action: input.action,
      reason: input.reason,
      notes: typeof input.values.notes === 'string' ? input.values.notes : input.note,
      ...(input.action === 'finance_approve' && typeof approved === 'number' ? { approvedAmountHalalas: approved } : {}),
    } as never);
  },
};

async function ticketRows(docs: Ticket[]): Promise<FinSourceRow[]> {
  if (!docs.length) return [];
  const sent = await MktEvent.aggregate<{ _id: Types.ObjectId; at: Date }>([{ $match: { recordType: 'ticket', recordId: { $in: docs.map((d) => d._id) }, type: 'send_to_finance' } }, { $group: { _id: '$recordId', at: { $min: '$at' } } }]);
  const received = new Map(sent.map((x) => [String(x._id), x.at]));
  return docs.map((t) => {
    const quote = t.quotes.find((q) => String(q._id) === String(t.finance?.approvedQuoteId ?? t.procurement?.recommendedQuoteId ?? ''));
    return {
      sourceType: 'mkt_ticket',
      sourceId: String(t._id),
      number: t.number,
      departmentCode: 'marketing',
      departmentId: String(t.departmentId),
      title: t.description.slice(0, 120),
      state: t.state,
      stateAr: MKT_TICKET_STATE_AR[t.state as MktTicketState],
      finState: ticketFinState(t),
      kind: 'approval_only',
      receivedAt: received.get(String(t._id)) ?? t.submittedAt ?? t.createdAt,
      amountHalalas: t.finance?.approvedAmountHalalas ?? quote?.amountHalalas ?? null,
      payee: { kind: 'supplier', name: quote?.supplierName ?? '' },
      // The ticket's requester and sender, and whoever of Procurement put the quotes: none of them decides it.
      creatorUserIds: [t.requesterUserId, t.submittedByUserId, ...t.quotes.map((q) => q.addedByUserId)].filter(Boolean).map(String),
      figuresFrom: 'source',
      decision: t.finance?.decision ? { decision: t.finance.decision, byUserId: t.finance.decidedByUserId ? String(t.finance.decidedByUserId) : null, at: t.finance.decidedAt ?? null, approvedHalalas: t.finance.decision === 'approved' ? (t.finance.approvedAmountHalalas ?? null) : null } : null,
      // FLW-3 [MKT §10.2; DECISIONS §50]: «تم التسليم» is the ticket's last state — the event `ticketAction` publishes with it.
      sourceClosed: t.state === 'delivered' ? { event: 'marketing.procurement.delivered', transition: 'deliver', at: t.stateEnteredAt ?? t.updatedAt } : null,
      updatedAt: t.updatedAt,
    };
  });
}

export const mktTicketFinancePort: FinSourcePort = {
  sourceType: 'mkt_ticket',
  async rows({ since, ids, limit = 500 }) {
    const docs = await MktTicket.find({ deletedAt: null, holdersInvolved: 'finance', ...idList(ids), ...(since ? { updatedAt: { $gte: since } } : {}) })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean();
    return ticketRows(docs as unknown as Ticket[]);
  },
  async detail(req, id): Promise<FinSourceDetail> {
    const view = await getTicket(req, id);
    const t = (await MktTicket.findById(id).lean()) as unknown as Ticket;
    const [row] = await ticketRows([t]);
    const fileIds = [...view.attachmentIds, ...view.quotes.map((q) => q.attachmentId)];
    const names = await fileNames(fileIds);
    const quoteOptions = view.quotes.map((q) => ({ value: q._id, labelAr: `${q.supplierName} — ${(q.amountHalalas / 100).toFixed(2)}${q.recommended ? ' (توصية المشتريات)' : ''}` }));
    const actions: FinActionDescriptor[] = (await withSeat(req, MARKETING_PROCUREMENT_WORKFLOW, view.state, view.actions))
      .filter((a) => TICKET_ACTIONS.includes(a.code))
      .map((a) => ({
        code: a.code,
        labelAr: a.labelAr,
        requireReason: a.requireReason,
        kind: a.code === 'finance_return' ? ('review' as const) : ('decision' as const),
        step: STEP[a.code],
        fields:
          a.code === 'finance_approve'
            ? [
                { key: 'quoteId', kind: 'select' as const, labelAr: 'عرض السعر المعتمد', required: view.quotes.length > 1, options: quoteOptions },
                { key: 'notes', kind: 'textarea' as const, labelAr: 'ملاحظات المالية', required: false },
              ]
            : [],
      }));
    const facts = [
      { labelAr: 'المشروع أو المناسبة', value: view.subjectLabel },
      { labelAr: 'نوع الطلب', value: view.requestType },
      { labelAr: 'الوصف', value: view.description },
      { labelAr: 'الكمية', value: `${view.quantity}${view.unit ? ` ${view.unit}` : ''}` },
      { labelAr: 'تاريخ الحاجة', value: view.neededBy },
      { labelAr: 'مقدم الطلب', value: view.requesterName },
      ...view.quotes.map((q) => ({ labelAr: q.recommended ? 'عرض سعر (توصية المشتريات)' : 'عرض سعر', value: `${q.supplierName} — ${(q.amountHalalas / 100).toFixed(2)} ريال${q.deliveryDays ? ` — التوريد خلال ${q.deliveryDays} يوم` : ''}` })),
      ...(view.procurement.notes ? [{ labelAr: 'ملاحظات المشتريات', value: view.procurement.notes }] : []),
      ...(view.finance.completionRequest ? [{ labelAr: 'سبب الإعادة إلى المشتريات', value: view.finance.completionRequest }] : []),
      ...(view.finance.rejectionReason ? [{ labelAr: 'سبب الرفض', value: view.finance.rejectionReason }] : []),
    ];
    return {
      row,
      facts,
      attachments: fileIds.map((a) => ({ attachmentId: a, labelAr: names.get(a) ?? 'مرفق' })),
      log: logOf(view.log),
      actions,
      sourceLink: `/marketing/procurement/${id}`,
      extra: { finance: view.finance, quotes: view.quotes },
    };
  },
  async act(req, id, input) {
    if (!TICKET_ACTIONS.includes(input.action)) throw forbidden('هذا الإجراء من صلاحيات القسم المحيل');
    await ticketAction(req, id, {
      action: input.action,
      reason: input.reason,
      notes: typeof input.values.notes === 'string' ? input.values.notes : input.note,
      ...(typeof input.values.quoteId === 'string' && input.values.quoteId ? { quoteId: input.values.quoteId } : {}),
    } as never);
  },
};
