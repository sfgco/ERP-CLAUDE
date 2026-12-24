import { Types } from 'mongoose';
import {
  LEAD_STATE_AR,
  MKT_ASSET_KIND_AR,
  MKT_ASSET_STATE_AR,
  MKT_CONTENT_STATE_AR,
  MKT_TRACKING_KIND_AR,
  MKT_TRACKING_METRICS,
  createLeadSchema,
  type CreateMktAssetInput,
  type CreateMktTrackingInput,
  type ImportMktTrackingResultsInput,
  type MktAssetState,
  type MktContentState,
  type MktTrackingKind,
  type MktTrackingMetric,
  type ReferMktLeadInput,
  zodIssues,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { claimAttachments } from '../../core/files/service';
import { periodBounds, periodsBetween, riyadhPeriod } from '../../core/kpi/service';
import { withTransaction } from '../../db';
import { createLead, marketingLeads } from '../crm/service';
import { canOnProject, isWide, marketingDepartmentId, marketingManagerUserIds, perm, projectFilter, reachableProjectIds, wide, type Act } from './access';
import { marketingIntegrations } from './adapters';
import { MktAsset, MktCampaign, MktContentItem, MktPlan, MktProject, MktTracking, MktTrackingResult } from './model';
import { contentTypeLabel } from './plans.service';
import { logEvent } from './service';
import { trackingCells } from './tracking.rollup';

/**
 * Marketing M3 [MKT §16 «المرحلة الثالثة — تتبع الحملات والتحميلات والعملاء المحتملين وتحليل المحتوى»]:
 * tracking links and promo codes with their results [MKT §2.4, MKT-01], leads referred to Sales [MKT §4, §14], approval
 * of material before publishing [MKT §2.7], the brand guide and asset library [MKT-03], and content analysis.
 */
const OID = /^[0-9a-f]{24}$/i;

async function campaignFor(req: AuthedRequest, id: string, resource: string, action: Act) {
  if (!OID.test(id)) throw notFound();
  const c = await MktCampaign.findOne({ _id: id, deletedAt: null });
  const p = c ? await MktProject.findOne({ _id: c.projectId, deletedAt: null }) : null;
  if (!c || !p || !(await canOnProject(req, 'marketing.campaigns', 'view', p))) throw notFound();
  if (!(await canOnProject(req, resource, action, p))) throw forbidden();
  return { c, p };
}

// ------------------------------------------------------------------------------------------------
// Tracking links and promo codes [MKT §2.4, MKT-01]
// ------------------------------------------------------------------------------------------------
function buildUrl(t: { baseUrl?: string; utmSource?: string; utmMedium?: string; utmCampaign?: string; utmContent?: string }): string {
  const url = new URL(t.baseUrl!);
  url.searchParams.set('utm_source', t.utmSource!);
  url.searchParams.set('utm_medium', t.utmMedium!);
  url.searchParams.set('utm_campaign', t.utmCampaign!);
  if (t.utmContent) url.searchParams.set('utm_content', t.utmContent);
  return url.toString();
}

export async function listTracking(req: AuthedRequest, campaignId: string, q: { period?: string } = {}) {
  const { c, p } = await campaignFor(req, campaignId, 'marketing.tracking', 'view');
  const links = await MktTracking.find({ campaignId: c._id, deletedAt: null }).sort({ createdAt: 1 }).lean();
  const period = q.period ?? riyadhPeriod();
  const cells = await trackingCells([period], { campaignId: String(c._id) });
  const totals = Object.fromEntries(MKT_TRACKING_METRICS.map((m) => [m, 0])) as Record<MktTrackingMetric, number>;
  const items = links.map((l) => {
    const mine = cells.filter((x) => x.trackingId === String(l._id));
    const results = Object.fromEntries(
      MKT_TRACKING_METRICS.map((m) => {
        const cell = mine.find((x) => x.metricCode === m);
        if (cell) totals[m] += cell.value;
        return [m, cell ? { value: cell.value, source: cell.source, sourceDetail: cell.sourceDetail, at: cell.at, byName: cell.byName, all: cell.all } : null];
      }),
    );
    return {
      _id: String(l._id),
      kind: l.kind as MktTrackingKind,
      kindAr: MKT_TRACKING_KIND_AR[l.kind as MktTrackingKind],
      label: l.label,
      platform: l.platform ?? '',
      url: l.url ?? null,
      promoCode: l.promoCode ?? null,
      utm: l.kind === 'utm' ? { source: l.utmSource, medium: l.utmMedium, campaign: l.utmCampaign, content: l.utmContent ?? '' } : null,
      notes: l.notes ?? '',
      active: l.active !== false,
      createdByName: l.createdByName ?? '',
      createdAt: l.createdAt,
      results,
    };
  });
  return {
    campaignId: String(c._id),
    period,
    items,
    totals,
    can: { create: await canOnProject(req, 'marketing.tracking', 'create', p), manage: await canOnProject(req, 'marketing.tracking', 'edit', p) },
    // Where the figures come from today: typed or imported; no store or attribution tool is connected (Q2).
    integrations: marketingIntegrations().filter((i) => i.code === 'app_attribution'),
  };
}

export async function createTracking(req: AuthedRequest, campaignId: string, input: CreateMktTrackingInput) {
  const { c, p } = await campaignFor(req, campaignId, 'marketing.tracking', 'create');
  const promoCode = input.kind === 'promo' ? input.promoCode!.toUpperCase() : undefined;
  // «رمز ترويجي لكل حملة»: one code never points at two campaigns, or attribution is lost.
  if (promoCode && (await MktTracking.exists({ promoCode }))) throw conflict('الرمز الترويجي مستخدم من قبل', { path: 'promoCode' });
  const utm = input.kind === 'utm' ? { baseUrl: input.baseUrl, utmSource: input.utmSource, utmMedium: input.utmMedium, utmCampaign: input.utmCampaign, utmContent: input.utmContent } : {};
  const doc = await withTransaction(async (session) => {
    const [t] = await MktTracking.create(
      [{ campaignId: c._id, projectId: p._id, kind: input.kind, label: input.label, platform: input.platform, ...utm, url: input.kind === 'utm' ? buildUrl(utm) : undefined, promoCode, notes: input.notes, createdByUserId: req.auth.user._id, createdByName: req.auth.user.displayNameAr }],
      { session },
    );
    await logEvent(req, { recordType: 'campaign', recordId: c._id, projectId: p._id, type: 'tracking_added', note: promoCode ?? input.label }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.tracking', resourceId: String(t._id), after: t }, session);
    return t;
  });
  return { _id: String(doc._id), url: doc.url ?? null, promoCode: doc.promoCode ?? null };
}

async function loadTracking(req: AuthedRequest, id: string, action: Act) {
  if (!OID.test(id)) throw notFound();
  const t = await MktTracking.findOne({ _id: id, deletedAt: null });
  if (!t) throw notFound();
  const { c, p } = await campaignFor(req, String(t.campaignId), 'marketing.tracking', action);
  return { t, c, p };
}

export async function setTrackingActive(req: AuthedRequest, id: string, active: boolean) {
  const { t, c, p } = await loadTracking(req, id, 'edit');
  t.active = active;
  await t.save();
  await logEvent(req, { recordType: 'campaign', recordId: c._id, projectId: p._id, type: active ? 'tracking_enabled' : 'tracking_disabled', note: t.promoCode ?? t.label });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'marketing.tracking', resourceId: String(t._id), after: { active } });
  return { _id: String(t._id), active };
}

/** A typed figure for one link / code and one month. A correction is a new entry; the old one stays (golden rule 3). */
export async function recordTrackingResult(req: AuthedRequest, id: string, input: { period: string; metricCode: MktTrackingMetric; value: number; note?: string }) {
  const { t, c, p } = await loadTracking(req, id, 'create');
  if (input.period > riyadhPeriod()) throw badRequest('لا تُسجَّل نتائج شهر لم يبدأ', [{ path: 'period', message: 'شهر مستقبلي' }]);
  const row = await MktTrackingResult.create({ trackingId: t._id, campaignId: c._id, projectId: p._id, ...input, source: 'manual', byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() });
  await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.tracking', resourceId: String(t._id), after: { result: input } });
  return { _id: String(row._id) };
}

/**
 * Import from a store or attribution export [MKT §12.2 ملاحظة; DECISIONS §25 Q2]: every row names its link by id, promo
 * code, `utm_campaign` or label; the file or tool is recorded as the source; nothing is saved when a row matches nothing.
 */
export async function importTrackingResults(req: AuthedRequest, campaignId: string, input: ImportMktTrackingResultsInput) {
  const { c, p } = await campaignFor(req, campaignId, 'marketing.tracking', 'create');
  if (input.period > riyadhPeriod()) throw badRequest('لا تُسجَّل نتائج شهر لم يبدأ', [{ path: 'period', message: 'شهر مستقبلي' }]);
  const links = await MktTracking.find({ campaignId: c._id, deletedAt: null }).lean();
  const find = (row: { trackingId?: string; code?: string }) => {
    if (row.trackingId) return links.find((l) => String(l._id) === row.trackingId);
    const code = (row.code ?? '').trim();
    if (!code) return undefined;
    return links.find((l) => l.promoCode === code.toUpperCase()) ?? links.find((l) => l.utmCampaign === code || l.utmContent === code) ?? links.find((l) => l.label === code);
  };
  const unknown = input.rows.map((r, i) => (find(r) ? null : { path: `rows.${i}`, message: `لا يوجد رابط أو رمز بهذا المعرّف: ${r.code ?? r.trackingId ?? ''}` })).filter((x): x is { path: string; message: string } => !!x);
  if (unknown.length) throw badRequest('صفوف لا تطابق رابط تتبع أو رمزاً ترويجياً في هذه الحملة', unknown);
  const now = new Date();
  await MktTrackingResult.insertMany(
    input.rows.map((r) => ({ trackingId: find(r)!._id, campaignId: c._id, projectId: p._id, period: input.period, metricCode: r.metricCode, value: r.value, source: 'imported', sourceDetail: input.sourceDetail, asOf: input.asOf ?? now, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: now })),
  );
  await logEvent(req, { recordType: 'campaign', recordId: c._id, projectId: p._id, type: 'tracking_imported', note: `${input.sourceDetail} — ${input.period}` });
  await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.tracking', resourceId: String(c._id), after: { imported: input.rows.length, period: input.period, sourceDetail: input.sourceDetail } });
  return { imported: input.rows.length };
}

// ------------------------------------------------------------------------------------------------
// Leads referred to Sales [MKT §4, §5, §14; DECISIONS §25 Q7]
// ------------------------------------------------------------------------------------------------
export async function referLead(req: AuthedRequest, input: ReferMktLeadInput) {
  let project: InstanceType<typeof MktProject> | null = null;
  let label = '';
  let campaignId: string | undefined;
  if (input.campaignId) {
    const { c, p } = await campaignFor(req, input.campaignId, 'marketing.leads', 'create');
    if (input.projectId && String(p._id) !== input.projectId) throw badRequest('الحملة لا تتبع هذا المشروع', [{ path: 'campaignId', message: 'اختر حملة من المشروع نفسه' }]);
    project = p;
    campaignId = String(c._id);
    label = `${c.number} — ${c.nameAr}`;
  } else {
    project = OID.test(input.projectId ?? '') ? await MktProject.findOne({ _id: input.projectId, deletedAt: null }) : null;
    if (!project || !(await canOnProject(req, 'marketing.leads', 'create', project))) throw badRequest('المشروع غير موجود أو ليس من مشاريعك', [{ path: 'projectId', message: 'اختر مشروعاً من مشاريعك' }]);
    label = `${project.number} — ${project.nameAr}`;
  }
  // The same validation as any referral (phone format, lengths); the lead is one shared record in the CRM core.
  const parsed = createLeadSchema.safeParse({ customerName: input.customerName, contactName: input.contactName, phone: input.phone || undefined, email: input.email || undefined, interest: input.interest, notes: input.notes, channel: `التسويق — ${label}`.slice(0, 60), targetDepartment: 'sales', attachmentIds: [] });
  if (!parsed.success) throw badRequest('بيانات العميل المحتمل غير صحيحة', zodIssues(parsed.error.issues).map((i) => ({ path: i.path.join('.'), message: i.message })));
  const lead = await createLead(req, parsed.data, { campaignId, projectId: String(project._id), label });
  await logEvent(req, { recordType: campaignId ? 'campaign' : 'project', recordId: campaignId ?? project._id, projectId: project._id, type: 'lead_referred', note: `${lead.number} — ${lead.customerName}` });
  return { _id: String(lead._id), number: lead.number };
}

export async function listLeads(req: AuthedRequest, q: { projectId?: string; campaignId?: string; period?: string }) {
  const reach = await reachableProjectIds(req, 'marketing.leads');
  let projectIds = reach;
  if (q.projectId) projectIds = reach === null || reach.includes(q.projectId) ? [q.projectId] : [];
  const bounds = q.period ? periodBounds(q.period) : undefined;
  const rows = await marketingLeads({ projectIds, campaignId: q.campaignId, from: bounds?.from, to: bounds?.to, referredByUserId: q.projectId ? undefined : req.auth.user._id });
  const items = rows.map((r) => ({ ...r, stateAr: LEAD_STATE_AR[r.state as keyof typeof LEAD_STATE_AR] ?? r.state }));
  return { items, total: items.length, toSales: items.filter((i) => i.targetDepartment === 'sales').length, canRefer: !!(await perm(req, 'marketing.leads', 'create')) };
}

/** «العملاء المحتملون من الشركات — عدد العملاء المحتملين المحولين إلى قسم المبيعات» [MKT §4]. */
export async function leadsToSales(period: string, scope: { projectIds: string[] | null; campaignId?: string }): Promise<number> {
  const { from, to } = periodBounds(period);
  return leadsToSalesBetween(from, to, scope);
}
/** The same count over any window (a week for «الملخص الأسبوعي» — DECISIONS §45 «I9 built — part 3b»). */
export async function leadsToSalesBetween(from: Date, to: Date, scope: { projectIds: string[] | null; campaignId?: string }): Promise<number> {
  return (await marketingLeads({ projectIds: scope.projectIds, campaignId: scope.campaignId, from, to })).filter((l) => l.targetDepartment === 'sales').length;
}

// ------------------------------------------------------------------------------------------------
// Approval of material before publishing [MKT §2.7; DECISIONS §25 Q11]
// ------------------------------------------------------------------------------------------------
async function loadContent(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound();
  const item = await MktContentItem.findOne({ _id: id, deletedAt: null });
  const p = item ? await MktProject.findOne({ _id: item.projectId, deletedAt: null }) : null;
  if (!item || !p || !(await canOnProject(req, 'marketing.content', 'view', p))) throw notFound();
  return { item, p };
}

/** «بانتظار الاعتماد»: sent by whoever prepared it (or anyone working on the project's content). */
export async function submitContent(req: AuthedRequest, id: string) {
  const { item, p } = await loadContent(req, id);
  if (!(await canOnProject(req, 'marketing.content', 'edit', p))) throw forbidden();
  const from = item.state as MktContentState;
  if (!['draft', 'rejected'].includes(from)) throw badRequest('تُرسل للاعتماد المسودة أو المادة المرفوضة بعد تعديلها');
  const done = await MktContentItem.updateOne({ _id: item._id, state: from }, { $set: { state: 'awaiting_approval', submittedAt: new Date(), submittedByUserId: req.auth.user._id, decidedAt: null, decidedByUserId: null, decidedByName: null, decisionReason: null } });
  if (!done.modifiedCount) throw conflict('تغيّرت حالة المادة؛ حدّث الصفحة');
  await logEvent(req, { recordType: 'content', recordId: item._id, projectId: p._id, type: 'content_submitted', from, to: 'awaiting_approval', note: item.title });
  await recordAudit(actorFrom(req), { action: 'transition', resource: 'marketing.content', resourceId: String(item._id), before: { state: from }, after: { state: 'awaiting_approval' } });
  const me = String(req.auth.user._id);
  await notify({ userIds: (await marketingManagerUserIds()).filter((u) => u !== me), type: 'marketing.content.awaiting_approval', bodyAr: `${item.title} — ${req.auth.user.displayNameAr}`, link: `/marketing/content?state=awaiting_approval&projectId=${p._id}` });
  return { _id: String(item._id), state: 'awaiting_approval' as const };
}

/**
 * «اعتماد المواد التسويقية قبل النشر، والتحقق من توافقها مع الهوية البصرية المعتمدة»: the Marketing manager approves or
 * rejects with a reason. He may approve a draft directly; his own material needs no second approver (Q11 option a).
 */
export async function decideContent(req: AuthedRequest, id: string, input: { approve: boolean; reason?: string }) {
  const { item, p } = await loadContent(req, id);
  if (!(await canOnProject(req, 'marketing.content', 'approve', p))) throw forbidden('اعتماد المواد من صلاحيات مدير التسويق');
  const from = item.state as MktContentState;
  if (!['awaiting_approval', 'draft'].includes(from)) throw badRequest('المادة ليست بانتظار الاعتماد');
  const to: MktContentState = input.approve ? 'approved' : 'rejected';
  const done = await MktContentItem.updateOne({ _id: item._id, state: from }, { $set: { state: to, decidedAt: new Date(), decidedByUserId: req.auth.user._id, decidedByName: req.auth.user.displayNameAr, decisionReason: input.reason?.trim() || null } });
  if (!done.modifiedCount) throw conflict('تغيّرت حالة المادة؛ حدّث الصفحة');
  await logEvent(req, { recordType: 'content', recordId: item._id, projectId: p._id, type: input.approve ? 'content_approved' : 'content_rejected', from, to, note: input.reason?.trim() || item.title });
  await recordAudit(actorFrom(req), { action: input.approve ? 'approve' : 'reject', resource: 'marketing.content', resourceId: String(item._id), before: { state: from }, after: { state: to, reason: input.reason } });
  const me = String(req.auth.user._id);
  const tell = [...new Set([String(item.createdByUserId), String(item.submittedByUserId ?? '')])].filter((u) => u && u !== me);
  if (tell.length)
    await notify({ userIds: tell, type: 'marketing.content.decided', titleAr: input.approve ? 'اعتُمدت المادة التسويقية للنشر' : 'رُفضت المادة التسويقية', bodyAr: `${item.title}${input.reason?.trim() ? ` — ${input.reason.trim()}` : ''}`, link: `/marketing/content?projectId=${p._id}` });
  return { _id: String(item._id), state: to };
}

/** «تحليل المحتوى» [MKT §16]: per content type and platform — planned, in approval, approved, rejected, published. */
export async function contentAnalysis(req: AuthedRequest, q: { from?: string; to?: string; projectId?: string; campaignId?: string }) {
  const to = q.to ?? riyadhPeriod();
  const from = q.from ?? to;
  if (from > to) throw badRequest('بداية الفترة بعد نهايتها');
  const periods = periodsBetween(from, to);
  const reach = await reachableProjectIds(req, 'marketing.content');
  const projectIds = q.projectId ? (reach === null || reach.includes(q.projectId) ? [q.projectId] : []) : reach;
  const start = periodBounds(from).from;
  const end = periodBounds(to).to;
  const narrow = { ...projectFilter(projectIds), ...(q.campaignId ? { campaignId: q.campaignId } : {}) };
  const items = projectIds?.length === 0 ? [] : await MktContentItem.find({ deletedAt: null, ...narrow, $or: [{ createdAt: { $gte: start, $lt: end } }, { publishedAt: { $gte: start, $lt: end } }] }).lean();
  const plans = await MktPlan.find({ deletedAt: null, state: 'approved', supersededById: null, kind: 'content_month' }).lean();
  const planned = plans
    .filter((p) => periods.includes(`${p.year}-${String(p.month).padStart(2, '0')}`))
    .flatMap((p) => p.items)
    .filter((i) => (projectIds === null || projectIds.includes(String(i.projectId ?? ''))) && (!q.campaignId || String(i.campaignId ?? '') === q.campaignId));
  type Line = { key: string; label: string; planned: number; created: number; awaiting: number; approved: number; rejected: number; published: number; approvalHours: number[] };
  const lines = (keyOf: (x: { contentType?: string | null; platform?: string | null }) => string, labelOf: (k: string) => string) => {
    const map = new Map<string, Line>();
    const line = (k: string) => {
      if (!map.has(k)) map.set(k, { key: k, label: labelOf(k), planned: 0, created: 0, awaiting: 0, approved: 0, rejected: 0, published: 0, approvalHours: [] });
      return map.get(k)!;
    };
    for (const i of planned) if (keyOf(i)) line(keyOf(i)).planned++;
    for (const i of items) {
      const l = line(keyOf(i));
      if (i.createdAt >= start && i.createdAt < end) l.created++;
      if (i.state === 'awaiting_approval') l.awaiting++;
      if (i.state === 'approved') l.approved++;
      if (i.state === 'rejected') l.rejected++;
      if (i.state === 'published' && i.publishedAt && i.publishedAt >= start && i.publishedAt < end) l.published++;
      if (i.submittedAt && i.decidedAt && i.state !== 'rejected') l.approvalHours.push((i.decidedAt.getTime() - i.submittedAt.getTime()) / 3_600_000);
    }
    const all = [...map.values()];
    const totalPublished = all.reduce((s, l) => s + l.published, 0);
    return all
      .sort((a, b) => b.published - a.published || a.label.localeCompare(b.label, 'ar'))
      .map(({ approvalHours, ...l }) => ({
        ...l,
        shareBp: totalPublished ? Math.round((l.published * 10_000) / totalPublished) : null,
        adherenceBp: l.planned ? Math.round((l.published * 10_000) / l.planned) : null,
        avgApprovalHours: approvalHours.length ? Math.round((approvalHours.reduce((s, h) => s + h, 0) / approvalHours.length) * 10) / 10 : null,
      }));
  };
  const byType = lines((x) => x.contentType ?? '', contentTypeLabel);
  return { from, to, byType, byPlatform: lines((x) => x.platform ?? '', (k) => k), totals: { published: byType.reduce((s, l) => s + l.published, 0), planned: planned.length, awaiting: byType.reduce((s, l) => s + l.awaiting, 0), rejected: byType.reduce((s, l) => s + l.rejected, 0) }, stateLabels: MKT_CONTENT_STATE_AR };
}

// ------------------------------------------------------------------------------------------------
// Brand guide and asset library [MKT-03; DECISIONS §25 Q18]
// ------------------------------------------------------------------------------------------------
const assetView = (a: Record<string, unknown> & { _id: unknown; kind: string; state: string }, me: string) => ({
  _id: String(a._id),
  rootId: String(a.rootId ?? a._id),
  version: (a.version as number) ?? 1,
  current: !a.supersededById,
  kind: a.kind,
  kindAr: MKT_ASSET_KIND_AR[a.kind as keyof typeof MKT_ASSET_KIND_AR],
  title: a.title as string,
  description: (a.description as string) ?? '',
  tags: (a.tags as string[]) ?? [],
  attachmentId: String(a.attachmentId),
  projectId: a.projectId ? String(a.projectId) : null,
  state: a.state as MktAssetState,
  stateAr: MKT_ASSET_STATE_AR[a.state as MktAssetState],
  uploadedByName: (a.uploadedByName as string) ?? '',
  uploadedAt: a.createdAt as Date,
  mine: String(a.uploadedByUserId) === me,
  decidedByName: (a.decidedByName as string) ?? null,
  decidedAt: (a.decidedAt as Date) ?? null,
  decisionReason: (a.decisionReason as string) ?? null,
});
/** Approved material is for every reader of the library; a pending or rejected upload is its uploader's and the manager's. */
async function assetVisibility(req: AuthedRequest): Promise<Record<string, unknown> | null> {
  if (!(await perm(req, 'marketing.assets', 'view'))) return null;
  if (await wide(req, 'marketing.assets', 'approve')) return {};
  return { $or: [{ state: 'approved' }, { uploadedByUserId: req.auth.user._id }] };
}
export async function canReadAsset(req: AuthedRequest, id: string): Promise<boolean> {
  const vis = OID.test(id) ? await assetVisibility(req) : null;
  return !!vis && !!(await MktAsset.exists({ _id: id, deletedAt: null, ...vis }));
}

export async function listAssets(req: AuthedRequest, q: { kind?: string; state?: string; q?: string; projectId?: string; includeOld?: boolean }) {
  const vis = await assetVisibility(req);
  if (!vis) throw forbidden();
  const filter: Record<string, unknown> = { deletedAt: null, ...vis };
  if (!q.includeOld) filter.supersededById = null;
  if (q.kind) filter.kind = q.kind;
  if (q.state) filter.state = q.state;
  if (q.projectId) filter.projectId = q.projectId;
  if (q.q) {
    const needle = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$and = [{ $or: [{ title: needle }, { tags: needle }, { description: needle }] }];
  }
  const rows = await MktAsset.find(filter).sort({ kind: 1, createdAt: -1 }).limit(500).lean();
  const me = String(req.auth.user._id);
  const manage = await wide(req, 'marketing.assets', 'approve');
  return {
    items: rows.map((r) => assetView(r as never, me)),
    // «دليل الهوية البصرية»: the approved guide in force, shown first on the screen.
    brandGuide: rows.filter((r) => r.kind === 'brand_guide' && r.state === 'approved' && !r.supersededById).map((r) => assetView(r as never, me))[0] ?? null,
    pending: manage ? rows.filter((r) => r.state === 'pending').length : 0,
    can: { upload: !!(await perm(req, 'marketing.assets', 'create')), approve: manage },
  };
}

export async function createAsset(req: AuthedRequest, input: CreateMktAssetInput) {
  const manage = await wide(req, 'marketing.assets', 'approve');
  if (input.kind === 'brand_guide' && !manage) throw forbidden('دليل الهوية البصرية يرفعه مدير التسويق');
  if (input.projectId && !(await MktProject.exists({ _id: input.projectId, deletedAt: null }))) throw badRequest('المشروع غير موجود', [{ path: 'projectId', message: 'اختر مشروعاً قائماً' }]);
  const previous = input.replacesId ? await MktAsset.findOne({ _id: input.replacesId, deletedAt: null, supersededById: null }) : null;
  if (input.replacesId && !previous) throw badRequest('المادة السابقة غير موجودة أو لها إصدار أحدث', [{ path: 'replacesId', message: 'حدّث الصفحة' }]);
  const now = new Date();
  const _id = new Types.ObjectId();
  const doc = await withTransaction(async (session) => {
    await claimAttachments([input.attachmentId], 'marketing_asset', String(_id), req.auth.user._id, session);
    const [a] = await MktAsset.create(
      [
        {
          _id,
          rootId: previous?.rootId ?? previous?._id ?? _id,
          version: (previous?.version ?? 0) + 1,
          kind: previous?.kind ?? input.kind,
          title: input.title,
          description: input.description,
          tags: input.tags,
          attachmentId: input.attachmentId,
          projectId: input.projectId,
          departmentId: await marketingDepartmentId(),
          // The manager's own upload is approved material at once; a staff upload waits for him (Q11 logic, MKT-03 «المعتمدة»).
          state: manage ? 'approved' : 'pending',
          uploadedByUserId: req.auth.user._id,
          uploadedByName: req.auth.user.displayNameAr,
          ...(manage ? { decidedByUserId: req.auth.user._id, decidedByName: req.auth.user.displayNameAr, decidedAt: now } : {}),
        },
      ],
      { session },
    );
    // The earlier version leaves the library only when its replacement is approved.
    if (previous && manage) await MktAsset.updateOne({ _id: previous._id }, { $set: { supersededById: a._id } }, { session });
    await logEvent(req, { recordType: 'asset', recordId: a._id, projectId: input.projectId, type: previous ? 'asset_version' : 'asset_uploaded', note: input.title }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'marketing.assets', resourceId: String(a._id), after: a }, session);
    return a;
  });
  if (!manage) {
    const me = String(req.auth.user._id);
    await notify({ userIds: (await marketingManagerUserIds()).filter((u) => u !== me), type: 'marketing.asset.awaiting_approval', bodyAr: `${input.title} — ${req.auth.user.displayNameAr}`, link: '/marketing/assets?state=pending' });
  }
  return { _id: String(doc._id), state: doc.state as MktAssetState, version: doc.version };
}

export async function decideAsset(req: AuthedRequest, id: string, input: { approve: boolean; reason?: string }) {
  if (!(await wide(req, 'marketing.assets', 'approve'))) throw forbidden('اعتماد مواد المكتبة من صلاحيات مدير التسويق');
  const a = OID.test(id) ? await MktAsset.findOne({ _id: id, deletedAt: null }) : null;
  if (!a) throw notFound();
  if (a.state !== 'pending') throw badRequest('المادة ليست بانتظار الاعتماد');
  const to: MktAssetState = input.approve ? 'approved' : 'rejected';
  await withTransaction(async (session) => {
    const done = await MktAsset.updateOne({ _id: a._id, state: 'pending' }, { $set: { state: to, decidedByUserId: req.auth.user._id, decidedByName: req.auth.user.displayNameAr, decidedAt: new Date(), decisionReason: input.reason?.trim() || null } }, { session });
    if (!done.modifiedCount) throw conflict('تغيّرت حالة المادة؛ حدّث الصفحة');
    if (input.approve) await MktAsset.updateMany({ rootId: a.rootId, _id: { $ne: a._id }, state: 'approved', supersededById: null }, { $set: { supersededById: a._id } }, { session });
    await logEvent(req, { recordType: 'asset', recordId: a._id, projectId: a.projectId, type: input.approve ? 'asset_approved' : 'asset_rejected', note: input.reason?.trim() || a.title }, session);
    await recordAudit(actorFrom(req), { action: input.approve ? 'approve' : 'reject', resource: 'marketing.assets', resourceId: String(a._id), before: { state: 'pending' }, after: { state: to, reason: input.reason } }, session);
  });
  if (String(a.uploadedByUserId) !== String(req.auth.user._id))
    await notify({ userIds: [String(a.uploadedByUserId)], type: 'marketing.asset.decided', titleAr: input.approve ? 'اعتُمدت المادة في مكتبة المواد' : 'رُفضت المادة في مكتبة المواد', bodyAr: `${a.title}${input.reason?.trim() ? ` — ${input.reason.trim()}` : ''}`, link: '/marketing/assets' });
  return { _id: String(a._id), state: to };
}

export async function deleteAsset(req: AuthedRequest, id: string) {
  const a = OID.test(id) ? await MktAsset.findOne({ _id: id, deletedAt: null }) : null;
  if (!a || !(await canReadAsset(req, id))) throw notFound();
  const mine = String(a.uploadedByUserId) === String(req.auth.user._id);
  // The uploader withdraws his own pending upload; anything else is the manager's.
  if (!(mine && a.state === 'pending') && !isWide(await perm(req, 'marketing.assets', 'delete'), String(a.departmentId))) throw forbidden();
  a.deletedAt = new Date();
  await a.save();
  await logEvent(req, { recordType: 'asset', recordId: a._id, projectId: a.projectId, type: 'asset_deleted', note: a.title });
  await recordAudit(actorFrom(req), { action: 'delete', resource: 'marketing.assets', resourceId: String(a._id), before: a });
}

export { marketingIntegrations };
