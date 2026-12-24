import { Types } from 'mongoose';
import {
  MKT_CONTENT_STATE_AR,
  MKT_CONTENT_TYPES,
  MKT_CONTENT_TYPE_AR,
  MKT_PLAN_KIND_AR,
  MKT_PLAN_STATE_AR,
  type CreateMktContentInput,
  type CreateMktPlanInput,
  type MktContentType,
  type MktPlanItemInput,
  type UpdateMktPlanInput,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { applyTransition, availableTransitions, getWorkflow, initWorkflow, stageHistory } from '../../core/workflow/engine';
import { riyadhDate } from '../../core/dates/businessDays';
import { periodBounds } from '../../core/kpi/service';
import { withTransaction, type FieldsOf } from '../../db';
import {
  assertWide,
  canOnProject,
  executiveUserIds,
  loadProjectFor,
  marketingDepartmentId,
  marketingManagerUserIds,
  perm,
  projectFilter,
  reachableProjectIds,
  userNames,
  wide,
} from './access';
import { MktCampaign, MktContentItem, MktEvent, MktPlan, MktProject } from './model';
import { logEvent } from './service';
import { MARKETING_PLAN_WORKFLOW } from './workflows';

/**
 * Marketing M1 — plans and content [MKT §2.1, §2.7, §4, §6.5–6.6]: the annual marketing plan, the monthly content
 * calendar and the operating plan, approved by top management; and content items as the counted record of what was
 * published, per platform and type.
 */

// ------------------------------------------------------------------------------------------------
// Plans
// ------------------------------------------------------------------------------------------------
async function contentTypeCodes(): Promise<string[]> {
  return [...MKT_CONTENT_TYPES, ...(await getSetting('marketing.extraContentTypes'))];
}
export const contentTypeLabel = (code: string) => MKT_CONTENT_TYPE_AR[code as MktContentType] ?? code;

async function assertItems(kind: string, year: number, month: number | undefined, items: MktPlanItemInput[]) {
  const issues: { path: string; message: string }[] = [];
  const platforms = await getSetting('marketing.platforms');
  const types = await contentTypeCodes();
  const prefix = kind === 'content_month' ? `${year}-${String(month).padStart(2, '0')}` : String(year);
  const projectIds = [...new Set(items.map((i) => i.projectId).filter(Boolean))] as string[];
  const campaignIds = [...new Set(items.map((i) => i.campaignId).filter(Boolean))] as string[];
  const [projects, campaigns] = await Promise.all([
    MktProject.find({ _id: { $in: projectIds }, deletedAt: null }).select('_id').lean(),
    MktCampaign.find({ _id: { $in: campaignIds }, deletedAt: null }).select('projectId').lean(),
  ]);
  const knownProjects = new Set(projects.map((p) => String(p._id)));
  const campaignProject = new Map(campaigns.map((c) => [String(c._id), String(c.projectId)]));
  items.forEach((it, i) => {
    if (!it.date.startsWith(prefix)) issues.push({ path: `items.${i}.date`, message: kind === 'content_month' ? 'التاريخ خارج شهر التقويم' : 'التاريخ خارج سنة الخطة' });
    if (it.projectId && !knownProjects.has(it.projectId)) issues.push({ path: `items.${i}.projectId`, message: 'المشروع غير موجود' });
    if (it.campaignId && !campaignProject.has(it.campaignId)) issues.push({ path: `items.${i}.campaignId`, message: 'الحملة غير موجودة' });
    if (it.campaignId && it.projectId && campaignProject.get(it.campaignId) !== it.projectId) issues.push({ path: `items.${i}.campaignId`, message: 'الحملة ليست من هذا المشروع' });
    if (kind === 'content_month') {
      if (!it.projectId) issues.push({ path: `items.${i}.projectId`, message: 'حدّد المشروع' });
      if (!it.platform || !platforms.includes(it.platform)) issues.push({ path: `items.${i}.platform`, message: 'حدّد المنصة من القائمة' });
      if (!it.contentType || !types.includes(it.contentType)) issues.push({ path: `items.${i}.contentType`, message: 'حدّد نوع المحتوى' });
    }
  });
  if (issues.length) throw badRequest('بنود الخطة غير مكتملة', issues);
}

/** Adherence of a plan to date [MKT §6.6; DECISIONS §25 Q8]: items done ÷ items due up to today. */
export function planAdherence(items: { date: string; status?: string | null }[], cutoffDay: string) {
  const due = items.filter((i) => i.date <= cutoffDay);
  const done = due.filter((i) => i.status === 'done').length;
  return { total: items.length, due: due.length, done, overdue: due.filter((i) => i.status === 'planned').length, bp: due.length ? Math.round((done * 10_000) / due.length) : null };
}

async function loadPlan(req: AuthedRequest, id: string) {
  if (!/^[0-9a-f]{24}$/i.test(id)) throw notFound();
  if (!(await perm(req, 'marketing.plans', 'view'))) throw notFound();
  const plan = await MktPlan.findOne({ _id: id, deletedAt: null });
  if (!plan || !(await canReadProjectPlan(req, plan.projectId))) throw notFound();
  return plan;
}

/**
 * The operating plan of a PROJECT is part of the project file (DECISIONS §25 Q13): it opens for the owner, the members,
 * the manager and the executive only. Department plans (annual, content calendar, department operating plan) are
 * visible to every Marketing member.
 */
export async function canReadProjectPlan(req: AuthedRequest, projectId: unknown): Promise<boolean> {
  if (!projectId) return true;
  const p = await MktProject.findOne({ _id: projectId, deletedAt: null }).lean();
  return !!p && canOnProject(req, 'marketing.projects.file', 'view', p);
}

async function relations(req: AuthedRequest): Promise<string[]> {
  const rel: string[] = [];
  if (await wide(req, 'marketing.plans', 'edit')) rel.push('marketing_manager');
  if (await perm(req, 'marketing.plans', 'approve')) rel.push('executive');
  return rel;
}

const planCard = (p: { _id: unknown; number: string; kind: string; year: number; month?: number | null; title: string; state: string; version?: number | null; projectId?: unknown; supersededById?: unknown; items: { date: string; status?: string | null }[]; authorName?: string | null; submittedAt?: Date | null; decidedAt?: Date | null; decidedByName?: string | null; decisionReason?: string | null; updatedAt?: Date }) => ({
  _id: String(p._id),
  number: p.number,
  kind: p.kind,
  kindAr: MKT_PLAN_KIND_AR[p.kind as keyof typeof MKT_PLAN_KIND_AR],
  year: p.year,
  month: p.month ?? null,
  title: p.title,
  state: p.state,
  stateAr: MKT_PLAN_STATE_AR[p.state as keyof typeof MKT_PLAN_STATE_AR],
  version: p.version ?? 1,
  current: !p.supersededById,
  projectId: p.projectId ? String(p.projectId) : null,
  authorName: p.authorName ?? '',
  submittedAt: p.submittedAt ?? null,
  decidedAt: p.decidedAt ?? null,
  decidedByName: p.decidedByName ?? null,
  decisionReason: p.decisionReason ?? null,
  adherence: planAdherence(p.items, riyadhDate(new Date())),
  updatedAt: p.updatedAt,
});

export async function listPlans(
  req: AuthedRequest,
  q: { kind?: string; year?: number; month?: number; projectId?: string; state?: string; awaitingMe?: boolean },
) {
  const filter: Record<string, unknown> = { deletedAt: null };
  for (const k of ['kind', 'year', 'month', 'projectId', 'state'] as const) if (q[k] !== undefined) filter[k] = q[k];
  if (q.awaitingMe) {
    if (!(await perm(req, 'marketing.plans', 'approve'))) return { items: [], total: 0, canCreate: false };
    filter.state = 'awaiting_executive';
    filter.authorUserId = { $ne: req.auth.user._id };
    filter.submittedByUserId = { $ne: req.auth.user._id };
  }
  // Project plans follow the project file (Q13): outside the caller's projects they are not listed at all.
  const reach = await reachableProjectIds(req, 'marketing.projects.file');
  if (reach !== null) {
    if (q.projectId && !reach.includes(q.projectId)) return { items: [], total: 0, canCreate: false };
    filter.$or = [{ projectId: null }, { projectId: { $in: reach } }];
  }
  const rows = await MktPlan.find(filter).sort({ year: -1, month: -1, kind: 1, version: -1 }).lean();
  return { items: rows.map((r) => planCard(r as never)), total: rows.length, canCreate: await wide(req, 'marketing.plans', 'create') };
}

export async function createPlan(req: AuthedRequest, input: CreateMktPlanInput) {
  await assertWide(req, 'marketing.plans', 'create', 'إعداد الخطط من صلاحيات مدير التسويق');
  if (input.kind !== 'operating' && input.projectId) throw badRequest('الخطة السنوية وتقويم المحتوى على مستوى القسم', [{ path: 'projectId', message: 'يُحدَّد المشروع في البنود' }]);
  if (input.projectId) await loadProjectFor(req, input.projectId, 'marketing.projects.file', 'view');
  await assertItems(input.kind, input.year, input.month, input.items);
  // One lineage per plan: the next version of an existing plan is created with «إصدار جديد», not as a second plan.
  const twin = await MktPlan.exists({ deletedAt: null, kind: input.kind, year: input.year, month: input.kind === 'content_month' ? input.month : null, projectId: input.projectId ?? null });
  if (twin) throw conflict('توجد خطة من هذا النوع لهذه الفترة؛ افتحها وأنشئ إصدارًا جديدًا منها');
  const def = await getWorkflow(MARKETING_PLAN_WORKFLOW);
  const wf = await initWorkflow<FieldsOf<typeof MktPlan>['state']>(def);
  const plan = await withTransaction(async (session) => {
    const _id = new Types.ObjectId();
    const [doc] = await MktPlan.create(
      [
        {
          ...input,
          month: input.kind === 'content_month' ? input.month : undefined,
          _id,
          rootId: _id,
          version: 1,
          ...wf,
          departmentId: await marketingDepartmentId(),
          number: await nextNumber('mktPlan', session),
          authorUserId: req.auth.user._id,
          authorName: req.auth.user.displayNameAr,
        },
      ],
      { session },
    );
    if (input.attachmentId) await claimAttachments([input.attachmentId], 'marketing_plan', String(_id), req.auth.user._id, session);
    await logEvent(req, { recordType: 'plan', recordId: _id, projectId: input.projectId, type: 'created', to: 'draft', note: doc.title }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.plans', resourceId: String(_id), after: doc }, session);
    return doc;
  });
  return { _id: String(plan._id), number: plan.number };
}

export async function getPlan(req: AuthedRequest, id: string) {
  const plan = await loadPlan(req, id);
  const def = await getWorkflow(MARKETING_PLAN_WORKFLOW);
  const rel = await relations(req);
  const me = String(req.auth.user._id);
  const isAuthor = String(plan.authorUserId) === me || String(plan.submittedByUserId ?? '') === me;
  const items = plan.toObject().items;
  const [names, projects, campaigns, stages, events, versions] = await Promise.all([
    userNames(items.map((i) => i.ownerUserId)),
    MktProject.find({ _id: { $in: items.map((i) => i.projectId).filter(Boolean) } }).select('nameAr').lean(),
    MktCampaign.find({ _id: { $in: items.map((i) => i.campaignId).filter(Boolean) } }).select('nameAr').lean(),
    stageHistory('marketing_plan', String(plan._id)),
    MktEvent.find({ recordType: 'plan', recordId: plan._id }).sort({ at: -1 }).lean(),
    MktPlan.find({ rootId: plan.rootId, deletedAt: null }).select('number version state supersededById decidedAt').sort({ version: -1 }).lean(),
  ]);
  const pm = new Map(projects.map((p) => [String(p._id), p.nameAr]));
  const cm = new Map(campaigns.map((c) => [String(c._id), c.nameAr]));
  const todayDay = riyadhDate(new Date());
  const canEdit = rel.includes('marketing_manager');
  return {
    ...planCard(plan.toObject() as never),
    attachmentId: plan.attachmentId ? String(plan.attachmentId) : null,
    items: items.map((i) => ({
      _id: String(i._id),
      title: i.title,
      date: i.date,
      platform: i.platform ?? null,
      contentType: i.contentType ?? null,
      contentTypeAr: i.contentType ? contentTypeLabel(i.contentType) : null,
      projectId: i.projectId ? String(i.projectId) : null,
      projectName: i.projectId ? (pm.get(String(i.projectId)) ?? '') : null,
      campaignId: i.campaignId ? String(i.campaignId) : null,
      campaignName: i.campaignId ? (cm.get(String(i.campaignId)) ?? '') : null,
      ownerUserId: i.ownerUserId ? String(i.ownerUserId) : null,
      ownerName: i.ownerUserId ? (names.get(String(i.ownerUserId)) ?? '') : null,
      notes: i.notes ?? '',
      status: i.status ?? 'planned',
      overdue: (i.status ?? 'planned') === 'planned' && i.date < todayDay,
      doneAt: i.doneAt ?? null,
      statusNote: i.statusNote ?? '',
      canMark: plan.state === 'approved' && !plan.supersededById && (canEdit || String(i.ownerUserId ?? '') === me),
    })),
    versions: versions.map((v) => ({ _id: String(v._id), number: v.number, version: v.version ?? 1, state: v.state, current: !v.supersededById, decidedAt: v.decidedAt ?? null })),
    stages,
    history: events,
    // The decision is top management's and never the author's or the submitter's (DECISIONS §25 Q16).
    transitions: availableTransitions(def, plan.state, rel)
      .filter((t) => !(['approve', 'return'].includes(t.code) && isAuthor))
      .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason })),
    can: {
      edit: canEdit && ['draft', 'returned'].includes(plan.state),
      newVersion: canEdit && plan.state === 'approved' && !plan.supersededById && !versions.some((v) => (v.version ?? 1) > (plan.version ?? 1)),
    },
  };
}

export async function updatePlan(req: AuthedRequest, id: string, input: UpdateMktPlanInput) {
  await assertWide(req, 'marketing.plans', 'edit');
  const plan = await loadPlan(req, id);
  if (!['draft', 'returned'].includes(plan.state))
    throw badRequest('الخطة المرسلة أو المعتمدة لا تُعدَّل؛ أنشئ إصدارًا جديدًا من الخطة المعتمدة');
  const before = plan.toObject();
  if (input.items) {
    await assertItems(plan.kind, plan.year, plan.month ?? undefined, input.items);
    // An item that already exists keeps what was recorded on it (done / missed, when, by whom, the note): editing the
    // draft of a new version must not wipe the progress copied from the version in force. New items start «مخطط».
    const existing = new Map(plan.toObject().items.map((i) => [String(i._id), i]));
    plan.items = input.items.map((i) => {
      const old = i._id ? existing.get(i._id) : undefined;
      return {
        ...i,
        _id: old?._id ?? new Types.ObjectId(),
        status: old?.status ?? 'planned',
        doneAt: old?.doneAt,
        doneByUserId: old?.doneByUserId,
        statusNote: old?.statusNote,
      };
    }) as never;
  }
  if (input.title) plan.title = input.title;
  // The file is claimed only when it changes: a new version keeps reading the file of the version it came from, and
  // a second manager may edit a draft whose file a colleague uploaded (the claim needs the uploader and the record).
  if (input.attachmentId !== undefined && String(input.attachmentId ?? '') !== String(plan.attachmentId ?? '')) {
    if (input.attachmentId) await claimAttachments([input.attachmentId], 'marketing_plan', String(plan._id), req.auth.user._id);
    plan.attachmentId = (input.attachmentId ?? undefined) as never;
  }
  await plan.save();
  await logEvent(req, { recordType: 'plan', recordId: plan._id, projectId: plan.projectId, type: 'updated', fields: Object.keys(input) });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.plans', resourceId: String(plan._id), before, after: plan });
  return getPlan(req, id);
}

/** Submit, approve or return a plan through the workflow engine [MKT §2.1]. */
export async function transitionPlan(req: AuthedRequest, id: string, code: 'submit' | 'approve' | 'return', reason?: string) {
  const plan = await loadPlan(req, id);
  const def = await getWorkflow(MARKETING_PLAN_WORKFLOW);
  const me = String(req.auth.user._id);
  const deciding = code !== 'submit';
  if (deciding && (String(plan.authorUserId) === me || String(plan.submittedByUserId ?? '') === me))
    throw forbidden('لا يعتمد الخطة من أعدّها أو أرسلها');
  if (code === 'submit' && !plan.items.length && !plan.attachmentId)
    throw badRequest('أضف بنود الخطة أو ارفع ملفها قبل الإرسال للاعتماد');
  const now = new Date();
  const extra: Record<string, unknown> =
    code === 'submit'
      ? { submittedByUserId: req.auth.user._id, submittedAt: now, decidedByUserId: null, decidedByName: null, decidedAt: null, decisionReason: null }
      : { decidedByUserId: req.auth.user._id, decidedByName: req.auth.user.displayNameAr, decidedAt: now, decisionReason: reason?.trim() || null };
  const result = await withTransaction(async (session) => {
    const r = await applyTransition({
      def,
      record: plan.toObject() as never,
      recordType: 'marketing_plan',
      transition: code,
      actor: actorFrom(req),
      actorRelations: await relations(req),
      reason,
      departmentId: String(plan.departmentId),
      now,
      session,
      persist: async (fields, s) => {
        const done = await MktPlan.updateOne({ _id: plan._id, state: plan.state }, { $set: { ...fields, ...extra } }, { session: s });
        return done.modifiedCount === 1;
      },
    });
    // The newly approved version replaces the one in force; the old one stays readable.
    if (code === 'approve') {
      // Items marked on the version in force AFTER this version was drafted come along: for each item with the same
      // id, the status that is further along wins (planned < missed < done), with its date, author and note.
      const previous = await MktPlan.findOne({ rootId: plan.rootId, _id: { $ne: plan._id }, state: 'approved', supersededById: null }).session(session ?? null).lean();
      const rank: Record<string, number> = { planned: 0, missed: 1, done: 2 };
      const mine = new Map(plan.toObject().items.map((i) => [String(i._id), i.status ?? 'planned']));
      for (const old of previous?.items ?? []) {
        const now = mine.get(String(old._id));
        if (now === undefined || rank[old.status ?? 'planned'] <= rank[now]) continue;
        await MktPlan.updateOne(
          { _id: plan._id, 'items._id': old._id },
          { $set: { 'items.$.status': old.status, 'items.$.doneAt': old.doneAt ?? null, 'items.$.doneByUserId': old.doneByUserId ?? null, 'items.$.statusNote': old.statusNote ?? '' } },
          { session },
        );
      }
      await MktPlan.updateMany({ rootId: plan.rootId, _id: { $ne: plan._id }, state: 'approved', supersededById: null }, { $set: { supersededById: plan._id } }, { session });
    }
    await logEvent(req, { recordType: 'plan', recordId: plan._id, projectId: plan.projectId, type: code === 'submit' ? 'submitted' : code === 'approve' ? 'approved' : 'returned', from: plan.state, to: r.to, note: reason?.trim() }, session);
    await recordAudit(actorFrom(req), { action: code === 'approve' ? 'approve' : code === 'return' ? 'reject' : 'transition', resource: 'marketing.plans', resourceId: String(plan._id), before: { state: plan.state }, after: { state: r.to, reason } }, session);
    await publish(
      {
        type: code === 'submit' ? 'marketing.plan.submitted' : 'marketing.plan.decided',
        aggregateType: 'marketing_plan',
        aggregateId: String(plan._id),
        actorUserId: me,
        payload: { planId: String(plan._id), number: plan.number, kind: plan.kind, state: r.to },
      },
      session,
    );
    return r;
  });
  const label = `${plan.number} — ${plan.title}`;
  if (code === 'submit')
    await notify({
      userIds: (await executiveUserIds()).filter((u) => u !== me && u !== String(plan.authorUserId)),
      type: 'marketing.plan.awaiting_approval',
      bodyAr: label,
      link: `/marketing/plans/${plan._id}`,
    });
  else
    await notify({
      userIds: [...new Set([String(plan.authorUserId), String(plan.submittedByUserId ?? ''), ...(await marketingManagerUserIds())])].filter((u) => u && u !== me),
      type: 'marketing.plan.decided',
      titleAr: code === 'approve' ? 'اعتُمدت الخطة التسويقية' : 'أُعيدت الخطة التسويقية للتعديل',
      bodyAr: `${label}${reason?.trim() ? ` — ${reason.trim()}` : ''}`,
      link: `/marketing/plans/${plan._id}`,
    });
  return { _id: String(plan._id), state: result.to };
}

/** «تعديلها حسب الخطة المعتمدة» [MKT §4]: a change to an approved plan is a new version that is approved again. */
export async function newPlanVersion(req: AuthedRequest, id: string) {
  await assertWide(req, 'marketing.plans', 'edit');
  const plan = await loadPlan(req, id);
  if (plan.state !== 'approved' || plan.supersededById) throw badRequest('الإصدار الجديد يُنشأ من الخطة المعتمدة السارية');
  const def = await getWorkflow(MARKETING_PLAN_WORKFLOW);
  const wf = await initWorkflow<FieldsOf<typeof MktPlan>['state']>(def);
  try {
    const doc = await withTransaction(async (session) => {
      const src = plan.toObject();
      const [created] = await MktPlan.create(
        [
          {
            rootId: src.rootId,
            version: (src.version ?? 1) + 1,
            kind: src.kind,
            year: src.year,
            month: src.month,
            projectId: src.projectId,
            departmentId: src.departmentId,
            title: src.title,
            attachmentId: src.attachmentId,
            // Items keep their identity and what was already done, so adherence carries over to the new version.
            items: src.items,
            ...wf,
            number: await nextNumber('mktPlan', session),
            authorUserId: req.auth.user._id,
            authorName: req.auth.user.displayNameAr,
          },
        ],
        { session },
      );
      await logEvent(req, { recordType: 'plan', recordId: created._id, projectId: src.projectId, type: 'version_created', note: `من ${src.number}` }, session);
      await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.plans', resourceId: String(created._id), after: { rootId: src.rootId, version: created.version } }, session);
      return created;
    });
    return { _id: String(doc._id), number: doc.number };
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw conflict('يوجد إصدار جديد قيد الإعداد لهذه الخطة');
    throw err;
  }
}

/** «متابعة نسبة الالتزام بالخطة التشغيلية» [MKT §6.6]: an item of the plan in force is marked done / not done. */
export async function setPlanItemStatus(req: AuthedRequest, id: string, itemId: string, input: { status: 'planned' | 'done' | 'missed'; note?: string }) {
  const plan = await loadPlan(req, id);
  if (plan.state !== 'approved' || plan.supersededById) throw badRequest('تُتابَع بنود الخطة المعتمدة السارية فقط');
  const item = plan.items.find((i) => String(i._id) === itemId);
  if (!item) throw notFound();
  const me = String(req.auth.user._id);
  if (!(await wide(req, 'marketing.plans', 'edit')) && String(item.ownerUserId ?? '') !== me) throw forbidden('تحديث البند لمسؤوله أو لمدير التسويق');
  const from = item.status ?? 'planned';
  if (from === input.status) throw badRequest('البند في هذه الحالة مسبقًا');
  const done = await MktPlan.updateOne(
    { _id: plan._id, state: 'approved', items: { $elemMatch: { _id: item._id, status: from } } },
    { $set: { 'items.$.status': input.status, 'items.$.doneAt': input.status === 'done' ? new Date() : null, 'items.$.doneByUserId': input.status === 'done' ? req.auth.user._id : null, 'items.$.statusNote': input.note ?? '' } },
  );
  if (!done.modifiedCount) throw conflict('تغيّر البند من مستخدم آخر، حدّث الصفحة');
  await logEvent(req, { recordType: 'plan', recordId: plan._id, projectId: plan.projectId, type: 'item_status', from, to: input.status, note: `${item.title}${input.note ? ` — ${input.note}` : ''}` });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.plans', resourceId: String(plan._id), before: { itemId, status: from }, after: { itemId, status: input.status } });
  return { itemId, status: input.status };
}

/** Plans in force (approved, not superseded) of a kind — what the adherence KPIs read. */
export async function plansInForce(filter: { kind: FieldsOf<typeof MktPlan>['kind']; year: number; month?: number }) {
  return MktPlan.find({ deletedAt: null, state: 'approved', supersededById: null, ...filter }).lean();
}

// ------------------------------------------------------------------------------------------------
// Content items
// ------------------------------------------------------------------------------------------------
export async function listContent(req: AuthedRequest, q: { projectId?: string; campaignId?: string; platform?: string; contentType?: string; state?: string; period?: string }) {
  const ids = await reachableProjectIds(req, 'marketing.content');
  const filter: Record<string, unknown> = { deletedAt: null, ...projectFilter(ids) };
  if (q.projectId) {
    if (ids !== null && !ids.includes(q.projectId)) return { items: [], total: 0 };
    filter.projectId = q.projectId;
  }
  for (const k of ['campaignId', 'platform', 'contentType', 'state'] as const) if (q[k]) filter[k] = q[k];
  if (q.period) {
    const { from, to } = periodBounds(q.period);
    filter.state = 'published';
    filter.publishedAt = { $gte: from, $lt: to };
  }
  const rows = await MktContentItem.find(filter).sort({ publishedAt: -1, createdAt: -1 }).limit(1000).lean();
  const [projects, campaigns] = await Promise.all([
    MktProject.find({ _id: { $in: rows.map((r) => r.projectId) } }).select('nameAr').lean(),
    MktCampaign.find({ _id: { $in: rows.map((r) => r.campaignId).filter(Boolean) } }).select('nameAr').lean(),
  ]);
  const pm = new Map(projects.map((p) => [String(p._id), p.nameAr]));
  const cm = new Map(campaigns.map((c) => [String(c._id), c.nameAr]));
  const canPublish = await wide(req, 'marketing.content', 'approve');
  const me = String(req.auth.user._id);
  return {
    items: rows.map((r) => ({
      _id: String(r._id),
      projectId: String(r.projectId),
      projectName: pm.get(String(r.projectId)) ?? '',
      campaignId: r.campaignId ? String(r.campaignId) : null,
      campaignName: r.campaignId ? (cm.get(String(r.campaignId)) ?? '') : null,
      platform: r.platform,
      contentType: r.contentType,
      contentTypeAr: contentTypeLabel(r.contentType),
      title: r.title,
      state: r.state,
      stateAr: MKT_CONTENT_STATE_AR[r.state as keyof typeof MKT_CONTENT_STATE_AR],
      attachmentIds: (r.attachmentIds ?? []).map(String),
      createdByName: r.createdByName ?? '',
      publishedAt: r.publishedAt ?? null,
      publishedUrl: r.publishedUrl ?? null,
      scheduledAt: r.state === 'approved' ? (r.scheduledAt ?? null) : null,
      publishAuto: !!r.publishAuto,
      publishAttempts: r.publishAttempts ?? 0,
      lastPublishError: r.state === 'approved' ? (r.lastPublishError ?? null) : null,
      publishFailed: r.state === 'approved' && !!r.publishFailedAt,
      publishedVia: r.publishedVia ?? null,
      canSchedule: canPublish && r.state === 'approved',
      decidedByName: r.decidedByName ?? null,
      decidedAt: r.decidedAt ?? null,
      decisionReason: r.decisionReason ?? null,
      mine: String(r.createdByUserId) === me,
      // M3 [MKT §2.7]: the author sends it for approval; the manager decides, then marks it published.
      canSubmit: ['draft', 'rejected'].includes(r.state) && (String(r.createdByUserId) === me || canPublish),
      canDecide: canPublish && (r.state === 'awaiting_approval' || (r.state === 'draft' && String(r.createdByUserId) !== me)),
      canPublish: canPublish && (r.state === 'approved' || (String(r.createdByUserId) === me && ['draft', 'awaiting_approval'].includes(r.state))),
    })),
    total: rows.length,
    contentTypes: (await contentTypeCodes()).map((c) => ({ code: c, labelAr: contentTypeLabel(c) })),
  };
}

export async function createContent(req: AuthedRequest, input: CreateMktContentInput) {
  const p = await loadProjectFor(req, input.projectId, 'marketing.content', 'create');
  if (!(await getSetting('marketing.platforms')).includes(input.platform)) throw badRequest('منصة غير معرّفة', [{ path: 'platform', message: 'اختر من القائمة' }]);
  if (!(await contentTypeCodes()).includes(input.contentType)) throw badRequest('نوع محتوى غير معرّف', [{ path: 'contentType', message: 'اختر من القائمة' }]);
  if (input.campaignId && !(await MktCampaign.exists({ _id: input.campaignId, projectId: p._id, deletedAt: null })))
    throw badRequest('الحملة ليست من هذا المشروع', [{ path: 'campaignId', message: 'اختر حملة من المشروع' }]);
  if (input.planItemId && !(await MktPlan.exists({ _id: input.planId, 'items._id': input.planItemId, deletedAt: null })))
    throw badRequest('بند تقويم المحتوى غير موجود', [{ path: 'planItemId', message: 'بند غير معروف' }]);
  const doc = await withTransaction(async (session) => {
    const [created] = await MktContentItem.create(
      [{ ...input, departmentId: p.departmentId, createdByUserId: req.auth.user._id, createdByName: req.auth.user.displayNameAr }],
      { session },
    );
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, 'marketing_project', String(p._id), req.auth.user._id, session);
    await logEvent(req, { recordType: 'content', recordId: created._id, projectId: p._id, type: 'created', to: 'draft', note: created.title }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.content', resourceId: String(created._id), after: created }, session);
    return created;
  });
  return { _id: String(doc._id) };
}

/**
 * «تم النشر» [MKT §2.7 «اعتماد المواد التسويقية قبل النشر»; DECISIONS §25 Q11]: only approved material is marked
 * published, by the Marketing manager (approval itself is in `growth.service.ts`). The manager's own material needs no
 * second approver, so he may publish his own draft directly.
 */
export async function publishContent(req: AuthedRequest, id: string, input: { publishedAt?: Date; publishedUrl?: string }) {
  if (!/^[0-9a-f]{24}$/i.test(id)) throw notFound();
  const item = await MktContentItem.findOne({ _id: id, deletedAt: null });
  if (!item) throw notFound();
  const p = await MktProject.findOne({ _id: item.projectId, deletedAt: null });
  if (!p || !(await canOnProject(req, 'marketing.content', 'view', p))) throw notFound();
  if (!(await canOnProject(req, 'marketing.content', 'approve', p))) throw forbidden('اعتماد النشر من صلاحيات مدير التسويق');
  const at = input.publishedAt ?? new Date();
  if (at.getTime() > Date.now() + 60_000) throw badRequest('تاريخ النشر في المستقبل؛ جدولة المحتوى تأتي لاحقًا', [{ path: 'publishedAt', message: 'تاريخ غير صالح' }]);
  const from = item.state;
  const own = String(item.createdByUserId) === String(req.auth.user._id) && ['draft', 'awaiting_approval'].includes(from);
  if (from !== 'approved' && !own) throw badRequest('لا يُسجَّل النشر قبل اعتماد المادة');
  await withTransaction(async (session) => {
    const done = await MktContentItem.updateOne(
      { _id: item._id, state: from },
      { $set: { state: 'published', publishedAt: at, publishedUrl: input.publishedUrl, publishedByUserId: req.auth.user._id, ...(own ? { decidedAt: at, decidedByUserId: req.auth.user._id, decidedByName: req.auth.user.displayNameAr } : {}) } },
      { session },
    );
    if (!done.modifiedCount) throw conflict('تغيّرت حالة المحتوى؛ حدّث الصفحة');
    // A published piece that came from the content calendar marks its calendar item done.
    if (item.planId && item.planItemId)
      await MktPlan.updateOne(
        { _id: item.planId, items: { $elemMatch: { _id: item.planItemId, status: 'planned' } } },
        { $set: { 'items.$.status': 'done', 'items.$.doneAt': at, 'items.$.doneByUserId': req.auth.user._id } },
        { session },
      );
    await logEvent(req, { recordType: 'content', recordId: item._id, projectId: p._id, type: 'published', from, to: 'published', note: item.title }, session);
    await recordAudit(actorFrom(req), { action: 'approve', resource: 'marketing.content', resourceId: String(item._id), before: { state: from }, after: { state: 'published', publishedAt: at } }, session);
  });
  return { _id: String(item._id), state: 'published' as const };
}

export async function deleteContent(req: AuthedRequest, id: string) {
  if (!/^[0-9a-f]{24}$/i.test(id)) throw notFound();
  const item = await MktContentItem.findOne({ _id: id, deletedAt: null });
  if (!item) throw notFound();
  const p = await MktProject.findOne({ _id: item.projectId, deletedAt: null });
  if (!p || !(await canOnProject(req, 'marketing.content', 'view', p))) throw notFound();
  const mine = String(item.createdByUserId) === String(req.auth.user._id);
  if (!['draft', 'rejected'].includes(item.state)) throw badRequest('تُحذف المسودة أو المادة المرفوضة فقط');
  if (!mine && !(await canOnProject(req, 'marketing.content', 'delete', p))) throw forbidden();
  item.deletedAt = new Date();
  await item.save();
  await logEvent(req, { recordType: 'content', recordId: item._id, projectId: p._id, type: 'deleted', note: item.title });
  await recordAudit(actorFrom(req), { action: 'delete', resource: 'marketing.content', resourceId: String(item._id), before: item });
}
