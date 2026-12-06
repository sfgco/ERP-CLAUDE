import {
  IT_DELIVERABLE_STATE_AR,
  IT_PROJECT_ITEM_KIND_AR,
  IT_PROJECT_ITEM_STATE_AR,
  IT_PROJECT_STATE_AR,
  IT_PROJECT_STATES,
  IT_PROJECT_TRANSITIONS,
  IT_TEST_RESULT_AR,
  TASK_STATUS_AR,
  normalizeArabic,
  type ItDeliverableDecisionInput,
  type ItDeliverableInput,
  type ItDeliverableSubmitInput,
  type ItProjectInput,
  type ItProjectItemCloseInput,
  type ItProjectItemInput,
  type ItProjectProgressInput,
  type ItProjectState,
  type ItProjectStateInput,
  type ItProjectTestInput,
  type ItProjectUpdateInput,
  type TaskStatus,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { Department } from '../../core/org/model';
import { User } from '../../core/auth/model';
import { notify } from '../../core/notifications/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { Task } from '../../core/tasks/model';
import { withTransaction } from '../../db';
import { spentFacts } from '../finance/share';
import { departmentNames, itEventsOf, itPeople, itReach, itUserIds, logItEvent, userNames, type ItReach } from './access';
import { refuse } from './errors';
import { ItProject } from './projects.model';
import { requireReader } from './service';

/**
 * IT it4 — «إدارة المشاريع» [IT §7.2; docs/IT_PLAN.md §3.10, §4.3, §7.2 P1–P5; DECISIONS §32 Q7–Q10]. The IT manager
 * creates a project and names its manager (an IT member); the project manager or the IT manager runs it — tasks in the
 * one tasks store, blockers, risks, requirements, tests, deliverables; the executive approves or returns deliverables
 * and the project manager never approves his own. The budget is information; spending is Finance's (golden rule 5).
 */
const OID = /^[0-9a-f]{24}$/i;
const today = () => riyadhDate(new Date());
const dayMs = (d: string) => new Date(`${d}T00:00:00Z`).getTime();
const DONE: TaskStatus[] = ['done'];
const CLOSED: TaskStatus[] = ['done', 'cancelled'];
const LINK = (id: string) => `/it/projects/${id}`;

type ProjectDoc = InstanceType<typeof ItProject>;

/** Creating a project and its budget are the IT manager's (plan §5.2). */
export function requireProjectCreator(req: AuthedRequest): ItReach {
  const r = itReach(req);
  if (!r.manager) throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على المشاريع التقنية وتعتمد مخرجاتها ولا تنشئها' : 'إنشاء المشاريع التقنية لمدير التقنية');
  return r;
}
/** A project is written by its manager or the IT manager; other IT staff work its tasks in «مهامي». */
export async function requireProjectWriter(req: AuthedRequest, id: string): Promise<{ r: ItReach; p: ProjectDoc }> {
  const r = itReach(req);
  if (!r.staff) throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على المشروع وتعتمد مخرجاته ولا تعدّله' : 'المشاريع التقنية يديرها قسم التقنية');
  const p = await loadProject(id);
  if (!r.manager && String(p.managerUserId) !== r.userId) throw forbidden('يعدّل المشروع مديره أو مدير التقنية؛ مهامك تجدها في «مهامي»');
  return { r, p };
}
/** «الاعتماد / قبول الإدارة للمخرجات» is the executive's (Q7). */
export function requireDeliverableApprover(req: AuthedRequest): ItReach {
  const r = itReach(req);
  if (!r.executive) throw forbidden('اعتماد مخرجات المشاريع التقنية للإدارة التنفيذية («قبول الإدارة للمخرجات»)');
  return r;
}

async function loadProject(id: string) {
  const p = OID.test(id) ? await ItProject.findById(id) : null;
  if (!p) throw notFound('المشروع غير موجود');
  return p;
}
function assertOpen(p: ProjectDoc, path = 'state') {
  if (p.state === 'completed' || p.state === 'cancelled') throw refuse([{ path, message: `المشروع ${IT_PROJECT_STATE_AR[p.state as ItProjectState]}؛ لا يتغير` }]);
}

// ---- The facts on a project: progress, schedule and the five §7.2 questions ----------------------------------
type TaskRow = { _id: unknown; number: string; title: string; status: TaskStatus; dueAt?: Date | null; assigneeId?: unknown; source?: { id?: string } | null };
async function tasksOf(ids: string[]): Promise<Map<string, TaskRow[]>> {
  const rows = (await Task.find({ 'source.type': 'it_project', 'source.id': { $in: ids }, deletedAt: null })
    .select('number title status dueAt assigneeId source')
    .sort({ dueAt: 1, createdAt: 1 })
    .lean()) as unknown as TaskRow[];
  const out = new Map<string, TaskRow[]>();
  for (const t of rows) out.set(String(t.source?.id), [...(out.get(String(t.source?.id)) ?? []), t]);
  return out;
}
const isLate = (t: TaskRow, now: Date) => !CLOSED.includes(t.status) && (t.status === 'late' || (!!t.dueAt && t.dueAt < now));

function facts(p: ProjectDoc, tasks: TaskRow[], now = new Date()) {
  const counted = tasks.filter((t) => t.status !== 'cancelled');
  const done = counted.filter((t) => DONE.includes(t.status)).length;
  // Q8: done ÷ tasks not cancelled; none yet → no computed figure.
  const computed = counted.length ? Math.round((done / counted.length) * 100) : null;
  const manual = p.manualProgress?.at ? { percent: p.manualProgress.percent ?? 0, reason: p.manualProgress.reason ?? '', byName: p.manualProgress.byName ?? '', at: p.manualProgress.at } : null;
  const value = manual ? manual.percent : computed;
  const d = today();
  const span = Math.max(0, dayMs(p.dueDate) - dayMs(p.startDate));
  const elapsed = d < p.startDate ? 0 : span === 0 ? 100 : Math.min(100, Math.round(((dayMs(d) - dayMs(p.startDate)) / span) * 100));
  // P1 «هل المشروع يسير حسب الجدول الزمني؟» (plan §7.2): the progress keeps up with the time elapsed and the date has not passed.
  let onSchedule: boolean | null;
  if (p.state === 'cancelled') onSchedule = null;
  else if (p.state === 'completed') onSchedule = !!p.completedAt && riyadhDate(p.completedAt) <= p.dueDate;
  else onSchedule = d <= p.dueDate && (value ?? 0) >= elapsed;
  const requirements = (p.items ?? []).filter((i) => i.kind === 'requirement');
  const deliverables = p.deliverables ?? [];
  const completedDay = p.completedAt ? riyadhDate(p.completedAt) : null;
  return {
    progress: { computed, manual, value, tasks: { total: counted.length, done, open: counted.length - done, late: tasks.filter((t) => isLate(t, now)).length } },
    health: {
      elapsedPercent: elapsed,
      onSchedule,
      // P2 «هل توجد مهام متأخرة؟»
      lateTasks: tasks.filter((t) => isLate(t, now)).length,
      // P3 «هل توجد متطلبات لم يتم توفيرها؟»
      missingRequirements: requirements.filter((i) => i.open).length,
      // P4 «هل تم اختبار النظام قبل إطلاقه؟» — a passing test, before completion when the project is complete.
      tested: (p.tests ?? []).some((x) => x.result === 'passed' && (!completedDay || x.day <= completedDay)),
      // P5 «هل تم تسليم المشروع واعتماده؟»
      delivered: deliverables.length > 0 && deliverables.every((x) => x.state === 'approved'),
      deliverables: { total: deliverables.length, approved: deliverables.filter((x) => x.state === 'approved').length, waiting: deliverables.filter((x) => x.state === 'submitted').length },
    },
    openBlockers: (p.items ?? []).filter((i) => i.kind === 'blocker' && i.open).length,
    openRisks: (p.items ?? []).filter((i) => i.kind === 'risk' && i.open).length,
  };
}

async function projectCards(rows: ProjectDoc[]) {
  const ids = rows.map((p) => String(p._id));
  const [tasks, managers, depts] = await Promise.all([tasksOf(ids), userNames(rows.map((p) => p.managerUserId)), departmentNames(rows.map((p) => p.requestingDepartmentId))]);
  return rows.map((p) => ({
    _id: String(p._id),
    number: p.number,
    nameAr: p.nameAr,
    description: p.description,
    managerUserId: String(p.managerUserId),
    managerName: managers.get(String(p.managerUserId)) ?? '',
    requestingDepartmentId: p.requestingDepartmentId ? String(p.requestingDepartmentId) : null,
    requestingDepartmentAr: p.requestingDepartmentId ? (depts.get(String(p.requestingDepartmentId)) ?? '') : '',
    startDate: p.startDate,
    dueDate: p.dueDate,
    budgetHalalas: p.budgetHalalas ?? null,
    state: p.state as ItProjectState,
    stateAr: IT_PROJECT_STATE_AR[p.state as ItProjectState],
    stateAt: p.stateAt,
    completedAt: p.completedAt ?? null,
    ...facts(p, tasks.get(String(p._id)) ?? []),
  }));
}

export async function projectsMeta(req: AuthedRequest) {
  const r = requireReader(req, 'projects');
  const [people, departments] = await Promise.all([itPeople(), Department.find({ deletedAt: null }).select('nameAr').sort({ nameAr: 1 }).lean()]);
  return {
    canCreate: r.manager,
    states: IT_PROJECT_STATES.map((code) => ({ code, labelAr: IT_PROJECT_STATE_AR[code] })),
    people,
    departments: departments.map((d) => ({ _id: String(d._id), nameAr: d.nameAr })),
  };
}

export async function listProjects(req: AuthedRequest, q: { state?: ItProjectState; q?: string; offSchedule?: 'true' | 'false' }) {
  const r = requireReader(req, 'projects');
  const rows = await ItProject.find({}).sort({ dueDate: 1, createdAt: 1 }).limit(1000);
  let cards = await projectCards(rows);
  const counts = Object.fromEntries(IT_PROJECT_STATES.map((s) => [s, cards.filter((c) => c.state === s).length])) as Record<ItProjectState, number>;
  const extra = { offSchedule: cards.filter((c) => c.health.onSchedule === false).length, waitingApproval: cards.filter((c) => c.health.deliverables.waiting > 0).length };
  if (q.state) cards = cards.filter((c) => c.state === q.state);
  if (q.offSchedule === 'true') cards = cards.filter((c) => c.health.onSchedule === false);
  if (q.q) {
    const needle = normalizeArabic(q.q);
    cards = cards.filter((c) => normalizeArabic(`${c.nameAr} ${c.managerName}`).includes(needle) || c.number.includes(q.q!.toUpperCase()));
  }
  return { canCreate: r.manager, counts: { ...counts, ...extra }, items: cards };
}

export async function getProject(req: AuthedRequest, id: string) {
  const r = requireReader(req, 'projects');
  const p = await loadProject(id);
  const [card] = await projectCards([p]);
  const [tasks, spend, log] = await Promise.all([tasksOf([id]), spentFacts({ projectRef: { type: 'it_project', id } }), itEventsOf('it_project', id)]);
  const rows = tasks.get(id) ?? [];
  const names = await userNames(rows.map((t) => t.assigneeId));
  const now = new Date();
  const writer = r.manager || (r.staff && String(p.managerUserId) === r.userId);
  const open = p.state !== 'completed' && p.state !== 'cancelled';
  const isManagerOfProject = String(p.managerUserId) === r.userId;
  return {
    ...card,
    attachmentIds: (p.attachmentIds ?? []).map(String),
    notes: p.notes ?? '',
    tasks: rows.map((t) => ({ _id: String(t._id), number: t.number, title: t.title, status: t.status, statusAr: TASK_STATUS_AR[t.status], dueAt: t.dueAt ?? null, assigneeName: t.assigneeId ? (names.get(String(t.assigneeId)) ?? '') : '', late: isLate(t, now) })),
    items: (p.items ?? []).map((i) => ({
      _id: String(i._id),
      kind: i.kind,
      kindAr: IT_PROJECT_ITEM_KIND_AR[i.kind as keyof typeof IT_PROJECT_ITEM_KIND_AR],
      title: i.title,
      details: i.details ?? '',
      open: !!i.open,
      stateAr: IT_PROJECT_ITEM_STATE_AR[i.kind as keyof typeof IT_PROJECT_ITEM_STATE_AR][i.open ? 'open' : 'closed'],
      byName: i.byName ?? '',
      at: i.at,
      closedAt: i.closedAt ?? null,
      closedByName: i.closedByName ?? '',
      closeNote: i.closeNote ?? '',
    })),
    tests: (p.tests ?? []).map((x) => ({ _id: String(x._id), day: x.day, scope: x.scope, result: x.result, resultAr: IT_TEST_RESULT_AR[x.result as keyof typeof IT_TEST_RESULT_AR], notes: x.notes ?? '', attachmentIds: (x.attachmentIds ?? []).map(String), byName: x.byName ?? '', at: x.at })),
    deliverables: (p.deliverables ?? []).map((x) => ({
      _id: String(x._id),
      title: x.title,
      description: x.description ?? '',
      dueDate: x.dueDate ?? null,
      state: x.state,
      stateAr: IT_DELIVERABLE_STATE_AR[x.state as keyof typeof IT_DELIVERABLE_STATE_AR],
      attachmentIds: (x.attachmentIds ?? []).map(String),
      submittedAt: x.submittedAt ?? null,
      decidedAt: x.decidedAt ?? null,
      decidedByName: x.decidedByName ?? '',
      history: (x.history ?? []).map((h) => ({ state: h.state ?? '', stateAr: IT_DELIVERABLE_STATE_AR[h.state as keyof typeof IT_DELIVERABLE_STATE_AR] ?? '', note: h.note ?? '', byName: h.byName ?? '', at: h.at })),
      canSubmit: writer && open && (x.state === 'draft' || x.state === 'returned'),
      canDecide: r.executive && !isManagerOfProject && x.state === 'submitted',
    })),
    // Q9: what Finance approved and paid on requests linked to the project; the remainder against the approved budget.
    spend,
    remainingHalalas: p.budgetHalalas === null || p.budgetHalalas === undefined ? null : p.budgetHalalas - (spend?.approvedHalalas ?? 0),
    log,
    can: {
      edit: writer && open,
      budget: r.manager && open,
      moveTo: writer ? IT_PROJECT_TRANSITIONS[p.state as ItProjectState] : [],
      progress: writer && open,
      items: writer && open,
      tests: writer && open,
      deliverables: writer && open,
      tasks: writer && open,
    },
  };
}

async function checkManager(userId: string | undefined) {
  if (!userId) return;
  if (!(await itUserIds()).includes(userId)) throw refuse([{ path: 'managerUserId', message: 'مدير المشروع من موظفي التقنية' }]);
}
async function checkDepartment(id: string | null | undefined) {
  if (!id) return;
  if (!(await Department.exists({ _id: id, deletedAt: null }))) throw refuse([{ path: 'requestingDepartmentId', message: 'القسم غير موجود' }]);
}

export async function createProject(req: AuthedRequest, input: ItProjectInput) {
  requireProjectCreator(req);
  await checkManager(input.managerUserId);
  await checkDepartment(input.requestingDepartmentId);
  const id = await withTransaction(async (session) => {
    const number = await nextNumber('itProject', session);
    const [p] = await ItProject.create(
      [{ ...input, requestingDepartmentId: input.requestingDepartmentId ?? null, budgetHalalas: input.budgetHalalas ?? null, notes: input.notes ?? '', number, createdByUserId: req.auth.user._id }],
      { session },
    );
    await claimAttachments(input.attachmentIds, 'it_project', String(p._id), req.auth.user._id, session);
    await logItEvent(req, { sourceType: 'it_project', sourceId: String(p._id), type: 'created', to: 'planned' }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.projects', resourceId: String(p._id), after: { number, nameAr: input.nameAr, managerUserId: input.managerUserId, startDate: input.startDate, dueDate: input.dueDate, budgetHalalas: input.budgetHalalas ?? null } }, session);
    return String(p._id);
  });
  if (input.managerUserId !== String(req.auth.user._id))
    await notify({ userIds: [input.managerUserId], type: 'generic', bodyAr: `كُلّفت بإدارة المشروع التقني: ${input.nameAr}`, link: LINK(id), data: { projectId: id } });
  return getProject(req, id);
}

export async function updateProject(req: AuthedRequest, id: string, input: ItProjectUpdateInput) {
  const { r, p } = await requireProjectWriter(req, id);
  // The approved budget and who manages the project are the IT manager's (plan §5.2).
  if (!r.manager && (input.budgetHalalas !== undefined || input.managerUserId !== undefined))
    throw forbidden(input.budgetHalalas !== undefined ? 'الميزانية المعتمدة يكتبها مدير التقنية' : 'تكليف مدير المشروع لمدير التقنية');
  assertOpen(p, Object.keys(input)[0]);
  await checkManager(input.managerUserId);
  await checkDepartment(input.requestingDepartmentId);
  const start = input.startDate ?? p.startDate;
  const due = input.dueDate ?? p.dueDate;
  if (start > due) throw refuse([{ path: 'dueDate', message: 'تاريخ التسليم بعد تاريخ البداية' }]);
  const before = Object.fromEntries(Object.keys(input).map((k) => [k, (p.toObject() as Record<string, unknown>)[k]]));
  p.set(input);
  await withTransaction(async (session) => {
    await p.save({ session });
    if (input.attachmentIds) await claimAttachments(input.attachmentIds, 'it_project', id, req.auth.user._id, session);
    const changed = Object.keys(input).join('، ');
    await logItEvent(req, { sourceType: 'it_project', sourceId: id, type: 'updated', note: changed }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.projects', resourceId: id, before, after: input }, session);
  });
  return getProject(req, id);
}

/** Q10: «مخطط → قيد التنفيذ → مكتمل» with «متوقف» and «ملغي»; «مكتمل» needs every deliverable approved. */
export async function setProjectState(req: AuthedRequest, id: string, input: ItProjectStateInput) {
  const { p } = await requireProjectWriter(req, id);
  const from = p.state as ItProjectState;
  if (!IT_PROJECT_TRANSITIONS[from].includes(input.state))
    throw refuse([{ path: 'state', message: `لا يُنقل المشروع من «${IT_PROJECT_STATE_AR[from]}» إلى «${IT_PROJECT_STATE_AR[input.state]}»` }]);
  const warnings: string[] = [];
  if (input.state === 'completed') {
    const deliverables = p.deliverables ?? [];
    if (!deliverables.length) throw refuse([{ path: 'state', message: 'أضف مخرجات المشروع واعتمدها الإدارة التنفيذية قبل إكماله' }]);
    const waiting = deliverables.filter((x) => x.state !== 'approved');
    if (waiting.length) throw refuse([{ path: 'state', message: `لا يكتمل المشروع قبل اعتماد كل مخرجاته؛ غير معتمد: ${waiting.map((x) => x.title).join('، ')}` }]);
    if (!(p.tests ?? []).some((x) => x.result === 'passed')) warnings.push('لم يُسجَّل اختبار ناجح للنظام قبل إطلاقه');
  }
  const now = new Date();
  const done = await withTransaction(async (session) => {
    const res = await ItProject.updateOne({ _id: p._id, state: from }, { $set: { state: input.state, stateAt: now, ...(input.state === 'completed' ? { completedAt: now } : {}) } }, { session });
    if (!res.modifiedCount) return false;
    await logItEvent(req, { sourceType: 'it_project', sourceId: id, type: 'state', from, to: input.state, note: [input.reason, ...warnings].filter(Boolean).join(' — ') || undefined }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.projects', resourceId: id, before: { state: from }, after: { state: input.state, reason: input.reason ?? null, warnings } }, session);
    return true;
  });
  if (!done) throw refuse([{ path: 'state', message: 'تغيّرت حالة المشروع أثناء العمل عليه؛ حدّث الصفحة وأعد المحاولة' }]);
  return { ...(await getProject(req, id)), warnings };
}

/** Q8: a manual «نسبة الإنجاز» with its reason, or back to the computed one (null). */
export async function setProjectProgress(req: AuthedRequest, id: string, input: ItProjectProgressInput) {
  const { p } = await requireProjectWriter(req, id);
  assertOpen(p, 'manualPercent');
  if (input.manualPercent === null && !p.manualProgress?.at) throw refuse([{ path: 'manualPercent', message: 'النسبة محسوبة من المهام أصلاً' }]);
  const next = input.manualPercent === null ? null : { percent: input.manualPercent, reason: input.reason, byName: req.auth.user.displayNameAr, at: new Date() };
  await withTransaction(async (session) => {
    await ItProject.updateOne({ _id: p._id }, { $set: { manualProgress: next } }, { session });
    await logItEvent(req, { sourceType: 'it_project', sourceId: id, type: 'progress', from: p.manualProgress?.at ? `${p.manualProgress.percent}%` : undefined, to: next ? `${next.percent}%` : undefined, note: input.reason }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.projects', resourceId: id, before: { manualProgress: p.manualProgress ?? null }, after: { manualProgress: next } }, session);
  });
  return getProject(req, id);
}

export async function addProjectItem(req: AuthedRequest, id: string, input: ItProjectItemInput) {
  const { p } = await requireProjectWriter(req, id);
  assertOpen(p, 'kind');
  await withTransaction(async (session) => {
    await ItProject.updateOne({ _id: p._id }, { $push: { items: { ...input, details: input.details ?? '', open: true, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() } } }, { session });
    await logItEvent(req, { sourceType: 'it_project', sourceId: id, type: `item.${input.kind}`, note: input.title }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.projects', resourceId: id, after: { added: input.kind, title: input.title } }, session);
  });
  return getProject(req, id);
}

/** A blocker treated, a risk gone, a requirement provided — with what was done; the row stays. */
export async function closeProjectItem(req: AuthedRequest, id: string, itemId: string, input: ItProjectItemCloseInput) {
  const { p } = await requireProjectWriter(req, id);
  assertOpen(p, 'note');
  const item = (p.items ?? []).find((i) => String(i._id) === itemId);
  if (!item) throw notFound('البند غير موجود في المشروع');
  if (!item.open) throw refuse([{ path: 'note', message: `البند «${item.title}» مُغلق من قبل` }]);
  await withTransaction(async (session) => {
    await ItProject.updateOne(
      { _id: p._id, items: { $elemMatch: { _id: item._id, open: true } } },
      { $set: { 'items.$.open': false, 'items.$.closedAt': new Date(), 'items.$.closedByName': req.auth.user.displayNameAr, 'items.$.closeNote': input.note } },
      { session },
    );
    await logItEvent(req, { sourceType: 'it_project', sourceId: id, type: `item.${item.kind}.closed`, note: `${item.title} — ${input.note}` }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.projects', resourceId: id, after: { closed: item.kind, title: item.title, note: input.note } }, session);
  });
  return getProject(req, id);
}

export async function addProjectTest(req: AuthedRequest, id: string, input: ItProjectTestInput) {
  const { p } = await requireProjectWriter(req, id);
  assertOpen(p, 'day');
  if (input.day > today()) throw refuse([{ path: 'day', message: 'تاريخ الاختبار لا يكون في المستقبل' }]);
  await withTransaction(async (session) => {
    await ItProject.updateOne({ _id: p._id }, { $push: { tests: { ...input, notes: input.notes ?? '', byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() } } }, { session });
    await claimAttachments(input.attachmentIds, 'it_project', id, req.auth.user._id, session);
    await logItEvent(req, { sourceType: 'it_project', sourceId: id, type: 'test', to: input.result, note: input.scope }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.projects', resourceId: id, after: { test: input.scope, result: input.result, day: input.day } }, session);
  });
  return getProject(req, id);
}

export async function addDeliverable(req: AuthedRequest, id: string, input: ItDeliverableInput) {
  const { p } = await requireProjectWriter(req, id);
  assertOpen(p, 'title');
  await withTransaction(async (session) => {
    await ItProject.updateOne(
      { _id: p._id },
      { $push: { deliverables: { title: input.title, description: input.description ?? '', dueDate: input.dueDate ?? null, state: 'draft', history: [{ state: 'draft', byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() }] } } },
      { session },
    );
    await logItEvent(req, { sourceType: 'it_project', sourceId: id, type: 'deliverable', note: input.title }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.projects', resourceId: id, after: { deliverable: input.title } }, session);
  });
  return getProject(req, id);
}

/** Delivered and sent for «قبول الإدارة للمخرجات»: the executives are told (Q7). */
export async function submitDeliverable(req: AuthedRequest, id: string, deliverableId: string, input: ItDeliverableSubmitInput) {
  const { p } = await requireProjectWriter(req, id);
  assertOpen(p, 'attachmentIds');
  const d = (p.deliverables ?? []).find((x) => String(x._id) === deliverableId);
  if (!d) throw notFound('المُخرج غير موجود في المشروع');
  if (d.state !== 'draft' && d.state !== 'returned') throw refuse([{ path: 'attachmentIds', message: `المُخرج «${d.title}» ${IT_DELIVERABLE_STATE_AR[d.state as keyof typeof IT_DELIVERABLE_STATE_AR]}` }]);
  const now = new Date();
  const ok = await withTransaction(async (session) => {
    const res = await ItProject.updateOne(
      { _id: p._id, deliverables: { $elemMatch: { _id: d._id, state: d.state } } },
      {
        $set: { 'deliverables.$.state': 'submitted', 'deliverables.$.submittedAt': now },
        $push: { 'deliverables.$.attachmentIds': { $each: input.attachmentIds }, 'deliverables.$.history': { state: 'submitted', note: input.note ?? '', byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: now } },
      },
      { session },
    );
    if (!res.modifiedCount) return false;
    await claimAttachments(input.attachmentIds, 'it_project', id, req.auth.user._id, session);
    await logItEvent(req, { sourceType: 'it_project', sourceId: id, type: 'deliverable.submitted', note: d.title }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.projects', resourceId: id, after: { submitted: d.title } }, session);
    return true;
  });
  if (!ok) throw refuse([{ path: 'attachmentIds', message: 'تغيّر المُخرج أثناء العمل عليه؛ حدّث الصفحة' }]);
  const executives = (await User.find({ status: 'active', deletedAt: null, 'roles.role': 'executive' }).select('_id').lean()).map((u) => String(u._id)).filter((u) => u !== String(p.managerUserId));
  if (executives.length) await notify({ userIds: executives, type: 'it.project.deliverable_submitted', bodyAr: `${p.number} — ${d.title}`, link: LINK(id), data: { projectId: id } });
  return getProject(req, id);
}

/** «الاعتماد / قبول الإدارة للمخرجات»: the executive approves, or returns with a reason; never the project manager (Q7). */
export async function decideDeliverable(req: AuthedRequest, id: string, deliverableId: string, input: ItDeliverableDecisionInput) {
  requireDeliverableApprover(req);
  const p = await loadProject(id);
  if (String(p.managerUserId) === String(req.auth.user._id)) throw forbidden('لا يعتمد مدير المشروع مخرجات مشروعه');
  const d = (p.deliverables ?? []).find((x) => String(x._id) === deliverableId);
  if (!d) throw notFound('المُخرج غير موجود في المشروع');
  if (d.state !== 'submitted') throw refuse([{ path: 'approve', message: `المُخرج «${d.title}» ليس بانتظار الاعتماد (${IT_DELIVERABLE_STATE_AR[d.state as keyof typeof IT_DELIVERABLE_STATE_AR]})` }]);
  const to = input.approve ? 'approved' : 'returned';
  const now = new Date();
  const ok = await withTransaction(async (session) => {
    const res = await ItProject.updateOne(
      { _id: p._id, deliverables: { $elemMatch: { _id: d._id, state: 'submitted' } } },
      {
        $set: { 'deliverables.$.state': to, 'deliverables.$.decidedAt': now, 'deliverables.$.decidedByUserId': req.auth.user._id, 'deliverables.$.decidedByName': req.auth.user.displayNameAr },
        $push: { 'deliverables.$.history': { state: to, note: input.reason ?? '', byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: now } },
      },
      { session },
    );
    if (!res.modifiedCount) return false;
    await logItEvent(req, { sourceType: 'it_project', sourceId: id, type: `deliverable.${to}`, note: [d.title, input.reason].filter(Boolean).join(' — ') }, session);
    await recordAudit(actorFrom(req), { action: 'approve', resource: 'it.projects', resourceId: id, after: { deliverable: d.title, decision: to, reason: input.reason ?? null } }, session);
    return true;
  });
  if (!ok) throw refuse([{ path: 'approve', message: 'تغيّر المُخرج أثناء العمل عليه؛ حدّث الصفحة' }]);
  await notify({
    userIds: [String(p.managerUserId)],
    type: 'it.project.deliverable_decided',
    bodyAr: `${p.number} — ${d.title}: ${IT_DELIVERABLE_STATE_AR[to]}${input.reason ? ` — ${input.reason}` : ''}`,
    link: LINK(id),
    data: { projectId: id },
  });
  return getProject(req, id);
}

/** Finance links a request, and the tasks store a task, to an IT project by its number [FIN §11; EP §10]. */
export async function resolveProject(idOrNumber: string) {
  const key = idOrNumber.trim();
  const p = await ItProject.findOne({ $or: [...(OID.test(key) ? [{ _id: key }] : []), { number: key.toUpperCase() }] }).select('number nameAr').lean();
  return p ? { id: String(p._id), label: `${p.number} — ${p.nameAr}` } : null;
}
