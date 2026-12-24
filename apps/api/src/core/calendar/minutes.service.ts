import type { ClientSession, Types } from 'mongoose';
import {
  MEETING_MINUTES_CLASSIFICATION,
  MEETING_MINUTES_DOCUMENT_TYPE,
  MEETING_MINUTES_EDITABLE,
  MEETING_MINUTES_EVENT_AR,
  MEETING_MINUTES_ISSUED,
  MEETING_MINUTES_OPEN,
  MEETING_MINUTES_OWNER,
  MEETING_MINUTES_STATE_AR,
  normalizeArabic,
  type Action,
  type MeetingMinutesContent,
  type MeetingMinutesCreate,
  type MeetingMinutesListQuery,
  type MeetingMinutesState,
  type RoleAssignment,
} from '@eayni/shared';
import { withTransaction, type Id } from '../../db';
import { actorFrom, type AuthedRequest } from '../http/context';
import { badRequest, conflict, forbidden, notFound } from '../http/errors';
import { recordAudit } from '../audit/service';
import { notify } from '../notifications/service';
import { effectivePermission } from '../rbac/service';
import { departmentManagerUserIds } from '../tasks/jobs';
import { claimAttachments } from '../files/service';
import { Attachment } from '../files/model';
import { User } from '../auth/model';
import { Department } from '../org/model';
import { cancelCode, issueAmendedCode, issueCode, objectIdsOf } from '../coding';
import { CalendarEvent } from './model';
import { departmentMemberIds, findEventFor } from './service';
import { MeetingMinutes, MeetingMinutesEvent, type MeetingMinutesDoc } from './minutes.model';

/**
 * «محضر الاجتماع» [EP §13; DECISIONS §40 Q22 (b), §47 NUM2 M1–M10]. Owned by the calendar core:
 * - one live minutes per calendar meeting; its department is the internal meeting's, otherwise the organizer's (M1);
 * - the organizer writes it (a draft is saved and completed later) and submits it; the manager of the minutes'
 *   department approves it or returns it with a note — the organizer who manages that department approves his own (M3, M4);
 * - the approval issues `MIN-MTG-YYYY-NNN` from the coding service, in the approval's transaction; before it the minutes
 *   have no number (M5). An approved minutes is cancelled with a reason (`cancelCode`, M6) or amended as a new draft that
 *   takes a new linked number at its own approval (`issueAmendedCode`, M7);
 * - the organizer and the department's manager read it in every state; the invitees, Governance and the executive once
 *   issued; anyone else is refused (403) (M8).
 * Every write is audited (`calendar.minutes`) and logged in the minutes' own append-only history (M9).
 */

type Minutes = MeetingMinutesDoc;
type EventRow = {
  _id: Types.ObjectId;
  number?: string | null;
  title: string;
  type?: string | null;
  status?: string | null;
  startAt: Date;
  ownerId: unknown;
  participantIds?: unknown[];
  departmentIds?: unknown[];
  departmentMeeting?: boolean | null;
  deletedAt?: Date | null;
};

const OID = /^[0-9a-f]{24}$/i;
const inSession = (s?: ClientSession | null) => (s ? { session: s } : {});
const linkOf = (id: unknown) => `/calendar/minutes/${String(id)}`;
const RESOURCE = 'calendar.minutes';
const isOpen = (s: string) => (MEETING_MINUTES_OPEN as readonly string[]).includes(s);
const isEditable = (s: string) => (MEETING_MINUTES_EDITABLE as readonly string[]).includes(s);
/**
 * Issued minutes: approved once, so they carry their code — approved, or cancelled or superseded after approval. A draft
 * cancelled before approval has no code and stays with its organizer and the department's manager (review 2026-12-23).
 */
const isIssued = (m: { state: string; code?: string | null }) =>
  (MEETING_MINUTES_ISSUED as readonly string[]).includes(m.state) && !!m.code;
const stateAr = (s: string) => MEETING_MINUTES_STATE_AR[s as MeetingMinutesState] ?? s;

const NOT_A_READER = 'محاضر الاجتماع لمنظّمه ومدعوّيه ومدير قسمه والحوكمة والرقابة والإدارة التنفيذية';
const NOT_ISSUED = 'المحضر لم يُعتمد بعد: يطّلع عليه منظّم الاجتماع ومدير القسم حتى اعتماده';

// ---- Who is who ------------------------------------------------------------------------------------------------------
export interface MinutesReach {
  userId: string;
  nameAr: string;
  departmentId: string | null;
  /** Holds `calendar.minutes:view` (any scope). */
  view: boolean;
  /** `calendar.minutes:view` with scope «all»: reads every issued minutes (Governance, the executive). */
  readAll: boolean;
  /** `calendar.minutes:create`: writes the minutes of the meetings he organizes. */
  write: boolean;
  /** The departments whose minutes he approves: he holds «مدير قسم» there and `calendar.minutes:approve`. */
  managed: string[];
}

/** The departments a user manages: a scoped «مدير قسم» names its department, an unscoped one means his own. */
function managedBy(roles: RoleAssignment[], own: string | null): string[] {
  const out = new Set<string>();
  for (const r of roles) {
    if (r.role !== 'department_manager') continue;
    if (r.departmentId) out.add(String(r.departmentId));
    else if (own) out.add(own);
  }
  return [...out].filter((x) => OID.test(x));
}

export async function minutesReach(req: AuthedRequest): Promise<MinutesReach> {
  const u = req.auth.user;
  const roles = (u.roles ?? []) as RoleAssignment[];
  const dept = u.departmentId ? String(u.departmentId) : null;
  const perm = (action: Action) =>
    effectivePermission(roles, dept ?? undefined, RESOURCE, action, String(u._id));
  const [view, write, approve] = await Promise.all([perm('view'), perm('create'), perm('approve')]);
  return {
    userId: String(u._id),
    nameAr: u.displayNameAr,
    departmentId: dept,
    view: !!view,
    readAll: view?.scope === 'all',
    write: !!write,
    managed: approve ? managedBy(roles, dept) : [],
  };
}

const isOrganizer = (m: Pick<Minutes, 'organizerId'>, r: MinutesReach) => String(m.organizerId) === r.userId;
const manages = (m: Pick<Minutes, 'departmentId'>, r: MinutesReach) =>
  r.managed.includes(String(m.departmentId));
const invited = (m: Pick<Minutes, 'participantIds'>, r: MinutesReach) =>
  (m.participantIds ?? []).some((p) => String(p) === r.userId);

/** M8: the organizer and the department's manager in every state; the invitees, Governance and the executive once issued. */
export function canReadMinutes(m: Minutes, r: MinutesReach): boolean {
  if (!r.view) return false;
  if (isOrganizer(m, r) || manages(m, r)) return true;
  return isIssued(m) && (r.readAll || invited(m, r));
}
const refusalOf = (m: Minutes, r: MinutesReach) =>
  r.view && !isIssued(m) && (r.readAll || invited(m, r)) ? NOT_ISSUED : NOT_A_READER;

async function loadReadable(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound('المحضر غير موجود');
  const [m, r] = await Promise.all([
    MeetingMinutes.findById(id).lean() as unknown as Promise<Minutes | null>,
    minutesReach(req),
  ]);
  if (!m) throw notFound('المحضر غير موجود');
  if (!canReadMinutes(m, r)) throw forbidden(refusalOf(m, r));
  return { m, r };
}

/** Record access for the files of a minutes (`calendar_minutes`). */
export async function canReadMinutesFiles(req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const [m, r] = await Promise.all([
    MeetingMinutes.findById(id).lean() as unknown as Promise<Minutes | null>,
    minutesReach(req),
  ]);
  return !!m && canReadMinutes(m, r);
}
/** «سجل الترميز» [DECISIONS §52 ز]: of these minutes, those the caller reads (M8) — `canReadMinutes`, one query. */
export async function openableMinutesIds(req: AuthedRequest, ids: readonly string[]): Promise<Set<string>> {
  const valid = objectIdsOf(ids);
  if (!valid.length) return new Set();
  const [rows, r] = await Promise.all([
    MeetingMinutes.find({ _id: { $in: valid } })
      .select('organizerId departmentId participantIds state code')
      .lean() as unknown as Promise<Minutes[]>,
    minutesReach(req),
  ]);
  return new Set(rows.filter((m) => canReadMinutes(m, r)).map((m) => String(m._id)));
}
/** The files of minutes no longer editable stay (M5). */
export async function minutesFilesLocked(id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const m = await MeetingMinutes.findById(id).select('state').lean();
  return !!m && !isEditable(m.state);
}

export type MinutesStep = 'organizer' | 'manager' | 'cancel';
const STEP_REFUSAL: Record<MinutesStep, string> = {
  organizer: 'هذه الخطوة لمنظّم الاجتماع',
  manager: 'اعتماد المحضر أو إعادته لمدير قسم المحضر',
  cancel: 'يلغي المحضر منظّم الاجتماع أو مدير قسمه، والمحضر المعتمد يلغيه مدير قسمه',
};
/** The gate of a step (404 when the minutes are out of reach, 403 with the reason when the step is someone else's). */
export async function requireMinutesStep(req: AuthedRequest, id: string, step: MinutesStep) {
  const { m, r } = await loadReadable(req, id);
  const ok =
    step === 'organizer'
      ? isOrganizer(m, r) && r.write
      : step === 'manager'
        ? manages(m, r)
        : m.state === 'approved'
          ? manages(m, r)
          : isOrganizer(m, r) || manages(m, r);
  if (!ok) throw forbidden(STEP_REFUSAL[step]);
  return { m, r };
}

/** The gate of «كتابة محضر الاجتماع»: the meeting exists (404) and the caller organized it (403), before the body. */
export async function requireMeetingOrganizer(req: AuthedRequest, eventId: string): Promise<void> {
  if (!OID.test(eventId)) throw notFound('الاجتماع غير موجود');
  const ev = await CalendarEvent.findOne({ _id: eventId, deletedAt: null }).select('ownerId').lean();
  if (!ev) throw notFound('الاجتماع غير موجود');
  if (String(ev.ownerId) !== String(req.auth.user._id)) throw forbidden('يكتب محضر الاجتماع منظّمه');
}

// ---- The meeting -----------------------------------------------------------------------------------------------------
/** The meeting's invitees: the organizer, the named participants and the members of an internal meeting's department. */
async function meetingCircle(ev: EventRow): Promise<string[]> {
  const ids = new Set([String(ev.ownerId), ...(ev.participantIds ?? []).map(String)]);
  if (ev.departmentMeeting && ev.departmentIds?.[0])
    for (const m of await departmentMemberIds(ev.departmentIds[0])) ids.add(m);
  return [...ids];
}
/** M1: the internal meeting's department, otherwise the organizer's. */
async function minutesDepartmentOf(ev: EventRow): Promise<string | null> {
  if (ev.departmentMeeting && ev.departmentIds?.[0]) return String(ev.departmentIds[0]);
  const owner = await User.findById(ev.ownerId).select('departmentId').lean();
  return owner?.departmentId ? String(owner.departmentId) : null;
}
async function peopleNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)].filter((x) => OID.test(x));
  if (!unique.length) return new Map();
  const rows = await User.find({ _id: { $in: unique }, deletedAt: null })
    .select('displayNameAr')
    .lean();
  return new Map(rows.map((u) => [String(u._id), u.displayNameAr]));
}
async function departmentNames(ids: unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.map(String))].filter((x) => OID.test(x));
  if (!unique.length) return new Map();
  const rows = await Department.find({ _id: { $in: unique } })
    .select('nameAr')
    .lean();
  return new Map(rows.map((d) => [String(d._id), d.nameAr]));
}

/** The meeting's invitees with their names (the attendance list of the editor). */
async function candidatesOf(ev: EventRow) {
  const circle = await meetingCircle(ev);
  const names = await peopleNames(circle);
  return circle.filter((id) => names.has(id)).map((userId) => ({ userId, nameAr: names.get(userId)! }));
}

// ---- The content -----------------------------------------------------------------------------------------------------
const CONTENT_KEYS = [
  'title',
  'attendees',
  'agenda',
  'summary',
  'decisions',
  'actionItems',
  'attachmentIds',
] as const;
const CONTENT_LABEL: Record<(typeof CONTENT_KEYS)[number], string> = {
  title: 'العنوان',
  attendees: 'الحضور',
  agenda: 'جدول الأعمال',
  summary: 'ملخص النقاش',
  decisions: 'القرارات',
  actionItems: 'المهام المترتبة',
  attachmentIds: 'المرفقات',
};

/**
 * What the server stores of the organizer's content: the attendance of the meeting's invitees only (by their names now),
 * the action items' owners as active employees, the invitees as the minutes' readers (M2, M8).
 */
async function contentFields(input: MeetingMinutesContent, ev: EventRow, opts: { creating?: boolean } = {}) {
  const candidates = await candidatesOf(ev);
  const known = new Set(candidates.map((c) => c.userId));
  const sent = new Map(input.attendees.map((a) => [a.userId, a.present]));
  const strangers = input.attendees.findIndex((a) => !known.has(a.userId));
  if (strangers >= 0)
    throw badRequest('الحضور يُحدَّد من المدعوين للاجتماع', [
      { path: `attendees.${strangers}.userId`, message: 'ليس من المدعوين للاجتماع' },
    ]);
  const organizer = String(ev.ownerId);
  const attendees = candidates.map((c) => ({
    userId: c.userId,
    nameAr: c.nameAr,
    // A new draft with no attendance yet marks the organizer present; the rest are ticked by him.
    present: sent.has(c.userId)
      ? !!sent.get(c.userId)
      : !!opts.creating && !input.attendees.length && c.userId === organizer,
  }));
  const ownerIds = input.actionItems.map((a) => a.ownerId).filter((x): x is string => !!x);
  const owners = await peopleNames(ownerIds);
  const missing = input.actionItems.findIndex((a) => a.ownerId && !owners.has(a.ownerId));
  if (missing >= 0)
    throw badRequest('مسؤول المهمة غير موجود', [
      { path: `actionItems.${missing}.ownerId`, message: 'مسؤول المهمة غير موجود' },
    ]);
  return {
    title: input.title,
    participantIds: candidates.map((c) => c.userId),
    attendees,
    agenda: input.agenda,
    summary: input.summary,
    decisions: input.decisions,
    actionItems: input.actionItems.map((a) => ({
      text: a.text,
      ownerId: a.ownerId ?? null,
      ownerNameAr: a.ownerId ? (owners.get(a.ownerId) ?? '') : '',
      dueDate: a.dueDate ?? null,
    })),
    attachmentIds: [...new Set(input.attachmentIds)],
  };
}

const searchTextOf = (m: {
  title: string;
  code?: string | null;
  eventTitle?: string | null;
  eventNumber?: string | null;
}) => normalizeArabic([m.title, m.code, m.eventTitle, m.eventNumber].filter(Boolean).join(' ')).toLowerCase();

async function minutesEvent(
  e: {
    minutesId: Id;
    type: string;
    code?: string;
    note?: string;
    byUserId?: Id | null;
    byName?: string;
    at: Date;
  },
  session?: ClientSession | null,
): Promise<void> {
  await MeetingMinutesEvent.create([e], inSession(session));
}

const isDuplicateKey = (e: unknown) => (e as { code?: number })?.code === 11000;

// ---- Views -----------------------------------------------------------------------------------------------------------
function rowOf(m: Minutes, names: Map<string, string>) {
  return {
    _id: String(m._id),
    eventId: String(m.eventId),
    eventNumber: m.eventNumber ?? '',
    eventTitle: m.eventTitle ?? '',
    meetingAt: m.meetingAt,
    title: m.title,
    state: m.state as MeetingMinutesState,
    stateAr: stateAr(m.state),
    /** `MIN-MTG-YYYY-NNN` once approved; null before — «مسودة — يصدر الرقم عند الاعتماد» (M5). */
    code: m.code ?? null,
    departmentId: String(m.departmentId),
    departmentNameAr: names.get(String(m.departmentId)) ?? '',
    organizerId: String(m.organizerId),
    organizerName: m.organizerName ?? '',
    approvedAt: m.approvedAt ?? null,
    amendsCode: m.amendsCode ?? null,
    supersededByCode: m.supersededByCode ?? null,
  };
}

async function minutesView(m: Minutes, r: MinutesReach) {
  const [names, events, files, amendment, ev] = await Promise.all([
    departmentNames([m.departmentId]),
    MeetingMinutesEvent.find({ minutesId: m._id }).sort({ at: 1, _id: 1 }).lean(),
    m.attachmentIds?.length
      ? Attachment.find({ _id: { $in: m.attachmentIds }, deletedAt: null })
          .select('originalName')
          .lean()
      : Promise.resolve([]),
    m.state === 'approved'
      ? MeetingMinutes.findOne({ amendsId: m._id, state: { $in: MEETING_MINUTES_OPEN } })
          .select('_id state code organizerId departmentId participantIds')
          .lean()
      : Promise.resolve(null),
    CalendarEvent.findById(m.eventId).lean() as unknown as Promise<EventRow | null>,
  ]);
  const organizer = isOrganizer(m, r);
  const manager = manages(m, r);
  const editable = organizer && r.write && isEditable(m.state);
  const fileName = new Map(files.map((f) => [String(f._id), f.originalName]));
  return {
    ...rowOf(m, names),
    attendees: (m.attendees ?? []).map((a) => ({
      userId: String(a.userId),
      nameAr: a.nameAr ?? '',
      present: !!a.present,
    })),
    agenda: m.agenda ?? [],
    summary: m.summary ?? '',
    decisions: m.decisions ?? [],
    actionItems: (m.actionItems ?? []).map((a) => ({
      text: a.text,
      ownerId: a.ownerId ? String(a.ownerId) : null,
      ownerNameAr: a.ownerNameAr ?? '',
      dueDate: a.dueDate ?? null,
    })),
    attachments: (m.attachmentIds ?? [])
      .map(String)
      .filter((id) => fileName.has(id))
      .map((attachmentId) => ({ attachmentId, fileName: fileName.get(attachmentId) ?? '' })),
    amendsId: m.amendsId ? String(m.amendsId) : null,
    amendmentReason: m.amendmentReason ?? '',
    supersededById: m.supersededById ? String(m.supersededById) : null,
    submittedAt: m.submittedAt ?? null,
    approvedByName: m.approvedByName ?? '',
    selfApproved: !!m.selfApproved,
    returnNote: m.state === 'returned' ? (m.returnNote ?? '') : '',
    cancelledAt: m.cancelledAt ?? null,
    cancelledByName: m.cancelledByName ?? '',
    cancelReason: m.cancelReason ?? '',
    /** The open «إصدار معدّل» of approved minutes, for whoever reads it (the organizer, the manager). */
    openAmendment:
      amendment && canReadMinutes(amendment as unknown as Minutes, r)
        ? { _id: String(amendment._id), state: amendment.state, stateAr: stateAr(amendment.state) }
        : null,
    events: events.map((e) => ({
      type: e.type,
      typeAr: MEETING_MINUTES_EVENT_AR[e.type] ?? e.type,
      code: e.code ?? '',
      note: e.note ?? '',
      byName: e.byName ?? '',
      at: e.at,
    })),
    /** The attendance list the organizer ticks: the meeting's invitees now. */
    candidates: editable && ev ? await candidatesOf(ev) : [],
    can: {
      edit: editable,
      submit: editable,
      approve: manager && m.state === 'pending',
      return: manager && m.state === 'pending',
      cancel: isOpen(m.state) ? organizer || manager : m.state === 'approved' && manager && !amendment,
      amend: organizer && r.write && m.state === 'approved' && !amendment,
    },
  };
}

export async function getMinutes(req: AuthedRequest, id: string) {
  const { m, r } = await loadReadable(req, id);
  return minutesView(m, r);
}

// ---- Lists -----------------------------------------------------------------------------------------------------------
/** «محاضر الاجتماعات»: the minutes the caller reads (M8), searched by code and title, filtered by state and department. */
export async function listMinutes(req: AuthedRequest, q: MeetingMinutesListQuery) {
  const r = await minutesReach(req);
  if (!r.view) throw forbidden(NOT_A_READER);
  const or: Record<string, unknown>[] = [{ organizerId: r.userId }];
  if (r.managed.length) or.push({ departmentId: { $in: r.managed } });
  or.push(
    r.readAll
      ? { state: { $in: [...MEETING_MINUTES_ISSUED] }, code: { $type: 'string' } }
      : { state: { $in: [...MEETING_MINUTES_ISSUED] }, code: { $type: 'string' }, participantIds: r.userId },
  );
  const filter: Record<string, unknown> = { $or: or };
  if (q.state) filter.state = q.state;
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.q)
    filter.searchText = {
      $regex: normalizeArabic(q.q)
        .toLowerCase()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    };
  const [rows, total] = await Promise.all([
    MeetingMinutes.find(filter)
      .sort({ meetingAt: -1, createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean() as unknown as Promise<Minutes[]>,
    MeetingMinutes.countDocuments(filter),
  ]);
  const names = await departmentNames(rows.map((m) => m.departmentId));
  return { items: rows.map((m) => rowOf(m, names)), total, page: q.page, limit: q.limit };
}

/**
 * «محضر الاجتماع» in the meeting's details: the minutes of the meeting the caller reads, and whether he may write them
 * now. The meeting is found as the calendar shows it (404 otherwise); a reader of the calendar outside the minutes'
 * circle is refused (403, M8).
 */
export async function minutesOfEvent(req: AuthedRequest, eventId: string) {
  const u = req.auth.user;
  const eff = await effectivePermission(
    (u.roles ?? []) as RoleAssignment[],
    u.departmentId ? String(u.departmentId) : undefined,
    'calendar',
    'view',
    String(u._id),
  );
  const found = eff ? await findEventFor(req, eff, eventId) : null;
  if (!found) throw notFound('الاجتماع غير موجود');
  const ev = found.ev.toObject() as unknown as EventRow;
  if (ev.type !== 'meeting') return { meeting: false, items: [], can: { create: false } };
  const [r, rows, circle, dept] = await Promise.all([
    minutesReach(req),
    MeetingMinutes.find({ eventId: ev._id }).sort({ createdAt: -1 }).lean() as unknown as Promise<Minutes[]>,
    meetingCircle(ev),
    minutesDepartmentOf(ev),
  ]);
  const readable = rows.filter((m) => canReadMinutes(m, r));
  const inCircle =
    r.view &&
    (String(ev.ownerId) === r.userId ||
      circle.includes(r.userId) ||
      r.readAll ||
      (!!dept && r.managed.includes(dept)));
  if (!inCircle && !readable.length) throw forbidden(NOT_A_READER);
  const names = await departmentNames(readable.map((m) => m.departmentId));
  return {
    meeting: true,
    items: readable.map((m) => rowOf(m, names)),
    can: {
      create:
        r.write &&
        String(ev.ownerId) === r.userId &&
        ev.status !== 'cancelled' &&
        !!dept &&
        !rows.some((m) => m.live),
    },
  };
}

// ---- Writing ---------------------------------------------------------------------------------------------------------
/** «كتابة محضر الاجتماع»: the organizer's draft for his meeting (M1, M3). */
export async function createMinutes(req: AuthedRequest, eventId: string, input: MeetingMinutesCreate) {
  const r = await minutesReach(req);
  if (!r.write) throw forbidden(STEP_REFUSAL.organizer);
  if (!OID.test(eventId)) throw notFound('الاجتماع غير موجود');
  const ev = (await CalendarEvent.findOne({
    _id: eventId,
    deletedAt: null,
  }).lean()) as unknown as EventRow | null;
  if (!ev) throw notFound('الاجتماع غير موجود');
  if (String(ev.ownerId) !== r.userId) throw forbidden('يكتب محضر الاجتماع منظّمه');
  if (ev.type !== 'meeting') throw badRequest('يُكتب المحضر لموعد من نوع «اجتماع» فقط');
  if (ev.status === 'cancelled') throw conflict('أُلغي الاجتماع؛ لا يُكتب له محضر');
  const departmentId = await minutesDepartmentOf(ev);
  if (!departmentId) throw badRequest('لا يوجد قسم في ملف المنظّم يُنسب إليه المحضر');
  if (await MeetingMinutes.exists({ eventId: ev._id, live: true }))
    throw conflict('للاجتماع محضر قائم؛ افتحه من تفاصيل الاجتماع');
  const fields = await contentFields({ ...input, title: input.title ?? ev.title.slice(0, 200) }, ev, {
    creating: true,
  });
  const now = new Date();
  try {
    const id = await withTransaction(async (session) => {
      const s = session ?? null;
      const [doc] = await MeetingMinutes.create(
        [
          {
            ...fields,
            eventId: ev._id,
            eventNumber: ev.number ?? '',
            eventTitle: ev.title,
            meetingAt: ev.startAt,
            departmentId,
            organizerId: r.userId,
            organizerName: r.nameAr,
            state: 'draft',
            live: true,
            searchText: searchTextOf({ title: fields.title, eventTitle: ev.title, eventNumber: ev.number }),
          },
        ],
        inSession(s),
      );
      if (fields.attachmentIds.length)
        await claimAttachments(
          fields.attachmentIds,
          MEETING_MINUTES_OWNER,
          String(doc!._id),
          req.auth.user._id,
          s ?? undefined,
        );
      await minutesEvent(
        { minutesId: doc!._id, type: 'created', byUserId: r.userId, byName: r.nameAr, at: now },
        s,
      );
      await recordAudit(
        actorFrom(req),
        {
          action: 'create',
          resource: RESOURCE,
          resourceId: String(doc!._id),
          // The audit keeps the state and the field names, never the minutes' content (M9): its readers are not M8's.
          after: { eventId: String(ev._id), departmentId, state: 'draft' },
        },
        s ?? undefined,
      );
      return String(doc!._id);
    });
    return getMinutes(req, id);
  } catch (e) {
    if (isDuplicateKey(e)) throw conflict('للاجتماع محضر قائم؛ افتحه من تفاصيل الاجتماع');
    throw e;
  }
}

/** «حفظ المسودة»: the organizer's content, whole, while the minutes are a draft or returned (M3). */
export async function saveMinutes(req: AuthedRequest, id: string, input: MeetingMinutesContent) {
  const { m, r } = await requireMinutesStep(req, id, 'organizer');
  if (!isEditable(m.state)) throw conflict('يُعدَّل المحضر وهو مسودة أو معاد للتعديل فقط');
  const ev = (await CalendarEvent.findById(m.eventId).lean()) as unknown as EventRow | null;
  if (!ev) throw conflict('الاجتماع غير موجود');
  const fields = await contentFields(input, ev);
  const before = m as unknown as Record<string, unknown>;
  const after = fields as unknown as Record<string, unknown>;
  const same = (k: string) =>
    JSON.stringify(
      k === 'attachmentIds' ? ((before[k] as unknown[]) ?? []).map(String) : stripIds(before[k]),
    ) === JSON.stringify(k === 'attachmentIds' ? after[k] : stripIds(after[k]));
  const changed = CONTENT_KEYS.filter((k) => !same(k));
  const circleChanged =
    JSON.stringify((m.participantIds ?? []).map(String)) !== JSON.stringify(fields.participantIds);
  if (!changed.length && !circleChanged) return minutesView(m, r);
  const now = new Date();
  await withTransaction(async (session) => {
    const s = session ?? null;
    const res = await MeetingMinutes.updateOne(
      { _id: m._id, state: { $in: [...MEETING_MINUTES_EDITABLE] } },
      {
        $set: {
          ...fields,
          searchText: searchTextOf({
            title: fields.title,
            eventTitle: m.eventTitle,
            eventNumber: m.eventNumber,
          }),
        },
      },
      inSession(s),
    );
    if (res.matchedCount !== 1) throw conflict('تغيّرت حالة المحضر، أعد فتحه');
    if (fields.attachmentIds.length)
      await claimAttachments(
        fields.attachmentIds,
        MEETING_MINUTES_OWNER,
        String(m._id),
        req.auth.user._id,
        s ?? undefined,
      );
    if (changed.length)
      await minutesEvent(
        {
          minutesId: m._id,
          type: 'edited',
          note: changed.map((k) => CONTENT_LABEL[k]).join('، '),
          byUserId: r.userId,
          byName: r.nameAr,
          at: now,
        },
        s,
      );
    await recordAudit(
      actorFrom(req),
      {
        action: 'update',
        resource: RESOURCE,
        resourceId: String(m._id),
        after: { state: m.state },
        meta: { changed: [...changed, ...(circleChanged ? ['participantIds'] : [])] },
      },
      s ?? undefined,
    );
  });
  return getMinutes(req, id);
}
/** Lean subdocuments carry ObjectIds; compare them as the content the organizer sends. */
function stripIds(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v ?? null));
}

/** «رفع للاعتماد» (M3, M4): a complete draft of a meeting that took place, to the department's manager. */
export async function submitMinutes(req: AuthedRequest, id: string) {
  const { m, r } = await requireMinutesStep(req, id, 'organizer');
  if (!isEditable(m.state)) throw conflict(`لا يُرفع المحضر وهو «${stateAr(m.state)}»`);
  const ev = (await CalendarEvent.findById(m.eventId).lean()) as unknown as EventRow | null;
  const now = new Date();
  if (!ev || ev.deletedAt) throw conflict('الاجتماع غير موجود');
  if (ev.status === 'cancelled') throw conflict('أُلغي الاجتماع؛ لا يُرفع له محضر');
  if (ev.startAt.getTime() > now.getTime()) throw conflict('لا يُرفع محضر لاجتماع لم يبدأ بعد');
  const issues: { path: string; message: string }[] = [];
  if (!(m.agenda ?? []).length)
    issues.push({ path: 'agenda', message: 'أضف بنداً واحداً على الأقل في جدول الأعمال' });
  if (!(m.summary ?? '').trim()) issues.push({ path: 'summary', message: 'ملخص النقاش مطلوب' });
  if (!(m.attendees ?? []).some((a) => a.present))
    issues.push({ path: 'attendees', message: 'حدّد من حضر الاجتماع' });
  if (issues.length) throw badRequest(`أكمل المحضر قبل رفعه: ${issues[0]!.message}`, issues);
  const managers = await departmentManagerUserIds(String(m.departmentId));
  if (!managers.length) throw conflict('لا يوجد مدير لقسم المحضر يعتمده؛ يُعيَّن مدير القسم أولاً');
  await withTransaction(async (session) => {
    const s = session ?? null;
    const res = await MeetingMinutes.updateOne(
      { _id: m._id, state: m.state },
      { $set: { state: 'pending', submittedAt: now, returnNote: '' } },
      inSession(s),
    );
    if (res.modifiedCount !== 1) throw conflict('تغيّرت حالة المحضر، أعد فتحه');
    await minutesEvent(
      { minutesId: m._id, type: 'submitted', byUserId: r.userId, byName: r.nameAr, at: now },
      s,
    );
    await recordAudit(
      actorFrom(req),
      {
        action: 'transition',
        resource: RESOURCE,
        resourceId: String(m._id),
        before: { state: m.state },
        after: { state: 'pending' },
        meta: { transition: 'submit' },
      },
      s ?? undefined,
    );
  });
  await notify({
    userIds: managers.filter((u) => u !== r.userId),
    type: 'calendar.minutes.submitted',
    bodyAr: `${m.title} — ${m.organizerName}`,
    link: linkOf(m._id),
    data: { minutesId: String(m._id) },
  });
  return getMinutes(req, id);
}

/**
 * «اعتماد المحضر» (M4, M5): the department's manager — the organizer too when he manages it. The code is issued in the
 * approval's transaction: `MIN-MTG` for new minutes, the amendment's new linked number for a «إصدار معدّل» (M7). A second
 * approval finds the minutes approved (409) and issues nothing.
 */
export async function approveMinutes(req: AuthedRequest, id: string) {
  const { m, r } = await requireMinutesStep(req, id, 'manager');
  if (m.state !== 'pending') throw conflict(`لا يُعتمد المحضر وهو «${stateAr(m.state)}»`);
  const now = new Date();
  const self = isOrganizer(m, r);
  const actor = actorFrom(req);
  const code = await withTransaction(async (session) => {
    const s = session ?? null;
    const cur = (await MeetingMinutes.findById(m._id).session(s).lean()) as unknown as Minutes | null;
    if (!cur || cur.state !== 'pending') throw conflict('تغيّرت حالة المحضر، أعد فتحه');
    const doc = {
      documentType: MEETING_MINUTES_DOCUMENT_TYPE,
      documentId: String(cur._id),
      title: cur.title,
      departmentId: String(cur.departmentId),
      link: linkOf(cur._id),
    };
    let issuedCode: string;
    if (cur.amendsId) {
      const original = (await MeetingMinutes.findById(cur.amendsId)
        .session(s)
        .lean()) as unknown as Minutes | null;
      if (!original || original.state !== 'approved' || !original.code)
        throw conflict('المحضر الأصلي لم يعد معتمداً؛ لا يصدر له إصدار معدّل');
      const issued = await issueAmendedCode(
        {
          code: original.code,
          documentType: MEETING_MINUTES_DOCUMENT_TYPE,
          documentId: String(original._id),
        },
        { reason: cur.amendmentReason, documentId: doc.documentId, title: doc.title, link: doc.link },
        actor,
        s,
        now,
      );
      issuedCode = issued.code;
      // The original leaves first: one live minutes per meeting (the partial unique index).
      const sup = await MeetingMinutes.updateOne(
        { _id: original._id, state: 'approved' },
        { $set: { state: 'superseded', live: false, supersededById: cur._id, supersededByCode: issuedCode } },
        inSession(s),
      );
      if (sup.modifiedCount !== 1) throw conflict('تغيّرت حالة المحضر الأصلي، أعد فتحه');
      await minutesEvent(
        {
          minutesId: original._id,
          type: 'superseded',
          code: issuedCode,
          note: cur.amendmentReason,
          byUserId: r.userId,
          byName: r.nameAr,
          at: now,
        },
        s,
      );
      await recordAudit(
        actor,
        {
          action: 'transition',
          resource: RESOURCE,
          resourceId: String(original._id),
          before: { state: 'approved', code: original.code },
          after: { state: 'superseded', supersededByCode: issuedCode },
          meta: { transition: 'supersede' },
        },
        s ?? undefined,
      );
    } else {
      issuedCode = (
        await issueCode({ classification: MEETING_MINUTES_CLASSIFICATION, ...doc }, actor, s, now)
      ).code;
    }
    const res = await MeetingMinutes.updateOne(
      { _id: cur._id, state: 'pending' },
      {
        $set: {
          state: 'approved',
          live: true,
          code: issuedCode,
          approvedAt: now,
          approvedBy: r.userId,
          approvedByName: r.nameAr,
          selfApproved: self,
          searchText: searchTextOf({ ...cur, code: issuedCode }),
        },
      },
      inSession(s),
    );
    if (res.modifiedCount !== 1) throw conflict('تغيّرت حالة المحضر، أعد فتحه');
    await minutesEvent(
      {
        minutesId: cur._id,
        type: self ? 'self_approved' : 'approved',
        code: issuedCode,
        byUserId: r.userId,
        byName: r.nameAr,
        at: now,
      },
      s,
    );
    await recordAudit(
      actor,
      {
        action: 'approve',
        resource: RESOURCE,
        resourceId: String(cur._id),
        before: { state: 'pending' },
        after: { state: 'approved', code: issuedCode, selfApproved: self },
        meta: { transition: 'approve', ...(cur.amendsCode ? { amends: cur.amendsCode } : {}) },
      },
      s ?? undefined,
    );
    return issuedCode;
  });
  // M9: the organizer and every invitee, the approver aside.
  await notify({
    userIds: [...new Set([String(m.organizerId), ...(m.participantIds ?? []).map(String)])].filter(
      (u) => u !== r.userId,
    ),
    type: 'calendar.minutes.approved',
    bodyAr: `${code} — ${m.title}`,
    link: linkOf(m._id),
    data: { minutesId: String(m._id), code },
  });
  return getMinutes(req, id);
}

/** «إعادة للتعديل» (M4): the department's manager, with a note to the organizer. */
export async function returnMinutes(req: AuthedRequest, id: string, reason: string) {
  const { m, r } = await requireMinutesStep(req, id, 'manager');
  if (m.state !== 'pending') throw conflict(`لا يُعاد المحضر وهو «${stateAr(m.state)}»`);
  const now = new Date();
  await withTransaction(async (session) => {
    const s = session ?? null;
    const res = await MeetingMinutes.updateOne(
      { _id: m._id, state: 'pending' },
      { $set: { state: 'returned', returnNote: reason } },
      inSession(s),
    );
    if (res.modifiedCount !== 1) throw conflict('تغيّرت حالة المحضر، أعد فتحه');
    await minutesEvent(
      { minutesId: m._id, type: 'returned', note: reason, byUserId: r.userId, byName: r.nameAr, at: now },
      s,
    );
    await recordAudit(
      actorFrom(req),
      {
        action: 'transition',
        resource: RESOURCE,
        resourceId: String(m._id),
        before: { state: 'pending' },
        after: { state: 'returned' },
        meta: { transition: 'return' },
      },
      s ?? undefined,
    );
  });
  if (String(m.organizerId) !== r.userId)
    await notify({
      userIds: [String(m.organizerId)],
      type: 'calendar.minutes.returned',
      bodyAr: `${m.title} — ${reason}`,
      link: linkOf(m._id),
      data: { minutesId: String(m._id) },
    });
  return getMinutes(req, id);
}

/**
 * «إلغاء المحضر» (M6): before approval by the organizer or the manager (no number); approved minutes by the manager only,
 * keeping their number (`cancelCode`, control 5). Approved minutes with an open amendment are not cancelled.
 */
export async function cancelMinutes(req: AuthedRequest, id: string, reason: string) {
  const { m, r } = await requireMinutesStep(req, id, 'cancel');
  if (!isOpen(m.state) && m.state !== 'approved') throw conflict(`المحضر «${stateAr(m.state)}»؛ لا يُلغى`);
  if (
    m.state === 'approved' &&
    (await MeetingMinutes.exists({ amendsId: m._id, state: { $in: [...MEETING_MINUTES_OPEN] } }))
  )
    throw conflict('للمحضر إصدار معدّل قيد الإعداد؛ يُلغى الإصدار المعدّل أولاً');
  const now = new Date();
  await withTransaction(async (session) => {
    const s = session ?? null;
    // Asked again inside the transaction: an amendment started at the same moment touches these minutes too, so the two
    // transactions conflict and the one retried sees the other (review 2026-12-23).
    if (
      m.state === 'approved' &&
      (await MeetingMinutes.exists({ amendsId: m._id, state: { $in: [...MEETING_MINUTES_OPEN] } }).session(s))
    )
      throw conflict('للمحضر إصدار معدّل قيد الإعداد؛ يُلغى الإصدار المعدّل أولاً');
    if (m.state === 'approved' && m.code)
      await cancelCode(
        { code: m.code, documentType: MEETING_MINUTES_DOCUMENT_TYPE, documentId: String(m._id) },
        reason,
        actorFrom(req),
        s,
        now,
      );
    const res = await MeetingMinutes.updateOne(
      { _id: m._id, state: m.state },
      {
        $set: {
          state: 'cancelled',
          live: false,
          cancelledAt: now,
          cancelledByName: r.nameAr,
          cancelReason: reason,
        },
      },
      inSession(s),
    );
    if (res.modifiedCount !== 1) throw conflict('تغيّرت حالة المحضر، أعد فتحه');
    await minutesEvent(
      {
        minutesId: m._id,
        type: 'cancelled',
        code: m.code ?? '',
        note: reason,
        byUserId: r.userId,
        byName: r.nameAr,
        at: now,
      },
      s,
    );
    await recordAudit(
      actorFrom(req),
      {
        action: 'transition',
        resource: RESOURCE,
        resourceId: String(m._id),
        before: { state: m.state },
        after: { state: 'cancelled', ...(m.code ? { code: m.code } : {}) },
        meta: { transition: 'cancel' },
      },
      s ?? undefined,
    );
  });
  return getMinutes(req, id);
}

/**
 * «إصدار معدّل» (M7, control 6): the organizer starts a new draft from approved minutes, with the reason. The draft goes
 * through the same steps; its approval issues the new linked number and supersedes the original.
 */
export async function amendMinutes(req: AuthedRequest, id: string, reason: string) {
  const { m, r } = await requireMinutesStep(req, id, 'organizer');
  if (m.state !== 'approved' || !m.code) throw conflict('الإصدار المعدّل لمحضر معتمد فقط');
  const now = new Date();
  try {
    const newId = await withTransaction(async (session) => {
      const s = session ?? null;
      // The original is written in the same transaction, still approved: a cancellation at the same moment conflicts with
      // it, and the one retried finds the other's outcome (review 2026-12-23).
      const held = await MeetingMinutes.updateOne(
        { _id: m._id, state: 'approved' },
        { $set: { amendmentStartedAt: now } },
        inSession(s),
      );
      if (held.matchedCount !== 1) throw conflict('تغيّرت حالة المحضر، أعد فتحه');
      const [doc] = await MeetingMinutes.create(
        [
          {
            eventId: m.eventId,
            eventNumber: m.eventNumber,
            eventTitle: m.eventTitle,
            meetingAt: m.meetingAt,
            departmentId: m.departmentId,
            organizerId: m.organizerId,
            organizerName: m.organizerName,
            title: m.title,
            participantIds: m.participantIds,
            attendees: m.attendees,
            agenda: m.agenda,
            summary: m.summary,
            decisions: m.decisions,
            actionItems: m.actionItems,
            // The files stay on the original (they are its record's); the amendment carries its own.
            attachmentIds: [],
            state: 'draft',
            live: false,
            amendsId: m._id,
            amendsCode: m.code,
            amendmentReason: reason,
            searchText: searchTextOf({ ...m, code: null }),
          },
        ],
        inSession(s),
      );
      await minutesEvent(
        {
          minutesId: doc!._id,
          type: 'amendment_created',
          code: m.code ?? '',
          note: reason,
          byUserId: r.userId,
          byName: r.nameAr,
          at: now,
        },
        s,
      );
      await minutesEvent(
        {
          minutesId: m._id,
          type: 'amendment_started',
          note: reason,
          byUserId: r.userId,
          byName: r.nameAr,
          at: now,
        },
        s,
      );
      await recordAudit(
        actorFrom(req),
        {
          action: 'create',
          resource: RESOURCE,
          resourceId: String(doc!._id),
          after: { amendsId: String(m._id), amendsCode: m.code, state: 'draft' },
        },
        s ?? undefined,
      );
      return String(doc!._id);
    });
    return getMinutes(req, newId);
  } catch (e) {
    if (isDuplicateKey(e)) throw conflict('للمحضر إصدار معدّل قيد الإعداد؛ افتحه من صفحة المحضر');
    throw e;
  }
}
