import { createHash } from 'node:crypto';
import { Router } from 'express';
import type { z } from 'zod';
import {
  createEventSchema,
  listEventsQuerySchema,
  peopleQuerySchema,
  updateEventSchema,
} from '@eayni/shared';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import { actorFrom, type AuthedRequest } from '../http/context';
import { badRequest, forbidden, notFound } from '../http/errors';
import { requireAuth } from '../auth/middleware';
import { authorize } from '../rbac/authorize';
import { recordAudit } from '../audit/service';
import { nextNumber } from '../numbering/service';
import { notify } from '../notifications/service';
import { formatHijri } from '../dates/businessDays';
import { resolveRecord, searchPeople } from '../records/resolvers';
import { publish } from '../outbox/service';
import { departmentManagerUserIds } from '../tasks/jobs';
import { Department } from '../org/model';
import { withTransaction } from '../../db';
import { collectCalendarItems } from './sources';
import { CalendarEvent } from './model';
import { claimAttachments } from '../files/service';
import { Task } from '../tasks/model';
import {
  PREP_KEYS,
  activeStaffUserIds,
  assertSharedEvent,
  departmentMemberIds,
  eventAccess,
  type EventAccess,
  eventReadFilter,
  findEventFor,
  mayHoldAllStaffMeeting,
  noticeSharedEvent,
  sharedCalendarMeta,
} from './service';
import { applySharedRules, collectSharedSourceItems } from './sharedRules';
import { minutesRouter } from './minutes.routes';

export const calendarRouter = Router();
// «محاضر الاجتماعات» [EP §13; DECISIONS §47 NUM2]: `/minutes…` and `/events/:id/minutes`.
calendarRouter.use(minutesRouter);

const eventLink = (id: unknown) => `/calendar?event=${id}`;

async function ownerNames(ids: unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.map(String))];
  if (!unique.length) return new Map();
  const { User } = await import('../auth/model');
  const rows = await User.find({ _id: { $in: unique } }).select('displayNameAr').lean();
  return new Map(rows.map((u) => [String(u._id), u.displayNameAr]));
}

/** Department calendars: an event may be tagged only with the creator's own department or departments in their authz scope (review E6). */
function assertDepartmentsAllowed(req: AuthedRequest, departmentIds: string[] | undefined) {
  if (!departmentIds?.length) return;
  if (req.authz!.scope === 'all') return;
  const allowed = new Set([
    ...req.authz!.departmentIds,
    ...(req.auth.user.departmentId ? [String(req.auth.user.departmentId)] : []),
  ]);
  if (departmentIds.some((d) => !allowed.has(d))) throw forbidden('لا يمكنك إضافة موعد إلى تقويم قسم آخر');
}

/**
 * «اجتماع داخلي للقسم» [EP §13; DECISIONS §40 Q22 (b)]: a meeting for a department's own team. The department is the
 * organizer's own, or the one department he names within his scope (the E6 rule); it is not an MKT §9 occasion.
 */
function departmentMeetingFields(
  req: AuthedRequest,
  body: { type?: string; shared?: boolean; departmentIds?: string[] },
): { departmentMeeting: true; departmentIds: string[] } {
  if (body.shared) throw badRequest('الاجتماع الداخلي للقسم ليس مناسبة في التقويم المشترك');
  if (body.type !== 'meeting')
    throw badRequest('الاجتماع الداخلي للقسم يكون من نوع اجتماع', [{ path: 'type', message: 'اختر «اجتماع»' }]);
  if ((body.departmentIds?.length ?? 0) > 1)
    throw badRequest('الاجتماع الداخلي لقسم واحد', [{ path: 'departmentIds', message: 'قسم واحد فقط' }]);
  const dept = body.departmentIds?.[0] ?? (req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined);
  if (!dept)
    throw badRequest('لا يوجد قسم في ملفك ليُعقد له الاجتماع الداخلي', [
      { path: 'departmentMeeting', message: 'لا يوجد قسم' },
    ]);
  assertDepartmentsAllowed(req, [dept]);
  return { departmentMeeting: true, departmentIds: [dept] };
}

/**
 * «اجتماع للجميع» [EP §13, §15; DECISIONS §52 ج]: only the roles of `calendar.allStaffMeetingRoles` hold one. Checked
 * right after the body's schema, before the linked record and the meeting's shape.
 */
async function assertMayHoldAllStaffMeeting(req: AuthedRequest): Promise<void> {
  if (!(await mayHoldAllStaffMeeting(req)))
    throw forbidden('الاجتماع لجميع الموظفين من صلاحية الإدارة التنفيذية ومدير الحوكمة والرقابة ومدير الموارد البشرية');
}
/**
 * The link of a «اجتماع للجميع» [DECISIONS §52 ج; «مؤقت حتى اعتماد المالك»]: refused, so no record's label reaches every
 * employee without its module's record access.
 */
const ALL_STAFF_NO_LINK = () =>
  badRequest('الاجتماع لجميع الموظفين لا يُربط بسجل؛ يظهر لكل موظف', [
    { path: 'link', message: 'بلا سجل مرتبط' },
  ]);

/**
 * The shape of a «اجتماع للجميع» [EP §13, §15; DECISIONS §52 ج]: a meeting, of no department, with no linked record,
 * never an MKT §9 occasion nor a department's internal meeting.
 */
function allStaffMeetingFields(body: {
  type?: string;
  shared?: boolean;
  departmentMeeting?: boolean;
  departmentIds?: string[];
}): { allStaffMeeting: true; departmentIds: [] } {
  if (body.shared) throw badRequest('الاجتماع لجميع الموظفين ليس مناسبة في التقويم المشترك');
  if (body.departmentMeeting)
    throw badRequest('اختر جمهور الاجتماع: جميع الموظفين أو موظفي القسم', [
      { path: 'allStaffMeeting', message: 'جمهور واحد للاجتماع' },
    ]);
  if (body.type !== 'meeting')
    throw badRequest('الاجتماع لجميع الموظفين يكون من نوع اجتماع', [{ path: 'type', message: 'اختر «اجتماع»' }]);
  if (body.departmentIds?.length)
    throw badRequest('الاجتماع لجميع الموظفين لا يُحدَّد له قسم', [
      { path: 'departmentIds', message: 'بلا قسم' },
    ]);
  return { allStaffMeeting: true, departmentIds: [] };
}

/** The organizer's department: the rules start from it and always include it (DECISIONS §40 Q23). */
async function ownerDepartment(ownerId: unknown): Promise<string | undefined> {
  const { User } = await import('../auth/model');
  const owner = await User.findById(ownerId).select('departmentId').lean();
  return owner?.departmentId ? String(owner.departmentId) : undefined;
}

async function ownerInDepartments(ownerId: unknown, departmentIds: string[]): Promise<boolean> {
  const { User } = await import('../auth/model');
  const owner = await User.findById(ownerId).select('departmentId').lean();
  return !!owner?.departmentId && departmentIds.includes(String(owner.departmentId));
}
const participantsOf = (ev: { ownerId: unknown; participantIds: unknown[] }, except?: string) =>
  [...new Set([String(ev.ownerId), ...ev.participantIds.map(String)])].filter((id) => id !== except);
/**
 * Who a meeting's notices reach: its participants, every member of the department of a «اجتماع داخلي للقسم», and every
 * active employee for a «اجتماع للجميع» (DECISIONS §52 ج).
 */
async function meetingAudience(
  ev: {
    ownerId: unknown;
    participantIds: unknown[];
    departmentMeeting?: boolean | null;
    allStaffMeeting?: boolean | null;
    departmentIds: unknown[];
  },
  except?: string,
) {
  const members = ev.allStaffMeeting
    ? await activeStaffUserIds()
    : ev.departmentMeeting
      ? await departmentMemberIds(ev.departmentIds[0])
      : [];
  return [...new Set([...participantsOf(ev), ...members])].filter((id) => id !== except);
}

/** An event that needs Marketing names the event, its date, its place and the organizer [SAL §9]. */
function assertMarketingFields(ev: {
  needsMarketing?: boolean | null;
  location?: string | null;
  locationUrl?: string | null;
  organizer?: string | null;
}) {
  if (!ev.needsMarketing) return;
  const issues = [];
  if (!ev.location?.trim() && !ev.locationUrl?.trim())
    issues.push({ path: 'location', message: 'موقع الفعالية مطلوب لإشعار التسويق' });
  if (!ev.organizer?.trim())
    issues.push({ path: 'organizer', message: 'الجهة المنظمة مطلوبة لإشعار التسويق' });
  if (issues.length) throw badRequest('أكمل بيانات الفعالية قبل إشعار قسم التسويق', issues);
}

/**
 * «إرسال إشعار إلى قسم التسويق» [SAL §9]: the managers and members of the department whose code is `marketing`,
 * once per event (conditional claim on `marketingNotifiedAt`). Returns whether anyone was told.
 */
async function noticeMarketing(
  req: AuthedRequest,
  ev: {
    _id: unknown;
    title: string;
    startAt: Date;
    location?: string | null;
    locationUrl?: string | null;
    organizer?: string | null;
  },
): Promise<'sent' | 'already_sent' | 'no_department'> {
  const dept = await Department.findOne({ code: 'marketing', deletedAt: null })
    .select('managerUserId')
    .lean();
  if (!dept) return 'no_department';
  const { User } = await import('../auth/model');
  const [managers, members] = await Promise.all([
    departmentManagerUserIds(String(dept._id)),
    User.find({ departmentId: dept._id, status: 'active', deletedAt: null }).select('_id').lean(),
  ]);
  const to = [
    ...new Set([
      ...managers,
      ...members.map((m) => String(m._id)),
      ...(dept.managerUserId ? [String(dept.managerUserId)] : []),
    ]),
  ].filter((u) => u !== String(req.auth.user._id));
  if (!to.length) return 'no_department';
  const claimed = await CalendarEvent.updateOne(
    { _id: ev._id, marketingNotifiedAt: null },
    { $set: { marketingNotifiedAt: new Date() } },
  );
  if (!claimed.modifiedCount) return 'already_sent';
  const day = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    timeZone: 'Asia/Riyadh',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(ev.startAt);
  await notify({
    userIds: to,
    type: 'sales.marketing_notice',
    bodyAr: `${ev.title} — ${day} — ${ev.location ?? ev.locationUrl ?? ''} — الجهة المنظمة: ${ev.organizer ?? ''} — من ${req.auth.user.displayNameAr}`,
    link: eventLink(ev._id),
  });
  await recordAudit(actorFrom(req), {
    action: 'update',
    resource: 'calendar',
    resourceId: String(ev._id),
    after: { marketingNotified: to.length },
  });
  return 'sent';
}

/**
 * A meeting or visit linked to a customer whose outcome is recorded feeds the customer's communication log through
 * the outbox [SAL §9 «تسجيل نتائج الاجتماع… ربط الاجتماع بملف العميل», §4.1 ثالثاً]; CRM writes the entry.
 */
async function publishOutcome(
  req: AuthedRequest,
  ev: {
    _id: unknown;
    title: string;
    type?: string | null;
    meetingType?: string | null;
    status?: string | null;
    outcome?: string | null;
    nextFollowUpAt?: Date | null;
    link?: { type?: string | null; id?: string | null } | null;
  },
  session: Parameters<Parameters<typeof withTransaction>[0]>[0],
) {
  if (ev.link?.type !== 'customer' || !ev.link.id || !ev.outcome?.trim()) return;
  const digest = createHash('sha256')
    .update(`${ev.outcome}|${ev.nextFollowUpAt?.toISOString() ?? ''}`)
    .digest('hex')
    .slice(0, 16);
  await publish(
    {
      type: 'calendar.meeting.outcome_recorded',
      aggregateType: 'calendar_event',
      aggregateId: String(ev._id),
      idempotencyKey: `calendar.outcome:${String(ev._id)}:${digest}`,
      actorUserId: String(req.auth.user._id),
      payload: {
        eventId: String(ev._id),
        customerId: ev.link.id,
        title: ev.title,
        eventType: ev.type,
        meetingType: ev.meetingType,
        status: ev.status,
        outcome: ev.outcome,
        nextFollowUpAt: ev.nextFollowUpAt?.toISOString() ?? null,
        authorUserId: String(req.auth.user._id),
        authorName: req.auth.user.displayNameAr,
        at: new Date().toISOString(),
      },
    },
    session ?? undefined,
  );
}

/** Events plus read-only items from other modules (tasks due, secondments…) [EP §13.3–13.7]. */
calendarRouter.get(
  '/events',
  requireAuth(),
  authorize('calendar', 'view'),
  validate(listEventsQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const q = req.query as unknown as z.infer<typeof listEventsQuerySchema>;
    const and: Record<string, unknown>[] = [eventReadFilter(req.auth.user, req.authz!)];
    // «التقويم المشترك»: MKT §9's shared events and the events the rules of `calendar.sharedRules` shared (Q23).
    if (q.shared) and.push({ $or: [{ shared: true }, { 'ruleDepartmentIds.0': { $exists: true } }] });
    if (q.userId) and.push({ $or: [{ ownerId: q.userId }, { participantIds: q.userId }] });
    // «القسم» of «التقويم المشترك» [DECISIONS §35 BD-r (b)]: a department of the org structure; an event of that
    // department is one it shares — MKT §9's responsible or participating department, or a department the rules added
    // (the organizer's included). It only narrows what the caller reads. The department calendars («التقويم») keep
    // their own filter: the event's `departmentIds`.
    if (q.shared && q.departmentId) {
      if (!(await Department.exists({ _id: q.departmentId, deletedAt: null })))
        throw badRequest('القسم غير موجود في الهيكل التنظيمي', [
          { path: 'departmentId', message: 'اختر قسمًا من القائمة' },
        ]);
      and.push({ $or: [{ departmentIds: q.departmentId }, { ruleDepartmentIds: q.departmentId }] });
    }
    const filter: Record<string, unknown> = {
      deletedAt: null,
      startAt: { $lt: q.to },
      endAt: { $gte: q.from },
      $and: and,
    };
    if (q.type) filter.type = q.type;
    if (q.departmentId && !q.shared) filter.departmentIds = q.departmentId;
    const rows = await CalendarEvent.find(filter).sort({ startAt: 1 }).lean();
    // Each row is decided on its own: a rule-shared event only while its record's module lets the caller read it.
    const cache = new Map<string, boolean>();
    const events: ((typeof rows)[number] & { viewAs: EventAccess })[] = [];
    for (const e of rows) {
      const access = await eventAccess(req, req.authz!, e, cache);
      if (access) events.push({ ...e, viewAs: access });
    }
    const only = q.include === undefined ? undefined : q.include.split(',').filter(Boolean);
    const extra = q.shared
      ? (await collectSharedSourceItems(req, q.from, q.to)).filter(
          // A module's item is of the departments its module names on it (Operations: itself and the source's).
          (e) => !q.departmentId || (e.departmentIds ?? []).includes(q.departmentId),
        )
      : q.include === 'none' || q.type
        ? []
        : await collectCalendarItems(req, q.from, q.to, only);
    // «خط العنوان» [DECISIONS §40 Q22 (a)]: the organizer's name beside the time, title and type.
    const owners = await ownerNames(events.map((e) => e.ownerId));
    const items = [
      ...events.map((e) => ({
        ...e,
        ownerNameAr: owners.get(String(e.ownerId)),
        source: 'event' as const,
        readOnly: e.viewAs !== 'edit',
      })),
      ...extra.map((e) => ({ ...e, source: 'module' as const })),
    ]
      .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())
      .map((e) => ({ ...e, startHijri: formatHijri(new Date(e.startAt)) }));
    res.json({ items });
  }),
);

/** Shared calendar [MKT §9]: who shares it, the lists of its form and whether the caller is one of them. */
calendarRouter.get(
  '/shared/meta',
  requireAuth(),
  authorize('calendar', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await sharedCalendarMeta(req));
  }),
);

/** What the caller's event form offers [DECISIONS §52 ج]: whether he may hold a «اجتماع للجميع». */
calendarRouter.get(
  '/meta',
  requireAuth(),
  authorize('calendar', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json({ allStaffMeeting: await mayHoldAllStaffMeeting(req) });
  }),
);

/** Colleagues for the participants picker (name search over the employee file). */
calendarRouter.get(
  '/people',
  requireAuth(),
  validate(peopleQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json({ items: await searchPeople((req.query as { q: string }).q, 20) });
  }),
);

calendarRouter.post(
  '/events',
  requireAuth(),
  authorize('calendar', 'create'),
  validate(createEventSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = req.body as z.infer<typeof createEventSchema>;
    // «اجتماع للجميع» [DECISIONS §52 ج]: the role first — before the linked record and the meeting's shape — and no link.
    if (body.allStaffMeeting) {
      await assertMayHoldAllStaffMeeting(req);
      if (body.link) throw ALL_STAFF_NO_LINK();
    }
    let link = body.link;
    if (link) {
      const found = await resolveRecord(link.type, link.id, req); // same 400 when not found or not allowed [EP §13.12]
      if (!found) throw badRequest('السجل المرتبط غير موجود');
      link = { type: link.type, ...found };
    }
    const { participatingDepartmentIds, attachmentIds, departmentMeeting, allStaffMeeting, ...fields } = body;
    const allStaffFields = allStaffMeeting ? allStaffMeetingFields(body) : undefined;
    // Shared calendar [MKT §9]: the server decides the departments; a plain event keeps the E6 rule.
    const sharedFields = body.shared ? await assertSharedEvent(req, { ...body, participatingDepartmentIds }) : undefined;
    // «اجتماع داخلي للقسم» [EP §13; DECISIONS §40 Q22 (b)]: one department, the organizer's own or one in his scope.
    const meetingFields = departmentMeeting ? departmentMeetingFields(req, body) : undefined;
    if (!body.shared) {
      if (body.eventKind || body.responsibleDepartmentId || participatingDepartmentIds.length || body.prepRequirements || body.prepStartAt || body.prepStatus)
        throw badRequest('حقول التجهيز خاصة بمناسبات التقويم المشترك');
      if (!meetingFields && !allStaffFields) assertDepartmentsAllowed(req, body.departmentIds);
    }
    assertMarketingFields(body);
    // «التقويم المشترك» by the linked request [DECISIONS §40 Q23]: MKT §9's own events, a department's internal meeting and
    // a meeting of every employee stay as they are; any other linked event takes the departments of the rules that hold.
    const ruleFields =
      link && !body.shared && !departmentMeeting && !allStaffMeeting
        ? await applySharedRules({
            link,
            needsMarketing: body.needsMarketing,
            organizerDepartmentId: req.auth.user.departmentId,
          })
        : undefined;
    const ev = await withTransaction(async (session) => {
      const [doc] = await CalendarEvent.create(
        [
          {
            ...fields,
            ...(sharedFields ?? {}),
            ...(meetingFields ?? {}),
            ...(allStaffFields ?? {}),
            ...(ruleFields ?? {}),
            attachmentIds,
            link,
            number: await nextNumber('event', session ?? undefined),
            ownerId: req.auth.user._id,
          },
        ],
        { session: session ?? undefined },
      );
      if (attachmentIds.length)
        await claimAttachments(attachmentIds, 'calendar_event', String(doc._id), req.auth.user._id, session ?? undefined);
      return doc;
    });
    await recordAudit(actorFrom(req), {
      action: 'create',
      resource: 'calendar',
      resourceId: String(ev._id),
      after: ev,
    });
    const others = await meetingAudience(ev, String(req.auth.user._id));
    if (others.length)
      await notify({
        userIds: others,
        type: ev.type === 'training' ? 'training.added' : 'meeting.created', // EP §15.4, §15.17
        bodyAr: ev.title,
        link: eventLink(ev._id),
      });
    if (ev.shared) await noticeSharedEvent(req, ev, others);
    const marketingNotice = ev.needsMarketing ? await noticeMarketing(req, ev) : undefined;
    res.status(201).json({ ...ev.toObject(), marketingNotice });
  }),
);

/** Update / reschedule / status [EP §13.11]: a time change without an explicit status marks it rescheduled and tells the participants. */
/** One event by id (go-live review H4): deep links from notifications open it on its own date. */
calendarRouter.get(
  '/events/:id',
  requireAuth(),
  authorize('calendar', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const found = await findEventFor(req, req.authz!, String(req.params.id));
    if (!found) throw notFound();
    const ev = found.ev.toObject();
    // «إمكانية إرفاق المهام المرتبطة بالمناسبة» [MKT §9]: tasks whose source is this event.
    const tasks = await Task.find({ 'source.type': 'calendar_event', 'source.id': String(ev._id), deletedAt: null })
      .select('number title status assigneeId dueAt priority')
      .sort({ dueAt: 1 })
      .lean();
    const owners = await ownerNames([ev.ownerId]);
    res.json({
      ...ev,
      tasks,
      ownerNameAr: owners.get(String(ev.ownerId)),
      source: 'event',
      viewAs: found.access,
      readOnly: found.access !== 'edit',
      startHijri: formatHijri(new Date(ev.startAt)),
    });
  }),
);

calendarRouter.patch(
  '/events/:id',
  requireAuth(),
  authorize('calendar', 'edit'),
  validate(updateEventSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const body = req.body as z.infer<typeof updateEventSchema>;
    const found = await findEventFor(req, req.authz!, String(req.params.id));
    if (!found) throw notFound();
    // A department's members and the departments the rules added read the event; they change nothing on it (Q22, Q23).
    if (found.access !== 'edit')
      throw forbidden(
        found.access === 'department'
          ? 'الاجتماع الداخلي للقسم يعدّله منظّمه؛ يظهر لك للاطلاع'
          : found.access === 'all_staff'
            ? 'الاجتماع لجميع الموظفين يعدّله منظّمه؛ يظهر لك للاطلاع'
            : 'الموعد يظهر لك في التقويم المشترك للاطلاع فقط',
      );
    const ev = found.ev;
    // Go-live review E6: the owner (or a manager whose scope covers the owner's department) edits the event;
    // participants may only set status and outcome (DECISIONS §17).
    const isOwner = String(ev.ownerId) === String(req.auth.user._id);
    // «اجتماع للجميع» [DECISIONS §52 ج]: every change reaches every employee, so its organizer alone changes it — not a
    // named participant (not even its status), not an all-scope user who could not have held it.
    if (ev.allStaffMeeting && !isOwner)
      throw forbidden('الاجتماع لجميع الموظفين يعدّله منظّمه وحده، ومنه الحالة والإلغاء');
    const managerOverOwner =
      req.authz!.scope === 'all' ||
      (req.authz!.scope === 'department' && (await ownerInDepartments(ev.ownerId, req.authz!.departmentIds)));
    const {
      participatingDepartmentIds,
      attachmentIds: newAttachmentIds,
      link: newLink,
      visitType,
      ...patchFields
    } = body;
    const prepKeys = Object.keys(body).filter((k) => (PREP_KEYS as readonly string[]).includes(k));
    const sharedOnly = ['eventKind', 'responsibleDepartmentId', 'participatingDepartmentIds', ...PREP_KEYS];
    if (!ev.shared && Object.keys(body).some((k) => sharedOnly.includes(k)))
      throw badRequest('حقول التجهيز خاصة بمناسبات التقويم المشترك');
    // «حالة التجهيز» and its fields belong to the responsible department [MKT §9; DECISIONS §25 Q14].
    if (prepKeys.length && req.authz!.scope !== 'all') {
      const mine = req.auth.user.departmentId ? String(req.auth.user.departmentId) : '';
      if (!ev.responsibleDepartmentId || String(ev.responsibleDepartmentId) !== mine)
        throw forbidden('تحديث التجهيز من صلاحية القسم المسؤول عن المناسبة');
    }
    // A shared event is seen by every member of its departments, so "participants may set the status" does not
    // extend to them: its status is changed by its organizer, a manager of the responsible department or an
    // all-scope user [MKT §9; DECISIONS §25 Q14].
    if (ev.shared && body.status !== undefined && body.status !== ev.status && !isOwner && req.authz!.scope !== 'all') {
      const managesResponsible =
        req.authz!.scope === 'department' &&
        !!ev.responsibleDepartmentId &&
        req.authz!.departmentIds.includes(String(ev.responsibleDepartmentId));
      if (!managesResponsible) throw forbidden('حالة المناسبة المشتركة يغيّرها منظّمها أو مدير القسم المسؤول');
    }
    const contentKeys = Object.keys(body).filter(
      (k) => !['status', 'outcome', 'nextFollowUpAt', ...PREP_KEYS].includes(k),
    );
    if (body.needsMarketing === false && ev.marketingNotifiedAt)
      throw badRequest('أُرسل إشعار التسويق لهذه الفعالية؛ لا يمكن سحبه');
    if (contentKeys.length && !isOwner && !managerOverOwner)
      throw forbidden('تعديل الموعد من صلاحية منظّمه؛ يمكنك تحديث الحالة والنتيجة فقط');
    if (ev.departmentMeeting && body.departmentIds)
      throw badRequest('قسم الاجتماع الداخلي يُحدَّد عند إنشائه');
    // «اجتماع للجميع» [DECISIONS §52 ج]: of no department, and a meeting while it is one.
    if (ev.allStaffMeeting && body.departmentIds)
      throw badRequest('الاجتماع لجميع الموظفين لا يُحدَّد له قسم');
    if (ev.allStaffMeeting && body.type && body.type !== 'meeting')
      throw badRequest('الاجتماع لجميع الموظفين يكون من نوع اجتماع', [{ path: 'type', message: 'اختر «اجتماع»' }]);
    if (ev.allStaffMeeting && newLink) throw ALL_STAFF_NO_LINK();
    // «نوع الزيارة» [DECISIONS §52 هـ]: only on an event that is a «زيارة» once the change applies.
    if (visitType && (body.type ?? ev.type) !== 'visit')
      throw badRequest('نوع الزيارة لحدث من نوع «زيارة» فقط', [
        { path: 'visitType', message: 'اختر النوع «زيارة» أولًا' },
      ]);
    if (body.departmentIds && !ev.shared) assertDepartmentsAllowed(req, body.departmentIds);
    if (ev.shared && body.departmentIds) throw badRequest('أقسام المناسبة المشتركة تُحدَّد من القسم المسؤول والأقسام المشاركة');
    // A new link is resolved for the caller like a new event's (same 400 when missing or not allowed) [EP §13.12].
    let linkPatch: { type: string; id: string; label: string } | null | undefined;
    if (newLink === null) linkPatch = null;
    else if (newLink) {
      const resolved = await resolveRecord(newLink.type, newLink.id, req);
      if (!resolved) throw badRequest('السجل المرتبط غير موجود');
      linkPatch = { type: newLink.type, ...resolved };
    }
    const before = ev.toObject();
    const sharedPatch =
      ev.shared && (body.eventKind !== undefined || body.responsibleDepartmentId || participatingDepartmentIds || body.prepStatus !== undefined)
        ? await assertSharedEvent(
            req,
            {
              eventKind: body.eventKind ?? ev.eventKind ?? undefined,
              responsibleDepartmentId: body.responsibleDepartmentId ?? (ev.responsibleDepartmentId ? String(ev.responsibleDepartmentId) : undefined),
              participatingDepartmentIds:
                participatingDepartmentIds ??
                ev.departmentIds.map(String).filter((d) => d !== String(ev.responsibleDepartmentId ?? '')),
              prepStatus: body.prepStatus ?? ev.prepStatus ?? undefined,
            },
            { existing: true },
          )
        : undefined;
    const timeChanged =
      (body.startAt && body.startAt.getTime() !== ev.startAt.getTime()) ||
      (body.endAt && body.endAt.getTime() !== ev.endAt.getTime());
    const outcomeChanged =
      (body.outcome !== undefined && (body.outcome ?? '') !== (ev.outcome ?? '')) ||
      (body.nextFollowUpAt !== undefined &&
        (body.nextFollowUpAt?.getTime() ?? null) !== (ev.nextFollowUpAt?.getTime() ?? null));
    Object.assign(ev, patchFields, sharedPatch ?? {});
    // A visit keeps its «نوع الزيارة» until it is changed or removed; an event that is no longer a visit carries none.
    if (visitType) ev.set('visitType', visitType);
    else if ((visitType === null || ev.type !== 'visit') && ev.visitType) ev.set('visitType', undefined);
    // «التقويم المشترك» [DECISIONS §40 Q23]: the rules apply again when the link changes, or the event's own «يحتاج
    // مشاركة قسم التسويق» that a rule reads; MKT §9's events, a department's internal meeting and a meeting of every
    // employee (§52 ج) stay as they are.
    if (linkPatch !== undefined) ev.set('link', linkPatch ?? undefined);
    if (
      (linkPatch !== undefined || body.needsMarketing !== undefined) &&
      !ev.shared &&
      !ev.departmentMeeting &&
      !ev.allStaffMeeting
    ) {
      const owner = await ownerDepartment(ev.ownerId);
      const applied = await applySharedRules({
        link: ev.link?.type && ev.link.id ? { type: ev.link.type, id: ev.link.id } : null,
        needsMarketing: ev.needsMarketing,
        organizerDepartmentId: owner,
      });
      ev.set('ruleDepartmentIds', applied.ruleDepartmentIds);
      ev.set('sharedRuleKeys', applied.sharedRuleKeys);
    }
    if (body.prepStartAt !== undefined) ev.prepNotifiedAt = null; // a new preparation date is announced again
    if (ev.endAt < ev.startAt) ev.endAt = ev.startAt;
    if (timeChanged) {
      if (!body.status) ev.status = 'rescheduled';
      ev.remindersSent = []; // reminders fire again for the new time
    }
    assertMarketingFields(ev);
    await withTransaction(async (session) => {
      if (newAttachmentIds) {
        await claimAttachments(newAttachmentIds, 'calendar_event', String(ev._id), req.auth.user._id, session ?? undefined);
        ev.attachmentIds = newAttachmentIds as never;
      }
      await ev.save({ session });
      if (outcomeChanged) await publishOutcome(req, ev, session);
    });
    await recordAudit(actorFrom(req), {
      action: 'update',
      resource: 'calendar',
      resourceId: String(ev._id),
      before,
      after: ev,
    });
    // Told once per change: a new time, or a cancellation of an event that was not cancelled already. The audience (every
    // active employee for a «اجتماع للجميع») is read only when someone is told.
    const newlyCancelled = body.status === 'cancelled' && before.status !== 'cancelled';
    if (timeChanged || newlyCancelled) {
      const others = await meetingAudience(ev, String(req.auth.user._id));
      if (others.length)
        await notify({
          userIds: others,
          type: 'meeting.created',
          titleAr: newlyCancelled ? 'أُلغي موعد' : 'أُعيدت جدولة موعد',
          bodyAr: ev.title,
          link: eventLink(ev._id),
        });
    }
    const marketingNotice =
      ev.needsMarketing && !before.marketingNotifiedAt ? await noticeMarketing(req, ev) : undefined;
    res.json({ ...ev.toObject(), marketingNotice });
  }),
);
