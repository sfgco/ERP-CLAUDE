import { BD_ACTIVITY_STATE_AR, type BdActivityInput } from '@eayni/shared';
import { withTransaction } from '../../db';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { Department } from '../../core/org/model';
import { Target } from '../../core/targets/model';
import { OID, bdDepartmentId, bdReach } from './access';
import { BdPlan, BdProject } from './model';
import { activeUserIn, logBdEvent } from './records';
import { getRecord } from './registers';
import { PLAN } from './kinds';
import { refuse } from './errors';
import type { Types } from 'mongoose';

/**
 * The activities of an operating plan [BD §1.7 «الخطط التشغيلية — إعداد ومتابعة الخطط»; plan §9.1; DECISIONS §35 Q20]: a BD
 * member adds them (after the BD manager's approval only with a reason); each activity's responsible employee — or a BD
 * member — moves it; «غير منفذ» and «ملغى» need a note; the plan runs once an activity does. Linked target cells and the
 * project are read-only links.
 */
type Plan = { _id: Types.ObjectId; state: string; activities: { seq: number; responsibleUserId: unknown; state: string }[] };
async function loadPlan(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound('الخطة التشغيلية غير موجودة');
  const r = bdReach(req);
  const visible = r.member || r.executive ? {} : { $or: [{ 'activities.responsibleUserId': r.userId }, { scopeDepartmentId: { $in: r.managedDepartmentIds } }] };
  const p = (await BdPlan.findOne({ _id: id, deletedAt: null, ...visible }).lean()) as unknown as Plan | null;
  if (!p) throw notFound('الخطة التشغيلية غير موجودة');
  return { p, r };
}

export async function addActivity(req: AuthedRequest, id: string, input: BdActivityInput) {
  const r = bdReach(req);
  if (!r.member) throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على الخطط ولا تعدّلها' : 'إعداد الخطط لقسم تطوير الأعمال فقط');
  const { p } = await loadPlan(req, id);
  if (p.state === 'closed') throw badRequest('الخطة مغلقة');
  const after = p.state !== 'draft';
  const problems: { path: string; message: string }[] = [];
  if (after && (input.reason ?? '').trim().length < 3) problems.push({ path: 'reason', message: 'الخطة معتمدة: اذكر سبب إضافة النشاط' });
  if (!(await Department.exists({ _id: input.departmentId, deletedAt: null }))) problems.push({ path: 'departmentId', message: 'الإدارة غير موجودة' });
  const who = await activeUserIn(input.responsibleUserId, [input.departmentId, await bdDepartmentId()]);
  if (!who) problems.push({ path: 'responsibleUserId', message: 'المسؤول عن النشاط موظف نشط في إدارة النشاط أو في تطوير الأعمال' });
  const targets = [...new Set(input.targetIds)];
  if (targets.length && (await Target.countDocuments({ _id: { $in: targets } })) !== targets.length) problems.push({ path: 'targetIds', message: 'مستهدف غير موجود في مخزن المستهدفات' });
  if (input.projectId && !(await BdProject.exists({ _id: input.projectId, deletedAt: null }))) problems.push({ path: 'projectId', message: 'المشروع التطويري غير موجود' });
  if (problems.length) throw refuse(problems);
  const seq = (p.activities ?? []).reduce((m, a) => Math.max(m, a.seq), 0) + 1;
  await withTransaction(async (session) => {
    await BdPlan.updateOne(
      { _id: p._id },
      { $push: { activities: { seq, title: input.title, departmentId: input.departmentId, responsibleUserId: input.responsibleUserId, responsibleName: who!.displayNameAr, startDate: input.startDate, endDate: input.endDate, weight: input.weight, targetIds: targets, projectId: input.projectId ?? null, state: 'planned' } } },
      session ? { session } : {},
    );
    await logBdEvent({ recordType: 'plan', recordId: p._id, type: 'activity_added', note: after ? (input.reason ?? '') : input.title, data: { seq, title: input.title }, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'bd.plans', resourceId: id, after: { activity: seq, title: input.title } }, session ?? undefined);
  });
  return getRecord(PLAN, req, id);
}

/** An activity's responsible employee or a BD member moves it (gate: 403 before 400). */
export async function requireActivityWorker(req: AuthedRequest, id: string, seq: number) {
  const { p, r } = await loadPlan(req, id);
  const a = (p.activities ?? []).find((x) => x.seq === seq);
  if (!a) throw notFound('النشاط غير موجود');
  if (!r.member && String(a.responsibleUserId) !== r.userId) throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على الخطط ولا تعدّلها' : 'هذه الخطوة لقسم تطوير الأعمال وللمسؤول عن النشاط');
  return { p, r, a };
}

export async function setActivityState(req: AuthedRequest, id: string, seq: number, input: { state: 'running' | 'done' | 'not_done' | 'cancelled'; note?: string }) {
  const { p, r, a } = await requireActivityWorker(req, id, seq);
  if (p.state !== 'approved' && p.state !== 'running') throw badRequest(p.state === 'draft' ? 'الخطة لم تُعتمد بعد: يُنفَّذ النشاط بعد اعتماد الخطة' : 'الخطة مغلقة');
  if (['done', 'not_done', 'cancelled'].includes(a.state)) throw badRequest(`النشاط ${BD_ACTIVITY_STATE_AR[a.state as keyof typeof BD_ACTIVITY_STATE_AR]} من قبل`);
  const note = (input.note ?? '').trim();
  if ((input.state === 'not_done' || input.state === 'cancelled') && note.length < 3) throw refuse([{ path: 'note', message: input.state === 'cancelled' ? 'اذكر سبب إلغاء النشاط' : 'اذكر سبب عدم تنفيذ النشاط' }]);
  const runs = p.state === 'approved' && (input.state === 'running' || input.state === 'done');
  await withTransaction(async (session) => {
    await BdPlan.updateOne(
      { _id: p._id },
      { $set: { 'activities.$[a].state': input.state, 'activities.$[a].note': note, ...(input.state === 'done' ? { 'activities.$[a].doneAt': new Date() } : {}), ...(runs ? { state: 'running', stateAt: new Date() } : {}) } },
      { arrayFilters: [{ 'a.seq': seq }], ...(session ? { session } : {}) },
    );
    await logBdEvent({ recordType: 'plan', recordId: p._id, type: 'activity_state', note, data: { seq, from: a.state, to: input.state }, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'bd.plans', resourceId: id, after: { activity: seq, state: input.state } }, session ?? undefined);
  });
  return getRecord(PLAN, req, id);
}
