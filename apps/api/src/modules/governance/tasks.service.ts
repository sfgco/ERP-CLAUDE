import {
  GOV_ASSIGNEE_STATE_AR,
  GOV_PRIORITY_AR,
  GOV_TASK_EVENT_AR,
  GOV_TASK_STATUS_AR,
  normalizeArabic,
  type GovAssigneeState,
  type GovPriority,
  type GovReplyInput,
  type GovTaskInput,
  type GovTaskListQuery,
  type GovTaskStatus,
} from '@eayni/shared';
import type { QueryFilter, Types } from 'mongoose';
import { withTransaction } from '../../db';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { Attachment } from '../../core/files/model';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import type { WorkItem } from '../../core/tasks/service';
import { GovEvent, GovTask, type GovTaskDoc } from './model';
import { OID, departmentNames, govReach, logEvent, requireMember, type GovReach } from './access';
import { refuse } from './errors';
import { acknowledgmentsOf, managesDepartment } from './acknowledgments.service';
import { departmentManagerUserIds } from '../../core/tasks/jobs';

/**
 * Governance tasks [GOV §1.8, §1.9, §3; docs/GOV_PLAN.md §5; DECISIONS §34 Q2–Q9]. One task, one number `GTK-…`, one or
 * more responsible employees of the chosen department; each replies with proof; Governance approves each reply; the
 * task is «مكتملة» when every reply is approved; «متأخرة» is computed from the due date. The task shows in each
 * responsible's «مهامي» through a work source — it is never copied into core tasks (plan §3).
 */

const today = (now = new Date()) => riyadhDate(now);
/** «حالة المهمة» [GOV §3] from the stored stage and the due date. */
export function statusOf(t: Pick<GovTaskDoc, 'stage' | 'dueDate'>, now = new Date()): GovTaskStatus {
  if (t.stage === 'completed') return 'completed';
  if (t.dueDate < today(now)) return 'late';
  return t.stage === 'in_progress' ? 'in_progress' : 'new';
}
/** The stage the responsible employees put the task in (plan §5.2). */
export function stageOf(assignees: { state: string }[]): 'new' | 'in_progress' | 'completed' {
  if (assignees.length && assignees.every((a) => a.state === 'approved')) return 'completed';
  return assignees.some((a) => a.state !== 'new') ? 'in_progress' : 'new';
}
/** The end of the due date (Riyadh) — what «مهامي» sorts by. */
const dueAt = (day: string) => new Date(`${day}T23:59:59.999+03:00`);

const searchTextOf = (parts: (string | undefined | null)[]) => normalizeArabic(parts.filter(Boolean).join(' ')).toLowerCase();

async function fileRows(ids: unknown[]) {
  const uniq = [...new Set((ids ?? []).map(String))];
  if (!uniq.length) return [];
  const rows = await Attachment.find({ _id: { $in: uniq } }).select('originalName size mimeType').lean();
  const byId = new Map(rows.map((a) => [String(a._id), a]));
  return uniq.map((id) => ({ attachmentId: id, fileName: byId.get(id)?.originalName ?? '', size: byId.get(id)?.size ?? 0, mimeType: byId.get(id)?.mimeType ?? '' }));
}

// ---- Who may read a task -------------------------------------------------------------------------------------
function isAssignee(t: Pick<GovTaskDoc, 'assignees'>, userId: string) {
  return t.assignees.some((a) => String(a.userId) === userId);
}
/**
 * Governance and the executive read every task; a responsible employee reads his own; R13 (Q46): the managers of the
 * task's department read it too, to acknowledge it — they do not answer it. Anyone else gets 404.
 */
async function loadVisible(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound('المهمة غير موجودة');
  const t = await GovTask.findById(id).lean();
  const r = govReach(req);
  if (!t || !(r.member || r.executive || isAssignee(t as never, r.userId) || managesDepartment(r, t.departmentId))) throw notFound('المهمة غير موجودة');
  return { t: t as unknown as GovTaskDoc & { _id: Types.ObjectId }, r };
}
/** The responsible gate (403 before 400): only a responsible employee of the task answers it. */
export async function requireAssignee(req: AuthedRequest, id: string) {
  const { t, r } = await loadVisible(req, id);
  // A Governance member reads the task but answers only his own part: 403 with the reason.
  if (!isAssignee(t, r.userId)) throw forbidden('الرد على المهمة للموظف المسؤول عنها فقط');
  return { t, r };
}

// ---- The views ------------------------------------------------------------------------------------------------
export function rowOf(t: GovTaskDoc & { _id: Types.ObjectId }, names: Map<string, string>, viewer: GovReach, now = new Date()) {
  const status = statusOf(t, now);
  const mine = t.assignees.find((a) => String(a.userId) === viewer.userId);
  return {
    _id: String(t._id),
    number: t.number,
    title: t.title,
    departmentId: String(t.departmentId),
    departmentNameAr: names.get(String(t.departmentId)) ?? '',
    priority: t.priority,
    priorityAr: GOV_PRIORITY_AR[t.priority as GovPriority],
    assignedAt: t.assignedAt,
    dueDate: t.dueDate,
    status,
    statusAr: GOV_TASK_STATUS_AR[status],
    late: status === 'late',
    assignees: t.assignees.map((a) => ({ userId: String(a.userId), nameAr: a.nameAr, state: a.state, stateAr: GOV_ASSIGNEE_STATE_AR[a.state as GovAssigneeState] })),
    approvedCount: t.assignees.filter((a) => a.state === 'approved').length,
    awaitingApproval: t.assignees.filter((a) => a.state === 'replied').length,
    myState: mine ? mine.state : null,
    createdByName: t.createdByName,
    completedAt: t.completedAt ?? null,
  };
}

async function taskView(t: GovTaskDoc & { _id: Types.ObjectId }, viewer: GovReach) {
  const names = await departmentNames([t.departmentId]);
  const governance = viewer.member || viewer.executive;
  const assignees = await Promise.all(
    t.assignees
      // A responsible employee sees his own reply; the others are listed by name and state only (plan §5.3).
      .map(async (a) => {
        const own = String(a.userId) === viewer.userId;
        const full = governance || own;
        return {
          userId: String(a.userId),
          nameAr: a.nameAr,
          state: a.state,
          stateAr: GOV_ASSIGNEE_STATE_AR[a.state as GovAssigneeState],
          startedAt: a.startedAt ?? null,
          reply: full && a.reply?.at ? { text: a.reply.text ?? '', at: a.reply.at, files: await fileRows(a.reply.attachmentIds ?? []) } : null,
          approvedByName: full ? (a.approvedByName ?? null) : null,
          approvedAt: full ? (a.approvedAt ?? null) : null,
          returnReason: full ? (a.returnReason ?? null) : null,
          canApprove: viewer.member && a.state === 'replied' && String(a.userId) !== viewer.userId,
        };
      }),
  );
  const events = await GovEvent.find({ recordType: 'task', recordId: t._id, ...(governance ? {} : { $or: [{ userId: null }, { userId: viewer.userId }] }) })
    .sort({ at: 1 })
    .lean();
  const mine = t.assignees.find((a) => String(a.userId) === viewer.userId);
  // R13: the managers' «مقروء — تم الاطلاع», read by Governance, the executive and the department's managers.
  const manager = managesDepartment(viewer, t.departmentId);
  const acks = governance || manager ? await acknowledgmentsOf('task', t._id) : [];
  return {
    ...rowOf(t, names, viewer),
    details: t.details,
    acknowledgments: acks.map((a) => ({ userId: a.userId, nameAr: a.nameAr, at: a.at })),
    files: await fileRows(t.attachmentIds ?? []),
    assignees,
    events: events.map((e) => ({ type: e.type, typeAr: GOV_TASK_EVENT_AR[e.type] ?? e.type, userId: e.userId ? String(e.userId) : null, note: e.note ?? '', byName: e.byName ?? '', at: e.at })),
    can: {
      start: !!mine && ['new', 'returned'].includes(mine.state),
      reply: !!mine && ['new', 'in_progress', 'returned'].includes(mine.state),
      approve: viewer.member,
      acknowledge: manager && !acks.some((a) => a.userId === viewer.userId),
    },
  };
}

// ---- «إسناد المهام» [GOV §1.8, §2, §3] -------------------------------------------------------------------------
export async function createTask(req: AuthedRequest, input: GovTaskInput) {
  const r = requireMember(req, 'إسناد المهام');
  const dept = await Department.findOne({ _id: input.departmentId, deletedAt: null, active: { $ne: false } }).select('nameAr').lean();
  if (!dept) throw refuse([{ path: 'departmentId', message: 'الإدارة غير موجودة' }]);
  const ids = [...new Set(input.assigneeUserIds)];
  const people = await User.find({ _id: { $in: ids }, deletedAt: null }).select('displayNameAr departmentId status').lean();
  const byId = new Map(people.map((u) => [String(u._id), u]));
  const problems: { path: string; message: string }[] = [];
  ids.forEach((id, i) => {
    const u = byId.get(id);
    if (!u || u.status !== 'active') problems.push({ path: `assigneeUserIds.${i}`, message: 'الموظف غير موجود أو حسابه غير نشط' });
    // Q4: the responsible employees belong to the chosen department (the list is filtered by it).
    else if (String(u.departmentId) !== input.departmentId) problems.push({ path: `assigneeUserIds.${i}`, message: `${u.displayNameAr} ليس من موظفي ${dept.nameAr}` });
  });
  if (input.dueDate < today()) problems.push({ path: 'dueDate', message: 'تاريخ التسليم لا يسبق اليوم' });
  if (problems.length) throw refuse(problems);
  const attachmentIds = [...new Set(input.attachmentIds)];
  const now = new Date();
  const doc = await withTransaction(async (session) => {
    const number = await nextNumber('govTask', session ?? undefined);
    const [created] = await GovTask.create(
      [
        {
          number,
          title: input.title,
          departmentId: input.departmentId,
          assignees: ids.map((id) => ({ userId: id, nameAr: byId.get(id)!.displayNameAr, state: 'new' })),
          details: input.details,
          attachmentIds,
          priority: input.priority,
          assignedAt: now,
          dueDate: input.dueDate,
          stage: 'new',
          createdBy: r.userId,
          createdByName: r.nameAr,
          searchText: searchTextOf([number, input.title, input.details, ...ids.map((id) => byId.get(id)!.displayNameAr)]),
        },
      ],
      session ? { session } : {},
    );
    await claimAttachments(attachmentIds, 'gov_task', String(created._id), r.userId, session ?? undefined);
    await logEvent({ recordType: 'task', recordId: created._id, type: 'created', byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'governance.tasks', resourceId: String(created._id), after: { number, departmentId: input.departmentId, assignees: ids.length, priority: input.priority, dueDate: input.dueDate } }, session ?? undefined);
    return created;
  });
  await notify({ userIds: ids, type: 'gov.task.assigned', bodyAr: `${doc.number} — ${doc.title}`, link: `/governance/tasks/${doc._id}`, data: { taskId: String(doc._id) } });
  // R13 (Q46): the department's managers are told too, for their «مقروء» — not the ones already named, not the sender.
  const managers = (await departmentManagerUserIds(input.departmentId)).filter((u) => !ids.includes(u) && u !== r.userId);
  await notify({ userIds: managers, type: 'gov.task.department', bodyAr: `${doc.number} — ${doc.title}`, link: `/governance/tasks/${doc._id}`, data: { taskId: String(doc._id) } });
  return taskView(doc.toObject() as never, r);
}

// ---- Lists [GOV §2 «متابعة المهام»] ------------------------------------------------------------------------------
function statusFilter(status: GovTaskStatus | undefined, now = new Date()): QueryFilter<unknown> {
  const d = today(now);
  switch (status) {
    case 'completed':
      return { stage: 'completed' };
    case 'late':
      return { stage: { $ne: 'completed' }, dueDate: { $lt: d } };
    case 'in_progress':
      return { stage: 'in_progress', dueDate: { $gte: d } };
    case 'new':
      return { stage: 'new', dueDate: { $gte: d } };
    default:
      return {};
  }
}

export async function listTasks(req: AuthedRequest, q: GovTaskListQuery) {
  const r = govReach(req);
  const governance = r.member || r.executive;
  const filter: QueryFilter<unknown> = { ...statusFilter(q.status) };
  // Anyone else reads only the tasks he is responsible for («مهامي»).
  if (!governance || q.mine) filter['assignees.userId'] = r.userId;
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.assigneeUserId) filter['assignees.userId'] = governance ? q.assigneeUserId : r.userId;
  if (q.priority) filter.priority = q.priority;
  if (q.from || q.to) filter.assignedAt = { ...(q.from ? { $gte: new Date(`${q.from}T00:00:00+03:00`) } : {}), ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999+03:00`) } : {}) };
  if (q.q) filter.searchText = { $regex: normalizeArabic(q.q).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') };
  const [rows, total] = await Promise.all([
    GovTask.find(filter)
      .sort({ assignedAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    GovTask.countDocuments(filter),
  ]);
  const names = await departmentNames(rows.map((t) => t.departmentId));
  return { items: rows.map((t) => rowOf(t as never, names, r)), total, page: q.page, limit: q.limit };
}

export async function getTask(req: AuthedRequest, id: string) {
  const { t, r } = await loadVisible(req, id);
  return taskView(t, r);
}

// ---- «رد الموظف» [GOV §3; Q6, Q7] --------------------------------------------------------------------------------
/** Moves one responsible's state with a guard on his current state, so two clicks never both pass. */
async function moveAssignee(taskId: unknown, userId: string, from: GovAssigneeState[], set: Record<string, unknown>) {
  const res = await GovTask.findOneAndUpdate(
    { _id: taskId, assignees: { $elemMatch: { userId, state: { $in: from } } } },
    { $set: Object.fromEntries(Object.entries(set).map(([k, v]) => [`assignees.$[a].${k}`, v])) },
    { returnDocument: 'after', arrayFilters: [{ 'a.userId': userId, 'a.state': { $in: from } }] },
  );
  if (!res) return null;
  const stage = stageOf(res.assignees);
  if (stage !== res.stage) {
    res.stage = stage;
    if (stage === 'completed') res.completedAt = new Date();
    await res.save();
  }
  return res;
}

export async function startTask(req: AuthedRequest, id: string) {
  const { t, r } = await requireAssignee(req, id);
  const moved = await moveAssignee(t._id, r.userId, ['new', 'returned'], { state: 'in_progress', startedAt: new Date() });
  if (!moved) throw conflict('بدأت تنفيذ المهمة من قبل أو أرسلت ردك');
  await logEvent({ recordType: 'task', recordId: t._id, type: 'started', userId: r.userId, byUserId: r.userId, byName: r.nameAr });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'governance.tasks', resourceId: String(t._id), after: { number: t.number, started: r.userId } });
  return taskView(moved.toObject() as never, r);
}

export async function replyTask(req: AuthedRequest, id: string, input: GovReplyInput) {
  const { t, r } = await requireAssignee(req, id);
  const mine = t.assignees.find((a) => String(a.userId) === r.userId)!;
  if (mine.state === 'replied') throw conflict('ردك بانتظار اعتماد قسم الحوكمة والرقابة');
  if (mine.state === 'approved') throw conflict('اعتُمد إنجازك لهذه المهمة');
  const attachmentIds = [...new Set(input.attachmentIds)];
  const now = new Date();
  const moved = await withTransaction(async (session) => {
    await claimAttachments(attachmentIds, 'gov_task', String(t._id), r.userId, session ?? undefined);
    const res = await GovTask.findOneAndUpdate(
      { _id: t._id, assignees: { $elemMatch: { userId: r.userId, state: { $in: ['new', 'in_progress', 'returned'] } } } },
      { $set: { 'assignees.$[a].state': 'replied', 'assignees.$[a].reply': { text: input.text, attachmentIds, at: now }, 'assignees.$[a].startedAt': mine.startedAt ?? now } },
      { returnDocument: 'after', arrayFilters: [{ 'a.userId': r.userId }], ...(session ? { session } : {}) },
    );
    if (!res) throw conflict('تغيّرت حالة ردك، أعد فتح المهمة');
    if (res.stage === 'new') {
      res.stage = 'in_progress';
      await res.save(session ? { session } : {});
    }
    await logEvent({ recordType: 'task', recordId: t._id, type: 'replied', userId: r.userId, note: input.text, attachmentIds, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'governance.tasks', resourceId: String(t._id), after: { number: t.number, replied: r.userId, files: attachmentIds.length } }, session ?? undefined);
    return res;
  });
  await notify({ userIds: [String(t.createdBy)], type: 'gov.task.replied', bodyAr: `${t.number} — ${r.nameAr}`, link: `/governance/tasks/${t._id}`, data: { taskId: String(t._id) } });
  return taskView(moved.toObject() as never, r);
}

// ---- «اعتماد الإنجاز — من قسم الحوكمة» [GOV §3; Q2, Q7] ----------------------------------------------------------
async function decisionTarget(req: AuthedRequest, id: string, userId: string, step: string) {
  const r = requireMember(req, step);
  if (!OID.test(id)) throw notFound('المهمة غير موجودة');
  const t = (await GovTask.findById(id).lean()) as unknown as (GovTaskDoc & { _id: Types.ObjectId }) | null;
  if (!t) throw notFound('المهمة غير موجودة');
  const a = t.assignees.find((x) => String(x.userId) === userId);
  if (!a) throw notFound('الموظف ليس من المسؤولين عن هذه المهمة');
  if (userId === r.userId) throw forbidden('لا تعتمد ردك على مهمة أنت مسؤول عنها: يعتمده عضو آخر في قسم الحوكمة والرقابة');
  return { r, t, a };
}
/** The gate of approve / return (403 before 400). */
export async function requireDecider(req: AuthedRequest, id: string, userId: string) {
  await decisionTarget(req, id, userId, 'اعتماد الإنجاز');
}

export async function approveReply(req: AuthedRequest, id: string, userId: string, note?: string) {
  const { r, t, a } = await decisionTarget(req, id, userId, 'اعتماد الإنجاز');
  if (a.state !== 'replied') throw conflict(a.state === 'approved' ? 'اعتُمد إنجاز هذا الموظف من قبل' : 'لا يوجد رد بانتظار الاعتماد من هذا الموظف');
  const moved = await moveAssignee(t._id, userId, ['replied'], { state: 'approved', approvedBy: r.userId, approvedByName: r.nameAr, approvedAt: new Date() });
  if (!moved) throw conflict('تغيّرت حالة الرد، أعد فتح المهمة');
  await logEvent({ recordType: 'task', recordId: t._id, type: 'approved', userId, note, byUserId: r.userId, byName: r.nameAr });
  await recordAudit(actorFrom(req), { action: 'approve', resource: 'governance.tasks', resourceId: String(t._id), after: { number: t.number, approved: userId, completed: moved.stage === 'completed' } });
  await notify({ userIds: [userId], type: 'gov.task.approved', bodyAr: `${t.number} — ${t.title}`, link: `/governance/tasks/${t._id}`, data: { taskId: String(t._id) } });
  return taskView(moved.toObject() as never, r);
}

export async function returnReply(req: AuthedRequest, id: string, userId: string, reason: string) {
  const { r, t, a } = await decisionTarget(req, id, userId, 'إعادة الرد للاستكمال');
  if (a.state !== 'replied') throw conflict('لا يوجد رد بانتظار الاعتماد من هذا الموظف');
  const moved = await moveAssignee(t._id, userId, ['replied'], { state: 'returned', returnReason: reason });
  if (!moved) throw conflict('تغيّرت حالة الرد، أعد فتح المهمة');
  await logEvent({ recordType: 'task', recordId: t._id, type: 'returned', userId, note: reason, byUserId: r.userId, byName: r.nameAr });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'governance.tasks', resourceId: String(t._id), after: { number: t.number, returned: userId } });
  await notify({ userIds: [userId], type: 'gov.task.returned', bodyAr: `${t.number} — ${reason}`, link: `/governance/tasks/${t._id}`, data: { taskId: String(t._id) } });
  return taskView(moved.toObject() as never, r);
}

// ---- «مهامي» [EP §10; Q9] -----------------------------------------------------------------------------------------
export async function govTaskWorkItems(req: AuthedRequest): Promise<WorkItem[]> {
  const me = String(req.auth.user._id);
  const rows = await GovTask.find({ stage: { $ne: 'completed' }, assignees: { $elemMatch: { userId: me, state: { $in: ['new', 'in_progress', 'returned'] } } } })
    .sort({ dueDate: 1 })
    .limit(100)
    .lean();
  const now = new Date();
  return rows.map((t) => {
    const a = t.assignees.find((x) => String(x.userId) === me)!;
    const late = t.dueDate < today(now);
    return {
      id: String(t._id),
      source: 'gov_task',
      number: t.number,
      titleAr: t.title,
      kindAr: 'مهمة من الحوكمة والرقابة',
      dueAt: dueAt(t.dueDate),
      stateAr: late ? GOV_TASK_STATUS_AR.late : GOV_ASSIGNEE_STATE_AR[a.state as GovAssigneeState],
      link: `/governance/tasks/${t._id}`,
      late,
    };
  });
}

/** Files of a task: Governance, the executive and the task's responsible employees. */
export async function canReadTaskFiles(req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const r = govReach(req);
  if (r.member || r.executive) return !!(await GovTask.exists({ _id: id }));
  return !!(await GovTask.exists({ _id: id, $or: [{ 'assignees.userId': r.userId }, { departmentId: { $in: r.managedDepartmentIds } }] }));
}
