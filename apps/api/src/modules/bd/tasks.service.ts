import { BD_TASK_SOURCE_TYPES, PRIORITY_AR, TASK_STATUS_AR, type BdTaskInput, type BdTaskListQuery, type Priority, type TaskStatus } from '@eayni/shared';
import type { FilterQuery } from 'mongoose';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { Task } from '../../core/tasks/model';
import { createSystemTask } from '../../core/tasks/service';
import { resolveRecord } from '../../core/records/resolvers';
import { Department } from '../../core/org/model';
import { bdDepartmentId, bdUserIds, requireMember, requireReader } from './access';
import { activeUserIn, logBdEvent, userNames } from './records';
import { refuse } from './errors';

/**
 * «إدارة المهام — الإسناد والمتابعة» [BD §1.4, §1.7; plan §8.1; DECISIONS §35 Q17, Q18]. Every BD assignment is a task in
 * the platform's one store (port P6): a project's stage, a plan's activity, the follow-up of an opportunity, a risk or a
 * recommendation — or none. It shows in the assignee's «مهامي» with the platform's reminders; the assignee submits it for
 * review with a note and proof, and the BD member who assigned it approves or returns it (the core review step). A BD member
 * may assign any active employee of the concerned department (Governance's Q4 rule), not only his own department's.
 */
const OPEN = ['new', 'in_progress', 'waiting_review', 'late'];

/** BD's tasks: linked to a BD record, or assigned by a member of BD. */
async function bdTasksFilter(): Promise<FilterQuery<unknown>> {
  return { deletedAt: null, $or: [{ 'source.type': { $in: [...BD_TASK_SOURCE_TYPES] } }, { assignerId: { $in: await bdUserIds() } }] };
}

export async function listBdTasks(req: AuthedRequest, q: BdTaskListQuery) {
  requireReader(req, 'إدارة المهام');
  const base = await bdTasksFilter();
  const now = new Date();
  const views: Record<string, FilterQuery<unknown>> = {
    open: { status: { $in: OPEN } },
    waiting_review: { status: 'waiting_review' },
    late: { status: { $in: OPEN }, $or: [{ status: 'late' }, { dueAt: { $ne: null, $lt: now } }] },
    done: { status: 'done' },
    all: {},
  };
  const filter: FilterQuery<unknown> = { $and: [base, views[q.view ?? 'open']] };
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.sourceType) filter['source.type'] = q.sourceType;
  const [rows, total, counts] = await Promise.all([
    Task.find(filter).sort({ dueAt: 1, createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Task.countDocuments(filter),
    Promise.all((['open', 'waiting_review', 'late', 'done'] as const).map(async (v) => [v, await Task.countDocuments({ $and: [base, views[v]] })] as const)),
  ]);
  const [people, depts] = await Promise.all([
    userNames(rows.flatMap((t) => [t.assigneeId, t.assignerId])),
    Department.find({ _id: { $in: rows.map((t) => t.departmentId) } }).select('nameAr').lean(),
  ]);
  const dn = new Map(depts.map((d) => [String(d._id), d.nameAr]));
  return {
    counts: Object.fromEntries(counts),
    total,
    page: q.page,
    limit: q.limit,
    items: rows.map((t) => ({
      _id: String(t._id),
      number: t.number,
      title: t.title,
      assigneeName: people.get(String(t.assigneeId)) ?? '',
      assignerName: people.get(String(t.assignerId)) ?? '',
      departmentNameAr: dn.get(String(t.departmentId)) ?? '',
      status: t.status,
      statusAr: TASK_STATUS_AR[t.status as TaskStatus] ?? t.status,
      priority: t.priority,
      priorityAr: PRIORITY_AR[t.priority as Priority] ?? t.priority,
      dueAt: t.dueAt ?? null,
      late: OPEN.includes(t.status) && !!t.dueAt && t.dueAt < now,
      source: t.source?.type ? { type: t.source.type, id: t.source.id, label: t.source.label ?? '' } : null,
    })),
  };
}

/** «إسناد المهام»: a task to an active employee of the chosen department, on BD's behalf (P6). */
export async function createBdTask(req: AuthedRequest, input: BdTaskInput) {
  const r = requireMember(req, 'إسناد المهام');
  const problems: { path: string; message: string }[] = [];
  const dept = await Department.findOne({ _id: input.departmentId, deletedAt: null }).select('nameAr').lean();
  if (!dept) problems.push({ path: 'departmentId', message: 'الإدارة غير موجودة' });
  const assignee = dept ? await activeUserIn(input.assigneeUserId, [input.departmentId, await bdDepartmentId()]) : null;
  if (dept && !assignee) problems.push({ path: 'assigneeUserId', message: 'المكلّف موظف نشط في الإدارة المختارة' });
  if (!!input.sourceType !== !!input.sourceId) problems.push({ path: 'sourceId', message: 'اختر السجل المرتبط ونوعه معًا' });
  const source = input.sourceType && input.sourceId ? await resolveRecord(input.sourceType, input.sourceId, req) : null;
  if (input.sourceType && input.sourceId && !source) problems.push({ path: 'sourceId', message: 'السجل المرتبط غير موجود' });
  if (problems.length) throw refuse(problems);
  const task = await createSystemTask({
    title: input.title,
    description: input.description,
    assigneeId: input.assigneeUserId,
    assignerId: r.userId,
    departmentId: String(assignee!.departmentId),
    priority: input.priority,
    dueAt: new Date(`${input.dueDate}T16:00:00+03:00`),
    ...(source && input.sourceType ? { source: { type: input.sourceType, id: source.id, label: source.label } } : {}),
    actor: actorFrom(req),
  });
  if (source && input.sourceType) await logBdEvent({ recordType: input.sourceType.replace(/^bd_/, ''), recordId: source.id, type: 'task_added', note: input.title, data: { taskId: String(task._id), number: task.number }, byUserId: r.userId, byName: r.nameAr });
  return { _id: String(task._id), number: task.number, title: task.title, status: task.status, statusAr: TASK_STATUS_AR[task.status as TaskStatus] };
}
