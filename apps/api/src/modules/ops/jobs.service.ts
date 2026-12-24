import { Types } from 'mongoose';
import {
  OPS_CONTACT_FIRST_SERVICES,
  OPS_DEPARTMENT_AR,
  OPS_OPEN_PHASES,
  OPS_OPEN_VISIT_STATES,
  OPS_PHASE_AR,
  OPS_SOURCE_AR,
  OPS_SOURCE_TYPES,
  arabicSearchRegex,
  type ListOpsJobsQuery,
  type OpsCustomerContactInput,
  type OpsJobActionInput,
  type OpsScrapTaskInput,
  type OpsScrapTaskUpdateInput,
  type OpsSourceType,
  type UpdateOpsJobInput,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { actorFrom } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { claimAttachments } from '../../core/files/service';
import { getSetting } from '../../core/settings/service';
import { addBusinessDays, loadHolidaySet } from '../../core/dates/businessDays';
import { withTransaction } from '../../db';
import { OID, assertDesk, dayEnd, dayStart, logJobEvent, opsReach, userNames } from './access';
import { OpsJob, OpsJobEvent, OpsSyncState, OpsTeam, OpsVisit } from './model';
import { opsManagerUserIds, opsPeople, opsPeopleIds } from './people';
import type { OpsSourceRow } from './ports';
import { PORTS } from './sources';
import { listMaterials } from './weights/materials';
import { noticeFinance } from './finance.service';
import { cancelVisitsOfClosedSource, type SourceClosedCause } from './sourceClosed';
import { customerKindsOf } from '../crm/service';

/**
 * «صفحة استقبال الطلبات والإشعارات من الأقسام المرتبطة» [OPS §2.1, §8.1; DECISIONS §28 Q1, Q10, Q14].
 *
 * The intake is an index Operations keeps over the source records (Sales requests, initiatives, free destruction
 * requests, Customer Service transfers). It is refreshed from the sources on every read (`syncJobs`, an `updatedAt`
 * watermark per source) and after every Operations action, so it never shows a stale state; it can be rebuilt from the
 * sources at any time (`rebuild`). Operations writes only its own fields; the state is the source's.
 */

// ------------------------------------------------------------------------------------------------
// Keeping the index in step with the sources
// ------------------------------------------------------------------------------------------------
/** Waiting for an appointment (the §2.1 «جديد» and «قيد المراجعة»): the scheduling deadline counts only then. */
const awaitingSchedule = (row: OpsSourceRow) => row.phase === 'new' || row.state === 'ops_review';

async function scheduleDueFor(row: OpsSourceRow, holidays: Set<string>, days: number | null): Promise<Date | null> {
  if (!awaitingSchedule(row)) return null;
  // Sales and Sustainability carry the 3-business-day SLA in their own workflow (DECISIONS §20 Q15, §26); a Customer
  // Service transfer gets the Operations setting (Q10, provisional). Nothing is late while the setting is empty.
  if (row.sourceType !== 'cs_transfer') return row.dueAt;
  return days ? addBusinessDays(row.referredAt, days, holidays) : null;
}

/** Returns how many open visits FLW-13 cancelled with requests read as closed. */
export async function upsertRows(rows: OpsSourceRow[], opts: { cause?: SourceClosedCause } = {}): Promise<number> {
  if (!rows.length) return 0;
  let cancelled = 0;
  const [holidays, days] = await Promise.all([loadHolidaySet(), getSetting('ops.scheduleWithinBusinessDays') as Promise<number | null>]);
  for (const row of rows) {
    const existing = await OpsJob.findOne({ sourceType: row.sourceType, sourceId: row.sourceId }).select('siteCorrected assigneeUserId phase').lean();
    const scheduleDueAt = await scheduleDueFor(row, holidays, days);
    const mirror: Record<string, unknown> = {
      number: row.number,
      departmentCode: row.departmentCode,
      referredAt: row.referredAt,
      beneficiary: { name: row.beneficiary.name, ...(row.beneficiary.customerId ? { customerId: row.beneficiary.customerId } : {}), ...(row.beneficiary.entityId ? { entityId: row.beneficiary.entityId } : {}) },
      serviceType: row.serviceType,
      serviceAr: row.serviceAr,
      requestedAt: row.requestedAt,
      scheduledAt: row.scheduledAt,
      state: row.state,
      stateAr: row.stateAr,
      phase: row.phase,
      sourceDueAt: row.dueAt,
      scheduleDueAt,
      sourceUpdatedAt: row.updatedAt,
      followerUserIds: row.followerUserIds,
      ...(row.contact ? { contact: row.contact } : {}),
      ...(row.rentalDays ? { rentalDays: row.rentalDays } : {}),
    };
    if (!existing?.siteCorrected) Object.assign(mirror, { 'site.region': row.region, 'site.city': row.city, 'site.address': row.address, 'site.locationUrl': row.locationUrl });
    // The source's own assignee (Sustainability appointment, Customer Service transfer) shows until Operations names one.
    if (!existing?.assigneeUserId && row.sourceAssigneeUserId) mirror.assigneeUserId = row.sourceAssigneeUserId;
    // A new deadline (the record came back to Operations) may be told again.
    if (!scheduleDueAt) mirror.lateNotifiedAt = null;
    try {
      await OpsJob.updateOne({ sourceType: row.sourceType, sourceId: row.sourceId }, { $set: mirror }, { upsert: true });
    } catch (err) {
      // Two readers creating the same job at once: the unique index keeps one; the other retries as an update.
      if ((err as { code?: number }).code !== 11000) throw err;
      await OpsJob.updateOne({ sourceType: row.sourceType, sourceId: row.sourceId }, { $set: mirror });
    }
    // §4: Finance is told when Operations finishes a Sales or Sustainability request (not on the first read of an old one).
    if (existing && existing.phase !== 'completed' && row.phase === 'completed' && row.sourceType !== 'cs_transfer') {
      const job = await OpsJob.findOne({ sourceType: row.sourceType, sourceId: row.sourceId }).select('_id').lean();
      if (job) await noticeFinance(job._id);
    }
    // QA owner FLW-13 [OPS §2.1, §2.4; DECISIONS §50]: a request closed for Operations takes its open visits with it, and
    // one back with its source by a step it may take back tells them — asked on every read of such a row, so a step that
    // failed is taken on the next read and a repeat finds none.
    if (row.phase === 'closed' || row.phase === 'waiting') cancelled += await cancelVisitsOfClosedSource(row, opts.cause);
  }
  return cancelled;
}

/** Read every source changed since its watermark into the index. Cheap when nothing changed. */
export async function syncJobs(only?: OpsSourceType[]): Promise<number> {
  let n = 0;
  for (const type of only ?? OPS_SOURCE_TYPES) {
    const state = await OpsSyncState.findOne({ sourceType: type }).lean();
    let since = state?.since ? new Date(state.since.getTime() - 1000) : undefined;
    for (;;) {
      const rows = await PORTS[type].rows({ since, limit: 500 });
      await upsertRows(rows);
      n += rows.length;
      if (!rows.length) break;
      const last = rows.reduce((m, r) => (r.updatedAt > m ? r.updatedAt : m), rows[0].updatedAt);
      await OpsSyncState.updateOne({ sourceType: type }, { $set: { since: last, at: new Date() } }, { upsert: true });
      if (rows.length < 500 || (since && last.getTime() <= since.getTime())) break;
      since = last;
    }
  }
  return n;
}
/** Rebuild the index from the sources (the O1 takeover, and a repair tool). Operations' own fields are kept. */
export async function rebuildJobs(): Promise<number> {
  await OpsSyncState.deleteMany({});
  return syncJobs();
}
/** Read one source record into the index now (after an Operations action, or when its source told of a change). */
export async function syncOne(type: OpsSourceType, id: string, cause?: SourceClosedCause): Promise<void> {
  await upsertRows(await PORTS[type].rows({ ids: [id] }), { cause });
}

/**
 * QA owner FLW-13 — the daily net (`ops.visits.closed_sources`): every request with a visit still open is read again from
 * its source into the index, so a request closed before the rule, or whose closing event and reads were missed, takes its
 * open visits the same way (`cancelVisitsOfClosedSource`). Returns the requests read and the visits cancelled.
 */
export async function sweepOpenVisitSources(): Promise<{ requests: number; cancelled: number }> {
  const pairs = await OpsVisit.aggregate<{ _id: { t: OpsSourceType; s: unknown } }>([
    { $match: { state: { $in: OPS_OPEN_VISIT_STATES }, deletedAt: null } },
    { $group: { _id: { t: '$sourceType', s: '$sourceId' } } },
  ]);
  let cancelled = 0;
  for (const type of OPS_SOURCE_TYPES) {
    const ids = pairs.filter((p) => p._id.t === type).map((p) => String(p._id.s));
    for (let i = 0; i < ids.length; i += 200)
      cancelled += await upsertRows(await PORTS[type].rows({ ids: ids.slice(i, i + 200) }), { cause: { event: 'ops.visits.closed_sources' } });
  }
  return { requests: pairs.length, cancelled };
}

// ------------------------------------------------------------------------------------------------
// Lists
// ------------------------------------------------------------------------------------------------
/** The one filter builder of the intake list; the home page and the dashboard count with it. */
export function jobFilter(q: Partial<ListOpsJobsQuery>, userId: string, now = new Date()): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  const and: Record<string, unknown>[] = [];
  if (q.source) f.sourceType = q.source;
  if (q.department) f.departmentCode = q.department;
  if (q.phase) f.phase = q.phase;
  else if (q.open) f.phase = { $in: OPS_OPEN_PHASES };
  if (q.late) f.scheduleDueAt = { $lt: now };
  if (q.region) f['site.region'] = q.region;
  if (q.city) f['site.city'] = q.city;
  if (q.service) f.serviceType = q.service;
  if (q.assigneeUserId) f.assigneeUserId = new Types.ObjectId(q.assigneeUserId);
  if (q.unassigned) f.assigneeUserId = null;
  if (q.mine) f.assigneeUserId = new Types.ObjectId(userId);
  if (q.from || q.to) f.referredAt = { ...(q.from ? { $gte: dayStart(q.from) } : {}), ...(q.to ? { $lt: dayEnd(q.to) } : {}) };
  if (q.q) and.push({ $or: [{ number: q.q.toUpperCase() }, { 'beneficiary.name': arabicSearchRegex(q.q) }, { serviceAr: arabicSearchRegex(q.q) }] });
  if (and.length) f.$and = and;
  return f;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function jobCards(rows: any[], now = new Date()) {
  const [names, teams, kinds] = await Promise.all([
    userNames(rows.map((j) => j.assigneeUserId)),
    OpsTeam.find({ _id: { $in: rows.map((j) => j.teamId).filter(Boolean) } }).select('nameAr').lean(),
    customerKindsOf(rows.map((j) => j.beneficiary?.customerId)),
  ]);
  const teamName = new Map(teams.map((t) => [String(t._id), t.nameAr]));
  return rows.map((j) => ({
    _id: String(j._id),
    sourceType: j.sourceType as OpsSourceType,
    sourceAr: OPS_SOURCE_AR[j.sourceType as OpsSourceType],
    sourceId: String(j.sourceId),
    number: j.number as string,
    departmentCode: j.departmentCode as string,
    departmentAr: OPS_DEPARTMENT_AR[j.departmentCode] ?? j.departmentCode,
    referredAt: j.referredAt as Date,
    beneficiaryName: (j.beneficiary?.name ?? '') as string,
    /** OR1 [DECISIONS §44 Q3]: «فرد» or «منشأة», from the one customer file; null for an entity or a caller with no file. */
    customerKind: (j.beneficiary?.customerId ? (kinds.get(String(j.beneficiary.customerId)) ?? null) : null) as 'individual' | 'organization' | null,
    serviceType: (j.serviceType ?? '') as string,
    serviceAr: (j.serviceAr ?? '') as string,
    region: (j.site?.region ?? '') as string,
    city: (j.site?.city ?? '') as string,
    address: (j.site?.address ?? '') as string,
    locationUrl: (j.site?.locationUrl ?? '') as string,
    lat: (j.site?.lat ?? null) as number | null,
    lng: (j.site?.lng ?? null) as number | null,
    requestedAt: (j.requestedAt ?? null) as Date | null,
    scheduledAt: (j.scheduledAt ?? null) as Date | null,
    proposedAt: (j.proposedAt ?? null) as Date | null,
    assigneeUserId: j.assigneeUserId ? String(j.assigneeUserId) : null,
    assigneeName: j.assigneeUserId ? (names.get(String(j.assigneeUserId)) ?? '') : '',
    teamId: j.teamId ? String(j.teamId) : null,
    teamName: j.teamId ? (teamName.get(String(j.teamId)) ?? '') : '',
    state: j.state as string,
    stateAr: (j.stateAr ?? j.state) as string,
    phase: j.phase as string,
    phaseAr: OPS_PHASE_AR[j.phase as keyof typeof OPS_PHASE_AR],
    scheduleDueAt: (j.scheduleDueAt ?? null) as Date | null,
    late: !!j.scheduleDueAt && new Date(j.scheduleDueAt) < now,
  }));
}
export type JobCard = Awaited<ReturnType<typeof jobCards>>[number];

/** Who sees the intake: the desk and all-scope readers see everything; field staff only what is assigned to them. */
async function scopeFilter(req: AuthedRequest): Promise<Record<string, unknown>> {
  const r = await opsReach(req);
  if (r.reader) return {};
  if (r.field) return { assigneeUserId: new Types.ObjectId(r.userId) };
  throw forbidden('صفحة الطلبات الواردة لقسم التشغيل');
}

/**
 * OR1 [DECISIONS §44 Q3]: the customer's kind is the file's, read live (never copied into the intake), so the filter
 * keeps the requests whose customer file is of that kind.
 */
async function kindFilter(kind: string | undefined, base: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!kind) return {};
  const ids = (await OpsJob.distinct('beneficiary.customerId', { ...base, 'beneficiary.customerId': { $ne: null } })).filter(Boolean);
  const kinds = await customerKindsOf(ids);
  return { 'beneficiary.customerId': { $in: ids.filter((id) => kinds.get(String(id)) === kind) } };
}

export async function listJobs(req: AuthedRequest, q: ListOpsJobsQuery) {
  const scope = await scopeFilter(req);
  await syncJobs();
  const base = { ...jobFilter(q, String(req.auth.user._id)), ...scope };
  const f = { ...base, ...(await kindFilter(q.kind, base)) };
  const [rows, total] = await Promise.all([
    OpsJob.find(f)
      .sort({ referredAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    OpsJob.countDocuments(f),
  ]);
  return { items: await jobCards(rows), total, page: q.page, limit: q.limit };
}

// ------------------------------------------------------------------------------------------------
// One job: the source read-only, Operations' own panel, the actions open to the caller
// ------------------------------------------------------------------------------------------------
const assertType = (t: string): OpsSourceType => {
  if (!(OPS_SOURCE_TYPES as readonly string[]).includes(t)) throw notFound();
  return t as OpsSourceType;
};

export async function getJob(req: AuthedRequest, sourceType: string, sourceId: string) {
  const type = assertType(sourceType);
  if (!OID.test(sourceId)) throw notFound();
  const r = await opsReach(req);
  if (!r.reader) throw notFound();
  // The source decides whether the caller may open its record (404 otherwise).
  const detail = await PORTS[type].detail(req, sourceId);
  await upsertRows([detail.row]);
  const job = await OpsJob.findOne({ sourceType: type, sourceId }).lean();
  if (!job) throw notFound();
  const [card] = await jobCards([job]);
  const [events, last] = await Promise.all([OpsJobEvent.find({ jobId: job._id }).sort({ at: 1 }).lean(), OpsVisit.findOne({ jobId: job._id, state: 'done', deletedAt: null }).sort({ finishedAt: -1 }).select('number notes recommendations findings').lean()]);
  // Q14: the result of a transfer is prefilled from the last visit that took place.
  const lastVisit = last ? { number: last.number, summary: [`${last.number}:`, last.findings?.result, last.notes, last.recommendations].filter(Boolean).join(' ') } : null;
  return {
    ...card,
    notes: job.notes ?? '',
    attachmentIds: (job.attachmentIds ?? []).map(String),
    siteCorrected: !!job.siteCorrected,
    source: { facts: detail.facts, attachmentIds: detail.attachmentIds, log: detail.log, link: detail.sourceLink, extra: { ...detail.extra, lastVisit } },
    ...(await contactAndPlan(job, detail.extra)),
    actions: r.desk ? detail.actions : [],
    // OR9 (Q38 (c)): the desk raises a follow-up task where the source has them (Sales' scrap); Sales' service lets the
    // assignee or a manager mark it — `markTasks` is the manager's, the assignee is told by `userId`.
    can: { edit: r.desk, assign: r.desk, act: r.desk, tasks: r.desk && !!PORTS[type].addTask && card.serviceType === 'scrap', markTasks: r.manager },
    userId: r.userId,
    events: events.map((e) => ({ _id: String(e._id), type: e.type, from: e.from ?? null, to: e.to ?? null, note: e.note ?? '', byName: e.byName ?? '', at: e.at })),
  };
}

/** Whether a job needs «تم التواصل مع العميل» before its first visit and keeps its visits within the count (R5). */
export const contactFirst = (job: { sourceType?: string | null; serviceType?: string | null }) =>
  job.sourceType === 'sales_request' && (OPS_CONTACT_FIRST_SERVICES as readonly string[]).includes(job.serviceType ?? '');
/** The count Sales set («عدد الزيارات»), read from the source's port; null when the request has none. */
export const visitCountOf = (extra: Record<string, unknown> | undefined): number | null => (typeof extra?.visitCount === 'number' ? (extra.visitCount as number) : null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function contactAndPlan(job: any, extra: Record<string, unknown> | undefined) {
  const { visitPlanOf } = await import('./reads');
  const count = visitCountOf(extra);
  const plan = await visitPlanOf(job.sourceType, String(job.sourceId));
  const contact = contactFirst(job) ? await OpsJobEvent.findOne({ jobId: job._id, type: 'customer_contacted' }).sort({ at: -1 }).lean() : null;
  return {
    visitPlan: count === null ? null : { count, scheduled: plan.scheduled, done: plan.done },
    contactFirst: contactFirst(job),
    customerContacted: contact ? { at: contact.at, byName: contact.byName ?? '', outcome: contact.note ?? '' } : null,
  };
}

/**
 * «تم التواصل مع العميل» (R5; DECISIONS §42 Q30, provisional): the desk records that it reached the customer, with the
 * outcome — a job event (append-only), audited. Required on a container sale before its first visit date.
 */
export async function recordCustomerContact(req: AuthedRequest, sourceType: string, sourceId: string, input: OpsCustomerContactInput) {
  const type = assertType(sourceType);
  await assertDesk(req);
  if (!OID.test(sourceId)) throw notFound();
  await PORTS[type].detail(req, sourceId); // the caller may open the source
  const job = await OpsJob.findOne({ sourceType: type, sourceId }).lean();
  if (!job) throw notFound();
  if (job.phase === 'closed') throw badRequest('الطلب مغلق لدى التشغيل');
  await logJobEvent(req, { jobId: job._id, type: 'customer_contacted', note: input.outcome });
  await recordAudit(actorFrom(req), { action: 'create', resource: 'ops.jobs', resourceId: String(job._id), after: { customerContacted: input.outcome } });
  return getJob(req, type, sourceId);
}

export async function updateJob(req: AuthedRequest, sourceType: string, sourceId: string, input: UpdateOpsJobInput) {
  const type = assertType(sourceType);
  await assertDesk(req);
  await PORTS[type].detail(req, sourceId); // the caller may open the source
  const job = await OpsJob.findOne({ sourceType: type, sourceId });
  if (!job) throw notFound();
  const set: Record<string, unknown> = {};
  const events: { type: string; from?: string; to?: string; note?: string }[] = [];
  const names = await userNames([job.assigneeUserId, input.assigneeUserId]);
  let assignedTo: string | null = null;
  if (input.assigneeUserId !== undefined && String(job.assigneeUserId ?? '') !== String(input.assigneeUserId ?? '')) {
    if (input.assigneeUserId && !(await opsPeopleIds()).includes(input.assigneeUserId))
      throw badRequest('الموظف ليس من قسم التشغيل', [{ path: 'assigneeUserId', message: 'اختر من موظفي التشغيل' }]);
    if (job.assigneeUserId && !input.reason?.trim()) throw badRequest('اذكر سبب تغيير الموظف المسؤول', [{ path: 'reason', message: 'السبب مطلوب عند إعادة الإسناد' }]);
    // A Customer Service transfer carries its own assignee: it must be someone who may act on it (the desk).
    if (type === 'cs_transfer' && input.assigneeUserId) await PORTS.cs_transfer.assign!(req, sourceId, input.assigneeUserId);
    set.assigneeUserId = input.assigneeUserId;
    assignedTo = input.assigneeUserId;
    events.push({ type: job.assigneeUserId ? 'reassigned' : 'assigned', from: job.assigneeUserId ? names.get(String(job.assigneeUserId)) : undefined, to: input.assigneeUserId ? names.get(input.assigneeUserId) : 'بدون', note: input.reason?.trim() });
  }
  if (input.teamId !== undefined) {
    if (input.teamId && !(await OpsTeam.exists({ _id: input.teamId, deletedAt: null, active: true }))) throw badRequest('الفريق غير موجود', [{ path: 'teamId', message: 'اختر فريقاً' }]);
    set.teamId = input.teamId;
    events.push({ type: 'team', note: input.teamId ?? 'بدون' });
  }
  const siteKeys = ['region', 'city', 'address', 'lat', 'lng'] as const;
  if (siteKeys.some((k) => input[k] !== undefined)) {
    if (input.region !== undefined && input.region && !((await getSetting('sustainability.regions')) as string[]).includes(input.region))
      throw badRequest('المنطقة ليست من القائمة', [{ path: 'region', message: 'اختر من المناطق الإدارية' }]);
    for (const k of siteKeys) if (input[k] !== undefined) set[`site.${k}`] = input[k];
    set.siteCorrected = true;
    events.push({ type: 'site', note: [input.region, input.city, input.address].filter(Boolean).join(' — ') || 'تحديث الإحداثيات' });
  }
  if (input.proposedAt !== undefined) {
    set.proposedAt = input.proposedAt ? new Date(input.proposedAt) : null;
    events.push({ type: 'proposed', to: input.proposedAt ?? 'بدون' });
  }
  if (input.notes !== undefined) {
    set.notes = input.notes;
    events.push({ type: 'notes', note: input.notes });
  }
  if (!Object.keys(set).length && !input.addAttachmentIds?.length) return getJob(req, type, sourceId);
  await withTransaction(async (session) => {
    if (input.addAttachmentIds?.length) await claimAttachments(input.addAttachmentIds, 'ops_job', String(job._id), req.auth.user._id, session);
    const upd = await OpsJob.updateOne(
      { _id: job._id, updatedAt: job.updatedAt },
      { ...(Object.keys(set).length ? { $set: set } : {}), ...(input.addAttachmentIds?.length ? { $addToSet: { attachmentIds: { $each: input.addAttachmentIds } } } : {}) },
      { session },
    );
    if (upd.modifiedCount !== 1) throw conflict('تغيّر الطلب أثناء العمل، حدّث الصفحة');
    for (const e of events) await logJobEvent(req, { jobId: job._id, ...e }, session);
    if (input.addAttachmentIds?.length) await logJobEvent(req, { jobId: job._id, type: 'files', note: String(input.addAttachmentIds.length) }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'ops.jobs', resourceId: String(job._id), before: { assigneeUserId: job.assigneeUserId, site: job.site, proposedAt: job.proposedAt }, after: set }, session);
  });
  // «إرسال إشعارات بالتكليف» [OPS §3]
  if (assignedTo && assignedTo !== String(req.auth.user._id))
    await notify({ userIds: [assignedTo], type: 'ops.job.assigned', bodyAr: `${job.number} — ${job.serviceAr ?? ''} — ${job.beneficiary?.name ?? ''}`, link: `/ops/requests/${type}/${sourceId}`, data: { sourceType: type, sourceId } });
  return getJob(req, type, sourceId);
}

/** One Operations action on the source record, through its port (the source's own workflow and rules apply). */
export async function actOnJob(req: AuthedRequest, sourceType: string, sourceId: string, input: OpsJobActionInput) {
  const type = assertType(sourceType);
  await assertDesk(req);
  if (!OID.test(sourceId)) throw notFound();
  await PORTS[type].act(req, sourceId, input);
  await syncOne(type, sourceId);
  return getJob(req, type, sourceId);
}

// ------------------------------------------------------------------------------------------------
// OR9: the SAL §5.6 follow-up tasks of a scrap request on Operations' page
// ------------------------------------------------------------------------------------------------
/**
 * «رفع مهمة» from Operations' request page [SAL §5.6 ثانياً; OPS §2.2; DECISIONS §44 Q38 (c)]. The task stays Sales'
 * record: the port calls Sales' own service, whose checks decide — the desk raises a task, the assignee or a manager
 * marks it, only the roles of `sales.scrapTransferRoles` set the transfer (on their own pages), and Operations never
 * types a price. Operations' log keeps a line for it (append-only).
 */
export async function addJobTask(req: AuthedRequest, sourceType: string, sourceId: string, input: OpsScrapTaskInput) {
  const type = assertType(sourceType);
  await assertDesk(req);
  if (!OID.test(sourceId)) throw notFound();
  const port = PORTS[type];
  if (!port.addTask) throw notFound();
  const t = await port.addTask(req, sourceId, input);
  await syncOne(type, sourceId);
  const job = await OpsJob.findOne({ sourceType: type, sourceId }).select('_id').lean();
  if (job) await logJobEvent(req, { jobId: job._id, type: 'scrap_task', note: [input.taskType, t.taskNumber].filter(Boolean).join(' — ') });
  return getJob(req, type, sourceId);
}

/** «تمت / لم تتم» (and the notes) on a follow-up task, through Sales' service and its checks (Q38 (c)). */
export async function updateJobTask(req: AuthedRequest, sourceType: string, sourceId: string, taskId: string, input: OpsScrapTaskUpdateInput) {
  const type = assertType(sourceType);
  await assertDesk(req);
  if (!OID.test(sourceId) || !OID.test(taskId)) throw notFound();
  const port = PORTS[type];
  if (!port.updateTask) throw notFound();
  await port.updateTask(req, sourceId, taskId, input);
  if (input.taskStatus) {
    const job = await OpsJob.findOne({ sourceType: type, sourceId }).select('_id').lean();
    if (job) await logJobEvent(req, { jobId: job._id, type: input.taskStatus === 'done' ? 'scrap_task_done' : 'scrap_task_not_done' });
  }
  return getJob(req, type, sourceId);
}

// ------------------------------------------------------------------------------------------------
// Home, meta and the late job
// ------------------------------------------------------------------------------------------------
export async function opsMeta(req: AuthedRequest) {
  const r = await opsReach(req);
  const [regions, cities, teams, people, services] = await Promise.all([
    getSetting('sustainability.regions') as Promise<string[]>,
    getSetting('ops.cities') as Promise<Record<string, string[]>>,
    r.reader ? OpsTeam.find({ deletedAt: null, active: true }).select('nameAr').sort({ nameAr: 1 }).lean() : [],
    r.reader ? opsPeople() : [],
    // OR1: the service types the intake holds, for its «نوع الخدمة» control (each source names its own services).
    r.reader ? OpsJob.aggregate<{ _id: string; labelAr: string }>([{ $match: { serviceType: { $nin: [null, ''] } } }, { $group: { _id: '$serviceType', labelAr: { $first: '$serviceAr' } } }, { $sort: { labelAr: 1 } }]) : [],
  ]);
  return {
    member: r.desk || r.field,
    desk: r.desk,
    manager: r.manager,
    field: r.field && !r.desk,
    reader: r.reader,
    // O4 [§4]: Finance reads «العمليات المنفذة».
    finance: req.auth.roleCodes.includes('finance_staff') || req.auth.roleCodes.includes('finance_manager'),
    regions,
    cities,
    teams: teams.map((t) => ({ _id: String(t._id), nameAr: t.nameAr })),
    people,
    sources: OPS_SOURCE_TYPES.map((code) => ({ code, labelAr: OPS_SOURCE_AR[code] })),
    services: services.map((x) => ({ code: x._id, labelAr: x.labelAr || x._id })),
    // O2 [Q8]: the one materials list, for the weights on a visit.
    materials: r.reader || r.field ? await listMaterials(true) : [],
  };
}

/** `/ops` — «مهامي» and the desk's counters, each opening the intake list with the same filter. */
export async function opsHome(req: AuthedRequest) {
  const r = await opsReach(req);
  if (!r.reader && !r.field) throw forbidden();
  await syncJobs();
  const me = String(req.auth.user._id);
  const scope = r.reader ? {} : { assigneeUserId: new Types.ObjectId(me) };
  const count = (q: Partial<ListOpsJobsQuery>) => OpsJob.countDocuments({ ...jobFilter(q, me), ...scope });
  const [mine, fresh, open, late, unassigned, completed] = await Promise.all([
    count({ mine: 'true', open: 'true' }),
    count({ phase: 'new' }),
    count({ open: 'true' }),
    count({ late: 'true' }),
    r.reader ? count({ unassigned: 'true', open: 'true' }) : 0,
    count({ phase: 'completed' }),
  ]);
  const mineRows = await OpsJob.find({ ...jobFilter({ mine: 'true', open: 'true' }, me) }).sort({ referredAt: 1 }).limit(20).lean();
  return { counts: { mine, new: fresh, open, late, unassigned, completed }, mine: await jobCards(mineRows) };
}

/**
 * «الطلبات المتأخرة» [OPS §5; Q10]: a job past its scheduling deadline is told once to the Operations managers and the
 * assignee. Sales requests are skipped — the Sales module already tells the holding department (DECISIONS §20 S2).
 */
export async function runJobLateAlerts(now = new Date()): Promise<{ notified: number }> {
  await syncJobs();
  const rows = await OpsJob.find({ scheduleDueAt: { $lt: now }, lateNotifiedAt: null, sourceType: { $ne: 'sales_request' } }).limit(200).lean();
  if (!rows.length) return { notified: 0 };
  const managers = await opsManagerUserIds();
  let notified = 0;
  for (const j of rows) {
    const claimed = await OpsJob.updateOne({ _id: j._id, lateNotifiedAt: null }, { $set: { lateNotifiedAt: now } });
    if (claimed.modifiedCount !== 1) continue;
    await notify({ userIds: [...managers, ...(j.assigneeUserId ? [String(j.assigneeUserId)] : [])], type: 'ops.job.late', bodyAr: `${j.number} — ${j.serviceAr ?? ''} — ${j.beneficiary?.name ?? ''}`, link: `/ops/requests/${j.sourceType}/${j.sourceId}`, data: { sourceType: j.sourceType, sourceId: String(j.sourceId) } });
    notified++;
  }
  return { notified };
}

/** Files on a job open for whoever may read the intake. */
export async function canReadJob(req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const r = await opsReach(req);
  if (r.reader) return !!(await OpsJob.exists({ _id: id }));
  return r.field && !!(await OpsJob.exists({ _id: id, assigneeUserId: req.auth.user._id }));
}
export async function jobLabel(idOrNumber: string) {
  const j = await OpsJob.findOne(OID.test(idOrNumber) ? { _id: idOrNumber } : { number: idOrNumber.toUpperCase() }).select('number serviceAr beneficiary').lean();
  return j ? { id: String(j._id), label: `${j.number} — ${j.serviceAr ?? ''} — ${j.beneficiary?.name ?? ''}` } : null;
}

/**
 * OR11 — «بيع مواد» in «مهامي» [OPS §2.1, §7; DECISIONS §44 Q41 (a), Q40 (a)]: each sale has one responsible Operations
 * employee, set by the manager as for every request, and the open sale reaches that employee's «مهامي» › «أعمال مسندة
 * إليّ من الأقسام» — read from the intake, no task row copied. A finished or closed sale leaves it.
 */
export async function materialSaleWorkItems(req: AuthedRequest, now = new Date()) {
  await syncJobs(['sales_request']);
  const rows = await OpsJob.find({ sourceType: 'sales_request', serviceType: 'materialSale', assigneeUserId: req.auth.user._id, phase: { $in: ['new', 'in_progress', 'waiting'] } })
    .sort({ scheduledAt: 1, referredAt: 1 })
    .limit(100)
    .lean();
  return rows.map((j) => ({
    id: String(j._id),
    source: 'ops_job',
    number: j.number,
    titleAr: [j.beneficiary?.name, j.site?.region].filter(Boolean).join(' — '),
    kindAr: 'بيع مواد — تحميل',
    dueAt: j.scheduledAt ?? null,
    stateAr: j.stateAr ?? '',
    link: `/ops/requests/sales_request/${String(j.sourceId)}`,
    late: !!j.scheduleDueAt && new Date(j.scheduleDueAt) < now,
  }));
}
