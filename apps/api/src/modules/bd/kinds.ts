import {
  BD_ACTIVITY_STATE_AR,
  BD_IMPROVEMENT_SOURCE_AR,
  BD_IMPROVEMENT_STATE_AR,
  BD_PLAN_STATE_AR,
  BD_RECOMMENDATION_SOURCE_AR,
  BD_RECOMMENDATION_STATE_AR,
  BD_RISK_KIND_AR,
  BD_RISK_STATE_AR,
  TASK_STATUS_AR,
  type BdActivityState,
  type TaskStatus,
} from '@eayni/shared';
import type { Model } from 'mongoose';
import { badRequest } from '../../core/http/errors';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { Task } from '../../core/tasks/model';
import { createSystemTask } from '../../core/tasks/service';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { Department } from '../../core/org/model';
import { actorFrom } from '../../core/http/context';
import { bdDepartmentId } from './access';
import { BdImprovement, BdPlan, BdProject, BdRecommendation, BdRisk } from './model';
import { activeUserIn, userNames } from './records';
import { refuse } from './errors';
import { savingRecorded } from './savings';
import type { RegisterKind } from './registers';

/**
 * The b4 kinds on the register engine [BD §1.4, §1.7; plan §5.2–§5.6, §9; DECISIONS §35 Q20–Q25]: operating plans,
 * development opportunities, risks and challenges, recommendations. Approvals are the BD manager's (Q21); the executive
 * reads; a responsible employee or owner acts on what is his; the concerned department's manager reads his department's.
 */
const str = (v: unknown) => (v == null ? '' : String(v));
const M = <T>(m: T) => m as unknown as Model<Record<string, unknown>>;
async function deptExists(id: unknown, path = 'departmentId') {
  if (!(await Department.exists({ _id: id, deletedAt: null }))) throw refuse([{ path, message: 'الإدارة غير موجودة' }]);
}
async function personIn(userId: string, departmentId: string, path: string, message: string) {
  const u = await activeUserIn(userId, [departmentId, await bdDepartmentId()]);
  if (!u) throw refuse([{ path, message }]);
  return u;
}
const listCodes = (list: { code: string; labelAr: string }[]) => new Map(list.map((x) => [x.code, x.labelAr]));

// ---- «الخطط التشغيلية — إعداد ومتابعة الخطط» [BD §1.7; Q20, Q21] ----------------------------------------------------------
type Activity = { seq: number; title: string; weight: number; state: string; endDate: string; responsibleUserId: unknown; responsibleName: string; departmentId: unknown; startDate: string; targetIds?: unknown[]; projectId?: unknown; doneAt?: Date | null; note?: string };
/** «نسبة تنفيذ الخطة التشغيلية» [BD §6]: the weight of activities done ÷ the weight of activities not cancelled (due by `by` when given). */
export function planExecution(activities: Activity[], by?: string): number | null {
  const counted = activities.filter((a) => a.state !== 'cancelled' && (!by || a.endDate <= by));
  const total = counted.reduce((s, a) => s + (a.weight || 1), 0);
  if (!total) return null;
  return Math.round((counted.filter((a) => a.state === 'done').reduce((s, a) => s + (a.weight || 1), 0) / total) * 10_000);
}
export const PLAN: RegisterKind = {
  recordType: 'plan',
  sourceType: 'bd_plan',
  model: M(BdPlan),
  numberKey: 'bdPlan',
  resource: 'bd.plans',
  nameAr: 'الخطة التشغيلية',
  path: '/bd/plans',
  initial: 'draft',
  stateAr: BD_PLAN_STATE_AR,
  isWorker: (d, r) => ((d.activities as Activity[]) ?? []).some((a) => str(a.responsibleUserId) === r.userId),
  circle: (r) => ({ $or: [{ 'activities.responsibleUserId': r.userId }, { scopeDepartmentId: { $in: r.managedDepartmentIds } }] }),
  build: async (_req, _r, i) => {
    if (i.scopeDepartmentId) await deptExists(i.scopeDepartmentId, 'scopeDepartmentId');
    return { year: i.year, scopeDepartmentId: i.scopeDepartmentId ?? null, departmentId: i.scopeDepartmentId ?? null, title: i.title, summary: i.summary ?? '' };
  },
  search: (d) => [str(d.title), str(d.summary)],
  listFilter: (q) => (q.year ? { year: q.year } : {}),
  row: (d) => ({ title: d.title, year: d.year, scopeDepartmentId: d.scopeDepartmentId ? str(d.scopeDepartmentId) : null, activities: ((d.activities as Activity[]) ?? []).length, executionBp: planExecution((d.activities as Activity[]) ?? []) }),
  detail: async (d) => {
    const acts = (d.activities as Activity[]) ?? [];
    const depts = await Department.find({ _id: { $in: [d.scopeDepartmentId, ...acts.map((a) => a.departmentId)].filter(Boolean) } }).select('nameAr').lean();
    const dn = new Map(depts.map((x) => [String(x._id), x.nameAr]));
    return {
      summary: d.summary ?? '',
      scopeNameAr: d.scopeDepartmentId ? (dn.get(str(d.scopeDepartmentId)) ?? '') : 'كل الجمعية',
      approvedByName: d.approvedByName ?? '',
      approvedAt: d.approvedAt ?? null,
      activities: acts.map((a) => ({ seq: a.seq, title: a.title, departmentNameAr: dn.get(str(a.departmentId)) ?? '', responsibleUserId: str(a.responsibleUserId), responsibleName: a.responsibleName, startDate: a.startDate, endDate: a.endDate, weight: a.weight, state: a.state, stateAr: BD_ACTIVITY_STATE_AR[a.state as BdActivityState] ?? a.state, targetIds: (a.targetIds ?? []).map(String), projectId: a.projectId ? str(a.projectId) : null, doneAt: a.doneAt ?? null, note: a.note ?? '' })),
    };
  },
  actions: {
    approve: {
      labelAr: 'اعتماد الخطة',
      from: ['draft'],
      to: 'approved',
      who: 'manager',
      run: async (d, ctx) => {
        if (!((d.activities as Activity[]) ?? []).length) throw badRequest('أضف نشاطًا واحدًا على الأقل قبل اعتماد الخطة');
        return { approvedByName: ctx.r.nameAr, approvedAt: new Date() };
      },
      after: async (d, ctx) => {
        const people = [...new Set(((d.activities as Activity[]) ?? []).map((a) => str(a.responsibleUserId)))].filter((u) => u !== ctx.r.userId);
        if (people.length) await notify({ userIds: people, type: 'bd.plan.approved', bodyAr: `${d.number} — ${d.title}`, link: `/bd/plans/${d._id}`, data: { planId: str(d._id) } });
      },
    },
    start: { labelAr: 'بدء التنفيذ', from: ['approved'], to: 'running', who: 'member' },
    close: { labelAr: 'إغلاق الخطة', from: ['approved', 'running'], to: 'closed', who: 'manager', noteRequired: 'اكتب ملاحظة الإغلاق' },
  },
};

// ---- «فرص التطوير — التحسين والابتكار» [BD §1.4, §1.7; Q23] ------------------------------------------------------------
export const IMPROVEMENT: RegisterKind = {
  recordType: 'improvement',
  sourceType: 'bd_improvement',
  model: M(BdImprovement),
  numberKey: 'bdImprovement',
  resource: 'bd.improvements',
  nameAr: 'فرصة التطوير',
  path: '/bd/improvements',
  initial: 'proposed',
  stateAr: BD_IMPROVEMENT_STATE_AR,
  build: async (_req, _r, i) => {
    await deptExists(i.departmentId);
    const kinds = listCodes(await getSetting('bd.improvementKinds'));
    if (!kinds.has(str(i.kind))) throw refuse([{ path: 'kind', message: 'نوع الفرصة غير معروف: اختره من القائمة' }]);
    return { title: i.title, description: i.description, kind: i.kind, departmentId: i.departmentId, source: i.source, expectedBenefit: i.expectedBenefit ?? '', durationBeforeDays: i.durationBeforeDays ?? null };
  },
  search: (d) => [str(d.title), str(d.description)],
  listFilter: (q) => (q.kind ? { kind: q.kind } : {}),
  row: (d) => ({ title: d.title, kind: d.kind, implementedAt: d.implementedAt ?? null }),
  detail: async (d) => {
    const kinds = listCodes(await getSetting('bd.improvementKinds'));
    const before = d.durationBeforeDays as number | null;
    const after = d.durationAfterDays as number | null;
    return {
      description: d.description,
      kindAr: kinds.get(str(d.kind)) ?? str(d.kind),
      sourceAr: BD_IMPROVEMENT_SOURCE_AR[d.source as keyof typeof BD_IMPROVEMENT_SOURCE_AR] ?? str(d.source),
      expectedBenefit: d.expectedBenefit ?? '',
      durationBeforeDays: before,
      durationAfterDays: after,
      durationSource: d.durationSource ?? '',
      reductionBp: before && after !== null && after !== undefined ? Math.round(((before - after) / before) * 10_000) : null,
      savingEstimateHalalas: d.savingEstimateHalalas ?? null,
      savingConfirmation: d.savingConfirmation ?? null,
      projectId: d.projectId ? str(d.projectId) : null,
      decidedByName: d.decidedByName ?? '',
    };
  },
  actions: {
    study: { labelAr: 'إحالة للدراسة', from: ['proposed'], to: 'studying', who: 'member' },
    approve: {
      labelAr: 'اعتماد الفرصة',
      from: ['proposed', 'studying'],
      to: 'approved',
      who: 'manager',
      run: async (_d, ctx) => ({ decidedByName: ctx.r.nameAr }),
      after: async (d, ctx) => {
        if (str(d.createdBy) !== ctx.r.userId) await notify({ userIds: [str(d.createdBy)], type: 'bd.improvement.decided', bodyAr: `${d.number} — ${d.title}: اعتُمدت`, link: `/bd/improvements/${d._id}`, data: { improvementId: str(d._id) } });
      },
    },
    reject: {
      labelAr: 'رفض الفرصة',
      from: ['proposed', 'studying'],
      to: 'rejected',
      who: 'manager',
      noteRequired: 'اذكر سبب الرفض',
      run: async (_d, ctx) => ({ decidedByName: ctx.r.nameAr }),
      after: async (d, ctx) => {
        if (str(d.createdBy) !== ctx.r.userId) await notify({ userIds: [str(d.createdBy)], type: 'bd.improvement.decided', bodyAr: `${d.number} — ${d.title}: رُفضت — ${ctx.note}`, link: `/bd/improvements/${d._id}`, data: { improvementId: str(d._id) } });
      },
    },
    start: {
      labelAr: 'بدء التنفيذ',
      from: ['approved'],
      to: 'running',
      who: 'member',
      run: async (_d, ctx) => {
        const projectId = ctx.body.projectId ? str(ctx.body.projectId) : null;
        if (projectId && !(await BdProject.exists({ _id: projectId, deletedAt: null }))) throw refuse([{ path: 'projectId', message: 'المشروع التطويري غير موجود' }]);
        return projectId ? { projectId } : {};
      },
    },
    implement: {
      labelAr: 'تسجيل التنفيذ',
      from: ['approved', 'running'],
      to: 'implemented',
      who: 'member',
      run: async (d, ctx) => {
        const before = (ctx.body.durationBeforeDays as number | null | undefined) ?? (d.durationBeforeDays as number | null);
        const after = (ctx.body.durationAfterDays as number | null | undefined) ?? null;
        if (str(d.kind) === 'process' && (before === null || before === undefined || after === null)) throw refuse([{ path: 'durationAfterDays', message: 'سجّل مدة الإجراء قبل التحسين وبعده لتحسين الإجراء' }]);
        return {
          implementedAt: new Date(),
          durationBeforeDays: before ?? null,
          durationAfterDays: after,
          durationSource: str(ctx.body.durationSource),
          ...(ctx.body.savingEstimateHalalas !== undefined && ctx.body.savingEstimateHalalas !== null ? { savingEstimateHalalas: ctx.body.savingEstimateHalalas, savingConfirmation: { state: 'pending' } } : {}),
        };
      },
      // b6 (port P9, Q31): a recorded saving waits for Finance's confirmation — Finance is told.
      after: async (d) => savingRecorded(d),
    },
    cancel: { labelAr: 'إلغاء', from: ['proposed', 'studying', 'approved', 'running'], to: 'cancelled', who: 'member', noteRequired: 'اذكر سبب الإلغاء' },
  },
};

// ---- «المخاطر والتحديات — رصد ومعالجة المعوقات» [BD §1.4, §1.7; Q24] -------------------------------------------------------
export const RISK: RegisterKind = {
  recordType: 'risk',
  sourceType: 'bd_risk',
  model: M(BdRisk),
  numberKey: 'bdRisk',
  resource: 'bd.risks',
  nameAr: 'الخطر أو التحدي',
  path: '/bd/risks',
  initial: 'recorded',
  stateAr: BD_RISK_STATE_AR,
  isWorker: (d, r) => str(d.ownerUserId) === r.userId,
  circle: (r) => ({ $or: [{ ownerUserId: r.userId }, { departmentId: { $in: r.managedDepartmentIds } }] }),
  build: async (_req, _r, i) => {
    await deptExists(i.departmentId);
    const levels = listCodes(await getSetting('bd.riskLevels'));
    const problems: { path: string; message: string }[] = [];
    if (!levels.has(str(i.likelihood))) problems.push({ path: 'likelihood', message: 'الاحتمالية غير معروفة: اخترها من القائمة' });
    if (!levels.has(str(i.impact))) problems.push({ path: 'impact', message: 'الأثر غير معروف: اختره من القائمة' });
    if (i.projectId && !(await BdProject.exists({ _id: i.projectId, deletedAt: null }))) problems.push({ path: 'projectId', message: 'المشروع التطويري غير موجود' });
    if (problems.length) throw refuse(problems);
    const owner = await personIn(str(i.ownerUserId), str(i.departmentId), 'ownerUserId', 'المسؤول عن المعالجة موظف نشط في الإدارة المعنية أو في تطوير الأعمال');
    return { kind: i.kind, title: i.title, description: i.description, departmentId: i.departmentId, likelihood: i.likelihood, impact: i.impact, ownerUserId: i.ownerUserId, ownerName: owner.displayNameAr, treatment: i.treatment ?? '', deadline: i.deadline ?? null, projectId: i.projectId ?? null };
  },
  search: (d) => [str(d.title), str(d.description)],
  listFilter: (q) => (q.kind ? { kind: q.kind } : {}),
  row: (d) => ({ title: d.title, kind: d.kind, kindAr: BD_RISK_KIND_AR[d.kind as keyof typeof BD_RISK_KIND_AR] ?? str(d.kind), ownerName: d.ownerName, deadline: d.deadline ?? null }),
  detail: async (d) => {
    const levels = listCodes(await getSetting('bd.riskLevels'));
    return { description: d.description, likelihoodAr: levels.get(str(d.likelihood)) ?? str(d.likelihood), impactAr: levels.get(str(d.impact)) ?? str(d.impact), treatment: d.treatment ?? '', projectId: d.projectId ? str(d.projectId) : null, treatedAt: d.treatedAt ?? null, ownerUserId: str(d.ownerUserId) };
  },
  onCreated: async (d, _req, r) => {
    if (str(d.ownerUserId) !== r.userId) await notify({ userIds: [str(d.ownerUserId)], type: 'bd.risk.recorded', bodyAr: `${d.number} — ${d.title}`, link: `/bd/risks/${d._id}`, data: { riskId: str(d._id) } });
  },
  actions: {
    treat: { labelAr: 'بدء المعالجة', from: ['recorded'], to: 'treating', who: 'worker' },
    treated: { labelAr: 'تمت المعالجة', from: ['recorded', 'treating'], to: 'treated', who: 'worker', noteRequired: 'اكتب كيف عولج', run: async () => ({ treatedAt: new Date() }) },
    close: { labelAr: 'إغلاق دون معالجة', from: ['recorded', 'treating'], to: 'closed', who: 'member', noteRequired: 'اذكر سبب الإغلاق دون معالجة' },
  },
};

// ---- «التوصيات ومتابعة تنفيذها» [BD §1.4, §4 «التوصيات»; Q25] -------------------------------------------------------------
export async function followUpTasks(recommendationId: unknown) {
  return Task.find({ 'source.type': 'bd_recommendation', 'source.id': str(recommendationId), deletedAt: null }).sort({ createdAt: 1 }).lean();
}
export const RECOMMENDATION: RegisterKind = {
  recordType: 'recommendation',
  sourceType: 'bd_recommendation',
  model: M(BdRecommendation),
  numberKey: 'bdRecommendation',
  resource: 'bd.recommendations',
  nameAr: 'التوصية',
  path: '/bd/recommendations',
  initial: 'proposed',
  stateAr: BD_RECOMMENDATION_STATE_AR,
  isWorker: (d, r) => str(d.responsibleUserId) === r.userId,
  circle: (r) => ({ $or: [{ responsibleUserId: r.userId }, { departmentId: { $in: r.managedDepartmentIds } }] }),
  build: async (_req, _r, i) => {
    await deptExists(i.departmentId);
    const who = await personIn(str(i.responsibleUserId), str(i.departmentId), 'responsibleUserId', 'المسؤول عن التنفيذ موظف نشط في الإدارة المعنية أو في تطوير الأعمال');
    if (i.source === 'project' && i.sourceId && !(await BdProject.exists({ _id: i.sourceId, deletedAt: null }))) throw refuse([{ path: 'sourceId', message: 'المشروع التطويري غير موجود' }]);
    return { text: i.text, source: i.source, sourceId: i.sourceId ?? null, departmentId: i.departmentId, responsibleUserId: i.responsibleUserId, responsibleName: who.displayNameAr, dueDate: i.dueDate };
  },
  search: (d) => [str(d.text)],
  listFilter: (q) => (q.kind ? { source: q.kind } : {}),
  row: (d) => ({ text: d.text, source: d.source, sourceAr: BD_RECOMMENDATION_SOURCE_AR[d.source as keyof typeof BD_RECOMMENDATION_SOURCE_AR] ?? str(d.source), sourceId: d.sourceId ?? null, responsibleName: d.responsibleName, dueDate: d.dueDate }),
  detail: async (d) => {
    const tasks = await followUpTasks(d._id);
    const names = await userNames(tasks.map((t) => t.assigneeId));
    return {
      approvedByName: d.approvedByName ?? '',
      approvedAt: d.approvedAt ?? null,
      implementedAt: d.implementedAt ?? null,
      tasks: tasks.map((t) => ({ _id: str(t._id), number: t.number, title: t.title, assigneeName: names.get(str(t.assigneeId)) ?? '', status: t.status, statusAr: TASK_STATUS_AR[t.status as TaskStatus] ?? t.status, dueAt: t.dueAt ?? null })),
    };
  },
  actions: {
    // «المعتمدة» (§6): the BD manager approves; the follow-up task goes to the responsible in the platform's store (Q25).
    approve: {
      labelAr: 'اعتماد التوصية',
      from: ['proposed'],
      to: 'executing',
      who: 'manager',
      run: async (_d, ctx) => ({ approvedByName: ctx.r.nameAr, approvedAt: new Date() }),
      after: async (d, ctx) => {
        const responsible = str(d.responsibleUserId);
        const dept = await activeUserIn(responsible, [str(d.departmentId), await bdDepartmentId()]);
        await createSystemTask({
          title: `تنفيذ التوصية ${d.number}`,
          description: str(d.text),
          assigneeId: responsible,
          assignerId: ctx.r.userId,
          departmentId: str(dept?.departmentId ?? d.departmentId),
          priority: 'medium',
          dueAt: new Date(`${d.dueDate}T16:00:00+03:00`),
          source: { type: 'bd_recommendation', id: str(d._id), label: `${d.number}` },
          actor: actorFrom(ctx.req),
        });
        const managers = await departmentManagerUserIds(str(d.departmentId));
        const told = [...new Set([responsible, ...managers])].filter((u) => u !== ctx.r.userId);
        if (told.length) await notify({ userIds: told, type: 'bd.recommendation.approved', bodyAr: `${d.number} — ${str(d.text).slice(0, 200)}`, link: `/bd/recommendations/${d._id}`, data: { recommendationId: str(d._id) } });
      },
    },
    implement: {
      labelAr: 'تسجيل التنفيذ',
      from: ['executing'],
      to: 'implemented',
      who: 'member',
      run: async (d) => {
        const open = (await followUpTasks(d._id)).filter((t) => t.status !== 'done' && t.status !== 'cancelled');
        if (open.length) throw badRequest(`لا تُسجّل التوصية منفذة قبل اعتماد مهام متابعتها: ${open.length} مهمة لم تنجز`);
        return { implementedAt: new Date() };
      },
    },
    not_implemented: { labelAr: 'غير منفذة', from: ['executing'], to: 'not_implemented', who: 'member', noteRequired: 'اذكر سبب عدم التنفيذ' },
    cancel: { labelAr: 'إلغاء التوصية', from: ['proposed'], to: 'cancelled', who: 'member', noteRequired: 'اذكر سبب الإلغاء' },
  },
};

export const B4_KINDS = { plans: PLAN, improvements: IMPROVEMENT, risks: RISK, recommendations: RECOMMENDATION } as const;
