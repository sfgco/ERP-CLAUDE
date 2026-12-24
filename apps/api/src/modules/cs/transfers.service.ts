import type { ClientSession } from 'mongoose';
import {
  CS_CONVERSATION_STATE_AR,
  CS_IMPORTANCE_AR,
  CS_OPEN_TRANSFER_STATES,
  CS_PENDING_TRANSFER_STATES,
  CS_TRANSFER_STATE_AR,
  DEPARTMENT_NAMES_AR,
  arabicSearchRegex,
  type CreateCsTransferInput,
  type CsPriority,
  type CsTransferActionInput,
  type CsTransferState,
  type ListCsTransfersQuery,
  type NotificationType,
  opsStageRelations,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { applyTransition, availableTransitions, getWorkflow } from '../../core/workflow/engine';
import { User } from '../../core/auth/model';
import { withTransaction, type FieldsOf, type Id } from '../../db';
import { csCustomerCards } from '../crm/service';
import { OID, csAgents, csDepartmentId, csManagerUserIds, dayEnd, dayStart, departmentCodeOf, departmentIdOf, eventsOf, isWide, logEvent, managersOf, membersOf, perm, userNames } from './access';
import { moveConversation } from './conversations.service';
import { opsDeskUserIds, opsManagerUserIds } from '../ops/people';
import { financeUserIds } from '../finance/access';
import { CsConversation, CsTransfer } from './model';
import { CS_TRANSFER_WORKFLOW } from './workflows';

/**
 * «تحويل الطلبات إلى الأقسام المختصة» [CS §6.7; DECISIONS §27 Q2]. A transfer is one Customer Service record that the
 * receiving department works in a thin stage: same record, same number, same attachments and log until it is closed.
 * Who may do what is decided here, in the API (golden rule 1):
 *  - Customer Service creates the transfer from a conversation (steps 1–5), follows it, answers the department's
 *    question, sends a result back when it does not answer the customer, withdraws it, and is the only one who closes
 *    it (step 9).
 *  - The receiving department sees the transfers addressed to it and nothing else of Customer Service — not the
 *    conversation, its messages or its internal notes. It takes or assigns the transfer, updates the handling state,
 *    asks Customer Service for information, records the result, or returns the transfer as not its own [§6.12].
 *  - The conversation is «محال لقسم آخر» while a transfer is with the department and comes back to «قيد المعالجة» when
 *    the result, a question or a return arrives (step 8).
 */
const RESOURCE = 'cs.transfers';
const RECORD = 'cs_transfer';
const PATH = '/cs/transfers';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const deptName = (code: string) => (DEPARTMENT_NAMES_AR as Record<string, string>)[code] ?? code;

interface Reach {
  /** Customer Service side. */
  view: boolean;
  agent: boolean;
  manager: boolean;
  /** Receiving side: the caller's department code when it is one Customer Service transfers to. */
  receiving: string | null;
  receivingManager: boolean;
  /**
   * R11 [SAL §3; CS §6.7; DECISIONS §42 Q39, Q40]: a member, not the manager, of a receiving department whose manager
   * directs every transfer («cs.managerRoutedDepartments» — Sales): he sees only what is assigned to him and takes nothing.
   */
  routed: boolean;
  userId: string;
}
export async function transferDepartments(): Promise<string[]> {
  return (await getSetting('cs.transferDepartments')) as string[];
}
/** The receiving departments whose manager directs every transfer to a member (R11; Sales by default). */
export async function routedDepartments(): Promise<string[]> {
  return (await getSetting('cs.managerRoutedDepartments')) as string[];
}
export async function transferReach(req: AuthedRequest): Promise<Reach> {
  const dept = await csDepartmentId();
  const [v, e, a, code, targets, routedCodes] = await Promise.all([perm(req, RESOURCE, 'view'), perm(req, RESOURCE, 'edit'), perm(req, RESOURCE, 'approve'), departmentCodeOf(req), transferDepartments(), routedDepartments()]);
  let receiving = code && targets.includes(code) ? code : null;
  let receivingManager = !!receiving && req.auth.roleCodes.includes('department_manager');
  // O1 [OPS §7, DECISIONS §28 Q11]: in Operations the desk receives transfers («موظف التشغيل», «مدير التشغيل»), not field
  // staff; an `ops_staff` holder outside the department receives them too.
  const ops = opsStageRelations(req.auth.roleCodes);
  if (receiving === 'ops' && !ops.includes('ops_staff')) receiving = null;
  if (!receiving && targets.includes('ops') && ops.includes('ops_staff')) receiving = 'ops';
  if (receiving === 'ops') receivingManager = ops.includes('ops_manager');
  // F2 [FIN §12; DECISIONS §29, plan §11 item 9]: transfers to «المالية» are received by the Finance roles («موظف
  // المالية», «مدير المالية») — a role that is granted, never implied by membership of the department.
  const fin = req.auth.roleCodes.filter((c) => c === 'finance_staff' || c === 'finance_manager');
  if (receiving === 'finance' && !fin.length) receiving = null;
  if (!receiving && targets.includes('finance') && fin.length) receiving = 'finance';
  if (receiving === 'finance') receivingManager = fin.includes('finance_manager');
  const routed = !!receiving && !receivingManager && routedCodes.includes(receiving);
  return { view: isWide(v, dept), agent: isWide(e, dept), manager: isWide(a, dept), receiving, receivingManager, routed, userId: String(req.auth.user._id) };
}
/**
 * What the caller may see: everything for Customer Service and the executive, its own queue for a receiving department —
 * and, in a department whose manager routes (R11), only what is assigned to the member.
 */
function visibility(r: Reach, view: 'cs' | 'incoming' | 'any'): Record<string, unknown> | null {
  if (view !== 'incoming' && r.view) return {};
  if (view !== 'cs' && r.receiving) return r.routed ? { toDepartmentCode: r.receiving, assigneeUserId: r.userId } : { toDepartmentCode: r.receiving };
  return null;
}
async function load(req: AuthedRequest, id: string): Promise<{ t: Row; r: Reach }> {
  const r = await transferReach(req);
  const vis = visibility(r, 'any');
  const t = vis && OID.test(id) ? await CsTransfer.findOne({ _id: id, deletedAt: null, ...vis }) : null;
  if (!t) throw notFound();
  return { t, r };
}
/** What the caller may read of the transfers, as one filter (null: none) — for «الطلبات الواقفة» (DECISIONS §45). */
export async function transferVisibility(req: AuthedRequest): Promise<Record<string, unknown> | null> {
  return visibility(await transferReach(req), 'any');
}
export async function canReadTransfer(req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const vis = visibility(await transferReach(req), 'any');
  return !!vis && !!(await CsTransfer.exists({ _id: id, deletedAt: null, ...vis }));
}
export async function transferLabel(idOrNumber: string) {
  const t = await CsTransfer.findOne({ deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] })
    .select('number topic')
    .lean();
  return t ? { id: String(t._id), label: `${t.number} — ${t.topic}` } : null;
}
/** Relations for the workflow: the Customer Service side that follows this transfer, the receiving department. */
function relations(req: AuthedRequest, t: Row, r: Reach): string[] {
  const me = String(req.auth.user._id);
  const rel: string[] = [];
  if (r.manager || (r.agent && String(t.followUpUserId) === me)) rel.push('cs_followup');
  if (r.receiving === t.toDepartmentCode) rel.push('receiving_staff', ...(r.receivingManager ? ['receiving_manager'] : []));
  return rel;
}

// ------------------------------------------------------------------------------------------------
// Cards and lists
// ------------------------------------------------------------------------------------------------
const overdueOf = (t: Row, now = new Date()) => (CS_PENDING_TRANSFER_STATES as readonly string[]).includes(t.state) && !!t.targetDate && dayEnd(t.targetDate) < now;
export async function cards(rows: Row[], side: 'cs' | 'receiving') {
  const [customers, people] = await Promise.all([csCustomerCards(rows.map((t) => t.customerId)), userNames(rows.flatMap((t) => [t.followUpUserId, t.assigneeUserId, t.createdByUserId]))]);
  const now = new Date();
  return rows.map((t) => {
    const customer = t.customerId ? customers.get(String(t.customerId)) : undefined;
    const state = t.state as CsTransferState;
    return {
      _id: String(t._id),
      number: t.number as string,
      // «اسم العميل ورقم ملفه» [CS §6.7] — nothing else of the customer or the conversation goes to the department.
      customerName: (customer?.nameAr ?? t.customerName ?? '') as string,
      customerNumber: customer?.number ?? null,
      customerId: side === 'cs' && t.customerId ? String(t.customerId) : null,
      conversationId: side === 'cs' ? String(t.conversationId) : null,
      conversationNumber: side === 'cs' ? (t.conversationNumber as string) : null,
      fromDepartmentAr: deptName('cs'),
      toDepartmentCode: t.toDepartmentCode as string,
      toDepartmentAr: deptName(t.toDepartmentCode),
      topic: t.topic as string,
      priority: t.priority as CsPriority,
      importanceAr: CS_IMPORTANCE_AR[t.priority as CsPriority],
      followUpUserId: String(t.followUpUserId),
      followUpName: people.get(String(t.followUpUserId)) ?? '',
      assigneeUserId: t.assigneeUserId ? String(t.assigneeUserId) : null,
      assigneeName: t.assigneeUserId ? (people.get(String(t.assigneeUserId)) ?? '') : '',
      transferredAt: t.transferredAt as Date,
      targetDate: (t.targetDate ?? null) as string | null,
      state,
      stateAr: CS_TRANSFER_STATE_AR[state],
      open: (CS_OPEN_TRANSFER_STATES as readonly string[]).includes(state),
      pending: (CS_PENDING_TRANSFER_STATES as readonly string[]).includes(state),
      misrouted: !!t.misrouted?.at,
      resultAt: (t.resultAt ?? null) as Date | null,
      closedAt: (t.closedAt ?? null) as Date | null,
      overdue: overdueOf(t, now),
    };
  });
}
export type TransferCard = Awaited<ReturnType<typeof cards>>[number];

/** The one filter builder of the transfers lists; the dashboard cards count with it (C4). */
export function transferFilter(q: Partial<ListCsTransfersQuery>, userId: string, now = new Date()): Record<string, unknown> {
  const f: Record<string, unknown> = { deletedAt: null };
  if (q.state) f.state = q.state;
  else if (q.pending) f.state = { $in: CS_PENDING_TRANSFER_STATES };
  else if (q.open === 'true') f.state = { $in: CS_OPEN_TRANSFER_STATES };
  else if (q.open === 'false') f.state = 'closed';
  if (q.department) f.toDepartmentCode = q.department;
  if (q.conversationId) f.conversationId = q.conversationId;
  if (q.misrouted) f['misrouted.at'] = { $exists: true };
  if (q.mine) f.$or = [{ followUpUserId: userId }, { assigneeUserId: userId }];
  if (q.from || q.to) f.transferredAt = { ...(q.from ? { $gte: dayStart(q.from) } : {}), ...(q.to ? { $lt: dayEnd(q.to) } : {}) };
  if (q.overdue) {
    // A Riyadh day is over when the next one starts.
    const today = new Date(now.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
    f.state = { $in: CS_PENDING_TRANSFER_STATES };
    f.targetDate = { $lt: today };
  }
  if (q.q) {
    const rx = arabicSearchRegex(q.q);
    f.$and = [{ $or: [{ number: q.q.toUpperCase() }, { conversationNumber: q.q.toUpperCase() }, { topic: rx }, { customerName: rx }, { description: rx }] }];
  }
  return f;
}

export async function listTransfers(req: AuthedRequest, q: ListCsTransfersQuery) {
  const r = await transferReach(req);
  const vis = visibility(r, q.view);
  if (!vis) throw forbidden(q.view === 'incoming' ? 'هذه القائمة للأقسام التي تُحال إليها طلبات خدمة العملاء' : 'التحويلات لقسم خدمة العملاء');
  const filter = { ...transferFilter(q, String(req.auth.user._id)), ...vis };
  const [rows, total] = await Promise.all([
    CsTransfer.find(filter).sort({ transferredAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    CsTransfer.countDocuments(filter),
  ]);
  return { items: await cards(rows, q.view === 'incoming' || !r.view ? 'receiving' : 'cs'), total, page: q.page, limit: q.limit };
}
export async function transfersOfConversation(conversationId: Id) {
  const rows = await CsTransfer.find({ deletedAt: null, conversationId }).sort({ transferredAt: 1 }).lean();
  return cards(rows, 'cs');
}

export async function transfersMeta(req: AuthedRequest) {
  const r = await transferReach(req);
  const [departments, topics] = await Promise.all([transferDepartments(), getSetting('cs.transferTopics') as Promise<Record<string, string[]>>]);
  return {
    cs: r.view,
    canTransfer: r.agent,
    manager: r.manager,
    receiving: r.receiving,
    receivingManager: r.receivingManager,
    routed: r.routed,
    departments: r.view || r.receiving ? departments.map((code) => ({ code, nameAr: deptName(code), topics: topics[code] ?? [] })) : [],
    provisionalStates: ['returned'],
  };
}
/** Members of the caller's own receiving department, for «إسناد». */
export async function receivingStaff(req: AuthedRequest) {
  const r = await transferReach(req);
  if (!r.receiving) throw forbidden();
  const ids = await receivingMembers(r.receiving);
  const rows = await User.find({ _id: { $in: ids }, status: 'active', deletedAt: null }).select('displayNameAr').sort({ displayNameAr: 1 }).lean();
  return { items: rows.map((u) => ({ userId: String(u._id), fullNameAr: u.displayNameAr })) };
}

// ------------------------------------------------------------------------------------------------
// Creating a transfer from a conversation [CS §6.7 steps 1–6]
// ------------------------------------------------------------------------------------------------
async function tell(type: NotificationType, userIds: string[], t: { _id: unknown; number: string; topic: string }, text?: string, skip?: string) {
  await notify({ userIds: [...new Set(userIds)].filter((u) => u && u !== skip), type, bodyAr: `${t.number} — ${t.topic}${text ? `: ${text}` : ''}`, link: `${PATH}/${t._id}`, data: { id: String(t._id) } });
}
/** The people of a receiving department; for Operations, its desk (DECISIONS §28 Q11); for Finance, its roles (§29). */
const receivingMembers = (code: string) => (code === 'ops' ? opsDeskUserIds() : code === 'finance' ? financeUserIds() : membersOf(code));
const receivingManagers = (code: string) => (code === 'ops' ? opsManagerUserIds() : code === 'finance' ? financeUserIds(true) : managersOf(code));
const departmentPeople = async (code: string) => [...new Set([...(await receivingMembers(code)), ...(await receivingManagers(code))])];
/** Who hears of a transfer nobody holds yet: the department's people, or only its manager where he routes (R11). */
const queuePeople = async (code: string) => ((await routedDepartments()).includes(code) ? receivingManagers(code) : departmentPeople(code));

export async function createTransfer(req: AuthedRequest, conversationId: string, input: CreateCsTransferInput) {
  const r = await transferReach(req);
  if (!r.agent) throw forbidden('تحويل الطلبات لموظفي خدمة العملاء');
  const c = OID.test(conversationId) ? await CsConversation.findOne({ _id: conversationId, deletedAt: null }) : null;
  if (!c) throw notFound();
  const me = String(req.auth.user._id);
  if (!r.manager && c.assigneeUserId && String(c.assigneeUserId) !== me) throw forbidden('المحادثة لدى موظف آخر؛ التحويل له أو لمدير القسم');
  if (!['new', 'in_progress', 'awaiting_reply'].includes(c.state)) throw badRequest(`لا تُحال محادثة حالتها «${CS_CONVERSATION_STATE_AR[c.state as keyof typeof CS_CONVERSATION_STATE_AR]}»`);
  const [departments, topics, toDepartmentId] = await Promise.all([transferDepartments(), getSetting('cs.transferTopics') as Promise<Record<string, string[]>>, departmentIdOf(input.toDepartment)]);
  if (!departments.includes(input.toDepartment) || !toDepartmentId) throw badRequest('القسم ليس من الأقسام التي تُحال إليها الطلبات', [{ path: 'toDepartment', message: 'اختر القسم المستلم' }]);
  const list = topics[input.toDepartment] ?? [];
  if (list.length && !list.includes(input.topic)) throw badRequest('نوع الطلب ليس من قائمة القسم', [{ path: 'topic', message: 'اختر من القائمة' }]);
  if (input.targetDate && dayEnd(input.targetDate) < new Date()) throw badRequest('الموعد المستهدف في الماضي', [{ path: 'targetDate', message: 'اختر موعداً قادماً' }]);
  const followUp = input.followUpUserId ?? me;
  if (followUp !== me && !r.manager) throw forbidden('تعيين موظف متابعة آخر لمدير القسم');
  if (!(await csAgents()).some((a) => a.userId === followUp)) throw badRequest('موظف المتابعة ليس من قسم خدمة العملاء', [{ path: 'followUpUserId', message: 'اختر من موظفي خدمة العملاء' }]);
  // One transfer at a time is with a department: the conversation has one «القسم المحال إليه» [CS §6.5].
  if (await CsTransfer.exists({ conversationId: c._id, deletedAt: null, state: { $in: CS_PENDING_TRANSFER_STATES } })) throw conflict('للمحادثة تحويل قائم لدى قسم آخر؛ أغلقه أو اسحبه أولاً');
  const customers = await csCustomerCards([c.customerId]);
  const customerName = c.customerId ? (customers.get(String(c.customerId))?.nameAr ?? '') : (c.contact?.name ?? '');
  // CS-a [DECISIONS §44 Q3]: the notice names the customer's kind, read from the one file (none while there is no file).
  const kind = c.customerId ? customers.get(String(c.customerId))?.kind : undefined;
  const kindAr = kind === 'individual' ? 'فرد' : kind === 'organization' ? 'منشأة' : '';
  const def = await getWorkflow(CS_TRANSFER_WORKFLOW);
  const now = new Date();
  const t = await withTransaction(async (session) => {
    const [doc] = await CsTransfer.create(
      [
        {
          number: await nextNumber('csTransfer', session),
          conversationId: c._id,
          conversationNumber: c.number,
          customerId: c.customerId,
          customerName,
          fromDepartmentId: await csDepartmentId(),
          toDepartmentId,
          toDepartmentCode: input.toDepartment,
          topic: input.topic,
          priority: input.priority,
          description: input.description,
          attachmentIds: input.attachmentIds,
          followUpUserId: followUp,
          transferredAt: now,
          targetDate: input.targetDate,
          // The workflow's configuration names its states as text; the transfer's schema lists them (DECISIONS §48).
          state: def.initialState as FieldsOf<typeof CsTransfer>['state'],
          stateEnteredAt: now,
          createdByUserId: req.auth.user._id,
        },
      ],
      { session },
    );
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, RECORD, String(doc._id), req.auth.user._id, session);
    await moveConversation(c, { code: 'transfer', actor: actorFrom(req), relations: ['cs_system'], set: { transferredToCode: input.toDepartment, ...(c.assigneeUserId ? {} : { assigneeUserId: req.auth.user._id }) }, req, note: `${doc.number} — ${deptName(input.toDepartment)}` }, session);
    await logEvent(req, { recordType: 'transfer', recordId: doc._id, type: 'created', to: CS_TRANSFER_STATE_AR.new, note: deptName(input.toDepartment) }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: RESOURCE, resourceId: String(doc._id), after: { number: doc.number, conversationId: String(c._id), toDepartment: input.toDepartment, topic: input.topic, priority: input.priority, targetDate: input.targetDate } }, session);
    // OPS §2.1 «استقبال الطلبات من … خدمة العملاء»: the module that takes this stage over reads the same record.
    await publish({ type: 'cs.transfer.created', aggregateType: RECORD, aggregateId: String(doc._id), actorUserId: me, payload: { id: String(doc._id), number: doc.number, toDepartment: input.toDepartment, topic: input.topic, priority: input.priority, customerId: c.customerId ? String(c.customerId) : null, conversationId: String(c._id), targetDate: input.targetDate ?? null } }, session);
    return doc;
  });
  // «إشعار القسم المستلم بوجود طلب جديد» [CS §6.7 step 6]
  await tell('cs.transfer.created', await queuePeople(input.toDepartment), t, `${CS_IMPORTANCE_AR[input.priority]} — ${customerName}${kindAr ? ` (${kindAr})` : ''}`, me);
  return getTransfer(req, String(t._id));
}

// ------------------------------------------------------------------------------------------------
// Reading
// ------------------------------------------------------------------------------------------------
export async function getTransfer(req: AuthedRequest, id: string) {
  const { t, r } = await load(req, id);
  const def = await getWorkflow(CS_TRANSFER_WORKFLOW);
  const rel = relations(req, t, r);
  const side = r.view ? 'cs' : 'receiving';
  const [card] = await cards([t.toObject()], side);
  const names = await userNames([t.resultByUserId, t.misrouted?.byUserId]);
  return {
    ...card,
    description: t.description as string,
    attachmentIds: (t.attachmentIds ?? []).map(String),
    result: (t.result ?? '') as string,
    resultByName: t.resultByUserId ? (names.get(String(t.resultByUserId)) ?? '') : '',
    resultAttachmentIds: (t.resultAttachmentIds ?? []).map(String),
    question: (t.question ?? '') as string,
    answer: (t.answer ?? '') as string,
    misroutedInfo: t.misrouted?.at ? { reason: t.misrouted.reason as string, by: t.misrouted.by as string, byName: names.get(String(t.misrouted.byUserId)) ?? '', at: t.misrouted.at as Date } : null,
    withdrawn: !!t.withdrawn,
    actions: availableTransitions(def, card.state, rel).map((a) => ({ code: a.code, labelAr: a.labelAr, requireReason: a.requireReason })),
    can: {
      // Customer Service side
      follow: rel.includes('cs_followup'),
      // Receiving side
      take: rel.includes('receiving_staff') && card.pending && !t.assigneeUserId && !r.routed,
      assign: rel.includes('receiving_manager') && card.pending,
    },
    side,
    log: await eventsOf('transfer', t._id),
  };
}

// ------------------------------------------------------------------------------------------------
// Actions of both sides
// ------------------------------------------------------------------------------------------------
const RECEIVING_ACTIONS = ['start', 'ask_cs', 'complete', 'return_misrouted'];

export async function transferAction(req: AuthedRequest, id: string, input: CsTransferActionInput) {
  const { t, r } = await load(req, id);
  const rel = relations(req, t, r);
  const code = input.action;
  const receiving = RECEIVING_ACTIONS.includes(code);
  // §6.12: the department updates the handling state and adds the result; closing, answering and withdrawing are
  // Customer Service's — whatever the workflow configuration says.
  if (receiving && !rel.includes('receiving_staff')) throw forbidden('تحديث حالة المعالجة وإضافة النتيجة للقسم المستلم');
  if (!receiving && !rel.includes('cs_followup')) throw forbidden(rel.includes('receiving_staff') ? 'إغلاق الطلب وسحبه وإعادته من صلاحيات خدمة العملاء' : 'التحويل لدى موظف متابعة آخر؛ الإجراء له أو لمدير القسم');
  if (input.result !== undefined && code !== 'complete') throw badRequest('نتيجة المعالجة تُسجل عند الإكمال');
  if (input.attachmentIds?.length && code !== 'complete') throw badRequest('المرفقات تُضاف مع نتيجة المعالجة');
  const def = await getWorkflow(CS_TRANSFER_WORKFLOW);
  const now = new Date();
  const me = String(req.auth.user._id);
  const reason = input.reason?.trim();
  const set: Record<string, unknown> = {};
  if (receiving && !t.assigneeUserId) set.assigneeUserId = req.auth.user._id; // whoever acts first takes it
  if (code === 'complete') {
    if (!input.result?.trim()) throw badRequest('نتيجة المعالجة مطلوبة', [{ path: 'result', message: 'اكتب نتيجة المعالجة' }]);
    Object.assign(set, { result: input.result.trim(), resultAt: now, resultByUserId: req.auth.user._id });
  }
  if (code === 'ask_cs') Object.assign(set, { question: reason, answer: null });
  if (code === 'answer') {
    if (!reason) throw badRequest('اكتب الرد على استفسار القسم', [{ path: 'reason', message: 'الرد مطلوب' }]);
    set.answer = reason;
  }
  // «نسبة الطلبات التي تم تحويلها للقسم الصحيح من أول مرة» [CS §6.11; Q15]: returned by the department as not its own.
  if (code === 'return_misrouted') set.misrouted = { reason, by: 'department', byUserId: req.auth.user._id, at: now };
  if (input.misrouted && code !== 'withdraw') throw badRequest('«قسم غير مختص» يُحدد عند سحب التحويل');
  if (code === 'withdraw') {
    set.withdrawn = true;
    // Customer Service noticed itself that it sent the request to the wrong department [CS §6.11; Q15].
    if (input.misrouted && !t.misrouted?.at) set.misrouted = { reason, by: 'cs', byUserId: req.auth.user._id, at: now };
  }
  if (code === 'send_back') Object.assign(set, { result: null, resultAt: null, resultByUserId: null, sentBackReason: reason });
  const from = t.state as CsTransferState;
  const conversation = await CsConversation.findById(t.conversationId);
  const to = await withTransaction(async (session) => {
    const out = await applyTransition({
      def,
      record: { _id: t._id, number: t.number, state: t.state, stateEnteredAt: t.stateEnteredAt, dueAt: null, closedAt: t.closedAt ?? null },
      recordType: RECORD,
      transition: code,
      actor: actorFrom(req),
      actorRelations: rel,
      payload: { result: input.result?.trim() },
      reason: input.reason,
      departmentId: String(receiving ? t.toDepartmentId : t.fromDepartmentId),
      now,
      session,
      persist: async (fields, s) =>
        (
          await CsTransfer.updateOne(
            { _id: t._id, state: from },
            { $set: { ...fields, ...set }, ...(code === 'complete' && input.attachmentIds?.length ? { $addToSet: { resultAttachmentIds: { $each: input.attachmentIds } } } : {}) },
            { session: s },
          )
        ).modifiedCount === 1,
    });
    const next = out.to as CsTransferState;
    if (code === 'complete' && input.attachmentIds?.length) await claimAttachments(input.attachmentIds, RECORD, String(t._id), req.auth.user._id, session);
    await logEvent(req, { recordType: 'transfer', recordId: t._id, type: code, from: CS_TRANSFER_STATE_AR[from], to: CS_TRANSFER_STATE_AR[next], note: reason || (code === 'complete' ? input.result?.trim() : undefined) }, session);
    await recordAudit(actorFrom(req), { action: 'transition', resource: RESOURCE, resourceId: String(t._id), before: { state: from }, after: { state: next, reason, result: input.result?.trim() } }, session);
    await moveLinkedConversation(req, conversation, t, code, from, session);
    const event = code === 'complete' ? 'result_recorded' : code === 'return_misrouted' ? 'returned' : next === 'closed' ? 'closed' : 'updated';
    await publish({ type: `cs.transfer.${event}`, aggregateType: RECORD, aggregateId: String(t._id), actorUserId: me, payload: { id: String(t._id), number: t.number, toDepartment: t.toDepartmentCode, state: next, transition: code, misrouted: code === 'return_misrouted' || undefined } }, session);
    return next;
  });

  // §6.12 «إشعارات تلقائية عند التحويل والتحديث»
  const followers = [String(t.followUpUserId)];
  const handlers = t.assigneeUserId || set.assigneeUserId ? [String(t.assigneeUserId ?? set.assigneeUserId), ...(await receivingManagers(t.toDepartmentCode))] : await queuePeople(t.toDepartmentCode);
  if (code === 'complete') await tell('cs.transfer.result', followers, t, input.result?.trim(), me);
  else if (code === 'return_misrouted') await tell('cs.transfer.returned', [...followers, ...(await csManagerUserIds())], t, reason, me);
  else if (code === 'send_back') await tell('cs.transfer.sent_back', handlers, t, reason, me);
  else if (receiving) await tell('cs.transfer.updated', followers, t, `${CS_TRANSFER_STATE_AR[to]}${reason ? ` — ${reason}` : ''}`, me);
  else await tell('cs.transfer.updated', handlers, t, `${CS_TRANSFER_STATE_AR[to]}${reason ? ` — ${reason}` : ''}`, me);
  return getTransfer(req, id);
}

/** The conversation follows its transfer: back to «قيد المعالجة» when something returns, «محال لقسم آخر» when it goes out again. */
async function moveLinkedConversation(req: AuthedRequest, c: Row | null, t: Row, code: string, from: CsTransferState, session?: ClientSession) {
  // Only the transfer that is with a department holds the conversation in «محال لقسم آخر»: withdrawing one that was
  // already returned leaves the conversation where it is (it may be with another department by now).
  if (!c || (code === 'withdraw' && !(CS_PENDING_TRANSFER_STATES as readonly string[]).includes(from))) return;
  const note = `${t.number} — ${deptName(t.toDepartmentCode)}`;
  const back = ['complete', 'return_misrouted', 'ask_cs', 'withdraw'].includes(code);
  const out = ['send_back', 'answer'].includes(code);
  if (back && c.state === 'transferred') await moveConversation(c, { code: 'transfer_result', actor: actorFrom(req), relations: ['cs_system'], set: { transferredToCode: null }, req, note }, session);
  else if (out && ['new', 'in_progress', 'awaiting_reply'].includes(c.state)) await moveConversation(c, { code: 'transfer', actor: actorFrom(req), relations: ['cs_system'], set: { transferredToCode: t.toDepartmentCode }, req, note }, session);
}

/**
 * «الأقسام المستلمة»: a member takes a transfer nobody holds; the department's manager assigns it to a member. Where the
 * manager routes (R11 — Sales), only he assigns.
 */
export async function assignTransfer(req: AuthedRequest, id: string, assigneeUserId: string) {
  const { t, r } = await load(req, id);
  const rel = relations(req, t, r);
  const me = String(req.auth.user._id);
  if (!rel.includes('receiving_staff')) throw forbidden('إسناد الطلب للقسم المستلم');
  if (!(CS_PENDING_TRANSFER_STATES as readonly string[]).includes(t.state)) throw badRequest('الطلب ليس لدى القسم الآن');
  if (!rel.includes('receiving_manager') && r.routed) throw forbidden('يوجّه مدير القسم الطلبات المحالة من خدمة العملاء إلى الموظفين');
  if (!rel.includes('receiving_manager') && !(assigneeUserId === me && !t.assigneeUserId)) throw forbidden('إسناد الطلبات لمدير القسم؛ يمكنك استلام طلب غير مسند');
  if (!(await receivingMembers(t.toDepartmentCode)).includes(assigneeUserId)) throw badRequest('الموظف ليس من القسم المستلم', [{ path: 'assigneeUserId', message: 'اختر من موظفي القسم' }]);
  const previous = t.assigneeUserId ? String(t.assigneeUserId) : null;
  if (previous === assigneeUserId) return getTransfer(req, id);
  const names = await userNames([previous, assigneeUserId]);
  await withTransaction(async (session) => {
    const upd = await CsTransfer.updateOne({ _id: t._id, assigneeUserId: t.assigneeUserId ?? null }, { $set: { assigneeUserId } }, { session });
    if (upd.modifiedCount !== 1) throw conflict('تغيّر الموظف المكلّف أثناء العمل، حدّث الصفحة');
    await logEvent(req, { recordType: 'transfer', recordId: t._id, type: previous ? 'reassigned' : assigneeUserId === me ? 'taken' : 'assigned', from: previous ? names.get(previous) : undefined, to: names.get(assigneeUserId) }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: RESOURCE, resourceId: id, before: { assigneeUserId: previous }, after: { assigneeUserId } }, session);
  });
  await tell('cs.transfer.assigned', [assigneeUserId], t, undefined, me);
  return getTransfer(req, id);
}

// ------------------------------------------------------------------------------------------------
// Late transfers [CS §6.12 «إشعارات … عند التأخير»]
// ------------------------------------------------------------------------------------------------
export async function runTransferOverdueJob(now = new Date()): Promise<{ overdue: number }> {
  const today = new Date(now.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
  const rows = await CsTransfer.find({ deletedAt: null, state: { $in: CS_PENDING_TRANSFER_STATES }, targetDate: { $lt: today }, overdueNotifiedAt: null }).limit(500).lean();
  const managers = await csManagerUserIds().catch(() => [] as string[]);
  let overdue = 0;
  for (const t of rows) {
    // Claimed with a conditional update: the follow-up owner and the managers are told once.
    const claim = await CsTransfer.updateOne({ _id: t._id, overdueNotifiedAt: null }, { $set: { overdueNotifiedAt: now } });
    if (claim.modifiedCount !== 1) continue;
    overdue += 1;
    await logEvent(null, { recordType: 'transfer', recordId: t._id, type: 'overdue', note: t.targetDate ?? undefined });
    await publish({ type: 'cs.transfer.overdue', aggregateType: RECORD, aggregateId: String(t._id), payload: { id: String(t._id), number: t.number, toDepartment: t.toDepartmentCode, targetDate: t.targetDate } });
    await tell('cs.transfer.overdue', [String(t.followUpUserId), ...managers, ...(await receivingManagers(t.toDepartmentCode)), ...(t.assigneeUserId ? [String(t.assigneeUserId)] : [])], t as never, deptName(t.toDepartmentCode));
  }
  return { overdue };
}
