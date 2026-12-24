import { Types, type ClientSession } from 'mongoose';
import {
  OPS_DEPARTMENT_AR,
  OPS_OPEN_VISIT_STATES,
  OPS_VISIT_FILE_GROUP_AR,
  OPS_VISIT_FILE_GROUPS,
  OPS_VISIT_FINISH_RULE_AR,
  OPS_VISIT_MOVABLE_STATES,
  OPS_VISIT_PHOTO_TITLE_AR,
  type OpsPhotoField,
  type OpsVisitPhotoFields,
  OPS_VISIT_STATE_AR,
  OPS_VISIT_UNCOUNTED_TYPES,
  OPS_VISIT_TYPE_AR,
  RESULT_PHOTO_IMAGES_ONLY_AR,
  type CreateOpsVisitInput,
  type ListOpsVisitsQuery,
  type NotificationType,
  type OpsLocationInput,
  type OpsSourceType,
  type OpsVisitFileGroup,
  type OpsVisitActionInput,
  type OpsVisitMoveInput,
  type OpsVisitState,
  type OpsVisitType,
  type OpsVisitUpdateInput,
  type OpsVisitWeightsInput,
  type OpsVisitsPeriodQuery,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { actorFrom } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { claimAttachments } from '../../core/files/service';
import { Attachment } from '../../core/files/model';
import type { AccessContext } from '../../core/access/registry';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { CalendarEvent } from '../../core/calendar/model';
import type { CalendarItem } from '../../core/calendar/sources';
import { canAccessRecord, canOpenRecordPage } from '../../core/access/registry';
import { Department } from '../../core/org/model';
import type { WorkItem } from '../../core/tasks/service';
import { withTransaction, type Id } from '../../db';
import { assertScheduleEntryOfRequest, contractScheduleForRequest, markScheduleDoneByVisit } from '../sales/contracts.service';
import { initiativeHasPhoto, onReceipt } from '../sustainability/weightsPort';
import { OID, assertDesk, dayEnd, dayStart, opsReach, riyadhDay, userNames } from './access';
import { contactFirst, syncJobs, syncOne, upsertRows, visitCountOf } from './jobs.service';
import { visitImageIds, visitPhotoCountOfSource, visitPlanOf } from './reads';
import { OpsIdempotency, OpsJob, OpsJobEvent, OpsTeam, OpsVehicle, OpsVehicleBooking, OpsVisit, OpsVisitEvent } from './model';
import { opsDeskUserIds, opsManagerUserIds, opsPeopleIds } from './people';
import { PORTS } from './sources';
import { opensVisitsToSource, sourceMayOpen } from './ports';
import { teamIdsOf } from './service';
import { assertReceiptInput, insertReceipt, receiptCards, type ReceiptSource } from './weights/receipts';
import { WeightReceipt } from './weights/model';
import { deliverReservedOnVisit } from './containers.service';
import { followVisitBooking } from './vehicles.service';
import { releaseCancelledVisit } from './sourceClosed';
import { financeMayReadVisit } from './finance.service';
import { recordFirstVisit, recordFirstVisitOutcome } from './onTime';

/**
 * «خدمة الزيارات الميدانية» [OPS §2.4], the scrap steps on visits [§2.2], the operational calendar's items [§3];
 * DECISIONS §28 Q1, Q6, Q7, Q8, Q12, Q13, Q17.
 *
 * A visit belongs to one request in the intake (its job). The desk creates, reschedules, postpones and cancels it; the
 * people it is assigned to — the employees named on it and the members of its team — confirm, start, add photos,
 * findings and weights, finish it or record that it did not take place. The visit drives the source record through
 * the source's own workflow: creating it schedules the request, starting it starts the request, finishing the visit
 * marked «آخر زيارة للطلب» completes the Operations stage. That source step is taken in the name of the employee who
 * did the visit, as the Operations desk would (the visit's assignment is the delegation — the source logs the person).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const OPEN = OPS_OPEN_VISIT_STATES as readonly string[];

/** The source step a visit takes, as the desk would (the source's own rules and log apply). */
function asDesk(req: AuthedRequest): AuthedRequest {
  return { ...req, auth: { ...req.auth, roleCodes: [...new Set([...req.auth.roleCodes, 'ops_staff'])] } } as AuthedRequest;
}

type TeamPeople = { memberUserIds?: unknown[] | null; leaderUserId?: unknown } | null | undefined;
/** The visit's people — its assignees, its team's members and leader — whom the visit page opens for (`load`). */
function holdersWith(v: Row, team: TeamPeople): string[] {
  return [...new Set([...v.assigneeUserIds.map(String), ...(team?.memberUserIds ?? []).map(String), ...(team?.leaderUserId ? [String(team.leaderUserId)] : [])])];
}
async function holders(v: Row): Promise<string[]> {
  const team = v.teamId ? await OpsTeam.findById(v.teamId).select('memberUserIds leaderUserId').lean() : null;
  return holdersWith(v, team);
}
interface VisitReach {
  desk: boolean;
  reader: boolean;
  holder: boolean;
}
async function reachOn(req: AuthedRequest, v: Row): Promise<VisitReach> {
  const r = await opsReach(req, 'ops.visits');
  const holder = (await holders(v)).includes(String(req.auth.user._id));
  return { desk: r.desk, reader: r.reader, holder };
}
/** Field staff: their own visits and their teams'; the desk and all-scope readers: everything. 404 otherwise. */
async function load(req: AuthedRequest, id: string): Promise<{ v: Row; reach: VisitReach }> {
  if (!OID.test(id)) throw notFound();
  const v = await OpsVisit.findOne({ _id: id, deletedAt: null });
  if (!v) throw notFound();
  const reach = await reachOn(req, v);
  if (!reach.reader && !reach.holder) throw notFound();
  return { v, reach };
}
async function scopeFilter(req: AuthedRequest): Promise<Record<string, unknown>> {
  const r = await opsReach(req, 'ops.visits');
  if (r.reader) return {};
  const me = new Types.ObjectId(String(req.auth.user._id));
  const teams = (await teamIdsOf(String(me))).map((t) => new Types.ObjectId(t));
  return { $or: [{ assigneeUserIds: me }, ...(teams.length ? [{ teamId: { $in: teams } }] : [])] };
}

async function logVisit(req: AuthedRequest | null, e: { visitId: Id; type: string; from?: string; to?: string; note?: string; previousStart?: Date; scheduledStart?: Date }, session?: ClientSession) {
  await OpsVisitEvent.create([{ ...e, byUserId: req?.auth.user._id, byName: req?.auth.user.displayNameAr ?? 'النظام', at: new Date() }], { session });
}
/** A resend after a dropped connection records once (Q7). Returns false when the key was used already. */
async function firstTime(key: string | undefined, scope: string): Promise<boolean> {
  if (!key) return true;
  try {
    await OpsIdempotency.create({ key: `${scope}:${key}` });
    return true;
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false;
    throw err;
  }
}
/**
 * QA-f: whether a send with this key was already recorded — a resend after a dropped connection (Q7). Read-only, so it is
 * asked before the send's checks: a send its checks refuse leaves its key free for the corrected resend.
 */
async function seenBefore(key: string | undefined, scope: string): Promise<boolean> {
  return !!key && !!(await OpsIdempotency.exists({ key: `${scope}:${key}` }));
}
/** Records once per key: false on a resend that lost the race; a write that fails gives its key back (QA-f). */
async function once(key: string | undefined, scope: string, write: () => Promise<unknown>): Promise<boolean> {
  if (!(await firstTime(key, scope))) return false;
  try {
    await write();
  } catch (err) {
    if (key) await OpsIdempotency.deleteOne({ key: `${scope}:${key}` });
    throw err;
  }
  return true;
}

/**
 * QA-f FLW-11 [SUS §6.2.4; DECISIONS §26 Q17]: the last «جمع» / «استلام» visit of an initiative completes it, on its weights
 * and at least one documentation photo.
 */
function needsInitiativePhoto(v: { final?: boolean | null; sourceType?: string | null; type?: string | null }): boolean {
  return !!v.final && v.sourceType === 'sus_initiative' && (v.type === 'collect' || v.type === 'receive');
}
const INITIATIVE_FINISH_RULE_AR: Partial<Record<OpsVisitType, string>> = {
  collect: 'تسجيل الأوزان وصورة توثيقية واحدة على الأقل',
  receive: 'تسجيل الأوزان أو استعادة حاوية، وصورة توثيقية واحدة على الأقل',
};
/** What finishing a visit needs (Q17, provisional): the one rule the cards show and `assertFinishable` enforces. */
export function finishRuleOf(v: { final?: boolean | null; sourceType?: string | null; type: string }): string {
  return (needsInitiativePhoto(v) ? INITIATIVE_FINISH_RULE_AR[v.type as OpsVisitType] : undefined) ?? OPS_VISIT_FINISH_RULE_AR[v.type as OpsVisitType];
}

/**
 * QA-f FLW-12 [OPS §2.1, §7]: why a request takes no more field work — no new visit, no weights on its visits. Closed at
 * Operations (phase «مغلق»: a Sales request cancelled or rejected at Operations, or closed by Sales before Operations
 * finished; a Sustainability request cancelled; a Customer Service transfer withdrawn or returned as not Operations'),
 * or a Sustainability request Operations rejected, until Sustainability sends it again («إعادة الإرسال»). A finished
 * request still takes a second pickup.
 */
function noFieldWork(job: { phase?: string | null; sourceType?: string | null; state?: string | null } | null): string | null {
  if (!job) return null;
  if (job.phase === 'closed') return 'الطلب مغلق لدى التشغيل';
  if ((job.sourceType === 'sus_initiative' || job.sourceType === 'sus_destruction') && job.state === 'ops_rejected') return 'الطلب مرفوض لدى التشغيل حتى يعيد قسم التنمية إرساله';
  return null;
}
/**
 * QA owner FLW-13 [OPS §2.1, §2.4; DECISIONS §50]: the visit's request read fresh from its source before a step on the visit
 * (once the caller may take it), so a request its source closed since the last read takes the visit with it first
 * (`upsertRows` → `cancelVisitsOfClosedSource`) and the step answers on the cancelled visit — never started, confirmed or
 * worked on. True when the visit changed meanwhile (the caller reads it again).
 */
async function refreshSourceOf(v: Row): Promise<boolean> {
  if (!(v.sourceType in PORTS)) return false;
  await upsertRows(await PORTS[v.sourceType as OpsSourceType].rows({ ids: [String(v.sourceId)] }));
  return (await OpsVisit.findById(v._id).select('state').lean())?.state !== v.state;
}
const lateOf = (v: Row, grace: number | null, now = new Date()) => grace != null && OPEN.includes(v.state) && v.state !== 'postponed' && dayEnd(riyadhDay(new Date(v.scheduledStart))).getTime() + grace * 3600_000 < now.getTime();
/** The states a visit can be late in: open and not postponed — as `lateOf`. */
const LATE_STATES = OPEN.filter((s) => s !== 'postponed');
/**
 * «المتأخرة فقط» as a condition of the query (OR8), the same rule as each card's «متأخرة»: a visit is late once the
 * Riyadh day it is set for, extended by the grace, has ended. That holds exactly when it starts before the Riyadh day
 * of the instant just before `now − grace`. Null while the grace is empty: nothing is late on an empty value (§28 Q10).
 */
export function lateCondition(grace: number | null | undefined, now = new Date()): Record<string, unknown> | null {
  if (grace == null) return null;
  const before = dayStart(riyadhDay(new Date(now.getTime() - grace * 3600_000 - 1)));
  return { state: { $in: LATE_STATES }, scheduledStart: { $lt: before } };
}

// ------------------------------------------------------------------------------------------------
// Cards
// ------------------------------------------------------------------------------------------------
export async function visitCards(rows: Row[], now = new Date()) {
  const grace = (await getSetting('ops.lateGraceHours')) as number | null;
  const teamIds = [...new Set(rows.map((v) => v.teamId).filter(Boolean).map(String))];
  const [names, teams] = await Promise.all([userNames(rows.flatMap((v) => v.assigneeUserIds)), OpsTeam.find({ _id: { $in: teamIds } }).select('nameAr').lean()]);
  const teamName = new Map(teams.map((t) => [String(t._id), t.nameAr]));
  return rows.map((v) => ({
    _id: String(v._id),
    number: v.number as string,
    jobId: String(v.jobId),
    sourceType: v.sourceType as OpsSourceType,
    sourceId: String(v.sourceId),
    sourceNumber: (v.sourceNumber ?? '') as string,
    departmentCode: (v.departmentCode ?? '') as string,
    departmentAr: OPS_DEPARTMENT_AR[v.departmentCode] ?? v.departmentCode ?? '',
    type: v.type as OpsVisitType,
    typeAr: OPS_VISIT_TYPE_AR[v.type as OpsVisitType],
    // What finishing needs, only while the visit can still be finished (Q17); a finished or closed visit shows none.
    finishRuleAr: ['scheduled', 'confirmed', 'in_progress'].includes(v.state) ? finishRuleOf(v) : '',
    beneficiaryName: (v.beneficiaryName ?? '') as string,
    contact: { name: (v.contact?.name ?? '') as string, phone: (v.contact?.phone ?? '') as string },
    region: (v.site?.region ?? '') as string,
    city: (v.site?.city ?? '') as string,
    address: (v.site?.address ?? '') as string,
    locationUrl: (v.site?.locationUrl ?? '') as string,
    lat: (v.site?.lat ?? null) as number | null,
    lng: (v.site?.lng ?? null) as number | null,
    scheduledStart: v.scheduledStart as Date,
    scheduledEnd: v.scheduledEnd as Date,
    assignees: (v.assigneeUserIds as unknown[]).map((u) => ({ userId: String(u), fullNameAr: names.get(String(u)) ?? '' })),
    teamId: v.teamId ? String(v.teamId) : null,
    teamName: v.teamId ? (teamName.get(String(v.teamId)) ?? '') : '',
    final: !!v.final,
    state: v.state as OpsVisitState,
    stateAr: OPS_VISIT_STATE_AR[v.state as OpsVisitState],
    reason: (v.reason ?? '') as string,
    late: lateOf(v, grace, now),
  }));
}
export type VisitCard = Awaited<ReturnType<typeof visitCards>>[number];

// ------------------------------------------------------------------------------------------------
// Lists and one visit
// ------------------------------------------------------------------------------------------------
export function visitFilter(q: Partial<ListOpsVisitsQuery>, userId: string): Record<string, unknown> {
  const f: Record<string, unknown> = { deletedAt: null };
  if (q.from || q.to) f.scheduledStart = { ...(q.from ? { $gte: dayStart(q.from) } : {}), ...(q.to ? { $lt: dayEnd(q.to) } : {}) };
  if (q.state) f.state = q.state;
  else if (q.open) f.state = { $in: OPEN };
  else if (q.notCancelled) f.state = { $ne: 'cancelled' };
  if (q.type) f.type = q.type;
  if (q.department) f.departmentCode = q.department;
  if (q.region) f['site.region'] = q.region;
  if (q.assigneeUserId) f.assigneeUserIds = new Types.ObjectId(q.assigneeUserId);
  if (q.teamId) f.teamId = new Types.ObjectId(q.teamId);
  if (q.mine) f.assigneeUserIds = new Types.ObjectId(userId);
  if (q.jobSourceType) f.sourceType = q.jobSourceType;
  if (q.jobSourceId) f.sourceId = new Types.ObjectId(q.jobSourceId);
  return f;
}
/**
 * The list's filters inside the caller's scope (golden rule 1): field staff reach their own visits and their teams',
 * whatever the filters ask; the desk and all-scope readers reach every visit. Null when «المتأخرة فقط» is asked while
 * the grace is empty — then nothing is late, so nothing is listed.
 */
async function scopedFilter(req: AuthedRequest, q: Partial<ListOpsVisitsQuery>, now: Date): Promise<Record<string, unknown> | null> {
  const f: Record<string, unknown> = { ...visitFilter(q, String(req.auth.user._id)), ...(await scopeFilter(req)) };
  if (q.late) {
    const late = lateCondition((await getSetting('ops.lateGraceHours')) as number | null, now);
    if (!late) return null;
    // Beside the state and period the caller chose, never in their place (OR8: «المتأخرة» now in the query, so the page and its total agree).
    f.$and = [late];
  }
  return f;
}
export async function listVisits(req: AuthedRequest, q: ListOpsVisitsQuery) {
  const now = new Date();
  const f = await scopedFilter(req, q, now);
  if (!f) return { items: [], total: 0, page: q.page, limit: q.limit };
  const [rows, total] = await Promise.all([OpsVisit.find(f).sort({ scheduledStart: 1, _id: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(), OpsVisit.countDocuments(f)]);
  return { items: await visitCards(rows, now), total, page: q.page, limit: q.limit };
}

/**
 * «التقويم التشغيلي» (OR8, DECISIONS §44 Q37 (c)) [OPS §3, §8.7]: every visit of the period — a day, a week or a month,
 * at most 31 days by the schema — with the calendar's filters and the list's, in the caller's scope, with no page cut
 * (the 200 cut of the old read). A one-day period read by the desk also carries the day by employee and team, the same
 * grouping as «زيارات القسم» (OR3, Q9), of the visits the filters keep.
 */
export async function periodVisits(req: AuthedRequest, q: OpsVisitsPeriodQuery) {
  const now = new Date();
  const f = await scopedFilter(req, q, now);
  const items = f ? await visitCards(await OpsVisit.find(f).sort({ scheduledStart: 1, _id: 1 }).lean(), now) : [];
  const desk = (await opsReach(req, 'ops.visits')).desk;
  return { from: q.from, to: q.to, items, total: items.length, ...(desk && q.from === q.to ? { groups: dayGroups(items) } : {}) };
}

/** «مهامي اليوم» for the phone (Q7): today's visits of the caller and of their teams, in time order. */
export async function myDay(req: AuthedRequest, day?: string) {
  const d = day ?? riyadhDay(new Date());
  const me = new Types.ObjectId(String(req.auth.user._id));
  const teams = (await teamIdsOf(String(me))).map((t) => new Types.ObjectId(t));
  // FLW-13: only the requests behind the caller's own open visits are read again from their sources first, so a request
  // closed since the last read applies to them before the day is read — an account with no visit reads (and moves) nothing.
  const own = await OpsVisit.find({ deletedAt: null, state: { $in: OPEN }, $or: [{ assigneeUserIds: me }, ...(teams.length ? [{ teamId: { $in: teams } }] : [])] })
    .select('sourceType sourceId')
    .lean();
  const sources = new Map(own.filter((v) => v.sourceType in PORTS).map((v) => [`${v.sourceType}:${v.sourceId}`, v]));
  for (const v of sources.values()) await syncOne(v.sourceType as OpsSourceType, String(v.sourceId));
  const rows = await OpsVisit.find({ deletedAt: null, scheduledStart: { $gte: dayStart(d), $lt: dayEnd(d) }, $or: [{ assigneeUserIds: me }, ...(teams.length ? [{ teamId: { $in: teams } }] : [])] })
    .sort({ scheduledStart: 1 })
    .lean();
  const overdue = await OpsVisit.find({ deletedAt: null, scheduledStart: { $lt: dayStart(d) }, state: { $in: ['scheduled', 'confirmed', 'in_progress'] }, $or: [{ assigneeUserIds: me }, ...(teams.length ? [{ teamId: { $in: teams } }] : [])] })
    .sort({ scheduledStart: 1 })
    .limit(20)
    .lean();
  return { day: d, view: 'mine' as const, items: await visitCards(rows), earlierOpen: await visitCards(overdue) };
}

/**
 * «مهامي اليوم» for the desk (OR3, DECISIONS §44 Q9) [OPS §2.4, §3, §7]: every visit of the department on the chosen day,
 * grouped by employee and by team, each with its state, and the earlier visits still open. The desk only — the field
 * employee keeps his own day (403 on the team's). A visit assigned to two employees and a team is under each of them.
 */
export async function teamDay(req: AuthedRequest, day?: string) {
  const reach = await opsReach(req, 'ops.visits');
  if (!reach.desk) throw forbidden('زيارات القسم لموظفي التشغيل ومديره');
  await syncJobs(); // FLW-13, as «مهامي اليوم»
  const d = day ?? riyadhDay(new Date());
  const [rows, overdue] = await Promise.all([
    OpsVisit.find({ deletedAt: null, scheduledStart: { $gte: dayStart(d), $lt: dayEnd(d) } }).sort({ scheduledStart: 1 }).lean(),
    OpsVisit.find({ deletedAt: null, scheduledStart: { $lt: dayStart(d) }, state: { $in: ['scheduled', 'confirmed', 'in_progress'] } })
      .sort({ scheduledStart: 1 })
      .limit(50)
      .lean(),
  ]);
  const items = await visitCards(rows);
  return {
    day: d,
    view: 'team' as const,
    items,
    groups: dayGroups(items),
    earlierOpen: await visitCards(overdue),
    canMove: reach.manager,
  };
}
/**
 * A day's visits under each employee named on them and under their team, then «غير مسندة» — the one grouping of the
 * desk's day (OR3, Q9), shown on «مهامي اليوم» and in the operational calendar's day (OR8).
 */
export function dayGroups(items: VisitCard[]) {
  const groups = new Map<string, { key: string; kind: 'employee' | 'team' | 'none'; nameAr: string; items: VisitCard[] }>();
  const into = (key: string, kind: 'employee' | 'team' | 'none', nameAr: string, v: VisitCard) => {
    if (!groups.has(key)) groups.set(key, { key, kind, nameAr, items: [] });
    groups.get(key)!.items.push(v);
  };
  for (const v of items) {
    for (const a of v.assignees) into(`employee:${a.userId}`, 'employee', a.fullNameAr, v);
    if (v.teamId) into(`team:${v.teamId}`, 'team', v.teamName, v);
    if (!v.assignees.length && !v.teamId) into('none', 'none', 'غير مسندة', v);
  }
  const order = { employee: 0, team: 1, none: 2 } as const;
  return [...groups.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.nameAr.localeCompare(b.nameAr, 'ar'));
}

export async function getVisit(req: AuthedRequest, id: string) {
  const { v, reach } = await load(req, id);
  const [card] = await visitCards([v.toObject()]);
  const [events, receipts, requireLocation] = await Promise.all([
    OpsVisitEvent.find({ visitId: v._id }).sort({ at: 1 }).lean(),
    WeightReceipt.find({ visitId: v._id }).sort({ at: 1 }).lean(),
    getSetting('ops.requireLocation') as Promise<boolean>,
  ]);
  const holder = reach.holder || reach.desk;
  const state = v.state as OpsVisitState;
  const booking = v.vehicleBookingId ? await OpsVehicleBooking.findById(v.vehicleBookingId).lean() : null;
  const vehicle = booking ? await OpsVehicle.findById(booking.vehicleId).select('plate typeLabel').lean() : null;
  return {
    ...card,
    notes: (v.notes ?? '') as string,
    recommendations: (v.recommendations ?? '') as string,
    findings: v.findings ?? {},
    photosBefore: (v.photosBefore ?? []).map(String),
    photosAfter: (v.photosAfter ?? []).map(String),
    photoTitleAr: OPS_VISIT_PHOTO_TITLE_AR[v.type as OpsVisitType],
    photoFields: photoFieldsOf(v, await photoFieldsFor(v.type as OpsVisitType)),
    receiptReportAttachmentId: v.receiptReportAttachmentId ? String(v.receiptReportAttachmentId) : null,
    proofAttachmentId: v.proofAttachmentId ? String(v.proofAttachmentId) : null,
    startedAt: v.startedAt ?? null,
    startLocation: v.startLocation ?? null,
    finishedAt: v.finishedAt ?? null,
    finishLocation: v.finishLocation ?? null,
    sourceNotice: (v.sourceNotice ?? '') as string,
    vehicle: booking && vehicle ? { vehicleId: String(vehicle._id), plate: vehicle.plate, typeLabel: vehicle.typeLabel, from: booking.from, to: booking.to, state: booking.state } : null,
    contract: v.contract?.contractId ? { contractId: String(v.contract.contractId), scheduleEntryId: String(v.contract.scheduleEntryId) } : null,
    receipts: await receiptCards(receipts),
    totalKg: receipts.filter((r) => !r.supersededById).reduce((s, r) => s + r.totalKg, 0),
    requireLocation,
    can: {
      confirm: holder && state === 'scheduled',
      start: holder && (state === 'scheduled' || state === 'confirmed'),
      work: holder && state === 'in_progress',
      finish: holder && state === 'in_progress',
      notDone: holder && ['scheduled', 'confirmed', 'in_progress'].includes(state),
      postpone: reach.desk && ['scheduled', 'confirmed', 'in_progress'].includes(state),
      reschedule: reach.desk && ['scheduled', 'confirmed', 'postponed', 'not_done'].includes(state),
      cancel: reach.desk && OPEN.includes(state),
      move: (await opsReach(req, 'ops.visits')).manager && (OPS_VISIT_MOVABLE_STATES as readonly string[]).includes(state),
      openJob: reach.reader,
    },
    events: events.map((e) => ({ _id: String(e._id), type: e.type, from: e.from ?? null, to: e.to ?? null, note: e.note ?? '', previousStart: e.previousStart ?? null, scheduledStart: e.scheduledStart ?? null, byName: e.byName ?? '', at: e.at })),
  };
}

// ------------------------------------------------------------------------------------------------
// Creating a visit (the desk) — it schedules the request on its source
// ------------------------------------------------------------------------------------------------
async function assertPeople(ids: string[]) {
  const people = await opsPeopleIds();
  if (ids.some((u) => !people.includes(u))) throw badRequest('المكلّفون من موظفي التشغيل', [{ path: 'assigneeUserIds', message: 'اختر من موظفي التشغيل' }]);
}
/** Try one source action among `codes` (the first the source offers now); returns a notice when none applies. */
async function sourceStep(req: AuthedRequest, type: OpsSourceType, sourceId: string, codes: string[], values: Record<string, unknown>, reason?: string): Promise<string | null> {
  const desk = asDesk(req);
  const detail = await PORTS[type].detail(desk, sourceId);
  const action = codes.find((c) => detail.actions.some((a) => a.code === c));
  if (!action) return null;
  await PORTS[type].act(desk, sourceId, { action, values, ...(reason ? { reason } : {}) });
  await upsertRows([(await PORTS[type].rows({ ids: [sourceId] }))[0]].filter(Boolean));
  return action;
}

export async function createVisit(req: AuthedRequest, sourceType: string, sourceId: string, input: CreateOpsVisitInput) {
  await assertDesk(req);
  if (!OID.test(sourceId) || !(sourceType in PORTS)) throw notFound();
  const type = sourceType as OpsSourceType;
  const detail = await PORTS[type].detail(req, sourceId); // the caller may open the source
  await upsertRows(await PORTS[type].rows({ ids: [sourceId] }));
  const job = await OpsJob.findOne({ sourceType: type, sourceId });
  if (!job) throw notFound();
  const stop = noFieldWork(job);
  if (stop) throw badRequest(stop);
  // R5 (DECISIONS §42 Q29–Q31, provisional): a container sale's first date follows «تم التواصل مع العميل», and its visits
  // stay within «عدد الزيارات» Sales set — Operations does not change the count; Sales changes it through its own step.
  if (contactFirst(job)) {
    if (!(await OpsJobEvent.exists({ jobId: job._id, type: 'customer_contacted' }))) throw conflict('سجّل «تم التواصل مع العميل» قبل جدولة أول زيارة');
    const count = visitCountOf(detail.extra);
    // OR4 (Q12): a delivery is not a counted visit, so the count never refuses one.
    const counted = !(OPS_VISIT_UNCOUNTED_TYPES as readonly string[]).includes(input.type);
    if (counted && count !== null && (await visitPlanOf(type, sourceId)).scheduled >= count) throw conflict(`جُدولت كل الزيارات المطلوبة (${count} من ${count})؛ تغيير العدد لدى المبيعات`);
  }
  await assertPeople(input.assigneeUserIds);
  if (input.teamId && !(await OpsTeam.exists({ _id: input.teamId, deletedAt: null, active: true }))) throw badRequest('الفريق غير موجود', [{ path: 'teamId', message: 'اختر فريقاً' }]);
  if (!input.assigneeUserIds.length && !input.teamId) throw badRequest('عيّن الموظف أو الفريق المسؤول', [{ path: 'assigneeUserIds', message: 'اختر موظفاً أو فريقاً' }]);
  const start = new Date(input.scheduledStart);
  const end = input.scheduledEnd ? new Date(input.scheduledEnd) : new Date(start.getTime() + 60 * 60_000);
  if (end <= start) throw badRequest('وقت الانتهاء بعد وقت البدء', [{ path: 'scheduledEnd', message: 'اختر وقتاً بعد البدء' }]);
  if (input.contractId || input.scheduleEntryId) {
    if (type !== 'sales_request' || !input.contractId || !input.scheduleEntryId) throw badRequest('مواعيد العقود لطلبات المبيعات فقط');
    await assertScheduleEntryOfRequest(sourceId, input.contractId, input.scheduleEntryId);
    if (await OpsVisit.exists({ 'contract.scheduleEntryId': input.scheduleEntryId, state: { $nin: ['cancelled', 'not_done'] }, deletedAt: null })) throw conflict('لهذا الموعد زيارة قائمة');
  }
  const number = await nextNumber('opsVisit');
  // The request is scheduled on its source first (its own rules decide); then the visit is the appointment.
  const values: Record<string, unknown> = { scheduledVisitAt: start.toISOString(), scheduledAt: start.toISOString(), opsVisitNumber: number };
  if (type === 'sus_initiative' || type === 'sus_destruction') {
    delete values.scheduledVisitAt;
    delete values.opsVisitNumber;
    if (input.assigneeUserIds[0]) values.assigneeUserId = input.assigneeUserIds[0];
  } else delete values.scheduledAt;
  const scheduled = type === 'cs_transfer' ? null : await sourceStep(req, type, sourceId, ['ops_schedule', 'schedule_pickup'], values);
  const v = await withTransaction(async (session) => {
    const [doc] = await OpsVisit.create(
      [
        {
          number,
          jobId: job._id,
          sourceType: type,
          sourceId,
          sourceNumber: job.number,
          departmentCode: job.departmentCode,
          type: input.type,
          beneficiaryName: job.beneficiary?.name,
          contact: job.contact?.name || job.contact?.phone ? job.contact : undefined,
          site: job.site,
          scheduledStart: start,
          scheduledEnd: end,
          assigneeUserIds: input.assigneeUserIds,
          teamId: input.teamId,
          followerUserIds: job.followerUserIds,
          final: input.final,
          ...(input.contractId ? { contract: { contractId: input.contractId, scheduleEntryId: input.scheduleEntryId } } : {}),
          state: 'scheduled',
          notes: input.notes,
          createdByUserId: req.auth.user._id,
        },
      ],
      { session },
    );
    await logVisit(req, { visitId: doc._id, type: 'created', scheduledStart: start, note: scheduled ? `الطلب ${job.number}: مجدول` : undefined }, session);
    // OR6 [DECISIONS §44 Q21]: the request's on-time facts, by its first visit, stored now and never rewritten.
    await recordFirstVisit(job, { _id: doc._id, number, scheduledStart: start }, new Date(), session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'ops.visits', resourceId: String(doc._id), after: { number, type: input.type, sourceType: type, sourceId, scheduledStart: start, assigneeUserIds: input.assigneeUserIds, teamId: input.teamId } }, session);
    await publish({ type: 'ops.visit.scheduled', aggregateType: 'ops_visit', aggregateId: String(doc._id), actorUserId: String(req.auth.user._id), payload: { id: String(doc._id), number, sourceType: type, sourceId, scheduledStart: start.toISOString() } }, session);
    return doc;
  });
  await tellHolders(v, 'ops.visit.assigned', `${number} — ${OPS_VISIT_TYPE_AR[input.type]} — ${job.beneficiary?.name ?? ''}`, req);
  return getVisit(req, String(v._id));
}

async function tellHolders(v: Row, type: NotificationType, body: string, req: AuthedRequest | null) {
  const me = req ? String(req.auth.user._id) : '';
  await notify({ userIds: (await holders(v)).filter((u) => u !== me), type, bodyAr: body, link: `/ops/visits/${v._id}`, data: { visitId: String(v._id) } });
}

/**
 * «نقل الزيارة» (OR3, DECISIONS §44 Q11): the Operations manager moves a visit that has not started — scheduled,
 * confirmed or postponed — to other employees of Operations and/or a team, with a reason. The visit keeps its number,
 * date and request; the move is in its log and the audit, the people it left are told «نُقلت زيارة ميدانية إلى غيرك»
 * and the people it reached «أُسندت إليك زيارة ميدانية». The Operations employee and field staff may not move it.
 */
export async function moveVisit(req: AuthedRequest, id: string, input: OpsVisitMoveInput) {
  const reach = await opsReach(req, 'ops.visits');
  if (!reach.manager) throw forbidden('نقل الزيارة لمدير التشغيل');
  const { v } = await load(req, id);
  if (!(OPS_VISIT_MOVABLE_STATES as readonly string[]).includes(v.state))
    throw conflict('لا تُنقل إلا زيارة لم تبدأ: مجدولة أو مؤكدة أو مؤجلة');
  const assigneeUserIds = [...new Set(input.assigneeUserIds)];
  const teamId = input.teamId ?? null;
  if (!assigneeUserIds.length && !teamId) throw badRequest('اختر الموظف أو الفريق الذي تُنقل إليه الزيارة', [{ path: 'assigneeUserIds', message: 'اختر موظفاً أو فريقاً' }]);
  await assertPeople(assigneeUserIds);
  if (teamId && !(await OpsTeam.exists({ _id: teamId, deletedAt: null, active: true }))) throw badRequest('الفريق غير موجود', [{ path: 'teamId', message: 'اختر فريقاً' }]);
  const beforeIds = (v.assigneeUserIds as unknown[]).map(String);
  const beforeTeam = v.teamId ? String(v.teamId) : null;
  if (beforeTeam === teamId && beforeIds.length === assigneeUserIds.length && beforeIds.every((u) => assigneeUserIds.includes(u)))
    throw badRequest('الزيارة مسندة إليهم أصلاً', [{ path: 'assigneeUserIds', message: 'اختر غير المسندين الآن' }]);
  const holdersBefore = await holders(v);
  const teamIds = [beforeTeam, teamId].filter(Boolean) as string[];
  const [names, teams] = await Promise.all([userNames([...beforeIds, ...assigneeUserIds]), OpsTeam.find({ _id: { $in: teamIds } }).select('nameAr').lean()]);
  const teamName = new Map(teams.map((t) => [String(t._id), t.nameAr as string]));
  const label = (ids: string[], team: string | null) => [team ? teamName.get(team) : '', ...ids.map((u) => names.get(u) ?? '')].filter(Boolean).join('، ') || '—';
  const fromAr = label(beforeIds, beforeTeam);
  const toAr = label(assigneeUserIds, teamId);
  await withTransaction(async (session) => {
    await OpsVisit.updateOne(
      { _id: v._id },
      { $set: { assigneeUserIds: assigneeUserIds.map((u) => new Types.ObjectId(u)), ...(teamId ? { teamId: new Types.ObjectId(teamId) } : {}) }, ...(teamId ? {} : { $unset: { teamId: 1 } }) },
      { session },
    );
    await logVisit(req, { visitId: v._id, type: 'moved', from: fromAr, to: toAr, note: input.reason }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'ops.visits', resourceId: String(v._id), before: { assigneeUserIds: beforeIds, teamId: beforeTeam }, after: { assigneeUserIds, teamId, reason: input.reason } }, session);
    await publish({ type: 'ops.visit.moved', aggregateType: 'ops_visit', aggregateId: String(v._id), actorUserId: String(req.auth.user._id), payload: { id: String(v._id), number: v.number, from: { assigneeUserIds: beforeIds, teamId: beforeTeam }, to: { assigneeUserIds, teamId } } }, session);
  });
  const moved = await OpsVisit.findById(v._id).lean();
  const holdersAfter = await holders(moved);
  const me = String(req.auth.user._id);
  const body = `${v.number} — ${OPS_VISIT_TYPE_AR[v.type as OpsVisitType]} — ${v.beneficiaryName ?? ''}`;
  const left = holdersBefore.filter((u) => !holdersAfter.includes(u) && u !== me);
  const reached = holdersAfter.filter((u) => !holdersBefore.includes(u) && u !== me);
  if (left.length) await notify({ userIds: left, type: 'ops.visit.moved', bodyAr: `${body} — إلى ${toAr} — ${input.reason}`, link: `/ops/visits/${v._id}`, data: { visitId: String(v._id) } });
  if (reached.length) await notify({ userIds: reached, type: 'ops.visit.assigned', bodyAr: body, link: `/ops/visits/${v._id}`, data: { visitId: String(v._id) } });
  return getVisit(req, id);
}

// ------------------------------------------------------------------------------------------------
// Working on a visit (the people it is assigned to, or the desk)
// ------------------------------------------------------------------------------------------------
async function assertHolder(req: AuthedRequest, id: string) {
  const { v, reach } = await load(req, id);
  if (!reach.holder && !reach.desk) throw forbidden('الزيارة لغيرك؛ يسجلها المكلّفون بها');
  return { v, reach };
}
const photoOwner = (v: Row) => ({ type: 'ops_visit', id: String(v._id) });

/** OR10: the setting's fields for a visit type (today's two when the setting has none for it). */
async function photoFieldsFor(type: OpsVisitType): Promise<OpsPhotoField[]> {
  const all = (await getSetting('ops.visitPhotoFields')) as OpsVisitPhotoFields;
  return all?.[type]?.length ? all[type] : [{ key: 'before', labelAr: 'قبل التنفيذ', required: false }, { key: 'after', labelAr: 'بعد التنفيذ', required: false }];
}
/** Each field with its photos, in the setting's order; a field the setting no longer names still shows its photos. */
function photoFieldsOf(v: Row, fields: OpsPhotoField[]) {
  const ids = (key: string): string[] =>
    key === 'before' ? (v.photosBefore ?? []).map(String) : key === 'after' ? (v.photosAfter ?? []).map(String) : (v.fieldPhotos ?? []).filter((p: { field: string }) => p.field === key).map((p: { attachmentId: unknown }) => String(p.attachmentId));
  const known = new Set(fields.map((f) => f.key));
  const stored: string[] = (v.fieldPhotos ?? []).map((p: { field: string }) => String(p.field));
  const orphans = [...new Set(stored)].filter((k) => !known.has(k));
  return [...fields, ...orphans.map((k) => ({ key: k, labelAr: k, required: false }))].map((f) => ({ key: f.key, labelAr: f.labelAr, required: f.required, attachmentIds: ids(f.key) }));
}
/** Folds `photos` into today's two fields and the named ones; a field the visit type does not have is refused. */
async function splitPhotos(v: Row, input: OpsVisitUpdateInput) {
  const before = [...(input.photosBefore ?? [])];
  const after = [...(input.photosAfter ?? [])];
  const named: { field: string; attachmentId: string }[] = [];
  if (input.photos?.length) {
    const fields = await photoFieldsFor(v.type as OpsVisitType);
    for (const p of input.photos) {
      const f = fields.find((x) => x.key === p.field);
      if (!f) throw badRequest('هذه الخانة ليست من خانات تصوير هذا النوع من الزيارات', [{ path: `photos.${p.field}`, message: 'اختر خانة من القائمة' }]);
      if (p.field === 'before') before.push(...p.attachmentIds);
      else if (p.field === 'after') after.push(...p.attachmentIds);
      else named.push(...p.attachmentIds.map((a) => ({ field: p.field, attachmentId: a })));
    }
  }
  return { before, after, named };
}

export async function updateVisit(req: AuthedRequest, id: string, input: OpsVisitUpdateInput) {
  let { v } = await assertHolder(req, id);
  if (await refreshSourceOf(v)) ({ v } = await assertHolder(req, id)); // FLW-13
  if (await seenBefore(input.idempotencyKey, `update:${id}`)) return getVisit(req, id);
  if (!['scheduled', 'confirmed', 'in_progress'].includes(v.state)) throw badRequest('الزيارة ليست قيد العمل');
  const photos = await splitPhotos(v, input);
  if (photos.after.length && v.state !== 'in_progress') throw badRequest('صور ما بعد التنفيذ تُرفع أثناء الزيارة');
  const set: Record<string, unknown> = {};
  const push: Record<string, unknown> = {};
  if (input.findings) for (const [k, val] of Object.entries(input.findings)) if (val !== undefined) set[`findings.${k}`] = val;
  if (input.notes !== undefined) set.notes = input.notes;
  if (input.recommendations !== undefined) set.recommendations = input.recommendations;
  if (photos.before.length) push.photosBefore = { $each: photos.before };
  if (photos.after.length) push.photosAfter = { $each: photos.after };
  const at = new Date();
  const write = () =>
    withTransaction(async (session) => {
      const files = [...photos.before, ...photos.after, ...photos.named.map((p) => p.attachmentId)];
      if (files.length) await claimAttachments(files, photoOwner(v).type, photoOwner(v).id, req.auth.user._id, session);
      await OpsVisit.updateOne({ _id: v._id }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(push).length ? { $addToSet: push } : {}) }, { session });
      // Added, never replaced (Q43, O7): one row per photo with who added it and when.
      if (photos.named.length) await OpsVisit.updateOne({ _id: v._id }, { $push: { fieldPhotos: { $each: photos.named.map((p) => ({ ...p, by: req.auth.user._id, at })) } } }, { session });
      if (files.length) await logVisit(req, { visitId: v._id, type: 'photos', note: String(files.length) }, session);
      if (input.findings) await logVisit(req, { visitId: v._id, type: 'findings', note: input.findings.result }, session);
      if (input.notes !== undefined || input.recommendations !== undefined) await logVisit(req, { visitId: v._id, type: 'notes' }, session);
    });
  await once(input.idempotencyKey, `update:${id}`, write);
  return getVisit(req, id);
}

/** The receipt's source as the weights store names it, from the visit's request. */
async function receiptSourceOf(v: Row): Promise<ReceiptSource> {
  const job = await OpsJob.findById(v.jobId).lean();
  const base = { id: v.sourceId, number: v.sourceNumber, label: job?.beneficiary?.name ?? '', region: job?.site?.region ?? v.site?.region ?? '' };
  if (v.sourceType === 'sus_initiative') return { ...base, type: 'initiative', entityId: job?.beneficiary?.entityId };
  if (v.sourceType === 'sus_destruction') return { ...base, type: 'destruction', entityId: job?.beneficiary?.entityId };
  if (v.sourceType === 'sales_request') return { ...base, type: 'sales_request', customerId: job?.beneficiary?.customerId };
  return { ...base, type: 'cs_transfer', customerId: job?.beneficiary?.customerId };
}

/** «تسجيل … الأوزان» on the visit: one row of the one weights store (Q8), with the visit on it. */
export async function recordWeights(req: AuthedRequest, id: string, input: OpsVisitWeightsInput) {
  const { v } = await assertHolder(req, id);
  // A resend of weights already recorded answers with the visit, whatever happened to the request since (Q7; QA-f).
  const scope = `weights:${id}`;
  if (await seenBefore(input.idempotencyKey, scope)) return getVisit(req, id);
  if (v.state === 'cancelled') throw badRequest(`الزيارة ملغاة${v.reason ? `: ${v.reason}` : ''}؛ لا تُسجل عليها أوزان`);
  if (v.state !== 'in_progress') throw badRequest('تُسجل الأوزان أثناء الزيارة (بعد البدء)');
  // QA-f FLW-12 [OPS §2.1, §7; SUS §10]: no weights on a request that takes no more field work — the rule of a new visit
  // (`noFieldWork`), on the request read fresh from its source.
  await upsertRows(await PORTS[v.sourceType as OpsSourceType].rows({ ids: [String(v.sourceId)] }));
  const stop = noFieldWork(await OpsJob.findById(v.jobId).select('phase sourceType state').lean());
  if (stop) throw badRequest(`${stop}؛ لا تُسجل عليه أوزان`, [{ path: 'lines', message: stop }]);
  const receiptInput = { receivedAt: input.receivedAt, lines: input.lines, photoAttachmentIds: input.photoAttachmentIds, notes: input.notes };
  await assertReceiptInput(receiptInput, 'weights');
  const source = await receiptSourceOf(v);
  const write = () =>
    withTransaction(async (session) => {
      const row = await insertReceipt(req, source, receiptInput, 'ops_module', session, undefined, v._id);
      // Photos of a Sustainability record stay readable by Sustainability (its own record's files); others hang on the visit.
      if (input.photoAttachmentIds.length) {
        const owner = source.type === 'initiative' || source.type === 'destruction' ? { type: `sustainability_${source.type}`, id: String(v.sourceId) } : photoOwner(v);
        await claimAttachments(input.photoAttachmentIds, owner.type, owner.id, req.auth.user._id, session);
      }
      await onReceipt(req, source, { addKg: row.totalKg, photoIds: input.photoAttachmentIds, note: `${row.number} — ${row.totalKg} كجم — ${v.number}` }, session);
      await OpsVisit.updateOne({ _id: v._id }, { $addToSet: { receiptIds: row._id } }, { session });
      await logVisit(req, { visitId: v._id, type: 'weights', note: `${row.number} — ${row.totalKg} كجم` }, session);
      await recordAudit(actorFrom(req), { action: 'create', resource: 'ops.receipts', resourceId: String(row._id), after: { number: row.number, visit: v.number, totalKg: row.totalKg } }, session);
      await publish({ type: 'ops.receipt.recorded', aggregateType: 'ops_receipt', aggregateId: String(row._id), actorUserId: String(req.auth.user._id), payload: { id: String(row._id), number: row.number, visit: v.number, sourceType: v.sourceType, sourceId: String(v.sourceId), totalKg: row.totalKg, lines: input.lines } }, session);
    });
  await once(input.idempotencyKey, scope, write);
  return getVisit(req, id);
}

const toLocation = (l: OpsLocationInput | undefined) => (l ? ('denied' in l ? { denied: true, at: new Date() } : { lat: l.lat, lng: l.lng, accuracyM: l.accuracyM, at: new Date() }) : undefined);
async function assertLocation(l: OpsLocationInput | undefined) {
  if (l && !('denied' in l)) return;
  if ((await getSetting('ops.requireLocation')) as boolean) throw badRequest('حدّد الموقع لبدء الزيارة أو إنهائها', [{ path: 'location', message: 'اسمح بتحديد الموقع' }]);
}

/** What finishing requires per visit type (Q17, provisional). */
async function assertFinishable(v: Row, input: OpsVisitActionInput) {
  const receipts = await WeightReceipt.countDocuments({ visitId: v._id, supersededById: null });
  const photos = (v.photosBefore?.length ?? 0) + (v.photosAfter?.length ?? 0) + (v.fieldPhotos?.length ?? 0);
  const rule = finishRuleOf(v);
  const fail = (path: string) => badRequest(`لإنهاء الزيارة: ${rule}`, [{ path, message: rule }]);
  if (v.type === 'collect' && !receipts) throw fail('weights');
  if (v.type === 'receive' && !receipts && !(v.containerMovementIds?.length ?? 0)) throw fail('weights');
  if (v.type === 'inspect' && (!v.findings?.result || !photos)) throw fail('findings');
  // DECISIONS §52 و: the «معاينة» of a source that records its findings (a Sales request) is that request's assessment
  // result, which needs an image — told here, on site, rather than refused on the request once the visit is «تمت».
  if (v.type === 'inspect' && PORTS[v.sourceType as OpsSourceType]?.recordFindings && !(await visitImageIds(v)).length)
    throw badRequest(`لإنهاء الزيارة: ${rule} — ${RESULT_PHOTO_IMAGES_ONLY_AR}`, [{ path: 'photos', message: RESULT_PHOTO_IMAGES_ONLY_AR }]);
  if (v.type === 'deliver' && (!photos || !(input.proofAttachmentId ?? v.proofAttachmentId))) throw fail('proofAttachmentId');
  // OR10 (Q43): a field the owner marked required needs a photo; nothing is required on today's setting.
  for (const f of photoFieldsOf(v, await photoFieldsFor(v.type as OpsVisitType)))
    if (f.required && !f.attachmentIds.length) throw badRequest(`لإنهاء الزيارة: أضف صورة في خانة «${f.labelAr}»`, [{ path: `photos.${f.key}`, message: `صورة «${f.labelAr}» مطلوبة` }]);
  // QA-f FLW-11 [SUS §6.2.4; DECISIONS §26 Q17]: the last visit of an initiative needs a documentation photo — on any of the
  // initiative's visits or with its weights (on the record), as Sustainability's completion counts them. Asked here, while
  // the employee is still on site: finished without one, the visit was «تمت», the initiative stayed «قيد التنفيذ», and only
  // a second entry of the same weights (counted twice) completed it.
  if (needsInitiativePhoto(v) && !photos && !(await visitPhotoCountOfSource('sus_initiative', String(v.sourceId))) && !(await initiativeHasPhoto(v.sourceId)))
    throw badRequest(`لإنهاء الزيارة: ${rule} — أضف الصورة من «الصور والملاحظات» (صور قبل التنفيذ أو بعده) أو مع «تسجيل الأوزان»`, [{ path: 'photos', message: 'الصور التوثيقية مطلوبة لإتمام المبادرة' }]);
}

/** Finishing «آخر زيارة للطلب» completes the Operations stage of the source (its own rules decide). A finished «معاينة» on a
 * source that records findings (scrap, destruction) always records the assessment and takes the source's assessment step,
 * final or not — in scrap the inspection is never the last visit [OPS §2.2, SAL §5.4, §5.6]. A refusal becomes the notice. */
export function reportsToSource(v: Pick<Row, 'type' | 'final' | 'sourceType'>): boolean {
  return !!v.final || (v.type === 'inspect' && !!PORTS[v.sourceType as OpsSourceType]?.recordFindings);
}
async function completeSource(req: AuthedRequest, v: Row): Promise<string> {
  const type = v.sourceType as OpsSourceType;
  if (type === 'cs_transfer') return 'تُسجل نتيجة المعالجة على الطلب المحال من صفحته (المسودة من نتيجة الزيارة)';
  const receipts = await WeightReceipt.find({ visitId: v._id, supersededById: null }).select('_id totalKg').lean();
  const totalKg = receipts.reduce((s, r) => s + r.totalKg, 0);
  const report = v.receiptReportAttachmentId ? [String(v.receiptReportAttachmentId)] : [];
  const proof = v.proofAttachmentId ? [String(v.proofAttachmentId)] : [];
  const sus = type === 'sus_initiative' || type === 'sus_destruction';
  const codes = v.type === 'inspect' ? ['record_assessment', 'estimate_done'] : ['record_collection', 'ops_complete'];
  const values: Record<string, unknown> = sus
    ? { receiptIds: receipts.map((r) => String(r._id)) }
    : {
        estimatedWeightKg: v.findings?.estimatedWeightKg ?? (totalKg || undefined),
        estimatedQuantity: v.findings?.estimatedQuantity,
        actualWeightKg: totalKg || undefined,
        weightsKg: totalKg || undefined,
        receiptReportAttachmentIds: report,
        deliveryReportAttachmentIds: proof,
        notes: [v.findings?.result, v.notes].filter(Boolean).join(' — ') || undefined,
        opsVisitNumber: v.number,
      };
  try {
    if (v.type === 'inspect' && PORTS[type].recordFindings && v.findings?.result)
      await PORTS[type].recordFindings!(asDesk(req), String(v.sourceId), { visitAt: v.startedAt ?? v.scheduledStart, result: `${v.findings.result} — ${v.number}`, estimatedWeightKg: v.findings.estimatedWeightKg ?? undefined, categories: v.findings.categories ?? [], nextAction: v.recommendations ?? undefined, visitNumber: v.number });
    const done = await sourceStep(req, type, String(v.sourceId), codes, values);
    return done ? '' : 'لم يكن للطلب خطوة إكمال متاحة الآن؛ يكملها موظف التشغيل من صفحة الطلب';
  } catch (err) {
    return `لم يُستكمل الطلب تلقائياً: ${(err as Error).message}`;
  }
}

export async function visitAction(req: AuthedRequest, id: string, input: OpsVisitActionInput) {
  const desk = ['postpone', 'reschedule', 'cancel'].includes(input.action);
  let { v, reach } = desk ? await load(req, id) : await assertHolder(req, id);
  if (desk && !reach.desk) throw forbidden('التأجيل وإعادة الجدولة والإلغاء لموظفي التشغيل ومديره');
  if (await refreshSourceOf(v)) ({ v, reach } = desk ? await load(req, id) : await assertHolder(req, id)); // FLW-13
  // A resend of an action already recorded answers with the visit (Q7); the key is claimed only once the action's checks
  // pass, so a refused send (a missing photo, a reason) is recorded when it is corrected and resent with the same key (QA-f).
  const scope = `action:${id}:${input.action}`;
  if (await seenBefore(input.idempotencyKey, scope)) return getVisit(req, id);
  const from = v.state as OpsVisitState;
  const reason = input.reason?.trim();
  const now = new Date();
  const need = (states: OpsVisitState[]) => {
    if (!states.includes(from)) throw badRequest(`لا يمكن ذلك والزيارة «${OPS_VISIT_STATE_AR[from]}»`);
  };
  const needReason = () => {
    if (!reason) throw badRequest('اذكر السبب', [{ path: 'reason', message: 'السبب مطلوب' }]);
  };
  // FLW-12 / FLW-13: no field work on a request that takes none — a visit is not confirmed, started or set again there.
  const needFieldWork = async () => {
    const stop = noFieldWork(await OpsJob.findById(v.jobId).select('phase sourceType state').lean());
    if (stop) throw badRequest(stop);
  };
  const set: Record<string, unknown> = {};
  let to: OpsVisitState = from;
  let sourceCodes: string[] = [];
  let sourceValues: Record<string, unknown> = {};
  switch (input.action) {
    case 'confirm':
      need(['scheduled']);
      await needFieldWork();
      to = 'confirmed';
      set.confirmedAt = now;
      break;
    case 'start':
      need(['scheduled', 'confirmed']);
      await needFieldWork();
      await assertLocation(input.location);
      to = 'in_progress';
      Object.assign(set, { startedAt: now, startLocation: toLocation(input.location) });
      sourceCodes = ['ops_start'];
      break;
    case 'finish':
      need(['in_progress']);
      await assertLocation(input.location);
      if (input.receiptReportAttachmentId) set.receiptReportAttachmentId = input.receiptReportAttachmentId;
      if (input.proofAttachmentId) set.proofAttachmentId = input.proofAttachmentId;
      if (input.notes !== undefined) set.notes = input.notes;
      if (input.recommendations !== undefined) set.recommendations = input.recommendations;
      await assertFinishable({ ...v.toObject(), ...set }, input);
      to = 'done';
      Object.assign(set, { finishedAt: now, finishLocation: toLocation(input.location) });
      break;
    case 'not_done':
      need(['scheduled', 'confirmed', 'in_progress']);
      needReason();
      to = 'not_done';
      set.reason = reason;
      break;
    case 'postpone':
      need(['scheduled', 'confirmed', 'in_progress']);
      needReason();
      to = 'postponed';
      set.reason = reason;
      sourceCodes = ['ops_postpone'];
      sourceValues = input.scheduledStart ? { postponedTo: input.scheduledStart } : {};
      break;
    case 'reschedule': {
      need(['scheduled', 'confirmed', 'postponed', 'not_done']);
      await needFieldWork();
      if (!input.scheduledStart) throw badRequest('حدّد الموعد الجديد', [{ path: 'scheduledStart', message: 'مطلوب' }]);
      const start = new Date(input.scheduledStart);
      const end = input.scheduledEnd ? new Date(input.scheduledEnd) : new Date(start.getTime() + (v.scheduledEnd.getTime() - v.scheduledStart.getTime()));
      to = 'scheduled';
      Object.assign(set, { scheduledStart: start, scheduledEnd: end, reason: reason ?? null, remindersSent: [], lateNotifiedAt: null, confirmedAt: null });
      // A postponed request is scheduled again on its source.
      sourceCodes = ['ops_schedule'];
      sourceValues = v.sourceType.startsWith('sus_') ? { scheduledAt: start.toISOString() } : { scheduledVisitAt: start.toISOString(), opsVisitNumber: v.number };
      break;
    }
    case 'cancel':
      need(['scheduled', 'confirmed', 'postponed', 'in_progress']);
      needReason();
      to = 'cancelled';
      set.reason = reason;
      break;
  }
  // The source step first, through its own rules (a refusal there stops the visit step too).
  const write = async () => {
    if (sourceCodes.length && v.sourceType !== 'cs_transfer') await sourceStep(req, v.sourceType, String(v.sourceId), sourceCodes, sourceValues, input.action === 'postpone' ? reason : undefined);
    await withTransaction(async (session) => {
      // The report and the proof of a final Sales visit go to the Sales request with its completion (one owner per file).
      const files = [input.receiptReportAttachmentId, input.proofAttachmentId].filter(Boolean) as string[];
      const toSource = to === 'done' && v.final && v.sourceType === 'sales_request';
      if (files.length && !toSource) await claimAttachments(files, 'ops_visit', String(v._id), req.auth.user._id, session);
      const upd = await OpsVisit.updateOne({ _id: v._id, state: from }, { $set: { ...set, state: to } }, { session });
      if (upd.modifiedCount !== 1) throw conflict('تغيّرت الزيارة أثناء العمل، حدّث الصفحة');
      const note = [reason, 'location' in set || input.location ? (input.location && 'denied' in input.location ? 'لم يُسمح بتحديد الموقع' : input.location ? 'سُجل الموقع' : '') : ''].filter(Boolean).join(' — ');
      // A new appointment is kept as dates (the start before and after); the page shows them in its own format (QA-e SUS-2).
      const moved = input.action === 'reschedule' ? { previousStart: v.scheduledStart, scheduledStart: set.scheduledStart as Date } : {};
      await logVisit(req, { visitId: v._id, type: input.action, from: OPS_VISIT_STATE_AR[from], to: OPS_VISIT_STATE_AR[to], note: note || undefined, ...moved }, session);
      await recordAudit(actorFrom(req), { action: 'transition', resource: 'ops.visits', resourceId: String(v._id), before: { state: from, scheduledStart: v.scheduledStart }, after: { state: to, reason, scheduledStart: set.scheduledStart } }, session);
      // The vehicle booked for the visit follows it (OPS §2.3 ثالثاً «جدول المهام والحجوزات»).
      if (to === 'in_progress') await followVisitBooking(v._id, 'in_progress', session);
      if (to === 'done' || to === 'not_done') await followVisitBooking(v._id, 'finished', session);
      // What a cancel releases, the desk's or FLW-13's (`releaseCancelledVisit`).
      if (to === 'cancelled') await releaseCancelledVisit(v._id, session);
      if (to === 'done') await publish({ type: 'ops.visit.completed', aggregateType: 'ops_visit', aggregateId: String(v._id), actorUserId: String(req.auth.user._id), payload: { id: String(v._id), number: v.number, sourceType: v.sourceType, sourceId: String(v.sourceId), type: v.type } }, session);
    });
  };
  if (!(await once(input.idempotencyKey, scope, write))) return getVisit(req, id);
  // OR6 [DECISIONS §44 Q21]: «تمت في يومها» of the request's first visit, once.
  await recordFirstVisitOutcome(v, to, now);

  // After the visit is recorded: the containers reserved for a «تسليم» visit are delivered (OPS §2.3 خامساً 6–7); the final
  // visit completes the source; a contract date is marked «تم» (Q13).
  if (to === 'done') {
    if (v.type === 'deliver') await deliverReservedOnVisit(req, v._id);
    const fresh = await OpsVisit.findById(v._id).lean();
    let notice = '';
    if (fresh && reportsToSource(fresh)) notice = await completeSource(req, fresh);
    if (fresh?.contract?.contractId) {
      const kg = (await WeightReceipt.find({ visitId: v._id, supersededById: null }).select('totalKg').lean()).reduce((s, r) => s + r.totalKg, 0);
      await markScheduleDoneByVisit({ userId: req.auth.user._id, email: req.auth.user.email }, { contractId: String(fresh.contract.contractId), entryId: String(fresh.contract.scheduleEntryId), doneAt: now, visitNumber: v.number, totalKg: kg });
    }
    if (notice && fresh?.final && v.sourceType === 'sales_request') {
      const files = [input.receiptReportAttachmentId, input.proofAttachmentId].filter(Boolean) as string[];
      if (files.length) await claimAttachments(files, 'ops_visit', String(v._id), req.auth.user._id).catch(() => undefined);
    }
    if (notice) {
      await OpsVisit.updateOne({ _id: v._id }, { $set: { sourceNotice: notice } });
      await logVisit(req, { visitId: v._id, type: 'source_notice', note: notice });
    }
  }
  // «تحديث نتيجة الزيارة وإشعار القسم صاحب الطلب» [OPS §2.4]; «إشعارات بالتكليف والتعديل والتذكير» [§3].
  const body = `${v.number} — ${OPS_VISIT_TYPE_AR[v.type as OpsVisitType]} — ${v.beneficiaryName ?? ''}${reason ? ` — ${reason}` : ''}`;
  const me = String(req.auth.user._id);
  const followers = (v.followerUserIds ?? []).map(String);
  if (to === 'done' || to === 'not_done') {
    // QA-c OPS-3 [OPS §2.4, §7]: the desk and a follower who is one of the visit's people (`holders`) open the visit;
    // the rest of the referring side — whom the visit page refuses — opens the request it follows, as its calendar does.
    const type = to === 'done' ? 'ops.visit.completed' : 'ops.visit.not_done';
    const desk = await opsDeskUserIds();
    const people = await holders(v);
    const data = { visitId: String(v._id) };
    const onVisit = [...new Set([...desk, ...followers.filter((u: string) => people.includes(u))])];
    await notify({ userIds: onVisit.filter((u) => u !== me), type, bodyAr: body, link: `/ops/visits/${v._id}`, data });
    const outside = followers.filter((u: string) => u !== me && !onVisit.includes(u));
    if (outside.length) await notify({ userIds: outside, type, bodyAr: body, link: SOURCE_PAGE[v.sourceType]?.(String(v.sourceId)), data });
  }
  if (input.action === 'reschedule' || input.action === 'postpone' || input.action === 'cancel') await tellHolders(v, 'ops.visit.rescheduled', `${body} — ${OPS_VISIT_STATE_AR[to]}`, req);
  return getVisit(req, id);
}

// ------------------------------------------------------------------------------------------------
// The calendar, «مهامي», reminders and late visits
// ------------------------------------------------------------------------------------------------
/** «تقويم تشغيلي موحد» [OPS §3]: one item per visit, for the desk, its people and the referring side. */
export async function visitCalendarItems(req: AuthedRequest, from: Date, to: Date): Promise<CalendarItem[]> {
  const r = await opsReach(req, 'ops.visits');
  const me = new Types.ObjectId(String(req.auth.user._id));
  const teams = (await teamIdsOf(String(me))).map((t) => new Types.ObjectId(t));
  const f: Record<string, unknown> = { deletedAt: null, scheduledStart: { $lt: to }, scheduledEnd: { $gt: from } };
  if (!r.reader) f.$or = [{ assigneeUserIds: me }, { followerUserIds: me }, ...(teams.length ? [{ teamId: { $in: teams } }] : [])];
  const rows = await OpsVisit.find(f).sort({ scheduledStart: 1 }).limit(500).lean();
  // QA-c OPS-3 [OPS §3, §7]: the visit page opens for Operations' readers and the visit's people (`holders`, as `load`
  // decides); a follower from the referring side opens the request he follows instead — when its page lets him in (the
  // source module's page check; a failing check answers no) — and reads the item without a link otherwise.
  const mine = String(me);
  const teamIds = [...new Set(rows.map((v) => v.teamId).filter(Boolean).map(String))];
  const teamOf = new Map(
    teamIds.length ? (await OpsTeam.find({ _id: { $in: teamIds } }).select('memberUserIds leaderUserId').lean()).map((t) => [String(t._id), t]) : [],
  );
  const opens = new Map<string, boolean>();
  const items: CalendarItem[] = [];
  for (const v of rows) {
    const holds = r.reader || holdersWith(v, v.teamId ? teamOf.get(String(v.teamId)) : null).includes(mine);
    let link: CalendarItem['link'] = { type: 'ops_visit', id: String(v._id), label: v.number };
    if (!holds) {
      const type = SOURCE_RECORD_TYPE[v.sourceType];
      const key = `${v.sourceType}:${v.sourceId}`;
      if (type && !opens.has(key)) opens.set(key, await canOpenRecordPage(req, type, String(v.sourceId)).catch(() => false));
      link = type && opens.get(key) ? { type, id: String(v.sourceId), label: v.sourceNumber ?? v.number } : undefined;
    }
    items.push({
      _id: `visit-${v._id}`,
      title: `${OPS_VISIT_TYPE_AR[v.type as OpsVisitType]}: ${v.beneficiaryName ?? ''} — ${v.number}`,
      type: 'visit',
      status: v.state,
      startAt: v.scheduledStart,
      endAt: v.scheduledEnd,
      allDay: false,
      readOnly: true,
      location: [v.site?.region, v.site?.city, v.site?.address].filter(Boolean).join(' — '),
      link,
    });
  }
  return items;
}

/** The page of a visit's source request, for the referring side (the routes `apps/web/src/lib/links.ts` gives each type). */
const SOURCE_PAGE: Record<string, (id: string) => string> = {
  sales_request: (id) => `/sales/requests/${id}`,
  sus_initiative: (id) => `/sustainability/initiatives/${id}`,
  sus_destruction: (id) => `/sustainability/destruction/${id}`,
  cs_transfer: (id) => `/cs/transfers/${id}`,
};
/** The record a visit's source opens (the platform's record types; `apps/web/src/lib/links.ts` routes each one). */
const SOURCE_RECORD_TYPE: Record<string, string> = {
  sales_request: 'sales_request',
  sus_initiative: 'sustainability_initiative',
  sus_destruction: 'sustainability_destruction',
  cs_transfer: 'cs_transfer',
};
/**
 * CAL-ops — «التقويم المشترك» for Operations [OPS §3; EP §13; DECISIONS §44 Q45 (a), Q46 (b); §40 Q23]: the source of
 * the rule `ops_visits_sources`, asked only for the departments that rule names. Copies nothing: the visits are read
 * here, moved or cancelled in Operations only.
 * - An Operations member reads the visits his calendar already gives him (the desk every visit, field staff theirs and
 *   their teams'), each opening the visit.
 * - A member of Sales, Sustainability or Customer Service reads the visits of his department's requests — every
 *   transfer Customer Service sent, of an individual or an organization (Q46 (b)) — only those whose request he may
 *   read (its module's record access), read-only, each opening the request.
 * - A done visit's line carries the weight recorded on it, read from the weights store (current rows only).
 */
export async function visitSharedItems(req: AuthedRequest, from: Date, to: Date): Promise<CalendarItem[]> {
  const code = (await Department.findOne({ _id: req.auth.user.departmentId, deletedAt: null }).select('code').lean())?.code;
  if (!code) return [];
  let rows;
  if (code === 'ops') {
    const r = await opsReach(req, 'ops.visits');
    const me = new Types.ObjectId(String(req.auth.user._id));
    const teams = (await teamIdsOf(String(me))).map((t) => new Types.ObjectId(t));
    const f: Record<string, unknown> = { deletedAt: null, scheduledStart: { $lt: to }, scheduledEnd: { $gt: from } };
    if (!r.reader) f.$or = [{ assigneeUserIds: me }, { followerUserIds: me }, ...(teams.length ? [{ teamId: { $in: teams } }] : [])];
    rows = await OpsVisit.find(f).sort({ scheduledStart: 1 }).limit(500).lean();
  } else {
    const found = await OpsVisit.find({ deletedAt: null, departmentCode: code, sourceType: { $in: Object.keys(SOURCE_RECORD_TYPE) }, scheduledStart: { $lt: to }, scheduledEnd: { $gt: from } })
      .sort({ scheduledStart: 1 })
      .limit(500)
      .lean();
    const allowed = new Map<string, boolean>();
    rows = [];
    for (const v of found) {
      const key = `${v.sourceType}:${v.sourceId}`;
      if (!allowed.has(key)) allowed.set(key, await canAccessRecord(req, SOURCE_RECORD_TYPE[v.sourceType], String(v.sourceId)));
      if (allowed.get(key)) rows.push(v);
    }
  }
  const done = rows.filter((v) => v.state === 'done').map((v) => v._id);
  const kg = new Map<string, number>();
  if (done.length)
    for (const w of await WeightReceipt.find({ visitId: { $in: done }, supersededById: null }).select('visitId totalKg').lean())
      kg.set(String(w.visitId), (kg.get(String(w.visitId)) ?? 0) + (w.totalKg ?? 0));
  // «القسم» of «التقويم المشترك» [DECISIONS §35 BD-r (b)]: a visit is Operations' and its source department's.
  const codes = [...new Set(['ops', ...rows.map((v) => v.departmentCode).filter((c): c is string => !!c)])];
  const deptId = new Map((await Department.find({ code: { $in: codes }, deletedAt: null }).select('code').lean()).map((d) => [d.code, String(d._id)]));
  return rows.map((v) => {
    const weight = kg.get(String(v._id));
    const own = code === 'ops';
    return {
      _id: `shared-visit-${v._id}`,
      title: `${OPS_VISIT_TYPE_AR[v.type as OpsVisitType]}: ${v.beneficiaryName ?? ''} — ${v.number}${weight ? ` — ${weight.toLocaleString('ar-SA-u-nu-latn')} كجم` : ''}`,
      type: 'visit',
      status: v.state,
      startAt: v.scheduledStart,
      endAt: v.scheduledEnd,
      allDay: false,
      readOnly: true,
      location: [v.site?.region, v.site?.city, v.site?.address].filter(Boolean).join(' — '),
      link: own
        ? { type: 'ops_visit', id: String(v._id), label: v.number }
        : { type: SOURCE_RECORD_TYPE[v.sourceType], id: String(v.sourceId), label: v.sourceNumber ?? v.number },
      departmentIds: [...new Set([deptId.get('ops'), v.departmentCode ? deptId.get(v.departmentCode) : undefined].filter((d): d is string => !!d))],
    };
  });
}

/** «مهامي» [EP §10]: the caller's open visits (assigned, or of their teams). */
export async function visitWorkItems(req: AuthedRequest): Promise<WorkItem[]> {
  const me = new Types.ObjectId(String(req.auth.user._id));
  const teams = (await teamIdsOf(String(me))).map((t) => new Types.ObjectId(t));
  const rows = await OpsVisit.find({ deletedAt: null, state: { $in: ['scheduled', 'confirmed', 'in_progress', 'postponed'] }, $or: [{ assigneeUserIds: me }, ...(teams.length ? [{ teamId: { $in: teams } }] : [])] })
    .sort({ scheduledStart: 1 })
    .limit(100)
    .lean();
  const cards = await visitCards(rows);
  return cards.map((c) => ({ id: c._id, source: 'ops_visit', number: c.number, titleAr: `${c.beneficiaryName} — ${[c.region, c.city].filter(Boolean).join(' — ')}`, kindAr: `زيارة ${c.typeAr}`, dueAt: c.scheduledStart, stateAr: c.stateAr, link: `/ops/visits/${c._id}`, late: c.late }));
}

/** «إرسال إشعارات … بالتذكير» [OPS §3]: the people of a visit, before it, once per offset. */
export async function runVisitReminders(now = new Date()): Promise<{ sent: number }> {
  const offsets = ((await getSetting('ops.visitReminderMinutes')) as number[] | null) ?? [60]; // the calendar's default reminder
  const max = Math.max(...offsets);
  const rows = await OpsVisit.find({ deletedAt: null, state: { $in: ['scheduled', 'confirmed'] }, scheduledStart: { $gt: now, $lte: new Date(now.getTime() + max * 60_000) } }).lean();
  let sent = 0;
  for (const v of rows) {
    for (const m of offsets) {
      if (v.scheduledStart.getTime() - now.getTime() > m * 60_000 || (v.remindersSent ?? []).includes(m)) continue;
      const claimed = await OpsVisit.updateOne({ _id: v._id, remindersSent: { $ne: m } }, { $addToSet: { remindersSent: m } });
      if (claimed.modifiedCount !== 1) continue;
      await tellHolders(v, 'ops.visit.reminder', `${v.number} — ${OPS_VISIT_TYPE_AR[v.type as OpsVisitType]} — ${v.beneficiaryName ?? ''}`, null);
      sent++;
    }
  }
  return { sent };
}

/** «عرض المهام المتأخرة» [OPS §3; Q10]: only when the owner set the grace; told once to the managers and the people. */
export async function runVisitLateAlerts(now = new Date()): Promise<{ notified: number }> {
  const grace = (await getSetting('ops.lateGraceHours')) as number | null;
  if (grace === null) return { notified: 0 };
  const rows = await OpsVisit.find({ deletedAt: null, state: { $in: ['scheduled', 'confirmed', 'in_progress'] }, scheduledStart: { $lt: now }, lateNotifiedAt: null }).limit(300).lean();
  const managers = await opsManagerUserIds();
  let notified = 0;
  for (const v of rows) {
    if (!lateOf(v, grace, now)) continue;
    const claimed = await OpsVisit.updateOne({ _id: v._id, lateNotifiedAt: null }, { $set: { lateNotifiedAt: now } });
    if (claimed.modifiedCount !== 1) continue;
    await notify({ userIds: [...new Set([...managers, ...(await holders(v))])], type: 'ops.visit.late', bodyAr: `${v.number} — ${v.beneficiaryName ?? ''}`, link: `/ops/visits/${v._id}`, data: { visitId: String(v._id) } });
    notified++;
  }
  return { notified };
}

/** Whether the visit's page opens for the caller (`load`): the desk, all-scope readers and the visit's people (QA-c). */
export async function canOpenVisit(req: AuthedRequest, id: string): Promise<boolean> {
  try {
    await load(req, id);
    return true;
  } catch {
    return false;
  }
}
export async function canReadVisit(req: AuthedRequest, id: string, ctx?: AccessContext): Promise<boolean> {
  // §4: Finance opens the documents of a finished visit of a request it was told about.
  if (await financeMayReadVisit(req, id)) return true;
  try {
    await load(req, id);
    return true;
  } catch {
    // OPS-s: one of the visit's files, for whoever the source module lets open the visit's request — only with the file in
    // hand (the file store's download), never the visit itself, its threads or an upload onto it.
    return !!ctx?.attachmentId && sourceReaderMayReadFile(req, id, ctx.attachmentId);
  }
}

// ------------------------------------------------------------------------------------------------
// OPS-s — a source's visits [SUS §6.2, §9; OPS §2.4; DECISIONS §43 Q21–Q23]
// ------------------------------------------------------------------------------------------------
/** One file of a visit, downloaded through the file store (`/files/:attachmentId/url`), which logs it as any download. */
export interface SourceVisitFile {
  attachmentId: string;
  name: string;
  mimeType: string;
  size: number;
  uploadedAt: Date | null;
}
export interface SourceVisitFileGroup {
  key: OpsVisitFileGroup;
  labelAr: string;
  files: SourceVisitFile[];
}
export interface SourceVisit {
  _id: string;
  number: string;
  type: OpsVisitType;
  typeAr: string;
  scheduledStart: Date;
  scheduledEnd: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  state: OpsVisitState;
  stateAr: string;
  /** «النتيجة»: what the visit found (an inspection's result), and the reason of one not done, postponed or cancelled. */
  result: string;
  reason: string;
  /** The weight received on the visit (kg), the receipts nobody corrected. */
  totalKg: number;
  /** Every group of `OPS_VISIT_FILE_GROUPS`, in its order, empty when the visit has none. */
  files: SourceVisitFileGroup[];
}

/** The attachment ids of a visit by group: its own fields and the photos of its weight receipts. Nothing is copied. */
function visitFileIds(v: Row, receipts: Row[]): Record<OpsVisitFileGroup, string[]> {
  const before = (v.photosBefore ?? []).map(String) as string[];
  const after = (v.photosAfter ?? []).map(String) as string[];
  // Today's two photo fields; an «معاينة» visit's photos are its inspection photos (OR10 names the fields per type).
  const inspect = v.type === 'inspect';
  return {
    before: inspect ? [] : before,
    after: inspect ? [] : after,
    inspection: inspect ? [...new Set([...before, ...after])] : [],
    // A correction carries the photos of the row it replaces: each photo once.
    weights: [...new Set(receipts.flatMap((r) => (r.photoAttachmentIds ?? []).map(String) as string[]))],
    receiptReport: v.receiptReportAttachmentId ? [String(v.receiptReportAttachmentId)] : [],
    proof: v.proofAttachmentId ? [String(v.proofAttachmentId)] : [],
  };
}

async function sourceReaderMayReadFile(req: AuthedRequest, visitId: string, attachmentId: string): Promise<boolean> {
  if (!OID.test(visitId) || !OID.test(attachmentId)) return false;
  const v = await OpsVisit.findOne({ _id: visitId, deletedAt: null }).select('type sourceType sourceId photosBefore photosAfter receiptReportAttachmentId proofAttachmentId').lean();
  if (!v || !opensVisitsToSource(v.sourceType)) return false;
  const receipts = await WeightReceipt.find({ visitId: v._id }).select('photoAttachmentIds').lean();
  if (!Object.values(visitFileIds(v, receipts)).some((ids) => ids.includes(attachmentId))) return false;
  return sourceMayOpen(req, v.sourceType, String(v.sourceId));
}

/**
 * «صور الزيارة ومستنداتها» (OPS-s; DECISIONS §43 Q21–Q23): the visits of one source request — each with its type, dates,
 * state and result, and its files by group — for a user the source module lets open that request (404 otherwise, and for
 * a source Operations does not open this way). Read-only: nothing is written on the visit or copied to the request; the
 * files are downloaded through the file store, which accepts this reader for these files only (`canReadVisit`).
 */
export async function visitsOfSource(req: AuthedRequest, q: { sourceType: string; sourceId: string }): Promise<{ sourceType: OpsSourceType; sourceId: string; items: SourceVisit[] }> {
  if (!(await sourceMayOpen(req, q.sourceType, q.sourceId))) throw notFound();
  const rows = await OpsVisit.find({ sourceType: q.sourceType, sourceId: new Types.ObjectId(q.sourceId), deletedAt: null }).sort({ scheduledStart: 1, _id: 1 }).lean();
  const receipts = rows.length ? await WeightReceipt.find({ visitId: { $in: rows.map((v) => v._id) } }).select('visitId totalKg supersededById photoAttachmentIds').lean() : [];
  const receiptsOf = (v: Row) => receipts.filter((r) => String(r.visitId) === String(v._id));
  const ids = new Map(rows.map((v) => [String(v._id), visitFileIds(v, receiptsOf(v))]));
  const all = [...new Set([...ids.values()].flatMap((g) => Object.values(g).flat()))];
  const atts = all.length ? await Attachment.find({ _id: { $in: all }, deletedAt: null, status: 'uploaded' }).select('originalName mimeType size uploadedAt').lean() : [];
  const file = new Map(atts.map((a) => [String(a._id), { attachmentId: String(a._id), name: a.originalName, mimeType: a.mimeType, size: a.size, uploadedAt: a.uploadedAt ?? null }]));
  const items = rows.map((v): SourceVisit => {
    const groups = ids.get(String(v._id))!;
    return {
      _id: String(v._id),
      number: v.number,
      type: v.type as OpsVisitType,
      typeAr: OPS_VISIT_TYPE_AR[v.type as OpsVisitType],
      scheduledStart: v.scheduledStart,
      scheduledEnd: v.scheduledEnd,
      startedAt: v.startedAt ?? null,
      finishedAt: v.finishedAt ?? null,
      state: v.state as OpsVisitState,
      stateAr: OPS_VISIT_STATE_AR[v.state as OpsVisitState],
      result: v.findings?.result ?? '',
      reason: v.reason ?? '',
      totalKg: receiptsOf(v).filter((r) => !r.supersededById).reduce((s, r) => s + r.totalKg, 0),
      files: OPS_VISIT_FILE_GROUPS.map((key) => ({ key, labelAr: OPS_VISIT_FILE_GROUP_AR[key], files: groups[key].map((a) => file.get(a)).filter((f): f is SourceVisitFile => !!f) })),
    };
  });
  return { sourceType: q.sourceType as OpsSourceType, sourceId: q.sourceId, items };
}
export async function visitLabel(idOrNumber: string) {
  const v = await OpsVisit.findOne(OID.test(idOrNumber) ? { _id: idOrNumber } : { number: idOrNumber.toUpperCase() }).select('number type beneficiaryName').lean();
  return v ? { id: String(v._id), label: `${v.number} — ${OPS_VISIT_TYPE_AR[v.type as OpsVisitType]} — ${v.beneficiaryName ?? ''}` } : null;
}

// ------------------------------------------------------------------------------------------------
// Taking over the appointments the thin stages set (Q1): one Operations visit each, nothing lost
// ------------------------------------------------------------------------------------------------
const SUS_VISIT_TYPE: Record<string, OpsVisitType> = { sus_initiative: 'collect', sus_destruction: 'receive' };
function stateFromSource(sourceState: string): OpsVisitState {
  if (['ops_in_progress'].includes(sourceState)) return 'in_progress';
  if (['ops_postponed'].includes(sourceState)) return 'postponed';
  if (['ops_cancelled', 'ops_rejected', 'cancelled'].includes(sourceState)) return 'cancelled';
  if (['ops_scheduled', 'pickup_scheduled'].includes(sourceState)) return 'scheduled';
  return 'done';
}
/**
 * Every appointment the Sales calendar events or the Sustainability stage recorded becomes one Operations visit with a
 * `migratedFrom` pointer; the Sales calendar event is soft-deleted (the visit is now the calendar item), its outcome
 * stays in the customer's communication log. Idempotent.
 */
export async function migrateLegacyVisits(): Promise<{ created: number }> {
  let created = 0;
  const jobs = await OpsJob.find({}).lean();
  for (const job of jobs) {
    const legacy: { start: Date; type: OpsVisitType; eventId?: Types.ObjectId; field?: string; assignee?: Types.ObjectId | null }[] = [];
    if (job.sourceType === 'sales_request') {
      const events = await CalendarEvent.find({ deletedAt: null, 'link.type': 'sales_request', 'link.id': String(job.sourceId), type: 'visit' }).lean();
      for (const ev of events) legacy.push({ start: ev.startAt, type: /سحب/.test(ev.title) ? 'collect' : job.serviceType === 'scrap' ? 'inspect' : job.serviceType === 'containerRental' || job.serviceType === 'containerSale' ? 'deliver' : 'collect', eventId: ev._id });
    } else if (job.sourceType === 'sus_initiative' || job.sourceType === 'sus_destruction') {
      if (job.scheduledAt) legacy.push({ start: job.scheduledAt, type: SUS_VISIT_TYPE[job.sourceType], field: 'ops.scheduledAt', assignee: job.assigneeUserId });
    }
    for (const l of legacy) {
      const key = l.eventId ? { 'migratedFrom.calendarEventId': l.eventId } : { jobId: job._id, 'migratedFrom.sourceField': l.field };
      if (await OpsVisit.exists(key)) continue;
      const state = l.eventId && job.sourceType === 'sales_request' && l.start < new Date() && job.phase !== 'in_progress' ? 'done' : stateFromSource(job.state);
      await OpsVisit.create({
        number: await nextNumber('opsVisit'),
        jobId: job._id,
        sourceType: job.sourceType,
        sourceId: job.sourceId,
        sourceNumber: job.number,
        departmentCode: job.departmentCode,
        type: l.type,
        beneficiaryName: job.beneficiary?.name,
        contact: job.contact,
        site: job.site,
        scheduledStart: l.start,
        scheduledEnd: new Date(l.start.getTime() + 60 * 60_000),
        assigneeUserIds: l.assignee ? [l.assignee] : job.assigneeUserId ? [job.assigneeUserId] : [],
        followerUserIds: job.followerUserIds ?? [],
        final: true,
        state,
        migratedFrom: l.eventId ? { calendarEventId: l.eventId } : { sourceField: l.field },
      });
      if (l.eventId) await CalendarEvent.updateOne({ _id: l.eventId }, { $set: { deletedAt: new Date() } });
      created++;
    }
  }
  return { created };
}

/** Q13: the planned dates of the periodic contracts of a Sales request, for «زيارة لموعد من العقد». */
export async function jobSchedule(req: AuthedRequest, sourceType: string, sourceId: string) {
  if (!(await opsReach(req, 'ops.visits')).reader) throw notFound();
  if (sourceType !== 'sales_request' || !OID.test(sourceId)) return { contracts: [] };
  const contracts = await contractScheduleForRequest(sourceId);
  const taken = new Set((await OpsVisit.find({ 'contract.scheduleEntryId': { $in: contracts.flatMap((c) => c.schedule.map((e) => e.entryId)) }, state: { $nin: ['cancelled', 'not_done'] }, deletedAt: null }).select('contract number').lean()).map((v) => String(v.contract?.scheduleEntryId)));
  return { contracts: contracts.map((c) => ({ ...c, schedule: c.schedule.map((e) => ({ ...e, hasVisit: taken.has(e.entryId) })) })) };
}
