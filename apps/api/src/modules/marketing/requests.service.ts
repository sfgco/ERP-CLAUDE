import { Types, type ClientSession } from 'mongoose';
import {
  MKT_EXPENSE_FINANCE_AR,
  MKT_EXPENSE_HOLDER,
  MKT_EXPENSE_STATE_AR,
  MKT_REQUEST_HOLDER_AR,
  MKT_TICKET_HOLDER,
  MKT_TICKET_STATE_AR,
  type CreateMktExpenseInput,
  type CreateMktTicketInput,
  type MktExpenseActionInput,
  type MktExpenseState,
  type MktRequestHolder,
  type MktTicketActionInput,
  type MktTicketQuoteInput,
  type MktTicketState,
  type SettingKey,
  type UpdateMktExpenseInput,
  type UpdateMktTicketInput,
  type WorkflowDefinition,
} from '@eayni/shared';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { applyTransition, availableTransitions, getWorkflow, initWorkflow } from '../../core/workflow/engine';
import { canAccessEvent } from '../../core/calendar/service';
import { CalendarEvent } from '../../core/calendar/model';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { withTransaction, type Id, type FieldsOf } from '../../db';
import { assertFinanceStep } from '../finance/authority';
import { recordSourcePayment } from '../finance/payments.service';
import type { FinPaidInfo } from '../finance/ports';
import { canOnProject, isWide, marketingDepartmentId, marketingManagerUserIds, perm, reachableProjectIds, wide } from './access';
import { MktCampaign, MktEvent, MktExpense, MktProject, MktTicket, type MktExpenseDoc, type MktTicketDoc } from './model';
import { logEvent } from './service';
import { MARKETING_EXPENSE_WORKFLOW, MARKETING_PROCUREMENT_WORKFLOW } from './workflows';
import { quotePeopleOf, recordSourceQuote } from '../procurement/share';

/**
 * Marketing M2 — expense requests [MKT §8] and procurement tickets [MKT §10]. Both are Marketing records that Finance
 * and Procurement act on in thin stages: same record, same number, same attachments and log from the first step to the
 * last (golden rule 6; DECISIONS §25 Q4). Who may do what is decided here, in the API (golden rule 1):
 *  - Marketing staff create a request «جديد»; the Marketing manager sends it (Q6).
 *  - Finance staff review and may ask for completion; the Finance manager decides, never on a request he raised or
 *    sent (FIN §12). Only Finance writes approved and paid amounts (golden rule 5).
 *  - Procurement adds quotes and moves the ticket; Marketing reads them and confirms receipt [MKT §10.2 صلاحيات].
 */
const OID = /^[0-9a-f]{24}$/i;
type Kind = 'expense' | 'ticket';
const RESOURCE: Record<Kind, string> = { expense: 'marketing.expenses', ticket: 'marketing.procurement' };

// ------------------------------------------------------------------------------------------------
// Who is who
// ------------------------------------------------------------------------------------------------
async function departmentCode(req: AuthedRequest): Promise<string | undefined> {
  if (!req.auth.user.departmentId) return undefined;
  return (await Department.findById(req.auth.user.departmentId).select('code').lean())?.code;
}
/** Relations of the receiving departments: members of Finance / Procurement, and the Finance manager role. */
export async function stageRelations(req: AuthedRequest): Promise<string[]> {
  const rel: string[] = [];
  const code = await departmentCode(req);
  const codes = req.auth.roleCodes;
  // P1 [PRC §9; DECISIONS §31, plan §5.1]: the Procurement seat is the role (implied for the department's members).
  if (codes.includes('procurement_staff') || codes.includes('procurement_manager')) rel.push('procurement_staff');
  if (code === 'finance' || codes.includes('finance_staff') || codes.includes('finance_manager')) rel.push('finance_staff');
  if (codes.includes('finance_manager')) rel.push('finance_manager');
  return rel;
}
/** Queues «الوارد من التسويق» the caller may open. */
export async function incomingHolders(req: AuthedRequest): Promise<MktRequestHolder[]> {
  const rel = await stageRelations(req);
  return [...(rel.includes('finance_staff') ? (['finance'] as const) : []), ...(rel.includes('procurement_staff') ? (['procurement'] as const) : [])];
}
async function relationsFor(req: AuthedRequest, kind: Kind, r: { requesterUserId: unknown }): Promise<string[]> {
  const rel = new Set(await stageRelations(req));
  if (String(r.requesterUserId) === String(req.auth.user._id) && (await perm(req, RESOURCE[kind], 'view'))) rel.add('requester');
  if (await wide(req, RESOURCE[kind], 'approve')) rel.add('marketing_manager');
  return [...rel];
}
async function departmentMemberIds(code: 'finance' | 'procurement'): Promise<string[]> {
  const dept = await Department.findOne({ code, deletedAt: null }).select('_id managerUserId').lean();
  const members = dept ? await User.find({ departmentId: dept._id, status: 'active', deletedAt: null }).select('_id').lean() : [];
  const byRole = await User.find({ status: 'active', deletedAt: null, 'roles.role': { $in: code === 'finance' ? ['finance_staff', 'finance_manager'] : ['procurement_staff', 'procurement_manager'] } })
    .select('_id')
    .lean();
  return [
    ...new Set([
      ...members.map((u) => String(u._id)),
      ...byRole.map((u) => String(u._id)),
      ...(dept ? await departmentManagerUserIds(String(dept._id)) : []),
      ...(dept?.managerUserId ? [String(dept.managerUserId)] : []),
    ]),
  ];
}
const marketingSide = async (r: { requesterUserId: unknown; submittedByUserId?: unknown }) => [
  ...new Set([String(r.requesterUserId), ...(r.submittedByUserId ? [String(r.submittedByUserId)] : []), ...(await marketingManagerUserIds())]),
];

/** What the caller may see: Marketing's own reach (Q13: the project file), plus the queue of a receiving department. */
async function visibility(req: AuthedRequest, kind: Kind, view: 'marketing' | 'incoming' | 'any', includeHistory = true): Promise<Record<string, unknown> | null> {
  const or: Record<string, unknown>[] = [];
  if (view !== 'incoming') {
    const eff = await perm(req, RESOURCE[kind], 'view');
    if (eff) {
      if (isWide(eff, await marketingDepartmentId())) return view === 'any' || view === 'marketing' ? {} : null;
      const reach = (await reachableProjectIds(req, 'marketing.projects.file')) ?? [];
      or.push({ requesterUserId: req.auth.user._id }, { projectId: { $in: reach } });
    }
  }
  if (view !== 'marketing') {
    const holders = (await incomingHolders(req)).filter((h) => kind === 'ticket' || h === 'finance');
    if (holders.length) or.push(includeHistory ? { holdersInvolved: { $in: holders } } : { holder: { $in: holders } });
  }
  return or.length ? { $or: or } : null;
}

/** What the caller may read of one kind, as one filter (null: none) — for «الطلبات الواقفة» (DECISIONS §45). */
export const staleVisibility = (req: AuthedRequest, kind: Kind) => visibility(req, kind, 'any');

async function assertListValue(key: SettingKey, value: string | undefined, path: string) {
  if (value === undefined) return;
  if (!((await getSetting(key)) as string[]).includes(value)) throw badRequest('القيمة ليست من القائمة', [{ path, message: 'اختر من القائمة' }]);
}

interface ActionView {
  code: string;
  labelAr: string;
  requireReason: boolean;
}
/** Buttons the caller may press now: the workflow's transitions for his relations, minus what segregation of duties forbids. */
function actionsFor(def: WorkflowDefinition, state: string, rel: string[], r: { requesterUserId: unknown; submittedByUserId?: unknown }, me: string): ActionView[] {
  const ownRequest = String(r.requesterUserId) === me || String(r.submittedByUserId ?? '') === me;
  return availableTransitions(def, state, rel)
    .filter((t) => !(ownRequest && (t.code === 'finance_approve' || t.code === 'finance_reject')))
    .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason }));
}
const eventsOf = async (kind: Kind, id: Id) =>
  (await MktEvent.find({ recordType: kind, recordId: id }).sort({ at: 1 }).lean()).map((e) => ({ _id: String(e._id), type: e.type, from: e.from ?? null, to: e.to ?? null, note: e.note ?? '', fields: e.fields ?? [], byName: e.byName ?? '', at: e.at }));

async function transition<S extends string>(
  req: AuthedRequest,
  kind: Kind,
  workflow: string,
  r: { _id: Types.ObjectId; number: string; state: S; stateEnteredAt: Date; dueAt?: Date | null; closedAt?: Date | null; requesterUserId: Id; submittedByUserId?: Id | null; projectId?: Id | null },
  code: string,
  opts: { reason?: string; payload?: Record<string, unknown>; set?: Record<string, unknown>; financeAmountHalalas?: number | null; creatorUserIds?: unknown[]; holderOf: Record<S, MktRequestHolder>; persist: (update: Record<string, unknown>, fromState: S, session?: ClientSession) => Promise<boolean>; event: string; labels: Record<S, string>; attachments?: string[] },
): Promise<{ to: S; holder: MktRequestHolder }> {
  const def = await getWorkflow(workflow);
  const me = String(req.auth.user._id);
  const rel = await relationsFor(req, kind, r);
  // FIN §12: the Finance decision is never taken by the one who raised or sent the request.
  if ((code === 'finance_approve' || code === 'finance_reject') && (String(r.requesterUserId) === me || String(r.submittedByUserId ?? '') === me))
    throw forbidden('لا يعتمد الطلب مالياً من رفعه أو أرسله');
  // F2 [FIN §12; DECISIONS §29 Q3, Q4]: the authority matrix and the segregation rules of the Finance module, whichever
  // page asked. Where the matrix names the executive, she decides in the Finance manager's seat.
  const finStep = code === 'finance_approve' ? 'approve' : code === 'finance_reject' ? 'reject' : code === 'finance_return' ? 'review' : null;
  // Whoever sits in a Finance seat here — by role or, in this stage, by membership of the department — passes the guard.
  if (finStep && (rel.some((x) => x === 'finance_staff' || x === 'finance_manager') || req.auth.roleCodes.includes('executive')))
    rel.push(...(await assertFinanceStep(req.auth.user, { sourceType: kind === 'expense' ? 'mkt_expense' : 'mkt_ticket', sourceId: String(r._id), step: finStep, amountHalalas: opts.financeAmountHalalas, creatorUserIds: [r.requesterUserId, r.submittedByUserId, ...(opts.creatorUserIds ?? [])] })).grant);
  let holder: MktRequestHolder = 'marketing';
  const now = new Date();
  const result = await withTransaction(async (session) => {
    if (opts.attachments?.length) await claimAttachments(opts.attachments, `marketing_${kind}`, String(r._id), req.auth.user._id, session);
    const res = await applyTransition({
      def,
      record: { _id: r._id, number: r.number, state: r.state, stateEnteredAt: r.stateEnteredAt, dueAt: r.dueAt ?? null, closedAt: r.closedAt ?? null },
      recordType: `marketing_${kind}`,
      transition: code,
      actor: actorFrom(req),
      actorRelations: rel,
      payload: opts.payload,
      reason: opts.reason,
      departmentId: await marketingDepartmentId(),
      now,
      session,
      persist: async (fields, s) => {
        holder = opts.holderOf[fields.state as S];
        return opts.persist({ $set: { ...fields, holder, ...(opts.set ?? {}) }, $addToSet: { holdersInvolved: holder } }, r.state, s);
      },
    });
    await logEvent(req, { recordType: kind, recordId: r._id, projectId: r.projectId, type: code, from: opts.labels[r.state as S], to: opts.labels[res.to as S], note: opts.reason?.trim() }, session);
    await recordAudit(actorFrom(req), { action: code.includes('approve') ? 'approve' : code.includes('reject') ? 'reject' : 'transition', resource: RESOURCE[kind], resourceId: String(r._id), before: { state: r.state }, after: { state: res.to, reason: opts.reason } }, session);
    await publish({ type: opts.event, aggregateType: `marketing_${kind}`, aggregateId: String(r._id), actorUserId: me, payload: { id: String(r._id), number: r.number, state: res.to, transition: code } }, session);
    return res;
  });
  return { to: result.to as S, holder };
}

// ------------------------------------------------------------------------------------------------
// Expenses [MKT §8]
// ------------------------------------------------------------------------------------------------

async function resolveProject(req: AuthedRequest, kind: Kind, input: { projectId?: string; campaignId?: string }) {
  let campaign: { _id: Types.ObjectId; projectId: Types.ObjectId; nameAr: string } | null = null;
  if (input.campaignId) {
    campaign = await MktCampaign.findOne({ _id: input.campaignId, deletedAt: null }).select('projectId nameAr').lean();
    if (!campaign) throw badRequest('الحملة غير موجودة', [{ path: 'campaignId', message: 'اختر حملة قائمة' }]);
    if (input.projectId && String(campaign.projectId) !== input.projectId) throw badRequest('الحملة لا تتبع هذا المشروع', [{ path: 'campaignId', message: 'اختر حملة من المشروع نفسه' }]);
  }
  const projectId = input.projectId ?? (campaign ? String(campaign.projectId) : undefined);
  if (!projectId) return { project: null, campaign };
  const project = await MktProject.findOne({ _id: projectId, deletedAt: null });
  // A request is raised on a project whose file the caller works in (owner, member, manager) — Q13.
  if (!project || !(await canOnProject(req, RESOURCE[kind], 'create', project))) throw badRequest('المشروع غير موجود أو ليس من مشاريعك', [{ path: 'projectId', message: 'اختر مشروعاً من مشاريعك' }]);
  return { project, campaign };
}

async function expenseCards(rows: (MktExpenseDoc & { _id: Types.ObjectId })[], opts: { finance: boolean }) {
  const [projects, campaigns] = await Promise.all([
    MktProject.find({ _id: { $in: rows.map((r) => r.projectId) } }).select('nameAr number').lean(),
    MktCampaign.find({ _id: { $in: rows.map((r) => r.campaignId).filter(Boolean) } }).select('nameAr number').lean(),
  ]);
  const pName = new Map(projects.map((p) => [String(p._id), p.nameAr]));
  const cName = new Map(campaigns.map((c) => [String(c._id), c.nameAr]));
  return rows.map((e) => ({
    _id: String(e._id),
    number: e.number as string,
    projectId: String(e.projectId),
    projectName: pName.get(String(e.projectId)) ?? '',
    campaignId: e.campaignId ? String(e.campaignId) : null,
    campaignName: e.campaignId ? (cName.get(String(e.campaignId)) ?? '') : null,
    requestType: e.requestType as string,
    purpose: e.purpose as string,
    amountHalalas: e.amountHalalas as number,
    approvedAmountHalalas: (e.finance?.approvedAmountHalalas ?? null) as number | null,
    paidAmountHalalas: (e.finance?.paidAmountHalalas ?? null) as number | null,
    paidAt: (e.finance?.paidAt ?? null) as Date | null,
    requesterUserId: String(e.requesterUserId),
    requesterName: e.requesterName as string,
    requestedAt: e.requestedAt as Date,
    state: e.state as MktExpenseState,
    // Marketing reads the labels of MKT §8.2; Finance reads the FIN §5 label of the same state (Q3 option a).
    stateAr: opts.finance ? MKT_EXPENSE_FINANCE_AR[e.state as MktExpenseState] : MKT_EXPENSE_STATE_AR[e.state as MktExpenseState],
    marketingStateAr: MKT_EXPENSE_STATE_AR[e.state as MktExpenseState],
    holder: e.holder as MktRequestHolder,
    // A closed request (paid, rejected, cancelled) is with nobody.
    closed: ['paid', 'rejected', 'cancelled'].includes(e.state),
    holderAr: ['paid', 'rejected', 'cancelled'].includes(e.state) ? '—' : MKT_REQUEST_HOLDER_AR[e.holder as MktRequestHolder],
  }));
}
const financeOnly = async (req: AuthedRequest, kind: Kind) => !(await perm(req, RESOURCE[kind], 'view')) && (await incomingHolders(req)).includes('finance');

export async function requestsMeta(req: AuthedRequest) {
  const [expenses, tickets] = await Promise.all([perm(req, 'marketing.expenses', 'view'), perm(req, 'marketing.procurement', 'view')]);
  return {
    incomingHolders: await incomingHolders(req),
    marketing: { expenses: !!expenses, procurement: !!tickets },
    can: { createExpense: !!(await perm(req, 'marketing.expenses', 'create')), createTicket: !!(await perm(req, 'marketing.procurement', 'create')), send: await wide(req, 'marketing.expenses', 'approve') },
    expenseTypes: await getSetting('marketing.expenseTypes'),
    procurementTypes: await getSetting('marketing.procurementTypes'),
  };
}

interface ListQuery {
  view: 'marketing' | 'incoming';
  projectId?: string;
  campaignId?: string;
  eventId?: string;
  requestType?: string;
  state?: string;
  period?: string;
  paidPeriod?: string;
  includeHistory?: boolean;
}
function narrow(q: Omit<ListQuery, 'view'>): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  if (q.projectId) f.projectId = q.projectId;
  if (q.campaignId) f.campaignId = q.campaignId;
  if (q.eventId) f.eventId = q.eventId;
  if (q.requestType) f.requestType = q.requestType;
  if (q.state) f.state = q.state;
  // Riyadh month: UTC+3 with no daylight saving.
  const month = (p: string) => {
    const [y, m] = p.split('-').map(Number);
    return { $gte: new Date(Date.UTC(y, m - 1, 1, -3)), $lt: new Date(Date.UTC(y, m, 1, -3)) };
  };
  if (q.period) f.requestedAt = month(q.period);
  if (q.paidPeriod) f['finance.paidAt'] = month(q.paidPeriod);
  return f;
}

export async function listExpenses(req: AuthedRequest, q: ListQuery) {
  const vis = await visibility(req, 'expense', q.view, !!q.includeHistory || q.view !== 'incoming');
  if (!vis) throw forbidden(q.view === 'incoming' ? 'لا تنتمي إلى قسم يستلم طلبات التسويق' : undefined);
  const rows = await MktExpense.find({ deletedAt: null, ...narrow(q), ...vis }).sort({ requestedAt: -1 }).limit(500).lean();
  const items = await expenseCards(rows, { finance: q.view === 'incoming' });
  return { items, total: items.length, totalRequestedHalalas: items.reduce((s, i) => s + i.amountHalalas, 0), totalPaidHalalas: items.reduce((s, i) => s + (i.state === 'paid' ? (i.paidAmountHalalas ?? 0) : 0), 0) };
}

async function loadExpense(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound();
  const vis = await visibility(req, 'expense', 'any');
  const e = vis ? await MktExpense.findOne({ _id: id, deletedAt: null, ...vis }) : null;
  if (!e) throw notFound();
  return e;
}
/** Record access for the files of a request: whoever may open the request. */
export async function canReadRequest(req: AuthedRequest, kind: Kind, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const vis = await visibility(req, kind, 'any');
  if (!vis) return false;
  const filter = { _id: id, deletedAt: null, ...vis };
  return !!(kind === 'expense' ? await MktExpense.exists(filter) : await MktTicket.exists(filter));
}

export async function createExpense(req: AuthedRequest, input: CreateMktExpenseInput) {
  await assertListValue('marketing.expenseTypes', input.requestType, 'requestType');
  const { project, campaign } = await resolveProject(req, 'expense', input);
  if (!project) throw badRequest('اربط الطلب بمشروع أو حملة', [{ path: 'projectId', message: 'مطلوب' }]);
  const def = await getWorkflow(MARKETING_EXPENSE_WORKFLOW);
  const now = new Date();
  const doc = await withTransaction(async (session) => {
    const [e] = await MktExpense.create(
      [
        {
          number: await nextNumber('financialRequest', session),
          projectId: project._id,
          campaignId: campaign?._id,
          requestType: input.requestType,
          purpose: input.purpose,
          amountHalalas: input.amountHalalas,
          attachmentIds: input.attachmentIds,
          ...(await initWorkflow<FieldsOf<typeof MktExpense>['state']>(def, now)),
          holder: 'marketing',
          holdersInvolved: ['marketing'],
          requesterUserId: req.auth.user._id,
          requesterName: req.auth.user.displayNameAr,
          requestedAt: now,
          departmentId: project.departmentId,
        },
      ],
      { session },
    );
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, 'marketing_expense', String(e._id), req.auth.user._id, session);
    await logEvent(req, { recordType: 'expense', recordId: e._id, projectId: project._id, type: 'created', to: MKT_EXPENSE_STATE_AR.new }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.expenses', resourceId: String(e._id), after: e }, session);
    return e;
  });
  await tellManagers(req, 'expense', doc);
  return getExpense(req, String(doc._id));
}
/** A request by a staff member waits for the manager, who sends it (Q6). */
async function tellManagers(req: AuthedRequest, kind: Kind, r: { _id: unknown; number: string }) {
  const me = String(req.auth.user._id);
  const managers = (await marketingManagerUserIds()).filter((u) => u !== me);
  if (managers.length && !(await wide(req, RESOURCE[kind], 'approve')))
    await notify({ userIds: managers, type: 'marketing.request.review', bodyAr: `${r.number} — ${req.auth.user.displayNameAr}`, link: kind === 'expense' ? `/marketing/expenses/${r._id}` : `/marketing/procurement/${r._id}` });
}

export async function getExpense(req: AuthedRequest, id: string) {
  const e = await loadExpense(req, id);
  const def = await getWorkflow(MARKETING_EXPENSE_WORKFLOW);
  const rel = await relationsFor(req, 'expense', e);
  const me = String(req.auth.user._id);
  const finance = await financeOnly(req, 'expense');
  const [card] = await expenseCards([e.toObject()], { finance });
  const editable = ['new', 'finance_needs_info'].includes(e.state) && (rel.includes('marketing_manager') || rel.includes('requester'));
  return {
    ...card,
    attachmentIds: e.attachmentIds.map(String),
    submittedAt: e.submittedAt ?? null,
    cancelReason: e.cancelReason ?? null,
    finance: {
      decision: e.finance?.decision ?? null,
      decidedByName: e.finance?.decidedByName ?? null,
      decidedAt: e.finance?.decidedAt ?? null,
      notes: e.finance?.notes ?? null,
      rejectionReason: e.finance?.rejectionReason ?? null,
      completionRequest: e.finance?.completionRequest ?? null,
      approvedAmountHalalas: e.finance?.approvedAmountHalalas ?? null,
      paidAmountHalalas: e.finance?.paidAmountHalalas ?? null,
      paidAt: e.finance?.paidAt ?? null,
      paidByName: e.finance?.paidByName ?? null,
      paymentProofAttachmentId: e.finance?.paymentProofAttachmentId ? String(e.finance.paymentProofAttachmentId) : null,
    },
    actions: actionsFor(def, e.state, rel, e, me),
    can: { edit: editable, financeAmounts: rel.includes('finance_staff') },
    log: await eventsOf('expense', e._id),
  };
}

export async function updateExpense(req: AuthedRequest, id: string, input: UpdateMktExpenseInput) {
  const e = await loadExpense(req, id);
  const rel = await relationsFor(req, 'expense', e);
  if (!rel.includes('marketing_manager') && !rel.includes('requester')) throw forbidden('تعديل الطلب لمقدّمه أو لمدير التسويق');
  if (!['new', 'finance_needs_info'].includes(e.state)) throw badRequest('لا يُعدَّل الطلب بعد إرساله إلى المالية');
  await assertListValue('marketing.expenseTypes', input.requestType, 'requestType');
  const before = e.toObject();
  if (input.requestType) e.requestType = input.requestType;
  if (input.purpose) e.purpose = input.purpose;
  if (input.amountHalalas) e.amountHalalas = input.amountHalalas;
  await withTransaction(async (session) => {
    if (input.addAttachmentIds?.length) {
      await claimAttachments(input.addAttachmentIds, 'marketing_expense', String(e._id), req.auth.user._id, session);
      e.attachmentIds.push(...(input.addAttachmentIds as never[]));
    }
    await e.save({ session });
    await logEvent(req, { recordType: 'expense', recordId: e._id, projectId: e.projectId, type: 'updated', fields: Object.keys(input) }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.expenses', resourceId: String(e._id), before, after: e }, session);
  });
  return getExpense(req, id);
}

/**
 * F3 [FIN §6 ب, §11]: Finance's payments ledger changed for this expense. The first payment starts «قيد الصرف»; the
 * one that covers the approved amount makes it «تم الصرف»; a partial payment, a reversal or a later correction only
 * refreshes the read copies — the expense's own history is never rewritten.
 */
export async function expenseLedgerChanged(req: AuthedRequest, id: string, info: FinPaidInfo): Promise<void> {
  const e = await MktExpense.findOne({ _id: id, deletedAt: null }).select('state projectId').lean();
  if (!e) return;
  if (!info.reversed && e.state === 'approved') await expenseAction(req, id, { action: 'start_payment' }, info);
  if (!info.reversed && info.full && (e.state === 'approved' || e.state === 'paying')) {
    await expenseAction(req, id, { action: 'mark_paid', paymentProofAttachmentId: info.last.proofAttachmentId ?? undefined }, info);
    return;
  }
  await MktExpense.updateOne({ _id: id }, { $set: { 'finance.paidAmountHalalas': info.paidHalalas, ...(!info.reversed && info.last.proofAttachmentId ? { 'finance.paymentProofAttachmentId': info.last.proofAttachmentId } : {}) } });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.expenses', resourceId: id, after: { paidAmountHalalas: info.paidHalalas, ledgerRow: info.last.number, reversed: info.reversed } });
}

/**
 * `ledger` is given only by Finance's payments ledger (F3): the payment is already a ledger row and this record moves
 * its own state and refreshes its read copies [FIN §6 ب, §11; DECISIONS §29 Q8].
 */
export async function expenseAction(req: AuthedRequest, id: string, input: MktExpenseActionInput, ledger?: FinPaidInfo) {
  const e = await loadExpense(req, id);
  const me = req.auth.user;
  const now = new Date();
  const set: Record<string, unknown> = {};
  const payload: Record<string, unknown> = {};
  const rel = await relationsFor(req, 'expense', e);
  const isFinance = rel.includes('finance_staff');
  if ((input.approvedAmountHalalas || input.paidAmountHalalas || input.paymentProofAttachmentId) && !isFinance) throw forbidden('الأرقام المالية يدخلها قسم المالية فقط');
  // F3: «تم الصرف» on this page is a door into Finance's payments ledger — every payment is one ledger row, checked by
  // the same rules (the approver never pays, nothing beyond the approved amount, the proof), whichever page asked.
  if (input.action === 'mark_paid' && !ledger && e.state === 'paying' && isFinance) {
    const approved = e.finance?.approvedAmountHalalas ?? e.amountHalalas;
    if (input.paidAmountHalalas && input.paidAmountHalalas > approved) throw badRequest('المبلغ المصروف لا يتجاوز المبلغ المعتمد', [{ path: 'paidAmountHalalas', message: 'أكبر من المعتمد' }]);
    if (!input.paymentProofAttachmentId) throw badRequest('إثبات الدفع مطلوب', [{ path: 'paymentProofAttachmentId', message: 'أرفق إثبات الدفع' }]);
    await recordSourcePayment(req, 'mkt_expense', id, { amountHalalas: input.paidAmountHalalas, proofAttachmentId: input.paymentProofAttachmentId });
    return getExpense(req, id);
  }
  switch (input.action) {
    case 'submit':
      Object.assign(set, { submittedByUserId: me._id, submittedAt: now, 'finance.completionRequest': null });
      break;
    case 'cancel':
      set.cancelReason = input.reason?.trim();
      break;
    case 'finance_return':
      set['finance.completionRequest'] = input.reason?.trim();
      break;
    case 'finance_approve':
      if (input.approvedAmountHalalas && input.approvedAmountHalalas > e.amountHalalas) throw badRequest('المبلغ المعتمد لا يتجاوز المبلغ المطلوب', [{ path: 'approvedAmountHalalas', message: 'أكبر من المطلوب' }]);
      Object.assign(set, { 'finance.decision': 'approved', 'finance.decidedByUserId': me._id, 'finance.decidedByName': me.displayNameAr, 'finance.decidedAt': now, 'finance.notes': input.notes?.trim() || null, 'finance.approvedAmountHalalas': input.approvedAmountHalalas ?? e.amountHalalas });
      break;
    case 'finance_reject':
      Object.assign(set, { 'finance.decision': 'rejected', 'finance.decidedByUserId': me._id, 'finance.decidedByName': me.displayNameAr, 'finance.decidedAt': now, 'finance.rejectionReason': input.reason?.trim() });
      break;
    case 'start_payment':
      set['finance.paymentStartedAt'] = now;
      break;
    case 'mark_paid': {
      const approved = e.finance?.approvedAmountHalalas ?? e.amountHalalas;
      // The paid amount and date are read copies of the ledger (golden rule 5).
      const paid = ledger?.paidHalalas ?? input.paidAmountHalalas ?? approved;
      if (paid > approved) throw badRequest('المبلغ المصروف لا يتجاوز المبلغ المعتمد', [{ path: 'paidAmountHalalas', message: 'أكبر من المعتمد' }]);
      payload.paymentProofAttachmentId = input.paymentProofAttachmentId;
      Object.assign(set, { 'finance.paidAmountHalalas': paid, 'finance.paidAt': ledger ? new Date(`${ledger.last.paidAt}T12:00:00+03:00`) : now, 'finance.paidByUserId': me._id, 'finance.paidByName': me.displayNameAr, 'finance.paymentProofAttachmentId': input.paymentProofAttachmentId });
      break;
    }
  }
  const EVENT: Record<string, string> = { submit: 'marketing.expense.sent_to_finance', mark_paid: 'marketing.expense.paid', cancel: 'marketing.expense.cancelled' };
  const { to } = await transition<MktExpenseState>(req, 'expense', MARKETING_EXPENSE_WORKFLOW, e, input.action, {
    reason: input.reason,
    payload,
    set,
    financeAmountHalalas: input.approvedAmountHalalas ?? e.amountHalalas,
    holderOf: MKT_EXPENSE_HOLDER,
    labels: MKT_EXPENSE_STATE_AR,
    event: EVENT[input.action] ?? (input.action.startsWith('finance_') ? 'marketing.expense.finance_decided' : 'marketing.expense.updated'),
    attachments: input.action === 'mark_paid' && input.paymentProofAttachmentId ? [input.paymentProofAttachmentId] : [],
    persist: async (update, fromState, session) => (await MktExpense.updateOne({ _id: e._id, state: fromState }, update, { session })).modifiedCount === 1,
  });
  // Notifications [MKT §8.2.2, §8.2.4]
  const myId = String(me._id);
  const link = `/marketing/expenses/${e._id}`;
  const body = `${e.number} — ${e.purpose.slice(0, 80)}${input.reason?.trim() ? ` — ${input.reason.trim()}` : ''}`;
  if (input.action === 'submit')
    await notify({ userIds: (await departmentMemberIds('finance')).filter((u) => u !== myId), type: 'marketing.expense.awaiting_finance', bodyAr: body, link });
  else if (input.action === 'cancel') {
    if (e.holdersInvolved.includes('finance'))
      await notify({ userIds: (await departmentMemberIds('finance')).filter((u) => u !== myId), type: 'marketing.expense.updated', titleAr: 'أُلغي طلب مصروف تسويقي', bodyAr: body, link });
  } else
    await notify({ userIds: (await marketingSide(e)).filter((u) => u !== myId), type: 'marketing.expense.updated', titleAr: `طلب المصروف: ${MKT_EXPENSE_STATE_AR[to]}`, bodyAr: body, link });
  return getExpense(req, id);
}

// ------------------------------------------------------------------------------------------------
// Monthly expense report against the budget [MKT §8.2 التقارير; DECISIONS §25 Q9]
// ------------------------------------------------------------------------------------------------
export interface SpendScope {
  projectIds: string[] | null;
  campaignId?: string;
}
/** «المصروف الفعلي»: what Finance marked «تم الصرف» inside the window (golden rule 5). */
export async function paidSpend(from: Date, to: Date, scope: SpendScope): Promise<number> {
  if (scope.projectIds?.length === 0) return 0;
  const rows = await MktExpense.find({ deletedAt: null, state: 'paid', 'finance.paidAt': { $gte: from, $lt: to }, ...(scope.projectIds ? { projectId: { $in: scope.projectIds } } : {}), ...(scope.campaignId ? { campaignId: scope.campaignId } : {}) })
    .select('finance.paidAmountHalalas')
    .lean();
  return rows.reduce((s, r) => s + (r.finance?.paidAmountHalalas ?? 0), 0);
}

export async function expenseReport(req: AuthedRequest, q: { period?: string; paidPeriod?: string; projectId?: string; campaignId?: string; requestType?: string; state?: string }) {
  const vis = await visibility(req, 'expense', 'marketing');
  if (!vis) throw forbidden();
  const rows = await MktExpense.find({ deletedAt: null, ...narrow(q), ...vis }).sort({ requestedAt: 1 }).limit(2000).lean();
  const items = await expenseCards(rows, { finance: false });
  // Budget lines: every project that has a planned budget or a request in the filter (the caller's reach only).
  const reach = await reachableProjectIds(req, 'marketing.projects.file');
  const inRows = [...new Set(items.map((i) => i.projectId))];
  const projects = await MktProject.find({
    deletedAt: null,
    ...(q.projectId ? { _id: q.projectId } : { $or: [{ _id: { $in: inRows } }, { plannedBudgetHalalas: { $gt: 0 } }] }),
    ...(reach === null ? {} : { _id: q.projectId ? (reach.includes(q.projectId) ? q.projectId : null) : { $in: reach } }),
  })
    .select('nameAr number plannedBudgetHalalas')
    .sort({ nameAr: 1 })
    .lean();
  const ids = projects.map((p) => p._id);
  // Budget use is cumulative (to date), not limited to the month looked at.
  const [allExpenses, tickets] = await Promise.all([
    MktExpense.find({ deletedAt: null, projectId: { $in: ids }, state: { $in: ['approved', 'paying', 'paid'] } }).select('projectId state finance.approvedAmountHalalas finance.paidAmountHalalas').lean(),
    MktTicket.find({ deletedAt: null, projectId: { $in: ids }, 'finance.decision': 'approved', state: { $nin: ['cancelled', 'rejected'] } }).select('projectId finance.approvedAmountHalalas').lean(),
  ]);
  const byProject = projects.map((p) => {
    const id = String(p._id);
    const mine = items.filter((i) => i.projectId === id);
    const paidToDate = allExpenses.filter((e) => String(e.projectId) === id && e.state === 'paid').reduce((s, e) => s + (e.finance?.paidAmountHalalas ?? 0), 0);
    const committed =
      allExpenses.filter((e) => String(e.projectId) === id && e.state !== 'paid').reduce((s, e) => s + (e.finance?.approvedAmountHalalas ?? 0), 0) +
      tickets.filter((t) => String(t.projectId) === id).reduce((s, t) => s + (t.finance?.approvedAmountHalalas ?? 0), 0);
    const planned = p.plannedBudgetHalalas ?? null;
    return {
      projectId: id,
      projectName: p.nameAr,
      plannedBudgetHalalas: planned,
      requestedHalalas: mine.filter((i) => !['cancelled', 'rejected'].includes(i.state)).reduce((s, i) => s + i.amountHalalas, 0),
      paidInFilterHalalas: mine.reduce((s, i) => s + (i.state === 'paid' ? (i.paidAmountHalalas ?? 0) : 0), 0),
      paidToDateHalalas: paidToDate,
      committedHalalas: committed,
      remainingHalalas: planned === null ? null : planned - paidToDate,
      usedBp: planned ? Math.round((paidToDate * 10_000) / planned) : null,
      requests: mine.length,
    };
  });
  const sum = (k: 'requestedHalalas' | 'paidInFilterHalalas' | 'paidToDateHalalas' | 'committedHalalas') => byProject.reduce((s, r) => s + r[k], 0);
  return {
    period: q.period ?? null,
    items,
    byProject,
    totals: {
      requests: items.length,
      requestedHalalas: sum('requestedHalalas'),
      paidInFilterHalalas: sum('paidInFilterHalalas'),
      paidToDateHalalas: sum('paidToDateHalalas'),
      committedHalalas: sum('committedHalalas'),
      plannedBudgetHalalas: byProject.reduce((s, r) => s + (r.plannedBudgetHalalas ?? 0), 0),
    },
    budgetNote: 'ميزانية مخططة يدخلها مدير التسويق؛ المصروف الفعلي من قسم المالية فقط',
  };
}

// ------------------------------------------------------------------------------------------------
// Procurement tickets [MKT §10]
// ------------------------------------------------------------------------------------------------
function ticketCard(t: MktTicketDoc & { _id: Types.ObjectId }, projects: Map<string, string>) {
  const state = t.state as MktTicketState;
  return {
    _id: String(t._id),
    number: t.number as string,
    projectId: t.projectId ? String(t.projectId) : null,
    eventId: t.eventId ? String(t.eventId) : null,
    subjectLabel: (t.projectId ? projects.get(String(t.projectId)) : undefined) ?? (t.subjectLabel as string),
    requestType: t.requestType as string,
    description: t.description as string,
    quantity: t.quantity as number,
    unit: (t.unit ?? '') as string,
    neededBy: t.neededBy as string,
    requesterUserId: String(t.requesterUserId),
    requesterName: t.requesterName as string,
    requestedAt: t.requestedAt as Date,
    state,
    stateAr: MKT_TICKET_STATE_AR[state],
    holder: t.holder as MktRequestHolder,
    // Closed: rejected, cancelled, or delivered with the receipt confirmed. Delivered and unconfirmed is still Marketing's.
    closed: ['rejected', 'cancelled'].includes(state) || (state === 'delivered' && !!t.receipt?.confirmedAt),
    holderAr: ['rejected', 'cancelled'].includes(state) || (state === 'delivered' && !!t.receipt?.confirmedAt) ? '—' : MKT_REQUEST_HOLDER_AR[t.holder as MktRequestHolder],
    quotesCount: (t.quotes ?? []).length as number,
    approvedAmountHalalas: (t.finance?.approvedAmountHalalas ?? null) as number | null,
    receiptConfirmedAt: (t.receipt?.confirmedAt ?? null) as Date | null,
    awaitingReceipt: state === 'delivered' && !t.receipt?.confirmedAt,
  };
}
const projectNames = async (rows: { projectId?: unknown }[]) =>
  new Map((await MktProject.find({ _id: { $in: rows.map((r) => r.projectId).filter(Boolean) } }).select('nameAr').lean()).map((p) => [String(p._id), p.nameAr]));

export async function listTickets(req: AuthedRequest, q: ListQuery) {
  const vis = await visibility(req, 'ticket', q.view, !!q.includeHistory || q.view !== 'incoming');
  if (!vis) throw forbidden(q.view === 'incoming' ? 'لا تنتمي إلى قسم يستلم طلبات التسويق' : undefined);
  const rows = await MktTicket.find({ deletedAt: null, ...narrow(q), ...vis }).sort({ requestedAt: -1 }).limit(500).lean();
  const names = await projectNames(rows);
  const items = rows.map((t) => ticketCard(t, names));
  return { items, total: items.length };
}
async function loadTicket(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound();
  const vis = await visibility(req, 'ticket', 'any');
  const t = vis ? await MktTicket.findOne({ _id: id, deletedAt: null, ...vis }) : null;
  if (!t) throw notFound();
  return t;
}

export async function createTicket(req: AuthedRequest, input: CreateMktTicketInput) {
  await assertListValue('marketing.procurementTypes', input.requestType, 'requestType');
  const { project } = await resolveProject(req, 'ticket', { projectId: input.projectId });
  let subjectLabel = project?.nameAr ?? '';
  if (input.eventId) {
    // «اسم المشروع أو المناسبة»: an event of the shared calendar the caller can see.
    const ev = (await canAccessEvent(req, input.eventId)) ? await CalendarEvent.findOne({ _id: input.eventId, deletedAt: null }).select('title').lean() : null;
    if (!ev) throw badRequest('المناسبة غير موجودة', [{ path: 'eventId', message: 'اختر مناسبة من التقويم المشترك' }]);
    subjectLabel = subjectLabel || ev.title;
  }
  const def = await getWorkflow(MARKETING_PROCUREMENT_WORKFLOW);
  const now = new Date();
  const doc = await withTransaction(async (session) => {
    const [t] = await MktTicket.create(
      [
        {
          number: await nextNumber('purchaseRequest', session),
          projectId: project?._id,
          eventId: input.eventId,
          subjectLabel,
          requestType: input.requestType,
          description: input.description,
          quantity: input.quantity,
          unit: input.unit,
          specifications: input.specifications,
          neededBy: input.neededBy,
          attachmentIds: input.attachmentIds,
          notes: input.notes,
          ...(await initWorkflow<FieldsOf<typeof MktTicket>['state']>(def, now)),
          holder: 'marketing',
          holdersInvolved: ['marketing'],
          requesterUserId: req.auth.user._id,
          requesterName: req.auth.user.displayNameAr,
          requestedAt: now,
          departmentId: project?.departmentId ?? (await marketingDepartmentId()),
        },
      ],
      { session },
    );
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, 'marketing_ticket', String(t._id), req.auth.user._id, session);
    await logEvent(req, { recordType: 'ticket', recordId: t._id, projectId: project?._id, type: 'created', to: MKT_TICKET_STATE_AR.new }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.procurement', resourceId: String(t._id), after: t }, session);
    return t;
  });
  await tellManagers(req, 'ticket', doc);
  return getTicket(req, String(doc._id));
}

export async function getTicket(req: AuthedRequest, id: string) {
  const t = await loadTicket(req, id);
  const def = await getWorkflow(MARKETING_PROCUREMENT_WORKFLOW);
  const rel = await relationsFor(req, 'ticket', t);
  const me = String(req.auth.user._id);
  const obj = t.toObject();
  const marketing = rel.includes('marketing_manager') || rel.includes('requester');
  return {
    ...ticketCard(obj, await projectNames([obj])),
    specifications: t.specifications ?? '',
    notes: t.notes ?? '',
    attachmentIds: t.attachmentIds.map(String),
    submittedAt: t.submittedAt ?? null,
    cancelReason: t.cancelReason ?? null,
    // A correction made on Procurement's page replaces the quote it names; the ticket shows the latest one.
    quotes: liveQuotes(t.quotes).map((q) => ({
      _id: String(q._id),
      supplierName: q.supplierName,
      amountHalalas: q.amountHalalas,
      attachmentId: String(q.attachmentId),
      deliveryDays: q.deliveryDays ?? null,
      notes: q.notes ?? '',
      addedByName: q.addedByName ?? '',
      at: q.at,
      recommended: String(t.procurement?.recommendedQuoteId ?? '') === String(q._id),
      approved: String(t.finance?.approvedQuoteId ?? '') === String(q._id),
    })),
    procurement: { notes: t.procurement?.notes ?? null, rejectionReason: t.procurement?.rejectionReason ?? null },
    finance: {
      decision: t.finance?.decision ?? null,
      decidedByName: t.finance?.decidedByName ?? null,
      decidedAt: t.finance?.decidedAt ?? null,
      notes: t.finance?.notes ?? null,
      rejectionReason: t.finance?.rejectionReason ?? null,
      completionRequest: t.finance?.completionRequest ?? null,
      approvedAmountHalalas: t.finance?.approvedAmountHalalas ?? null,
    },
    delivery: { deliveredAt: t.delivery?.deliveredAt ?? null, deliveredByName: t.delivery?.deliveredByName ?? null, note: t.delivery?.note ?? null },
    receipt: { confirmedAt: t.receipt?.confirmedAt ?? null, confirmedByName: t.receipt?.confirmedByName ?? null, note: t.receipt?.note ?? null },
    actions: actionsFor(def, t.state, rel, t, me),
    can: {
      edit: t.state === 'new' && marketing,
      addQuote: t.state === 'under_review' && rel.includes('procurement_staff'),
      confirmReceipt: t.state === 'delivered' && !t.receipt?.confirmedAt && marketing,
    },
    log: await eventsOf('ticket', t._id),
  };
}

export async function updateTicket(req: AuthedRequest, id: string, input: UpdateMktTicketInput) {
  const t = await loadTicket(req, id);
  const rel = await relationsFor(req, 'ticket', t);
  if (!rel.includes('marketing_manager') && !rel.includes('requester')) throw forbidden('تعديل التذكرة لمقدّمها أو لمدير التسويق');
  if (t.state !== 'new') throw badRequest('لا تُعدَّل التذكرة بعد رفعها إلى المشتريات');
  await assertListValue('marketing.procurementTypes', input.requestType, 'requestType');
  const before = t.toObject();
  const { addAttachmentIds, ...fields } = input;
  Object.assign(t, fields);
  await withTransaction(async (session) => {
    if (addAttachmentIds?.length) {
      await claimAttachments(addAttachmentIds, 'marketing_ticket', String(t._id), req.auth.user._id, session);
      t.attachmentIds.push(...(addAttachmentIds as never[]));
    }
    await t.save({ session });
    await logEvent(req, { recordType: 'ticket', recordId: t._id, projectId: t.projectId, type: 'updated', fields: Object.keys(input) }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.procurement', resourceId: String(t._id), before, after: t }, session);
  });
  return getTicket(req, id);
}

/** The ticket's quotes not replaced by a correction made on Procurement's page. */
function liveQuotes<T extends { _id?: unknown; supersedesId?: unknown }>(quotes: T[]): T[] {
  const replaced = new Set(quotes.map((q) => (q.supersedesId ? String(q.supersedesId) : '')).filter(Boolean));
  return quotes.filter((q) => !replaced.has(String(q._id)));
}

/** «يقوم قسم المشتريات بمراجعة الطلب وتوفير عروض الأسعار» [MKT §10.2.2]: Procurement only; Marketing has no write path. */
export async function addTicketQuote(req: AuthedRequest, id: string, input: MktTicketQuoteInput) {
  const t = await loadTicket(req, id);
  if (!(await stageRelations(req)).includes('procurement_staff')) throw forbidden('عروض الأسعار يضيفها قسم المشتريات فقط');
  if (t.state !== 'under_review') throw badRequest('تضاف عروض الأسعار والتذكرة «قيد المراجعة»');
  // P2: the quote is Procurement's — written to its store and copied here under the same id [DECISIONS §31 Q23].
  const _id = new Types.ObjectId();
  await withTransaction(async (session) => {
    await claimAttachments([input.attachmentId], 'marketing_ticket', String(t._id), req.auth.user._id, session);
    await recordSourceQuote(req, 'mkt_ticket', String(t._id), { _id, supplierName: input.supplierName, totalHalalas: input.amountHalalas, deliveryDays: input.deliveryDays ?? null, attachmentId: input.attachmentId, notes: input.notes }, session);
    t.quotes.push({ _id, ...input, addedByUserId: req.auth.user._id, addedByName: req.auth.user.displayNameAr, at: new Date() } as never);
    await t.save({ session });
    await logEvent(req, { recordType: 'ticket', recordId: t._id, projectId: t.projectId, type: 'quote_added', note: input.supplierName }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.procurement', resourceId: String(t._id), after: { quote: input } }, session);
  });
  return getTicket(req, id);
}

export async function ticketAction(req: AuthedRequest, id: string, input: MktTicketActionInput) {
  const t = await loadTicket(req, id);
  const me = req.auth.user;
  const now = new Date();
  const set: Record<string, unknown> = {};
  const payload: Record<string, unknown> = {};
  const quote = input.quoteId ? liveQuotes(t.quotes).find((q) => String(q._id) === input.quoteId) : undefined;
  if (input.quoteId && !quote) throw badRequest('عرض السعر غير موجود في التذكرة', [{ path: 'quoteId', message: 'اختر عرضاً من عروض التذكرة' }]);
  switch (input.action) {
    case 'submit':
      Object.assign(set, { submittedByUserId: me._id, submittedAt: now });
      break;
    case 'cancel':
      set.cancelReason = input.reason?.trim();
      break;
    case 'send_to_finance': {
      const live = liveQuotes(t.quotes);
      const recommended = quote ?? (live.length === 1 ? live[0] : undefined);
      if (!live.length) throw badRequest('أضف عرض سعر واحداً على الأقل قبل التحويل إلى المالية');
      payload.recommendedQuoteId = recommended?._id;
      Object.assign(set, { 'procurement.recommendedQuoteId': recommended?._id, 'procurement.notes': input.notes?.trim() || null, 'finance.completionRequest': null });
      break;
    }
    case 'procurement_reject':
      set['procurement.rejectionReason'] = input.reason?.trim();
      break;
    case 'finance_return':
      set['finance.completionRequest'] = input.reason?.trim();
      break;
    case 'finance_approve': {
      const approved = quote ?? t.quotes.find((q) => String(q._id) === String(t.procurement?.recommendedQuoteId ?? ''));
      payload.approvedQuoteId = approved?._id;
      Object.assign(set, { 'finance.decision': 'approved', 'finance.decidedByUserId': me._id, 'finance.decidedByName': me.displayNameAr, 'finance.decidedAt': now, 'finance.notes': input.notes?.trim() || null, 'finance.approvedQuoteId': approved?._id, 'finance.approvedAmountHalalas': approved?.amountHalalas });
      break;
    }
    case 'finance_reject':
      Object.assign(set, { 'finance.decision': 'rejected', 'finance.decidedByUserId': me._id, 'finance.decidedByName': me.displayNameAr, 'finance.decidedAt': now, 'finance.rejectionReason': input.reason?.trim() });
      break;
    case 'deliver':
      Object.assign(set, { 'delivery.deliveredAt': now, 'delivery.deliveredByName': me.displayNameAr, 'delivery.note': input.notes?.trim() || null });
      break;
    default:
      if (input.notes?.trim()) set['procurement.notes'] = input.notes.trim();
  }
  const EVENT: Record<string, string> = { submit: 'marketing.procurement.created', send_to_finance: 'marketing.procurement.sent_to_finance', deliver: 'marketing.procurement.delivered', cancel: 'marketing.procurement.cancelled' };
  const { to } = await transition<MktTicketState>(req, 'ticket', MARKETING_PROCUREMENT_WORKFLOW, t, input.action, {
    reason: input.reason,
    payload,
    set,
    // The amount being approved is the chosen quote's; whoever put the quotes never decides the ticket.
    financeAmountHalalas: (quote ?? t.quotes.find((q) => String(q._id) === String(t.procurement?.recommendedQuoteId ?? '')))?.amountHalalas ?? null,
    // ... nor whoever recommended one on Procurement's page (plan §5.3 rule 3).
    creatorUserIds: [...t.quotes.map((q) => q.addedByUserId), ...(input.action.startsWith('finance_') ? await quotePeopleOf('mkt_ticket', String(t._id)) : [])],
    holderOf: MKT_TICKET_HOLDER,
    labels: MKT_TICKET_STATE_AR,
    event: EVENT[input.action] ?? (input.action.startsWith('finance_') ? 'marketing.procurement.finance_decided' : 'marketing.procurement.updated'),
    persist: async (update, fromState, session) => (await MktTicket.updateOne({ _id: t._id, state: fromState }, update, { session })).modifiedCount === 1,
  });
  // Notifications [MKT §10.2.1, §10.2.3, §10.2.4, §10.2.7]
  const myId = String(me._id);
  const link = `/marketing/procurement/${t._id}`;
  const body = `${t.number} — ${t.description.slice(0, 80)}${input.reason?.trim() ? ` — ${input.reason.trim()}` : ''}`;
  const others = (ids: string[]) => [...new Set(ids)].filter((u) => u !== myId);
  const title = `تذكرة المشتريات: ${MKT_TICKET_STATE_AR[to]}`;
  if (input.action === 'submit') await notify({ userIds: others(await departmentMemberIds('procurement')), type: 'marketing.procurement.incoming', bodyAr: body, link });
  else if (input.action === 'send_to_finance') {
    await notify({ userIds: others(await departmentMemberIds('finance')), type: 'marketing.procurement.awaiting_finance', bodyAr: body, link });
    await notify({ userIds: others(await marketingSide(t)), type: 'marketing.procurement.updated', titleAr: title, bodyAr: body, link });
  } else if (input.action === 'deliver') await notify({ userIds: others(await marketingSide(t)), type: 'marketing.procurement.delivered', bodyAr: body, link });
  else if (input.action === 'cancel') {
    const told = [...(t.holdersInvolved.includes('procurement') ? await departmentMemberIds('procurement') : []), ...(t.holdersInvolved.includes('finance') ? await departmentMemberIds('finance') : [])];
    if (told.length) await notify({ userIds: others(told), type: 'marketing.procurement.updated', titleAr: 'أُلغيت تذكرة مشتريات تسويقية', bodyAr: body, link });
  } else {
    // A Finance decision reaches Procurement («يصل إشعار إلى قسم المشتريات للبدء في التنفيذ») and Marketing.
    const procurement = input.action.startsWith('finance_') ? await departmentMemberIds('procurement') : [];
    await notify({ userIds: others([...(await marketingSide(t)), ...procurement]), type: 'marketing.procurement.updated', titleAr: title, bodyAr: body, link });
  }
  return getTicket(req, id);
}

/** «تأكيد استلام المواد» [MKT §10.2 صلاحيات قسم التسويق]: the requester or the Marketing manager, once, after delivery. */
export async function confirmTicketReceipt(req: AuthedRequest, id: string, note?: string) {
  const t = await loadTicket(req, id);
  const rel = await relationsFor(req, 'ticket', t);
  if (!rel.includes('marketing_manager') && !rel.includes('requester')) throw forbidden('تأكيد الاستلام لقسم التسويق');
  if (t.state !== 'delivered') throw badRequest('يؤكَّد الاستلام بعد «تم التسليم»');
  if (t.receipt?.confirmedAt) throw badRequest('سبق تأكيد الاستلام');
  const now = new Date();
  await withTransaction(async (session) => {
    const done = await MktTicket.updateOne(
      { _id: t._id, state: 'delivered', 'receipt.confirmedAt': null },
      { $set: { receipt: { confirmedByUserId: req.auth.user._id, confirmedByName: req.auth.user.displayNameAr, confirmedAt: now, note: note?.trim() || undefined } } },
      { session },
    );
    if (done.modifiedCount !== 1) throw badRequest('سبق تأكيد الاستلام');
    await logEvent(req, { recordType: 'ticket', recordId: t._id, projectId: t.projectId, type: 'receipt_confirmed', note: note?.trim() }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.procurement', resourceId: String(t._id), after: { receiptConfirmedAt: now } }, session);
    await publish({ type: 'marketing.procurement.received', aggregateType: 'marketing_ticket', aggregateId: String(t._id), actorUserId: String(req.auth.user._id), payload: { id: String(t._id), number: t.number } }, session);
  });
  const me = String(req.auth.user._id);
  await notify({ userIds: (await departmentMemberIds('procurement')).filter((u) => u !== me), type: 'marketing.procurement.updated', titleAr: 'أكّد التسويق استلام المواد', bodyAr: `${t.number} — ${t.description.slice(0, 80)}`, link: `/marketing/procurement/${t._id}` });
  return getTicket(req, id);
}

/** Label of a request for record links (files, notifications). */
export async function requestLabel(kind: Kind, idOrNumber: string) {
  const filter = { deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] };
  const r = kind === 'expense' ? await MktExpense.findOne(filter).select('number').lean() : await MktTicket.findOne(filter).select('number').lean();
  return r ? { id: String(r._id), label: r.number } : null;
}
