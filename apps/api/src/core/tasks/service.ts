import type { ClientSession, QueryFilter, Types } from 'mongoose';
import { OPEN_TASK_STATUSES, type CreateTaskInput, type ModuleTaskSourceType, type TaskSourceType, type TaskStatus } from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../http/errors';
import { SYSTEM_ACTOR, actorFrom, type Actor, type AuthedRequest } from '../http/context';
import { recordAudit } from '../audit/service';
import { nextNumber } from '../numbering/service';
import { notify } from '../notifications/service';
import { publish } from '../outbox/service';
import { scopeFilter } from '../rbac/scope';
import { effectivePermission } from '../rbac/service';
import { registerRecordAccess } from '../access/registry';
import { registerRecordResolver, resolveRecord } from '../records/resolvers';
import { registerNumberLookup, singleHit } from '../records/numberSearch';
import { registerCalendarSource } from '../calendar/sources';
import { claimAttachments } from '../files/service';
import { withTransaction, type FieldsOf, type Id } from '../../db';
import type { RoleAssignment } from '@eayni/shared';
import { Task, TaskEvent, type TaskDoc } from './model';

export const TASK_SCOPE_FIELDS = {
  ownerFields: ['assigneeId', 'assignerId'],
  departmentField: 'departmentId',
};

// ------------------------------------------------------------------------------------------------
// Who can be assigned what. The employee record lives in the HR module; HR registers the directory.
// Default (before HR registers, e.g. core-only tests): the user account itself.
// ------------------------------------------------------------------------------------------------
export interface AssigneeInfo {
  userId: string;
  employeeId?: string;
  fullNameAr?: string;
  departmentId?: string;
  /** User id of the direct manager (org chart). */
  managerUserId?: string;
  /** On duty: may receive work. */
  active: boolean;
}
export interface AssigneeDirectory {
  lookup(userId: string): Promise<AssigneeInfo | null>;
}
let directory: AssigneeDirectory = {
  async lookup(userId) {
    const { User } = await import('../auth/model');
    const u = await User.findById(userId).select('departmentId status displayNameAr').lean();
    if (!u) return null;
    return {
      userId,
      fullNameAr: u.displayNameAr,
      departmentId: u.departmentId ? String(u.departmentId) : undefined,
      active: u.status === 'active',
    };
  },
};
export function registerAssigneeDirectory(d: AssigneeDirectory): void {
  directory = d;
}
/** Employee facts for a user (department, direct manager, on duty) from the registered directory. */
export const lookupAssignee = (userId: string) => directory.lookup(userId);

/** Source records a task may link to; the owning module registers a resolver (core records registry). */
export const registerTaskSourceResolver = registerRecordResolver;

// ------------------------------------------------------------------------------------------------
// «لوحة مهام القسم» across the organisation [DECISIONS §35 BD-r (a)]: the members of the departments that register here
// (Business Development and Governance and Oversight) who may assign tasks — `tasks:create` beyond their own tasks, i.e.
// the department manager and a direct manager — may assign a task to any active employee of the organisation, not only
// their department or team. The module registers its members' role codes; the core knows no department.
// ------------------------------------------------------------------------------------------------
const organizationWideAssignerRoles = new Set<string>();
export function registerOrganizationWideAssigners(roleCodes: readonly string[]): void {
  for (const code of roleCodes) organizationWideAssignerRoles.add(code);
}
/** Whether the caller's task board lists, and may assign, every active employee of the organisation. */
export async function assignsOrganizationWide(req: AuthedRequest): Promise<boolean> {
  if (!(req.auth.roleCodes ?? []).some((c) => organizationWideAssignerRoles.has(c))) return false;
  const user = req.auth.user;
  const eff = await effectivePermission(
    user.roles as RoleAssignment[],
    user.departmentId ? String(user.departmentId) : undefined,
    'tasks',
    'create',
    String(user._id),
  );
  return !!eff && eff.scope !== 'own';
}

/**
 * The assignee must be an active employee in a department the actor manages, or one of the actor's
 * direct reports (EP §16). 'all' scope (HR, admin…) may assign anyone; self-assignment is always fine.
 * `task: true` is a task's assignment (create, assign, reassign): a board that assigns across the organisation also
 * accepts any active employee there [DECISIONS §35 BD-r (a)]; the other callers (tickets, report requests) keep this reach.
 */
export async function assertAssignable(
  req: AuthedRequest,
  assigneeUserId: string,
  opts: { task?: boolean } = {},
): Promise<AssigneeInfo> {
  const info = await directory.lookup(assigneeUserId);
  if (!info || !info.active) throw badRequest('المكلّف ليس موظفًا على رأس العمل');
  const actor = String(req.auth.user._id);
  if (assigneeUserId === actor) return info;
  const scope = req.authz?.scope ?? 'own';
  if (scope === 'all') return info;
  const isReport = info.managerUserId === actor;
  const inDept = !!info.departmentId && (req.authz?.departmentIds ?? []).includes(info.departmentId);
  if (scope === 'department' && (inDept || isReport)) return info;
  if (scope === 'team' && isReport) return info;
  if (opts.task && scope !== 'own' && (await assignsOrganizationWide(req))) return info;
  throw forbidden('لا يمكنك إسناد مهام خارج قسمك أو فريقك', 'assignee_out_of_scope');
}

function assertDepartmentManaged(req: AuthedRequest, departmentId: string): void {
  const scope = req.authz?.scope ?? 'own';
  if (scope === 'all') return;
  if (scope === 'department' && (req.authz?.departmentIds ?? []).includes(departmentId)) return;
  throw forbidden('لا يمكنك وضع مهام في قائمة قسم لا تديره', 'department_out_of_scope');
}

async function logEvent(
  task: TaskDoc & { _id: Types.ObjectId },
  type: FieldsOf<typeof TaskEvent>['type'],
  actor: Actor,
  data: Partial<{
    fromStatus: string;
    toStatus: string;
    fromAssigneeId: Id | null;
    toAssigneeId: Id | null;
    note: string;
  }> = {},
) {
  await TaskEvent.create({
    taskId: task._id,
    type,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    ...data,
  });
}

const link = (task: { _id: unknown }) => `/tasks/${task._id}`;
const label = (task: { number: string; title: string }) => `${task.number}: ${task.title}`;

export async function createTask(req: AuthedRequest, body: CreateTaskInput) {
  const actor = actorFrom(req);
  let departmentId: string | undefined;
  if (body.assigneeId) {
    const info = await assertAssignable(req, body.assigneeId, { task: true });
    departmentId =
      info.departmentId ?? (req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined);
  } else {
    departmentId =
      body.departmentId ?? (req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined);
    if (!departmentId) throw badRequest('حدّد القسم الذي تُوضع المهمة في قائمته');
    assertDepartmentManaged(req, departmentId);
  }
  if (!departmentId) throw badRequest('تعذر تحديد قسم المهمة');
  let source: { type: string; id: string; label?: string } | undefined;
  if (body.source) {
    const found = await resolveRecord(body.source.type, body.source.id, req);
    if (!found) throw badRequest('السجل المرتبط غير موجود');
    source = { type: body.source.type, ...found };
  }
  // Record and attachment claims commit together (review E7).
  const task = await withTransaction(async (session) => {
    const [doc] = await Task.create(
      [
        {
          title: body.title,
          description: body.description,
          priority: body.priority,
          startAt: body.startAt,
          dueAt: body.dueAt,
          attachmentIds: body.attachmentIds,
          source,
          number: await nextNumber('task', session),
          assignerId: req.auth.user._id,
          assigneeId: body.assigneeId,
          departmentId, // never from the client when an assignee exists (EP §16)
        },
      ],
      { session },
    );
    if (body.attachmentIds.length)
      await claimAttachments(body.attachmentIds, 'task', String(doc._id), req.auth.user._id, session);
    return doc;
  });
  await logEvent(task, 'created', actor, { toStatus: 'new', toAssigneeId: task.assigneeId });
  await recordAudit(actor, {
    action: 'create',
    resource: 'tasks',
    resourceId: String(task._id),
    after: task,
  });
  await publish({
    type: 'core.task.created',
    aggregateType: 'task',
    aggregateId: String(task._id),
    payload: { assigneeId: body.assigneeId ?? null, departmentId },
    actorUserId: actor.userId,
  });
  if (body.assigneeId && body.assigneeId !== actor.userId)
    await notify({
      userIds: [body.assigneeId],
      type: 'task.assigned',
      bodyAr: label(task),
      link: link(task),
      data: { taskId: String(task._id) },
    });
  return task;
}

/** Append an event inside the same transaction as the record change. */
async function logEventIn(
  session: ClientSession | undefined,
  taskId: Id,
  type: FieldsOf<typeof TaskEvent>['type'],
  actor: Actor,
  data: Partial<{
    fromStatus: string;
    toStatus: string;
    fromAssigneeId: Id | null;
    toAssigneeId: Id | null;
    note: string;
  }> = {},
) {
  await TaskEvent.create([{ taskId, type, actorUserId: actor.userId, actorEmail: actor.email, ...data }], {
    session,
  });
}

const CONFLICT_MSG = 'تغيّرت المهمة من مستخدم آخر أثناء العمل عليها، حدّث الصفحة وأعد المحاولة';

/**
 * Assign a queued task, or move it to another employee with a reason; both sides are told [EP §16].
 * Conditional update on the previous assignee + open status, in one transaction with the event and
 * audit rows (follow-up 4): a lost race gets 409 and writes nothing.
 */
export async function assignTask(
  req: AuthedRequest,
  task: InstanceType<typeof Task>,
  assigneeId: string,
  reason?: string,
) {
  const actor = actorFrom(req);
  if (!(OPEN_TASK_STATUSES as readonly string[]).includes(task.status))
    throw badRequest('لا يمكن إسناد مهمة مغلقة');
  const previous = task.assigneeId ? String(task.assigneeId) : undefined;
  if (previous === assigneeId) throw badRequest('المهمة مسندة لهذا الموظف أصلًا');
  if (previous && !reason?.trim()) throw badRequest('سبب إعادة الإسناد مطلوب');
  await assertAssignable(req, assigneeId, { task: true });
  const before = task.toObject();
  const updated = await withTransaction(async (session) => {
    const set: Record<string, unknown> = { assigneeId };
    if (task.status === 'waiting_review') set.status = 'in_progress';
    const doc = await Task.findOneAndUpdate(
      {
        _id: task._id,
        deletedAt: null,
        assigneeId: previous ?? null,
        status: { $in: [...OPEN_TASK_STATUSES] },
      },
      { $set: set },
      { returnDocument: 'after', session },
    );
    if (!doc) throw conflict(CONFLICT_MSG);
    await logEventIn(session, doc._id, previous ? 'reassigned' : 'assigned', actor, {
      fromAssigneeId: previous,
      toAssigneeId: assigneeId,
      note: reason,
    });
    await recordAudit(
      actor,
      {
        action: 'update',
        resource: 'tasks',
        resourceId: String(doc._id),
        before,
        after: doc,
        meta: { reassign: !!previous, reason },
      },
      session,
    );
    return doc;
  });
  if (assigneeId !== actor.userId)
    await notify({
      userIds: [assigneeId],
      type: 'task.assigned',
      bodyAr: label(updated),
      link: link(updated),
    });
  if (previous && previous !== actor.userId)
    await notify({
      userIds: [previous],
      type: 'task.reassigned',
      bodyAr: `${label(updated)} — ${reason ?? ''}`,
      link: link(updated),
    });
  return updated;
}

/**
 * Status moves. The assignee's "done" becomes waiting_review when someone else assigned the task;
 * the assigner approves (done) or returns it (in_progress) through reviewTask [EP §16].
 * Conditional update on the current status inside one transaction (follow-up 4).
 */
export async function changeStatus(
  req: AuthedRequest,
  task: InstanceType<typeof Task>,
  next: TaskStatus,
  progress?: number,
) {
  const actor = actorFrom(req);
  const me = String(req.auth.user._id);
  const isAssignee = !!task.assigneeId && String(task.assigneeId) === me;
  const isAssigner = String(task.assignerId) === me;
  const from = task.status as TaskStatus;
  if (from === next && progress === undefined) return task;
  // Review E9: cancel belongs to the assigner, or to a manager with scope over the task who is not its assignee.
  if (
    next === 'cancelled' &&
    !isAssigner &&
    (req.authz?.scope === 'own' || req.authz?.scope === 'team' || isAssignee)
  )
    throw forbidden('إلغاء المهمة من صلاحية من أسندها أو مدير القسم');
  if (next === 'waiting_review' || next === 'late') throw badRequest('هذه الحالة يحددها النظام');
  if (!(OPEN_TASK_STATUSES as readonly string[]).includes(from) && next !== 'in_progress')
    throw badRequest('المهمة مغلقة');
  let to: TaskStatus = next;
  let event: FieldsOf<typeof TaskEvent>['type'] = 'status_changed';
  if (next === 'done' && isAssignee && !isAssigner) {
    to = 'waiting_review';
    event = 'review_requested';
  }
  const before = task.toObject();
  const now = new Date();
  const updated = await withTransaction(async (session) => {
    const set: Record<string, unknown> = { status: to };
    if (progress !== undefined) set.progressPercent = progress;
    if (to === 'done') {
      set.completedAt = now;
      set.progressPercent = 100;
    }
    if (to === 'in_progress' && !task.startAt) set.startAt = now;
    const doc = await Task.findOneAndUpdate(
      { _id: task._id, deletedAt: null, status: from },
      { $set: set },
      { returnDocument: 'after', session },
    );
    if (!doc) throw conflict(CONFLICT_MSG);
    await logEventIn(session, doc._id, next === 'cancelled' ? 'cancelled' : event, actor, {
      fromStatus: from,
      toStatus: to,
    });
    await recordAudit(
      actor,
      { action: 'update', resource: 'tasks', resourceId: String(doc._id), before, after: doc },
      session,
    );
    return doc;
  });
  if (to === 'waiting_review')
    await notify({
      userIds: [String(updated.assignerId)],
      type: 'task.review_requested',
      bodyAr: label(updated),
      link: link(updated),
    });
  else if (updated.assigneeId && String(updated.assigneeId) !== me && (to === 'done' || to === 'cancelled'))
    await notify({
      userIds: [String(updated.assigneeId)],
      type: 'task.approved',
      bodyAr: label(updated),
      link: link(updated),
    });
  return updated;
}

export async function reviewTask(
  req: AuthedRequest,
  task: InstanceType<typeof Task>,
  approve: boolean,
  note?: string,
) {
  const actor = actorFrom(req);
  const me = String(req.auth.user._id);
  const isAssigner = String(task.assignerId) === me;
  if (!isAssigner && req.authz?.scope !== 'all' && req.authz?.scope !== 'department')
    throw forbidden('مراجعة المهمة من صلاحية من أسندها أو مدير القسم');
  if (task.assigneeId && String(task.assigneeId) === me) throw forbidden('لا يمكنك مراجعة مهمة مسندة إليك'); // review E9
  if (task.status !== 'waiting_review') throw badRequest('المهمة ليست بانتظار المراجعة');
  if (!approve && !note?.trim()) throw badRequest('ملاحظة الإعادة مطلوبة');
  const before = task.toObject();
  const updated = await withTransaction(async (session) => {
    const set: Record<string, unknown> = approve
      ? { status: 'done', completedAt: new Date(), progressPercent: 100 }
      : { status: 'in_progress', reviewNote: note };
    const doc = await Task.findOneAndUpdate(
      { _id: task._id, deletedAt: null, status: 'waiting_review' },
      { $set: set },
      { returnDocument: 'after', session },
    );
    if (!doc) throw conflict(CONFLICT_MSG);
    await logEventIn(session, doc._id, approve ? 'approved' : 'returned', actor, {
      fromStatus: 'waiting_review',
      toStatus: doc.status,
      note,
    });
    await recordAudit(
      actor,
      {
        action: approve ? 'approve' : 'update',
        resource: 'tasks',
        resourceId: String(doc._id),
        before,
        after: doc,
        meta: { note },
      },
      session,
    );
    return doc;
  });
  if (updated.assigneeId)
    await notify({
      userIds: [String(updated.assigneeId)],
      type: approve ? 'task.approved' : 'task.returned',
      bodyAr: approve ? label(updated) : `${label(updated)} — ${note ?? ''}`,
      link: link(updated),
    });
  return updated;
}

/**
 * A page of tasks in the order of the home cards «مهامي» and «المهام المسندة» [DECISIONS §40 Q1, Q2]: the dated tasks
 * first, the earliest due first (so the late ones lead), then the tasks without a due date, newest first. MongoDB sorts a
 * missing date before every date, so the two parts are read one after the other and the page is cut across them.
 */
export async function listByUrgency(
  filter: QueryFilter<TaskDoc>,
  page: number,
  limit: number,
): Promise<[TaskDoc[], number]> {
  // A due-date condition already leaves the undated tasks out.
  const dated: QueryFilter<TaskDoc> = filter.dueAt ? filter : { ...filter, dueAt: { $ne: null } };
  const undated: QueryFilter<TaskDoc> | null = filter.dueAt ? null : { ...filter, dueAt: null };
  const skip = (page - 1) * limit;
  const [datedCount, undatedCount] = await Promise.all([
    Task.countDocuments(dated),
    undated ? Task.countDocuments(undated) : 0,
  ]);
  const first =
    skip < datedCount
      ? await Task.find(dated).sort({ dueAt: 1, createdAt: -1 }).skip(skip).limit(limit).lean<TaskDoc[]>()
      : [];
  const rest =
    undated && first.length < limit
      ? await Task.find(undated)
          .sort({ createdAt: -1 })
          .skip(Math.max(0, skip - datedCount))
          .limit(limit - first.length)
          .lean<TaskDoc[]>()
      : [];
  return [[...first, ...rest], datedCount + undatedCount];
}

/** Open / late counts per assignee inside the caller's scope (workload view, EP §16). */
export async function workload(req: AuthedRequest, departmentId?: string, now = new Date()) {
  const scope = await scopeFilter(req.authz!, String(req.auth.user._id), TASK_SCOPE_FIELDS);
  const match: QueryFilter<unknown> = { deletedAt: null, status: { $in: [...OPEN_TASK_STATUSES] }, ...scope };
  if (departmentId) match.departmentId = departmentId;
  const tasks = await Task.find(match).select('assigneeId status dueAt').lean();
  return summarizeWorkload(tasks, now);
}

/**
 * Open and late counts of the tasks matching `cond`, inside the caller's own scope on `tasks:view` — the same rule the
 * list `GET /tasks?open=true` and `?overdue=true` applies, so a card that shows these counts opens a list of the same
 * length [DECISIONS §42 Q3: the Sales home reads its two task counts from the one store]. `cond` holds no `$or`: the
 * scope's own `$or` stays. `null` when the caller may not read tasks at all.
 */
export async function taskCountsFor(
  req: AuthedRequest,
  cond: QueryFilter<TaskDoc>,
  now = new Date(),
): Promise<{ open: number; late: number } | null> {
  const user = req.auth.user;
  const eff = await effectivePermission(
    user.roles as RoleAssignment[],
    user.departmentId ? String(user.departmentId) : undefined,
    'tasks',
    'view',
    String(user._id),
  );
  if (!eff) return null;
  const scope = await scopeFilter(
    { resource: 'tasks', action: 'view', ...eff },
    String(user._id),
    TASK_SCOPE_FIELDS,
  );
  const open = {
    deletedAt: null,
    ...scope,
    ...cond,
    status: { $in: [...OPEN_TASK_STATUSES] },
  } as QueryFilter<TaskDoc>;
  const [openCount, late] = await Promise.all([
    Task.countDocuments(open),
    Task.countDocuments({ ...open, dueAt: { $lt: now } } as QueryFilter<TaskDoc>),
  ]);
  return { open: openCount, late };
}

/** Open / late per assignee; null assignee = the department queue. Late = status late or due date passed. */
export function summarizeWorkload(
  tasks: { assigneeId?: unknown; status: string; dueAt?: Date | null }[],
  now = new Date(),
) {
  const by = new Map<string, { open: number; late: number }>();
  const unassigned = { open: 0, late: 0 };
  for (const t of tasks) {
    const late = t.status === 'late' || (!!t.dueAt && new Date(t.dueAt) < now);
    const bucket = t.assigneeId ? (by.get(String(t.assigneeId)) ?? { open: 0, late: 0 }) : unassigned;
    bucket.open++;
    if (late) bucket.late++;
    if (t.assigneeId) by.set(String(t.assigneeId), bucket);
  }
  return { items: [...by.entries()].map(([userId, c]) => ({ userId, ...c })), unassigned };
}

export async function taskHistory(taskId: string) {
  return TaskEvent.find({ taskId }).sort({ at: 1 }).lean();
}

export async function findVisibleTask(req: AuthedRequest, id: string) {
  const scope = await scopeFilter(req.authz!, String(req.auth.user._id), TASK_SCOPE_FIELDS);
  const task = await Task.findOne({ _id: id, deletedAt: null, ...scope });
  if (!task) throw notFound();
  return task;
}

let registered = false;
/** Attachments on tasks follow the task's visibility; tasks are resolvable records and a calendar source [EP §13.4]. */
export function registerTaskAccess(): void {
  if (registered) return;
  registered = true;
  const resolveTask = async (idOrNumber: string) => {
    const t = await Task.findOne({
      deletedAt: null,
      $or: [...(/^[0-9a-f]{24}$/i.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber }],
    })
      .select('number title')
      .lean();
    return t ? { id: String(t._id), label: `${t.number} — ${t.title}` } : null;
  };
  registerRecordResolver('task', resolveTask);
  // The search by number [DECISIONS §45 Q15–Q19]: one tasks store, behind the task's own visibility.
  registerNumberLookup('task', 'tasks', singleHit(resolveTask));
  registerCalendarSource('tasks', async (req, from, to) => {
    const tasks = await Task.find({
      assigneeId: req.auth.user._id,
      deletedAt: null,
      dueAt: { $gte: from, $lt: to },
      status: { $ne: 'cancelled' },
    })
      .select('number title dueAt status priority')
      .lean();
    return tasks.map((t) => ({
      _id: `task:${t._id}`,
      title: `${t.number} · ${t.title}`,
      type: 'task',
      status: t.status === 'done' ? 'done' : 'scheduled',
      startAt: t.dueAt!,
      endAt: t.dueAt!,
      allDay: false,
      readOnly: true,
      link: { type: 'task', id: String(t._id) },
    }));
  });
  registerRecordAccess('task', async (req, id) => {
    const eff = await effectivePermission(
      req.auth.user.roles as RoleAssignment[],
      req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined,
      'tasks',
      'view',
      String(req.auth.user._id),
    );
    if (!eff) return false;
    const scope = await scopeFilter(
      { resource: 'tasks', action: 'view', ...eff },
      String(req.auth.user._id),
      TASK_SCOPE_FIELDS,
    );
    return !!(await Task.exists({ _id: id, deletedAt: null, ...scope }));
  });
}

/**
 * A task raised by the system itself (a scheduled job), e.g. the analytical report of a campaign that just ended
 * [MKT §2.6]. Same store, numbering, history and notification as a task a person creates; the assigner is the
 * employee the owning module names (the department manager), because a task always has one [EP §10].
 */
export async function createSystemTask(input: {
  title: string;
  description?: string;
  assigneeId: string;
  assignerId: string;
  departmentId: string;
  priority?: 'low' | 'medium' | 'high' | 'urgent';
  dueAt?: Date;
  /** A record type the screen names (`tasks.sources`): the form's or a module's own (QA-b TSK-1). */
  source?: { type: TaskSourceType | ModuleTaskSourceType; id: string; label?: string };
  /**
   * The person a module creates the task for (bd-b3, port P6 of docs/BD_PLAN.md): recorded as the actor of the task's
   * history and audit instead of the system. The module has decided whom its user may assign (Business Development: any
   * active employee of the concerned department — DECISIONS §35 Q17); the EP §16 scope is not applied here.
   */
  actor?: Actor;
}) {
  const { actor = SYSTEM_ACTOR, ...fields } = input;
  const task = await withTransaction(async (session) => {
    const [doc] = await Task.create(
      [{ ...fields, priority: fields.priority ?? 'medium', number: await nextNumber('task', session) }],
      { session },
    );
    return doc;
  });
  await logEvent(task, 'created', actor, { toStatus: 'new', toAssigneeId: task.assigneeId });
  await recordAudit(actor, { action: 'create', resource: 'tasks', resourceId: String(task._id), after: task });
  await notify({
    userIds: [input.assigneeId],
    type: 'task.assigned',
    bodyAr: label(task),
    link: link(task),
    data: { taskId: String(task._id) },
  });
  return task;
}

// ------------------------------------------------------------------------------------------------
// «مهامي» read sources [EP §10; DECISIONS §28 plan §11 item 5]: work another module keeps as its own record (an
// Operations visit) shows in «مهامي» without a task row being copied. Each source returns the caller's open items.
// ------------------------------------------------------------------------------------------------
export interface WorkItem {
  id: string;
  source: string;
  number: string;
  titleAr: string;
  kindAr: string;
  dueAt: Date | null;
  stateAr: string;
  link: string;
  late: boolean;
}
type WorkSource = (req: AuthedRequest) => Promise<WorkItem[]>;
const workSources = new Map<string, WorkSource>();
export function registerWorkSource(name: string, fn: WorkSource): void {
  workSources.set(name, fn);
}
export async function relatedWork(req: AuthedRequest): Promise<WorkItem[]> {
  const out: WorkItem[] = [];
  for (const fn of workSources.values()) out.push(...(await fn(req)));
  return out.sort((a, b) => (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity));
}
