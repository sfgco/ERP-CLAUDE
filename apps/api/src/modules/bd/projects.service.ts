import { BD_PROJECT_STATE_AR, PRIORITY_AR, TASK_STATUS_AR, normalizeArabic, type BdProjectInput, type BdProjectListQuery, type BdProjectState, type BdProjectUpdate, type Priority, type TaskStatus } from '@eayni/shared';
import type { FilterQuery } from 'mongoose';
import { withTransaction } from '../../db';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { Task } from '../../core/tasks/model';
import { createSystemTask } from '../../core/tasks/service';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { Department } from '../../core/org/model';
import { riyadhDate } from '../../core/dates/businessDays';
import { spentFacts } from '../finance/share';
import { OID, bdDepartmentId, bdManagerIds, bdReach, requireManager, requireMember, type BdReach } from './access';
import { BdProject, type BdProjectDoc } from './model';
import { activeUserIn, escapeRegex, eventsOf, fileRows, logBdEvent, userNames } from './records';
import { refuse } from './errors';

/**
 * «إدارة المشاريع التطويرية» [BD §4, §1.4; plan §5.1, §7; DECISIONS §35 Q13–Q17]. A BD member opens a project on a
 * concerned department with its responsible employee, dates, a planned budget (planning information only — Q14) and its
 * studies; its stages are tasks in the platform's one store (`source bd_project`), so they show in «مهامي» with the
 * platform's reminders and review step; «نسبة الإنجاز» is computed from them (Q15); an obstacle that stops it makes it
 * «متعثر» until resolved (Q16); the BD manager approves its completion; the approved cost and the spending are Finance's
 * requests linked to it (port P7). Every step is an event; nothing is deleted.
 */
const RT = 'project';
const today = () => riyadhDate(new Date());

/** Who reads a project: BD and the executive all; its responsible employee and the concerned department's manager theirs. */
function circle(r: BdReach): FilterQuery<unknown> | null {
  if (r.member || r.executive) return null;
  return { $or: [{ responsibleUserId: r.userId }, { departmentId: { $in: r.managedDepartmentIds } }] };
}
async function loadVisible(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound('المشروع غير موجود');
  const r = bdReach(req);
  const c = circle(r);
  const p = (await BdProject.findOne({ _id: id, deletedAt: null, ...(c ?? {}) }).lean()) as unknown as BdProjectDoc | null;
  if (!p) throw notFound('المشروع غير موجود');
  return { p, r };
}
/** A BD member or the project's responsible employee (start, obstacles) — 403 before 400. */
export async function requireProjectWorker(req: AuthedRequest, id: string) {
  const { p, r } = await loadVisible(req, id);
  if (!r.member && String(p.responsibleUserId) !== r.userId) throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على المشاريع التطويرية ولا تعدّلها' : 'هذه الخطوة لقسم تطوير الأعمال وللمسؤول عن تنفيذ المشروع');
  return { p, r };
}

export async function stageTasks(projectId: unknown) {
  return Task.find({ 'source.type': 'bd_project', 'source.id': String(projectId), deletedAt: null }).sort({ dueAt: 1, createdAt: 1 }).lean();
}
/** «نسبة الإنجاز — تحديث مستمر» [Q15]: done ÷ every stage not cancelled; a typed figure only while there is no stage. */
export function progressOf(tasks: { status: string }[], manual: { percent?: number | null } | null | undefined) {
  const counted = tasks.filter((t) => t.status !== 'cancelled');
  if (!counted.length) return { percent: manual?.percent ?? 0, from: manual ? ('manual' as const) : ('none' as const) };
  return { percent: Math.round((counted.filter((t) => t.status === 'done').length / counted.length) * 100), from: 'tasks' as const };
}
/** «جديد» turns «جارٍ» as soon as a stage starts (Q16); «متعثر» and «مكتمل» are kept as recorded. */
export function effectiveState(p: { state: string }, tasks: { status: string }[]): BdProjectState {
  if (p.state === 'new' && tasks.some((t) => ['in_progress', 'waiting_review', 'done', 'late'].includes(t.status))) return 'running';
  return p.state as BdProjectState;
}
const lateOf = (p: { endDate: string; state: string }) => p.state !== 'completed' && p.endDate < today();

async function deptNames(ids: unknown[]) {
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  const rows = uniq.length ? await Department.find({ _id: { $in: uniq } }).select('nameAr').lean() : [];
  return new Map(rows.map((d) => [String(d._id), d.nameAr]));
}
function rowOf(p: BdProjectDoc, tasks: { status: string }[], depts: Map<string, string>) {
  const state = effectiveState(p, tasks);
  const progress = progressOf(tasks, p.manualProgress as never);
  return {
    _id: String(p._id),
    number: p.number,
    nameAr: p.nameAr,
    departmentId: String(p.departmentId),
    departmentNameAr: depts.get(String(p.departmentId)) ?? '',
    responsibleUserId: String(p.responsibleUserId),
    responsibleName: p.responsibleName,
    followerName: p.followerName,
    startDate: p.startDate,
    endDate: p.endDate,
    state,
    stateAr: BD_PROJECT_STATE_AR[state],
    late: lateOf({ endDate: p.endDate, state }),
    progress: progress.percent,
    progressFrom: progress.from,
    openObstacles: (p.obstacles ?? []).filter((o) => !o.resolvedAt).length,
    plannedBudgetHalalas: p.plannedBudgetHalalas ?? null,
  };
}

export async function listProjects(req: AuthedRequest, q: BdProjectListQuery) {
  const r = bdReach(req);
  // BD and the executive read every project; anyone else the projects he is responsible for or his department's.
  const c = circle(r);
  const filter: FilterQuery<unknown> = { deletedAt: null, ...(c ?? {}) };
  if (q.state && q.state !== 'running' && q.state !== 'new') filter.state = q.state;
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.q) filter.searchText = { $regex: escapeRegex(normalizeArabic(q.q).toLowerCase()) };
  const all = (await BdProject.find(filter).sort({ endDate: 1, number: -1 }).limit(1000).lean()) as unknown as BdProjectDoc[];
  const tasks = await Task.find({ 'source.type': 'bd_project', 'source.id': { $in: all.map((p) => String(p._id)) }, deletedAt: null }).select('status source').lean();
  const byProject = new Map<string, { status: string }[]>();
  for (const t of tasks) byProject.set(String(t.source?.id), [...(byProject.get(String(t.source?.id)) ?? []), t]);
  const depts = await deptNames(all.map((p) => p.departmentId));
  let rows = all.map((p) => rowOf(p, byProject.get(String(p._id)) ?? [], depts));
  if (q.state) rows = rows.filter((x) => x.state === q.state);
  if (q.late) rows = rows.filter((x) => x.late);
  const counts = Object.fromEntries((['new', 'running', 'stalled', 'completed'] as const).map((s) => [s, rows.filter((x) => x.state === s).length]));
  return { items: rows.slice((q.page - 1) * q.limit, q.page * q.limit), total: rows.length, page: q.page, limit: q.limit, counts, late: rows.filter((x) => x.late).length, canCreate: r.member };
}

export async function getProject(req: AuthedRequest, id: string) {
  const { p, r } = await loadVisible(req, id);
  const tasks = await stageTasks(p._id);
  const depts = await deptNames([p.departmentId, ...tasks.map((t) => t.departmentId)]);
  const assignees = await userNames(tasks.map((t) => t.assigneeId));
  // «الميزانية — التكلفة المعتمدة» [Q14; P7]: Finance's requests linked to the project — approved and paid — never typed here.
  const finance = await spentFacts({ projectRef: { type: 'bd_project', id: String(p._id) } });
  const responsible = String(p.responsibleUserId) === r.userId;
  const state = effectiveState(p, tasks);
  return {
    ...rowOf(p, tasks, depts),
    goal: p.goal,
    manualProgress: p.manualProgress ?? null,
    finance: finance ? { approvedHalalas: finance.approvedHalalas, paidHalalas: finance.paidHalalas, requests: finance.count } : null,
    obstacles: (p.obstacles ?? []).map((o) => ({ seq: o.seq, text: o.text, stops: o.stops, openedAt: o.openedAt, openedByName: o.openedByName, resolvedAt: o.resolvedAt ?? null, resolvedByName: o.resolvedByName ?? '', resolution: o.resolution ?? '' })),
    files: await fileRows(p.attachmentIds ?? []),
    tasks: tasks.map((t) => ({
      _id: String(t._id),
      number: t.number,
      title: t.title,
      assigneeName: assignees.get(String(t.assigneeId)) ?? '',
      departmentNameAr: depts.get(String(t.departmentId)) ?? '',
      status: t.status,
      statusAr: TASK_STATUS_AR[t.status as TaskStatus] ?? t.status,
      priorityAr: PRIORITY_AR[t.priority as Priority] ?? t.priority,
      dueAt: t.dueAt ?? null,
      late: t.status !== 'done' && t.status !== 'cancelled' && !!t.dueAt && t.dueAt < new Date(),
    })),
    events: await eventsOf(RT, p._id),
    can: {
      edit: r.member && state !== 'completed',
      start: (r.member || responsible) && state === 'new',
      obstacle: (r.member || responsible) && state !== 'completed',
      addTask: r.member && state !== 'completed',
      progress: r.member && state !== 'completed' && !tasks.length,
      complete: r.manager && state !== 'completed',
    },
  };
}

// ---- Writes -----------------------------------------------------------------------------------------------------------
async function checkPeople(departmentId: string, responsibleUserId: string) {
  const problems: { path: string; message: string }[] = [];
  const dept = await Department.findOne({ _id: departmentId, deletedAt: null }).select('nameAr').lean();
  if (!dept) problems.push({ path: 'departmentId', message: 'الإدارة المعنية غير موجودة' });
  const responsible = await activeUserIn(responsibleUserId, [departmentId, await bdDepartmentId()]);
  if (!responsible) problems.push({ path: 'responsibleUserId', message: 'المسؤول موظف نشط في الإدارة المعنية أو في تطوير الأعمال' });
  if (problems.length) throw refuse(problems);
  return { dept: dept!, responsible: responsible! };
}

export async function createProject(req: AuthedRequest, input: BdProjectInput) {
  const r = requireMember(req, 'إنشاء مشروع تطويري');
  const { responsible } = await checkPeople(input.departmentId, input.responsibleUserId);
  const attachmentIds = [...new Set(input.attachmentIds)];
  const doc = await withTransaction(async (session) => {
    const number = await nextNumber('bdProject', session ?? undefined);
    const [p] = await BdProject.create(
      [
        {
          number,
          nameAr: input.nameAr,
          goal: input.goal,
          departmentId: input.departmentId,
          responsibleUserId: input.responsibleUserId,
          responsibleName: responsible.displayNameAr,
          followerUserId: r.userId,
          followerName: r.nameAr,
          startDate: input.startDate,
          endDate: input.endDate,
          plannedBudgetHalalas: input.plannedBudgetHalalas ?? null,
          attachmentIds,
          searchText: normalizeArabic([number, input.nameAr, input.goal].join(' ')).toLowerCase(),
        },
      ],
      session ? { session } : {},
    );
    await claimAttachments(attachmentIds, 'bd_project', String(p._id), r.userId, session ?? undefined);
    await logBdEvent({ recordType: RT, recordId: p._id, type: 'created', byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'bd.projects', resourceId: String(p._id), after: { number, departmentId: input.departmentId, responsibleUserId: input.responsibleUserId } }, session ?? undefined);
    return p;
  });
  const managers = await departmentManagerUserIds(input.departmentId);
  await notify({ userIds: [...new Set([input.responsibleUserId, ...managers])].filter((u) => u !== r.userId), type: 'bd.project.created', bodyAr: `${doc.number} — ${doc.nameAr}`, link: `/bd/projects/${doc._id}`, data: { projectId: String(doc._id) } });
  return getProject(req, String(doc._id));
}

const FIELD_AR: Record<string, string> = { nameAr: 'اسم المشروع', goal: 'الهدف', responsibleUserId: 'المسؤول', startDate: 'تاريخ البداية', endDate: 'تاريخ النهاية', plannedBudgetHalalas: 'الميزانية المخططة', attachmentIds: 'المرفقات' };
export async function updateProject(req: AuthedRequest, id: string, input: BdProjectUpdate) {
  const r = requireMember(req, 'تعديل المشروع التطويري');
  const { p } = await loadVisible(req, id);
  if (p.state === 'completed') throw badRequest('المشروع مكتمل: لا يُعدّل بعد اعتماد اكتماله');
  const set: Record<string, unknown> = {};
  const before: Record<string, unknown> = {};
  if (input.responsibleUserId && input.responsibleUserId !== String(p.responsibleUserId)) {
    const { responsible } = await checkPeople(String(p.departmentId), input.responsibleUserId);
    set.responsibleUserId = input.responsibleUserId;
    set.responsibleName = responsible.displayNameAr;
  }
  for (const k of ['nameAr', 'goal', 'startDate', 'endDate'] as const) if (input[k] !== undefined && input[k] !== p[k]) set[k] = input[k];
  if (input.plannedBudgetHalalas !== undefined && input.plannedBudgetHalalas !== p.plannedBudgetHalalas) set.plannedBudgetHalalas = input.plannedBudgetHalalas;
  const start = String(set.startDate ?? p.startDate);
  const end = String(set.endDate ?? p.endDate);
  if (end < start) throw refuse([{ path: 'endDate', message: 'تاريخ النهاية لا يسبق تاريخ البداية' }]);
  const added = (input.attachmentIds ?? []).filter((a) => !(p.attachmentIds ?? []).map(String).includes(a));
  if (!Object.keys(set).length && !added.length) throw badRequest('لا يوجد تعديل: غيّر حقلًا واحدًا على الأقل');
  for (const k of Object.keys(set)) before[k] = (p as Record<string, unknown>)[k] ?? null;
  await withTransaction(async (session) => {
    await BdProject.updateOne({ _id: id }, { $set: { ...set, ...(set.nameAr || set.goal ? { searchText: normalizeArabic([p.number, set.nameAr ?? p.nameAr, set.goal ?? p.goal].join(' ')).toLowerCase() } : {}) }, ...(added.length ? { $addToSet: { attachmentIds: { $each: added } } } : {}) }, session ? { session } : {});
    if (added.length) await claimAttachments(added, 'bd_project', id, r.userId, session ?? undefined);
    const changed = [...Object.keys(set).filter((k) => FIELD_AR[k]), ...(added.length ? ['attachmentIds'] : [])].map((k) => FIELD_AR[k]);
    await logBdEvent({ recordType: RT, recordId: p._id, type: 'updated', note: input.reason, data: { fields: changed, before, after: set, filesAdded: added.length }, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'bd.projects', resourceId: id, before, after: { ...set, reason: input.reason } }, session ?? undefined);
  });
  return getProject(req, id);
}

async function setState(req: AuthedRequest, p: BdProjectDoc, to: BdProjectState, type: string, note: string, extra: Record<string, unknown> = {}) {
  const r = bdReach(req);
  await withTransaction(async (session) => {
    await BdProject.updateOne({ _id: p._id }, { $set: { state: to, stateAt: new Date(), ...extra } }, session ? { session } : {});
    await logBdEvent({ recordType: RT, recordId: p._id, type, note, data: { from: p.state, to }, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'transition', resource: 'bd.projects', resourceId: String(p._id), before: { state: p.state }, after: { state: to } }, session ?? undefined);
  });
}

export async function startProject(req: AuthedRequest, id: string) {
  const { p } = await requireProjectWorker(req, id);
  const state = effectiveState(p, await stageTasks(p._id));
  if (state !== 'new') throw badRequest(`المشروع ${BD_PROJECT_STATE_AR[state]}: يبدأ المشروع الجديد فقط`);
  await setState(req, p, 'running', 'started', '');
  return getProject(req, id);
}

/** «المعوقات — أسباب التأخير» [BD §4; Q16]: an obstacle that stops the project makes it «متعثر». */
export async function addObstacle(req: AuthedRequest, id: string, input: { text: string; stops: boolean }) {
  const { p, r } = await requireProjectWorker(req, id);
  if (p.state === 'completed') throw badRequest('المشروع مكتمل');
  const seq = (p.obstacles ?? []).reduce((m, o) => Math.max(m, o.seq), 0) + 1;
  await withTransaction(async (session) => {
    await BdProject.updateOne({ _id: p._id }, { $push: { obstacles: { seq, text: input.text, stops: input.stops, openedAt: new Date(), openedBy: r.userId, openedByName: r.nameAr } }, ...(input.stops ? { $set: { state: 'stalled', stateAt: new Date() } } : {}) }, session ? { session } : {});
    await logBdEvent({ recordType: RT, recordId: p._id, type: 'obstacle_added', note: input.text, data: { seq, stops: input.stops, from: p.state, to: input.stops ? 'stalled' : p.state }, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'bd.projects', resourceId: id, after: { obstacle: seq, stops: input.stops } }, session ?? undefined);
  });
  if (input.stops) {
    const told = [...new Set([String(p.followerUserId), ...(await bdManagerIds())])].filter((u) => u !== r.userId);
    if (told.length) await notify({ userIds: told, type: 'bd.project.obstacle', bodyAr: `${p.number} — ${p.nameAr}: ${input.text}`, link: `/bd/projects/${p._id}`, data: { projectId: String(p._id), seq } });
  }
  return getProject(req, id);
}

export async function resolveObstacle(req: AuthedRequest, id: string, seq: number, resolution: string) {
  const { p, r } = await requireProjectWorker(req, id);
  const o = (p.obstacles ?? []).find((x) => x.seq === seq);
  if (!o) throw notFound('المعوق غير موجود');
  if (o.resolvedAt) throw badRequest('المعوق معالج من قبل');
  const stillStopped = (p.obstacles ?? []).some((x) => x.seq !== seq && !x.resolvedAt && x.stops);
  const back = p.state === 'stalled' && !stillStopped;
  await withTransaction(async (session) => {
    await BdProject.updateOne(
      { _id: p._id },
      { $set: { 'obstacles.$[o].resolvedAt': new Date(), 'obstacles.$[o].resolvedByName': r.nameAr, 'obstacles.$[o].resolution': resolution, ...(back ? { state: 'running', stateAt: new Date() } : {}) } },
      { arrayFilters: [{ 'o.seq': seq }], ...(session ? { session } : {}) },
    );
    await logBdEvent({ recordType: RT, recordId: p._id, type: 'obstacle_resolved', note: resolution, data: { seq, to: back ? 'running' : p.state }, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'bd.projects', resourceId: id, after: { obstacleResolved: seq } }, session ?? undefined);
  });
  return getProject(req, id);
}

/** A typed «نسبة الإنجاز» with its reason, only while the project has no stage task (Q15; IT's precedent). */
export async function setManualProgress(req: AuthedRequest, id: string, input: { percent: number; reason: string }) {
  const r = requireMember(req, 'تحديث نسبة الإنجاز');
  const { p } = await loadVisible(req, id);
  if ((await stageTasks(p._id)).some((t) => t.status !== 'cancelled')) throw badRequest('نسبة الإنجاز تُحسب من مراحل المشروع: لا تُكتب يدويًا ما دامت له مراحل');
  if (p.state === 'completed') throw badRequest('المشروع مكتمل');
  await withTransaction(async (session) => {
    await BdProject.updateOne({ _id: p._id }, { $set: { manualProgress: { percent: input.percent, reason: input.reason, byName: r.nameAr, at: new Date() } } }, session ? { session } : {});
    await logBdEvent({ recordType: RT, recordId: p._id, type: 'progress', note: input.reason, data: { percent: input.percent }, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'bd.projects', resourceId: id, after: { manualProgress: input.percent, reason: input.reason } }, session ?? undefined);
  });
  return getProject(req, id);
}

/** «مكتمل» [Q16]: every stage done and the BD manager's approval. */
export async function completeProject(req: AuthedRequest, id: string, note?: string) {
  const r = requireManager(req, 'اعتماد اكتمال المشروع');
  const { p } = await loadVisible(req, id);
  if (p.state === 'completed') throw badRequest('المشروع مكتمل من قبل');
  const tasks = (await stageTasks(p._id)).filter((t) => t.status !== 'cancelled');
  const open = tasks.filter((t) => t.status !== 'done');
  if (open.length) throw badRequest(`لا يكتمل المشروع قبل إنجاز مراحله: ${open.length} مرحلة لم تنجز`);
  if (!tasks.length && (p.manualProgress?.percent ?? 0) < 100) throw badRequest('لا يكتمل المشروع قبل إنجاز مراحله: أضف مراحله أو سجّل نسبة إنجاز 100٪ بسببها');
  if ((p.obstacles ?? []).some((o) => !o.resolvedAt && o.stops)) throw badRequest('عالج المعوقات المفتوحة قبل اعتماد الاكتمال');
  await setState(req, p, 'completed', 'completed', note ?? '', { completedAt: new Date(), completionApprovedByName: r.nameAr });
  await notify({ userIds: [String(p.responsibleUserId), String(p.followerUserId)].filter((u) => u !== r.userId), type: 'bd.project.completed', bodyAr: `${p.number} — ${p.nameAr}`, link: `/bd/projects/${p._id}`, data: { projectId: String(p._id) } });
  return getProject(req, id);
}

/** «المهام — مراحل تنفيذ المشروع» [BD §4; Q17]: a stage is a task in the platform's one store, assigned on BD's behalf. */
export async function addStageTask(req: AuthedRequest, id: string, input: { title: string; description?: string; assigneeUserId: string; dueDate: string; priority: Priority }) {
  const r = requireMember(req, 'إضافة مرحلة للمشروع');
  const { p } = await loadVisible(req, id);
  if (p.state === 'completed') throw badRequest('المشروع مكتمل');
  const assignee = await activeUserIn(input.assigneeUserId, [String(p.departmentId), await bdDepartmentId()]);
  if (!assignee) throw refuse([{ path: 'assigneeUserId', message: 'المكلّف موظف نشط في الإدارة المعنية أو في تطوير الأعمال' }]);
  const task = await createSystemTask({
    title: input.title,
    description: input.description,
    assigneeId: input.assigneeUserId,
    assignerId: r.userId,
    departmentId: String(assignee.departmentId),
    priority: input.priority,
    dueAt: new Date(`${input.dueDate}T16:00:00+03:00`),
    source: { type: 'bd_project', id: String(p._id), label: `${p.number} — ${p.nameAr}` },
    actor: actorFrom(req),
  });
  await logBdEvent({ recordType: RT, recordId: p._id, type: 'task_added', note: input.title, data: { taskId: String(task._id), number: task.number }, byUserId: r.userId, byName: r.nameAr });
  return getProject(req, id);
}

/** Files of a project and Finance's link to it (P7): BD, the executive, its responsible, the concerned manager, Finance. */
export async function canReadProject(req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const r = bdReach(req);
  const codes = req.auth.roleCodes ?? [];
  if (r.member || r.executive || codes.includes('finance_staff') || codes.includes('finance_manager')) return !!(await BdProject.exists({ _id: id, deletedAt: null }));
  return !!(await BdProject.exists({ _id: id, deletedAt: null, $or: [{ responsibleUserId: r.userId }, { departmentId: { $in: r.managedDepartmentIds } }] }));
}
export async function resolveProject(idOrNumber: string) {
  const p = await BdProject.findOne({ deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] }).select('number nameAr').lean();
  return p ? { id: String(p._id), label: `${p.number} — ${p.nameAr}` } : null;
}

/** BD's development projects past their end date and not complete — for the late-work alert (port P4, read by Governance). */
export async function lateProjects(day: string, cap = 500) {
  return BdProject.find({ deletedAt: null, state: { $ne: 'completed' }, endDate: { $lt: day } }).select('number nameAr departmentId endDate').limit(cap).lean();
}
