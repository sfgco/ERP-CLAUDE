import { Types, type ClientSession } from 'mongoose';
import {
  MKT_DOCUMENT_TYPES,
  MKT_DOCUMENT_TYPE_AR,
  MKT_PROJECT_STATE_AR,
  MKT_CAMPAIGN_STATE_AR,
  OPEN_TASK_STATUSES,
  SETTING_DEFINITIONS,
  type CreateMktCampaignInput,
  type CreateMktProjectInput,
  type MktContractInput,
  type MktDocumentType,
  type MktPlatformAccountInput,
  type RoleAssignment,
  type SettingKey,
  type UpdateMktCampaignInput,
  type UpdateMktProjectInput,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, SYSTEM_ACTOR, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting, getSettingMeta, setSetting } from '../../core/settings/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { fieldRestrictions, redact } from '../../core/rbac/service';
import { createDocument, softDeleteDocument } from '../../core/documents/service';
import { DocumentRecord } from '../../core/documents/model';
import { createSystemTask } from '../../core/tasks/service';
import { Task } from '../../core/tasks/model';
import { CalendarEvent } from '../../core/calendar/model';
import { riyadhDate } from '../../core/dates/businessDays';
import { withTransaction, type Id } from '../../db';
import {
  assertMarketingMembers,
  assertWide,
  canOnProject,
  loadProject,
  loadProjectFor,
  marketingDepartmentId,
  marketingManagerUserIds,
  marketingMembers,
  onProject,
  perm,
  isWide,
  projectFilter,
  reachableProjectIds,
  userNames,
  wide,
} from './access';
import { MktCampaign, MktContract, MktEvent, MktPlan, MktPlatformAccount, MktProject } from './model';
import { socialAdapter } from './adapters';

/**
 * Marketing M1 — projects as the core unit [MKT §7, closing note], their platform accounts, contracts and documents,
 * and campaigns with the 7-day report rule [MKT §2.3, §2.6]. Plans and content live in `plans.service.ts`, the
 * analysis builder and the KPIs in `analysis.service.ts`.
 */

const today = () => riyadhDate(new Date());

export async function logEvent(
  req: AuthedRequest | null,
  e: {
    recordType: 'project' | 'campaign' | 'plan' | 'content' | 'expense' | 'ticket' | 'asset';
    recordId: Id;
    projectId?: Id | null;
    type: string;
    from?: string;
    to?: string;
    note?: string;
    fields?: string[];
    scheduledAt?: Date;
  },
  session?: ClientSession,
): Promise<void> {
  await MktEvent.create(
    [{ ...e, byUserId: req?.auth.user._id, byName: req?.auth.user.displayNameAr ?? 'النظام', at: new Date() }],
    { session },
  );
}

async function assertListValue(key: SettingKey, value: string | undefined, path: string, label: string) {
  if (value === undefined) return;
  const list = (await getSetting(key)) as string[];
  if (!list.includes(value)) throw badRequest(`${label} غير معروف`, [{ path, message: 'اختر من القائمة' }]);
}
async function assertPlatforms(platforms: string[] | undefined, path = 'platforms') {
  if (!platforms?.length) return;
  const list = await getSetting('marketing.platforms');
  if (platforms.some((p) => !list.includes(p)))
    throw badRequest('منصة غير معرّفة في قائمة المنصات', [{ path, message: 'اختر من القائمة' }]);
}

// ------------------------------------------------------------------------------------------------
// Lists and meta
// ------------------------------------------------------------------------------------------------
export const MARKETING_LIST_KEYS = [
  'marketing.platforms',
  'marketing.campaignKinds',
  'marketing.contractKinds',
  'marketing.extraContentTypes',
  'marketing.eventKinds',
  'marketing.prepStatuses',
  'marketing.expenseTypes',
  'marketing.procurementTypes',
] as const satisfies readonly SettingKey[];

export async function marketingMeta(req: AuthedRequest) {
  const lists = Object.fromEntries(
    await Promise.all(
      MARKETING_LIST_KEYS.map(async (k) => {
        const m = await getSettingMeta(k);
        return [k.replace('marketing.', ''), { key: k, labelAr: SETTING_DEFINITIONS[k].labelAr, values: m.value, provisional: m.provisional }];
      }),
    ),
  );
  const [canCreateProject, canManageLists, canDesign, canSetTargets, canApprovePlans, canEditPlans, canPublish] =
    await Promise.all([
      wide(req, 'marketing.projects', 'create'),
      wide(req, 'marketing.lists', 'edit'),
      wide(req, 'marketing.analysis', 'edit'),
      wide(req, 'marketing.kpi', 'edit'),
      perm(req, 'marketing.plans', 'approve').then((e) => !!e),
      wide(req, 'marketing.plans', 'edit'),
      wide(req, 'marketing.content', 'approve'),
    ]);
  return {
    departmentId: await marketingDepartmentId(),
    lists,
    members: await marketingMembers(),
    campaignReportDays: await getSetting('marketing.campaignReportDays'),
    can: { createProject: canCreateProject, manageLists: canManageLists, designAnalysis: canDesign, setTargets: canSetTargets, approvePlans: canApprovePlans, editPlans: canEditPlans, publishContent: canPublish },
  };
}

/** «إعدادات يديرها مدير التسويق» (DECISIONS §25 Q10): the manager edits the Marketing lists without the admin screen. */
export async function setMarketingList(req: AuthedRequest, key: string, values: unknown) {
  await assertWide(req, 'marketing.lists', 'edit');
  const full = `marketing.${key}` as (typeof MARKETING_LIST_KEYS)[number];
  if (!(MARKETING_LIST_KEYS as readonly string[]).includes(full)) throw notFound();
  return { key: full, values: await setSetting(full, values, actorFrom(req)) };
}

// ------------------------------------------------------------------------------------------------
// Projects [MKT §6.1, §7]
// ------------------------------------------------------------------------------------------------
type ProjectRow = {
  _id: unknown;
  number: string;
  nameAr: string;
  state: string;
  ownerUserId: unknown;
  memberUserIds?: unknown[] | null;
  platforms?: string[] | null;
  segments?: string[] | null;
  startDate: string;
  endDate?: string | null;
  departmentId: unknown;
};
/** The basic card every Marketing member sees for every project (DECISIONS §25 Q13). */
const basicCard = (p: ProjectRow, names: Map<string, string>, me: unknown) => ({
  _id: String(p._id),
  number: p.number,
  nameAr: p.nameAr,
  state: p.state,
  stateAr: MKT_PROJECT_STATE_AR[p.state as keyof typeof MKT_PROJECT_STATE_AR],
  ownerUserId: String(p.ownerUserId),
  ownerName: names.get(String(p.ownerUserId)) ?? '',
  platforms: p.platforms ?? [],
  segments: p.segments ?? [],
  startDate: p.startDate,
  endDate: p.endDate ?? null,
  onProject: onProject(me, p),
});

export async function listProjects(req: AuthedRequest, q: { state?: string; mine?: boolean; q?: string }) {
  const eff = await perm(req, 'marketing.projects', 'view');
  if (!eff) throw forbidden();
  const deptId = await marketingDepartmentId();
  const me = req.auth.user._id;
  const filter: Record<string, unknown> = { deletedAt: null };
  if (!isWide(eff, deptId) || q.mine) filter.$or = [{ ownerUserId: me }, { memberUserIds: me }];
  if (q.state) filter.state = q.state;
  if (q.q) filter.nameAr = { $regex: q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  const rows = await MktProject.find(filter).sort({ createdAt: -1 }).lean();
  const names = await userNames(rows.map((r) => r.ownerUserId));
  const fileWide = await wide(req, 'marketing.projects.file', 'view');
  return {
    items: rows.map((r) => ({ ...basicCard(r, names, me), canOpen: fileWide || onProject(me, r) })),
    total: rows.length,
    canCreate: await wide(req, 'marketing.projects', 'create'),
  };
}

export async function createProject(req: AuthedRequest, input: CreateMktProjectInput) {
  await assertWide(req, 'marketing.projects', 'create', 'إنشاء المشاريع من صلاحيات مدير التسويق');
  await assertMarketingMembers([input.ownerUserId, ...input.memberUserIds], 'ownerUserId');
  await assertPlatforms(input.platforms);
  const departmentId = await marketingDepartmentId();
  const project = await withTransaction(async (session) => {
    const [doc] = await MktProject.create(
      [{ ...input, departmentId, number: await nextNumber('mktProject', session), createdByUserId: req.auth.user._id }],
      { session },
    );
    if (input.logoAttachmentId)
      await claimAttachments([input.logoAttachmentId], 'marketing_project', String(doc._id), req.auth.user._id, session);
    await logEvent(req, { recordType: 'project', recordId: doc._id, projectId: doc._id, type: 'created', to: doc.state }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.projects', resourceId: String(doc._id), after: doc }, session);
    return doc;
  });
  await notifyAssigned(req, project, [input.ownerUserId, ...input.memberUserIds]);
  return project.toObject();
}

async function notifyAssigned(req: AuthedRequest, p: { _id: unknown; number: string; nameAr: string }, userIds: string[]) {
  const to = [...new Set(userIds)].filter((u) => u !== String(req.auth.user._id));
  if (!to.length) return;
  await notify({
    userIds: to,
    type: 'marketing.project.assigned',
    bodyAr: `${p.number} — ${p.nameAr}`,
    link: `/marketing/projects/${p._id}`,
  });
}

export async function getProject(req: AuthedRequest, id: string) {
  const p = await loadProject(req, id);
  const me = req.auth.user._id;
  const names = await userNames([p.ownerUserId, ...p.memberUserIds]);
  const card = basicCard(p, names, me);
  const file = await canOnProject(req, 'marketing.projects.file', 'view', p);
  // Outside the project: the basic card only — no strategy, budget, documents, contracts or accounts (Q13).
  if (!file) return { ...card, restricted: true as const };
  const [campaigns, contracts, accounts, openTasks, canEdit, canManage, canAccounts, canAccountsEdit, canContracts, canCampaigns, canContent, canRecord, canDesign] =
    await Promise.all([
      MktCampaign.countDocuments({ projectId: p._id, deletedAt: null }),
      MktContract.countDocuments({ projectId: p._id, deletedAt: null }),
      MktPlatformAccount.countDocuments({ projectId: p._id, deletedAt: null }),
      Task.countDocuments({ 'source.type': 'marketing_project', 'source.id': String(p._id), status: { $in: OPEN_TASK_STATUSES }, deletedAt: null }),
      canOnProject(req, 'marketing.projects.file', 'edit', p),
      canOnProject(req, 'marketing.projects', 'edit', p),
      canOnProject(req, 'marketing.accounts', 'view', p),
      canOnProject(req, 'marketing.accounts', 'edit', p),
      canOnProject(req, 'marketing.contracts', 'create', p),
      canOnProject(req, 'marketing.campaigns', 'create', p),
      canOnProject(req, 'marketing.content', 'create', p),
      canOnProject(req, 'marketing.analysis', 'create', p),
      canOnProject(req, 'marketing.analysis', 'edit', p),
    ]);
  return {
    ...card,
    restricted: false as const,
    strategy: p.strategy ?? '',
    plannedBudgetHalalas: p.plannedBudgetHalalas ?? null,
    logoAttachmentId: p.logoAttachmentId ? String(p.logoAttachmentId) : null,
    members: p.memberUserIds.map((m) => ({ userId: String(m), fullNameAr: names.get(String(m)) ?? '' })),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    counts: { campaigns, contracts, accounts, openTasks },
    // Revenue per project is read-only and comes from Finance (golden rule 5, MKT §6.7); nothing to show before Finance phase 2.
    revenue: { available: false as const },
    can: { edit: canEdit, manage: canManage, accounts: canAccounts, accountsEdit: canAccountsEdit, addContract: canContracts, addCampaign: canCampaigns, addContent: canContent, recordActuals: canRecord, designAnalysis: canDesign },
  };
}

export async function updateProject(req: AuthedRequest, id: string, input: UpdateMktProjectInput) {
  const p = await loadProjectFor(req, id, 'marketing.projects.file', 'edit');
  const manage = await canOnProject(req, 'marketing.projects', 'edit', p);
  // «المسؤول عن المشروع», the team and the planned budget are the manager's to set [MKT §14 «إنشاء المشاريع، توزيع المهام»].
  const managerOnly = ['ownerUserId', 'memberUserIds', 'plannedBudgetHalalas'].filter((k) => k in input);
  if (managerOnly.length && !manage) throw forbidden('تغيير المسؤول والفريق والميزانية المخططة من صلاحيات مدير التسويق');
  await assertMarketingMembers([...(input.ownerUserId ? [input.ownerUserId] : []), ...(input.memberUserIds ?? [])], 'memberUserIds');
  await assertPlatforms(input.platforms);
  const start = input.startDate ?? p.startDate;
  const end = input.endDate === undefined ? p.endDate : input.endDate;
  if (end && end < start) throw badRequest('تاريخ النهاية قبل تاريخ البداية', [{ path: 'endDate', message: 'تاريخ غير صالح' }]);
  const before = p.toObject();
  const previous = new Set([String(p.ownerUserId), ...p.memberUserIds.map(String)]);
  Object.assign(p, input);
  await withTransaction(async (session) => {
    if (input.logoAttachmentId)
      await claimAttachments([input.logoAttachmentId], 'marketing_project', String(p._id), req.auth.user._id, session);
    await p.save({ session });
    await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'updated', fields: Object.keys(input) }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.projects', resourceId: String(p._id), before, after: p }, session);
  });
  const added = [String(p.ownerUserId), ...p.memberUserIds.map(String)].filter((u) => !previous.has(u));
  await notifyAssigned(req, p, added);
  return getProject(req, id);
}

/** «حالة المشروع: مخطط، قيد التنفيذ، متوقف، مكتمل، ملغي» [MKT §7.1]; stopping or cancelling says why. */
export async function setProjectState(req: AuthedRequest, id: string, input: { state: string; reason?: string }) {
  const p = await loadProjectFor(req, id, 'marketing.projects', 'edit');
  if (p.state === input.state) throw badRequest('المشروع في هذه الحالة مسبقًا');
  if (['paused', 'cancelled'].includes(input.state) && !input.reason?.trim())
    throw badRequest('السبب مطلوب عند إيقاف المشروع أو إلغائه', [{ path: 'reason', message: 'اذكر السبب' }]);
  const from = p.state;
  const updated = await withTransaction(async (session) => {
    // Conditional on the state we read: a concurrent change loses with 409 and writes no history.
    const doc = await MktProject.findOneAndUpdate({ _id: p._id, state: from }, { $set: { state: input.state } }, { returnDocument: 'after', session });
    if (!doc) throw conflict('تغيّرت حالة المشروع من مستخدم آخر، حدّث الصفحة');
    await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'state_changed', from, to: input.state, note: input.reason?.trim() }, session);
    await recordAudit(actorFrom(req), { action: 'transition', resource: 'marketing.projects', resourceId: String(p._id), before: { state: from }, after: { state: input.state, reason: input.reason } }, session);
    return doc;
  });
  return { _id: String(updated._id), state: updated.state };
}

export async function deleteProject(req: AuthedRequest, id: string) {
  const p = await loadProjectFor(req, id, 'marketing.projects', 'delete');
  if (await MktCampaign.exists({ projectId: p._id, deletedAt: null }))
    throw conflict('لا يُحذف مشروع له حملات؛ ألغِ المشروع بدل حذفه');
  p.deletedAt = new Date();
  await p.save();
  await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'deleted' });
  await recordAudit(actorFrom(req), { action: 'delete', resource: 'marketing.projects', resourceId: String(p._id), before: p });
}

/** «حفظ سجل العمليات والتعديلات لكل مشروع» [MKT §15.5]: the project's own events and those of its campaigns and plans. */
export async function projectHistory(req: AuthedRequest, id: string) {
  const p = await loadProjectFor(req, id, 'marketing.projects.file', 'view');
  const items = await MktEvent.find({ projectId: p._id }).sort({ at: -1 }).limit(500).lean();
  return { items };
}

// ---- Documents of the project file [MKT §6.2–6.5, §7.1] ----------------------------------------------
export async function listProjectDocuments(req: AuthedRequest, id: string, includeOld = false) {
  const p = await loadProjectFor(req, id, 'marketing.projects.file', 'view');
  const rows = await DocumentRecord.find({ ownerType: 'marketing_project', ownerId: String(p._id), deletedAt: null })
    .sort({ type: 1, titleAr: 1, version: -1 })
    .lean();
  const names = await userNames(rows.map((r) => r.uploadedBy));
  // A project keeps several documents of one type (several official documents, several reports): the version chain is
  // per type + title, so «الإصدارات» of one document never hides another document.
  const keyOf = (d: { type: string; titleAr: string }) => `${d.type}|${d.titleAr}`;
  const latest = rows.filter((d, i, arr) => arr.findIndex((x) => keyOf(x) === keyOf(d)) === i);
  const shown = includeOld ? rows : latest;
  return {
    items: shown.map((d) => ({
      _id: String(d._id),
      type: d.type.split(':')[0],
      typeAr: MKT_DOCUMENT_TYPE_AR[d.type.split(':')[0] as MktDocumentType] ?? d.type,
      titleAr: d.titleAr,
      attachmentId: String(d.attachmentId),
      version: rows.filter((x) => keyOf(x) === keyOf(d) && x.createdAt <= d.createdAt).length,
      versions: rows.filter((x) => keyOf(x) === keyOf(d)).length,
      issueDate: d.issueDate ?? null,
      expiryDate: d.expiryDate ?? null,
      uploadedBy: String(d.uploadedBy),
      uploadedByName: names.get(String(d.uploadedBy)) ?? '',
      uploadedAt: d.createdAt,
    })),
    types: MKT_DOCUMENT_TYPES.filter((t) => t !== 'contract' && t !== 'campaign_report').map((t) => ({ code: t, labelAr: MKT_DOCUMENT_TYPE_AR[t] })),
    canUpload: await canOnProject(req, 'marketing.projects.file', 'edit', p),
    canDelete: await canOnProject(req, 'marketing.projects', 'edit', p),
  };
}

export async function addProjectDocument(
  req: AuthedRequest,
  id: string,
  input: { type: MktDocumentType; titleAr: string; attachmentId: string; issueDate?: Date; expiryDate?: Date | null },
) {
  const p = await loadProjectFor(req, id, 'marketing.projects.file', 'edit');
  if (input.type === 'contract' || input.type === 'campaign_report')
    throw badRequest('عقود التعاون وتقارير الحملات تُرفع من شاشاتها');
  const doc = await createDocument(req, { ownerType: 'marketing_project', ownerId: String(p._id), ...input });
  await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'document_uploaded', to: input.type, note: input.titleAr });
  return doc;
}

export async function deleteProjectDocument(req: AuthedRequest, id: string, documentId: string) {
  const p = await loadProjectFor(req, id, 'marketing.projects', 'edit');
  const doc = await DocumentRecord.findOne({ _id: documentId, ownerType: 'marketing_project', ownerId: String(p._id), deletedAt: null }).lean();
  if (!doc) throw notFound();
  if (doc.type.startsWith('contract')) throw badRequest('يُحذف العقد من قائمة عقود التعاون');
  await softDeleteDocument(req, documentId, { ownerType: 'marketing_project', ownerId: String(p._id) });
  await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'document_deleted', to: doc.type, note: doc.titleAr });
}

// ---- Platform accounts [MKT §7.1 «بيانات الحسابات», §15.11; DECISIONS §25 Q1] ---------------------------
const hiddenAccountFields = async (req: AuthedRequest) =>
  (
    await fieldRestrictions(
      req.auth.user.roles as RoleAssignment[],
      'marketing.accounts',
      req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined,
    )
  ).hidden;

export async function listAccounts(req: AuthedRequest, projectId: string) {
  const p = await loadProjectFor(req, projectId, 'marketing.accounts', 'view');
  const rows = await MktPlatformAccount.find({ projectId: p._id, deletedAt: null }).sort({ platform: 1 }).lean();
  const hidden = await hiddenAccountFields(req);
  const names = await userNames(rows.flatMap((r) => [r.responsibleUserId, r.twoFactorHolderUserId]));
  // Account records are sensitive: every view is audited [MKT §15.11, golden rule 4].
  await recordAudit(actorFrom(req), { action: 'view', resource: 'marketing.accounts', resourceId: String(p._id), sensitive: true });
  return {
    items: rows.map((r) =>
      redact(
        {
          _id: String(r._id),
          platform: r.platform,
          handle: r.handle,
          profileUrl: r.profileUrl ?? null,
          responsibleUserId: String(r.responsibleUserId),
          responsibleName: names.get(String(r.responsibleUserId)) ?? '',
          credentialLocation: r.credentialLocation ?? null,
          twoFactorHolderUserId: r.twoFactorHolderUserId ? String(r.twoFactorHolderUserId) : null,
          twoFactorHolderName: r.twoFactorHolderUserId ? (names.get(String(r.twoFactorHolderUserId)) ?? '') : null,
          recoveryOwner: r.recoveryOwner ?? null,
          lastRotatedAt: r.lastRotatedAt ?? null,
          // Only the state of the link is served — tokens live encrypted in their own collection and are never returned.
          connection: { state: r.connection?.state ?? 'none', provider: r.connection?.provider ?? null, providerName: r.connection?.provider ? (socialAdapter(r.connection.provider)?.nameAr ?? r.connection.provider) : null, connectedAt: r.connection?.connectedAt ?? null, lastSyncAt: r.connection?.lastSyncAt ?? null },
          updatedAt: r.updatedAt,
        },
        hidden,
      ),
    ),
    canEdit: await canOnProject(req, 'marketing.accounts', 'edit', p),
    // The ERP never stores a login; this line is what the screen says instead of a password box.
    passwordsStored: false as const,
  };
}

export async function saveAccount(req: AuthedRequest, projectId: string, input: MktPlatformAccountInput, accountId?: string) {
  const p = await loadProjectFor(req, projectId, 'marketing.accounts', accountId ? 'edit' : 'create');
  await assertPlatforms([input.platform], 'platform');
  await assertMarketingMembers([input.responsibleUserId, ...(input.twoFactorHolderUserId ? [input.twoFactorHolderUserId] : [])], 'responsibleUserId');
  if (accountId) {
    const acc = await MktPlatformAccount.findOne({ _id: accountId, projectId: p._id, deletedAt: null });
    if (!acc) throw notFound();
    const before = acc.toObject();
    acc.set({ ...input, twoFactorHolderUserId: input.twoFactorHolderUserId ?? undefined });
    await acc.save();
    await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.accounts', resourceId: String(acc._id), before, after: acc, sensitive: true });
    await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'account_updated', to: acc.platform, note: acc.handle });
    return { _id: String(acc._id) };
  }
  const acc = await MktPlatformAccount.create({ ...input, projectId: p._id, createdByUserId: req.auth.user._id });
  if (!p.platforms.includes(input.platform)) {
    p.platforms.push(input.platform); // an account on a platform makes it one of the project's «المنصات المفعلة»
    await p.save();
  }
  await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.accounts', resourceId: String(acc._id), after: acc, sensitive: true });
  await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'account_added', to: acc.platform, note: acc.handle });
  return { _id: String(acc._id) };
}

export async function deleteAccount(req: AuthedRequest, projectId: string, accountId: string) {
  const p = await loadProjectFor(req, projectId, 'marketing.accounts', 'delete');
  const acc = await MktPlatformAccount.findOne({ _id: accountId, projectId: p._id, deletedAt: null });
  if (!acc) throw notFound();
  acc.deletedAt = new Date();
  await acc.save();
  await recordAudit(actorFrom(req), { action: 'delete', resource: 'marketing.accounts', resourceId: String(acc._id), before: acc, sensitive: true });
  await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'account_removed', to: acc.platform, note: acc.handle });
}

// ---- Collaboration contracts [MKT §6.3, §7.1] ---------------------------------------------------------
export async function listContracts(req: AuthedRequest, projectId: string) {
  const p = await loadProjectFor(req, projectId, 'marketing.contracts', 'view');
  const rows = await MktContract.find({ projectId: p._id, deletedAt: null }).sort({ startDate: -1 }).lean();
  await recordAudit(actorFrom(req), { action: 'view', resource: 'marketing.contracts', resourceId: String(p._id), sensitive: true });
  return {
    items: rows.map((c) => ({
      _id: String(c._id),
      kind: c.kind,
      counterpartyName: c.counterpartyName,
      startDate: c.startDate,
      endDate: c.endDate ?? null,
      expired: !!c.endDate && c.endDate < today(),
      attachmentId: String(c.attachmentId),
      notes: c.notes ?? '',
      createdByName: c.createdByName ?? '',
      createdAt: c.createdAt,
    })),
    canAdd: await canOnProject(req, 'marketing.contracts', 'create', p),
    canDelete: await canOnProject(req, 'marketing.contracts', 'delete', p),
  };
}

export async function addContract(req: AuthedRequest, projectId: string, input: MktContractInput) {
  const p = await loadProjectFor(req, projectId, 'marketing.contracts', 'create');
  await assertListValue('marketing.contractKinds', input.kind, 'kind', 'نوع العقد');
  // The signed file is a project document of its own (title = the counterparty), so it keeps its uploader, its time
  // and an expiry alert at the contract's end date.
  // One document type per contract (`contract:<id>`): the core expiry alert follows the latest version of each type,
  // so every contract of the project gets its own alert.
  const contractId = new Types.ObjectId();
  const doc = await createDocument(req, {
    ownerType: 'marketing_project',
    ownerId: String(p._id),
    type: `contract:${contractId}`,
    titleAr: `${input.kind} — ${input.counterpartyName}`,
    attachmentId: input.attachmentId,
    issueDate: new Date(`${input.startDate}T00:00:00+03:00`),
    expiryDate: input.endDate ? new Date(`${input.endDate}T00:00:00+03:00`) : undefined,
    sensitive: true,
  });
  const c = await MktContract.create({
    ...input,
    _id: contractId,
    projectId: p._id,
    documentId: doc._id,
    createdByUserId: req.auth.user._id,
    createdByName: req.auth.user.displayNameAr,
  });
  await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.contracts', resourceId: String(c._id), after: c });
  await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'contract_added', to: input.kind, note: input.counterpartyName });
  return { _id: String(c._id) };
}

export async function deleteContract(req: AuthedRequest, projectId: string, contractId: string) {
  const p = await loadProjectFor(req, projectId, 'marketing.contracts', 'delete');
  const c = await MktContract.findOne({ _id: contractId, projectId: p._id, deletedAt: null });
  if (!c) throw notFound();
  c.deletedAt = new Date();
  await c.save();
  await softDeleteDocument(req, String(c.documentId), { ownerType: 'marketing_project', ownerId: String(p._id) }).catch(() => undefined);
  await recordAudit(actorFrom(req), { action: 'delete', resource: 'marketing.contracts', resourceId: String(c._id), before: c });
  await logEvent(req, { recordType: 'project', recordId: p._id, projectId: p._id, type: 'contract_removed', to: c.kind, note: c.counterpartyName });
}

// ------------------------------------------------------------------------------------------------
// Campaigns [MKT §2.3, §2.6]
// ------------------------------------------------------------------------------------------------
const reportDueFrom = async (endDate: string) =>
  new Date(new Date(`${endDate}T23:59:59.999+03:00`).getTime() + (await getSetting('marketing.campaignReportDays')) * 86_400_000);

interface CampaignRow {
  _id: unknown;
  number: string;
  projectId: unknown;
  nameAr: string;
  kind: string;
  segments?: string[] | null;
  platforms?: string[] | null;
  ownerUserId: unknown;
  startDate: string;
  endDate: string;
  state: string;
  plannedBudgetHalalas?: number | null;
  description?: string | null;
  reportDueAt?: Date | null;
  reportSubmittedAt?: Date | null;
  reportAttachmentId?: unknown;
  reportSummary?: string | null;
}
const campaignView = (c: CampaignRow, names: Map<string, string>, projects: Map<string, string>, now = new Date()) => {
  const ended = c.state !== 'cancelled' && c.endDate < riyadhDate(now);
  return {
    _id: String(c._id),
    number: c.number,
    projectId: String(c.projectId),
    projectName: projects.get(String(c.projectId)) ?? '',
    nameAr: c.nameAr,
    kind: c.kind,
    segments: c.segments ?? [],
    platforms: c.platforms ?? [],
    ownerUserId: String(c.ownerUserId),
    ownerName: names.get(String(c.ownerUserId)) ?? '',
    startDate: c.startDate,
    endDate: c.endDate,
    state: c.state,
    stateAr: MKT_CAMPAIGN_STATE_AR[c.state as keyof typeof MKT_CAMPAIGN_STATE_AR],
    plannedBudgetHalalas: c.plannedBudgetHalalas ?? null,
    description: c.description ?? '',
    report: {
      dueAt: c.reportDueAt ?? null,
      submittedAt: c.reportSubmittedAt ?? null,
      attachmentId: c.reportAttachmentId ? String(c.reportAttachmentId) : null,
      summary: c.reportSummary ?? '',
      // «تقرير تحليلي خلال 7 أيام من تاريخ انتهائها» [MKT §2.6]
      status: c.reportSubmittedAt ? ('submitted' as const) : !ended ? ('not_due' as const) : c.reportDueAt && c.reportDueAt < now ? ('overdue' as const) : ('due' as const),
    },
  };
};

export async function listCampaigns(req: AuthedRequest, q: { projectId?: string; state?: string; reportDue?: boolean; period?: string }) {
  const ids = await reachableProjectIds(req, 'marketing.campaigns');
  const filter: Record<string, unknown> = { deletedAt: null, ...projectFilter(ids) };
  if (q.projectId) {
    if (ids !== null && !ids.includes(q.projectId)) return { items: [], total: 0 };
    filter.projectId = q.projectId;
  }
  if (q.state) filter.state = q.state;
  if (q.period) {
    // Ran inside the month: started on or before its last day and ended on or after its first.
    filter.startDate = { $lte: `${q.period}-31` };
    filter.endDate = { $gte: `${q.period}-01` };
    filter.state = q.state ?? { $ne: 'cancelled' };
  }
  if (q.reportDue) {
    filter.state = { $ne: 'cancelled' };
    filter.endDate = { $lt: today() };
    filter.reportSubmittedAt = null;
  }
  const rows = await MktCampaign.find(filter).sort({ startDate: -1 }).lean();
  const [names, projects] = await Promise.all([
    userNames(rows.map((r) => r.ownerUserId)),
    MktProject.find({ _id: { $in: rows.map((r) => r.projectId) } }).select('nameAr').lean(),
  ]);
  const pmap = new Map(projects.map((p) => [String(p._id), p.nameAr]));
  return { items: rows.map((r) => campaignView(r, names, pmap)), total: rows.length };
}

async function loadCampaign(req: AuthedRequest, id: string, action: 'view' | 'edit' | 'delete' = 'view') {
  if (!/^[0-9a-f]{24}$/i.test(id)) throw notFound();
  const c = await MktCampaign.findOne({ _id: id, deletedAt: null });
  if (!c) throw notFound();
  const p = await MktProject.findOne({ _id: c.projectId, deletedAt: null });
  if (!p || !(await canOnProject(req, 'marketing.campaigns', 'view', p))) throw notFound();
  if (action !== 'view' && !(await canOnProject(req, 'marketing.campaigns', action, p))) throw forbidden();
  return { c, p };
}

export async function createCampaign(req: AuthedRequest, input: CreateMktCampaignInput) {
  const p = await loadProjectFor(req, input.projectId, 'marketing.campaigns', 'create');
  if (['completed', 'cancelled'].includes(p.state)) throw badRequest('لا تُضاف حملة إلى مشروع مكتمل أو ملغي');
  await assertListValue('marketing.campaignKinds', input.kind, 'kind', 'نوع الحملة');
  await assertPlatforms(input.platforms);
  const ownerUserId = input.ownerUserId ?? String(req.auth.user._id);
  await assertMarketingMembers([ownerUserId], 'ownerUserId');
  const c = await withTransaction(async (session) => {
    const [doc] = await MktCampaign.create(
      [
        {
          ...input,
          ownerUserId,
          departmentId: p.departmentId,
          number: await nextNumber('mktCampaign', session),
          reportDueAt: await reportDueFrom(input.endDate),
          createdByUserId: req.auth.user._id,
        },
      ],
      { session },
    );
    await logEvent(req, { recordType: 'campaign', recordId: doc._id, projectId: p._id, type: 'created', to: doc.state, note: doc.nameAr }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.campaigns', resourceId: String(doc._id), after: doc }, session);
    return doc;
  });
  return { _id: String(c._id), number: c.number };
}

export async function getCampaign(req: AuthedRequest, id: string) {
  const { c, p } = await loadCampaign(req, id);
  const names = await userNames([c.ownerUserId]);
  const history = await MktEvent.find({ recordType: 'campaign', recordId: c._id }).sort({ at: -1 }).lean();
  return {
    ...campaignView(c.toObject(), names, new Map([[String(p._id), p.nameAr]])),
    history,
    can: {
      edit: await canOnProject(req, 'marketing.campaigns', 'edit', p),
      submitReport: await canOnProject(req, 'marketing.campaigns', 'edit', p),
    },
  };
}

export async function updateCampaign(req: AuthedRequest, id: string, input: UpdateMktCampaignInput) {
  const { c, p } = await loadCampaign(req, id, 'edit');
  if (input.kind) await assertListValue('marketing.campaignKinds', input.kind, 'kind', 'نوع الحملة');
  await assertPlatforms(input.platforms);
  if (input.ownerUserId) await assertMarketingMembers([input.ownerUserId], 'ownerUserId');
  if ((input.ownerUserId || 'plannedBudgetHalalas' in input) && !(await canOnProject(req, 'marketing.projects', 'edit', p)))
    throw forbidden('تغيير مسؤول الحملة وميزانيتها المخططة من صلاحيات مدير التسويق');
  const start = input.startDate ?? c.startDate;
  const end = input.endDate ?? c.endDate;
  if (end < start) throw badRequest('تاريخ النهاية قبل تاريخ البداية', [{ path: 'endDate', message: 'تاريخ غير صالح' }]);
  const before = c.toObject();
  Object.assign(c, input);
  if (input.endDate && input.endDate !== before.endDate && !c.reportSubmittedAt) {
    c.reportDueAt = await reportDueFrom(input.endDate);
    c.reportOverdueNotifiedAt = null;
  }
  await c.save();
  await logEvent(req, { recordType: 'campaign', recordId: c._id, projectId: p._id, type: 'updated', fields: Object.keys(input) });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.campaigns', resourceId: String(c._id), before, after: c });
  return getCampaign(req, id);
}

const CAMPAIGN_MOVES: Record<string, string[]> = {
  planned: ['running', 'cancelled'],
  running: ['ended', 'cancelled'],
  ended: [],
  cancelled: [],
};
export async function setCampaignState(req: AuthedRequest, id: string, input: { state: string; reason?: string }) {
  const { c, p } = await loadCampaign(req, id, 'edit');
  if (!CAMPAIGN_MOVES[c.state]?.includes(input.state)) throw badRequest('لا يمكن الانتقال إلى هذه الحالة من الحالة الحالية', { state: c.state });
  if (input.state === 'cancelled' && !input.reason?.trim()) throw badRequest('سبب الإلغاء مطلوب', [{ path: 'reason', message: 'اذكر السبب' }]);
  const from = c.state;
  await withTransaction(async (session) => {
    const set: Record<string, unknown> = { state: input.state };
    // Ending a campaign early starts the report clock from the day it actually ended [MKT §2.6].
    if (input.state === 'ended' && c.endDate > today()) {
      set.endDate = today();
      set.reportDueAt = await reportDueFrom(today());
    }
    const done = await MktCampaign.updateOne({ _id: c._id, state: from }, { $set: set }, { session });
    if (!done.modifiedCount) throw conflict('تغيّرت حالة الحملة من مستخدم آخر، حدّث الصفحة');
    await logEvent(req, { recordType: 'campaign', recordId: c._id, projectId: p._id, type: 'state_changed', from, to: input.state, note: input.reason?.trim() }, session);
    await recordAudit(actorFrom(req), { action: 'transition', resource: 'marketing.campaigns', resourceId: String(c._id), before: { state: from }, after: set }, session);
    if (input.state === 'ended')
      await publish({ type: 'marketing.campaign.ended', aggregateType: 'marketing_campaign', aggregateId: String(c._id), actorUserId: String(req.auth.user._id), payload: { campaignId: String(c._id), projectId: String(p._id), number: c.number } }, session);
  });
  return { _id: String(c._id), state: input.state };
}

/** The analytical report of a campaign [MKT §2.6]: the file is kept in the project file; the report task closes itself. */
export async function submitCampaignReport(req: AuthedRequest, id: string, input: { attachmentId: string; summary?: string }) {
  const { c, p } = await loadCampaign(req, id, 'edit');
  if (c.state === 'cancelled') throw badRequest('الحملة ملغاة');
  if (c.endDate >= today() && c.state !== 'ended') throw badRequest('يُرفع التقرير التحليلي بعد انتهاء الحملة');
  const doc = await createDocument(req, {
    ownerType: 'marketing_project',
    ownerId: String(p._id),
    type: `campaign_report:${c._id}`,
    titleAr: `${c.number} — ${c.nameAr}`,
    attachmentId: input.attachmentId,
  });
  const late = !!c.reportDueAt && new Date() > c.reportDueAt;
  c.reportDocumentId = doc._id;
  c.reportAttachmentId = input.attachmentId as never;
  c.reportSummary = input.summary;
  c.reportSubmittedAt = new Date();
  c.reportSubmittedByUserId = req.auth.user._id as never;
  if (c.state === 'running') c.state = 'ended';
  await c.save();
  if (c.reportTaskId) await Task.updateOne({ _id: c.reportTaskId, status: { $in: OPEN_TASK_STATUSES } }, { $set: { status: 'done', completedAt: new Date(), progressPercent: 100 } });
  await logEvent(req, { recordType: 'campaign', recordId: c._id, projectId: p._id, type: 'report_submitted', note: late ? 'بعد المهلة' : undefined });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.campaigns', resourceId: String(c._id), after: { reportSubmittedAt: c.reportSubmittedAt, late } });
  return getCampaign(req, id);
}

/**
 * Daily job [MKT §2.6; DECISIONS §25 Q15]: a campaign whose end date has passed gets a report task for its owner, once;
 * when the deadline passes without a report the owner and the Marketing managers are told once.
 */
export async function runCampaignReportJob(now = new Date()): Promise<{ tasks: number; overdue: number }> {
  const day = riyadhDate(now);
  let tasks = 0;
  let overdue = 0;
  const ended = await MktCampaign.find({ deletedAt: null, state: { $ne: 'cancelled' }, endDate: { $lt: day }, reportSubmittedAt: null, reportTaskId: null });
  if (!ended.length && !(await MktCampaign.exists({ deletedAt: null, reportSubmittedAt: null, reportOverdueNotifiedAt: null, reportDueAt: { $lt: now } }))) return { tasks, overdue };
  const managers = await marketingManagerUserIds();
  for (const c of ended) {
    // Claim first so two job runs never create two tasks.
    const placeholder = new Types.ObjectId();
    const claimed = await MktCampaign.updateOne({ _id: c._id, reportTaskId: null }, { $set: { reportTaskId: placeholder, ...(c.state === 'running' ? { state: 'ended' } : {}) } });
    if (!claimed.modifiedCount) continue;
    const dueAt = c.reportDueAt ?? (await reportDueFrom(c.endDate));
    const task = await createSystemTask({
      title: `التقرير التحليلي للحملة ${c.number} — ${c.nameAr}`,
      description: 'إعداد التقرير التحليلي للحملة ورفعه في صفحة الحملة خلال المهلة',
      assigneeId: String(c.ownerUserId),
      assignerId: managers[0] ?? String(c.ownerUserId),
      departmentId: String(c.departmentId),
      priority: 'high',
      dueAt,
      source: { type: 'marketing_campaign', id: String(c._id), label: `${c.number} — ${c.nameAr}` },
    });
    await MktCampaign.updateOne({ _id: c._id }, { $set: { reportTaskId: task._id, reportDueAt: dueAt } });
    if (c.state === 'running') await logEvent(null, { recordType: 'campaign', recordId: c._id, projectId: c.projectId, type: 'state_changed', from: 'running', to: 'ended', note: 'انتهى تاريخ الحملة' });
    await notify({ userIds: [String(c.ownerUserId)], type: 'marketing.campaign.report_due', bodyAr: `${c.number} — ${c.nameAr}`, link: `/marketing/campaigns/${c._id}` });
    tasks++;
  }
  const late = await MktCampaign.find({ deletedAt: null, state: { $ne: 'cancelled' }, reportSubmittedAt: null, reportOverdueNotifiedAt: null, reportDueAt: { $lt: now } });
  for (const c of late) {
    const claimed = await MktCampaign.updateOne({ _id: c._id, reportOverdueNotifiedAt: null }, { $set: { reportOverdueNotifiedAt: now } });
    if (!claimed.modifiedCount) continue;
    await notify({ userIds: [...new Set([String(c.ownerUserId), ...managers])], type: 'marketing.campaign.report_overdue', bodyAr: `${c.number} — ${c.nameAr}`, link: `/marketing/campaigns/${c._id}` });
    await publish({ type: 'marketing.campaign.report_overdue', aggregateType: 'marketing_campaign', aggregateId: String(c._id), idempotencyKey: `marketing.campaign.report_overdue:${c._id}`, payload: { campaignId: String(c._id), number: c.number } });
    await recordAudit(SYSTEM_ACTOR, { action: 'update', resource: 'marketing.campaigns', resourceId: String(c._id), after: { reportOverdueNotifiedAt: now } });
    overdue++;
  }
  return { tasks, overdue };
}

// ------------------------------------------------------------------------------------------------
// Landing page [MKT §17 «صفحة رئيسية لقسم التسويق»]
// ------------------------------------------------------------------------------------------------
export async function marketingHome(req: AuthedRequest, now = new Date()) {
  const me = req.auth.user._id;
  const deptId = await marketingDepartmentId();
  const ids = await reachableProjectIds(req, 'marketing.projects.file');
  const [myProjects, projectsByState, dueReports, myTasks, events, plansAwaiting, plansReturned] = await Promise.all([
    MktProject.find({ deletedAt: null, state: { $in: ['planned', 'in_progress', 'paused'] }, $or: [{ ownerUserId: me }, { memberUserIds: me }] }).sort({ updatedAt: -1 }).limit(8).lean(),
    MktProject.aggregate<{ _id: string; n: number }>([{ $match: { deletedAt: null } }, { $group: { _id: '$state', n: { $sum: 1 } } }]),
    MktCampaign.find({ deletedAt: null, state: { $ne: 'cancelled' }, endDate: { $lt: riyadhDate(now) }, reportSubmittedAt: null, ...projectFilter(ids) }).sort({ reportDueAt: 1 }).limit(8).lean(),
    Task.find({ assigneeId: me, departmentId: deptId, status: { $in: OPEN_TASK_STATUSES }, deletedAt: null }).sort({ dueAt: 1 }).limit(8).select('number title status dueAt priority source').lean(),
    req.auth.user.departmentId
      ? CalendarEvent.find({ deletedAt: null, shared: true, departmentIds: req.auth.user.departmentId, status: { $in: ['scheduled', 'rescheduled'] }, endAt: { $gte: now } }).sort({ startAt: 1 }).limit(6).select('title startAt location eventKind prepStartAt prepStatus responsibleDepartmentId').lean()
      : [],
    MktPlan.countDocuments({ deletedAt: null, state: 'awaiting_executive' }),
    MktPlan.countDocuments({ deletedAt: null, state: 'returned', supersededById: null }),
  ]);
  const names = await userNames(myProjects.map((p) => p.ownerUserId));
  return {
    projects: { mine: myProjects.map((p) => basicCard(p, names, me)), byState: Object.fromEntries(projectsByState.map((r) => [r._id, r.n])) },
    campaignReportsDue: dueReports.map((c) => ({ _id: String(c._id), number: c.number, nameAr: c.nameAr, endDate: c.endDate, dueAt: c.reportDueAt ?? null, overdue: !!c.reportDueAt && c.reportDueAt < now })),
    tasks: myTasks,
    sharedEvents: events,
    plans: { awaitingApproval: plansAwaiting, returned: plansReturned },
    quick: (await marketingMeta(req)).can,
  };
}
