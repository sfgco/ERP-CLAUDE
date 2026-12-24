import type { RoleAssignment } from '@eayni/shared';
import type { Authz, AuthedRequest } from '../http/context';
import { badRequest, forbidden } from '../http/errors';
import { getSetting } from '../settings/service';
import { notify } from '../notifications/service';
import { effectivePermission } from '../rbac/service';
import { departmentManagerUserIds } from '../tasks/jobs';
import { Department } from '../org/model';
import { CalendarEvent } from './model';
import { mayReadSharedLink, sharedRuleDepartmentCodes } from './sharedRules';

/**
 * Shared calendar of Marketing, Sales, «التنمية» and Operations [MKT §9; DECISIONS §25 Q14, §52 هـ]. It lives in the one
 * events store: a shared event carries `shared: true`, its responsible department and the participating departments in
 * `departmentIds`, and is visible to every member of those departments. Which departments share the calendar is the
 * setting `marketing.sharedCalendarDepartments`.
 */

/** «متطلبات التجهيز», «تاريخ بدء التجهيز», «حالة التجهيز»: edited by the responsible department only. */
export const PREP_KEYS = ['prepRequirements', 'prepStartAt', 'prepStatus'] as const;

type UserLike = { _id: unknown; departmentId?: unknown };

/**
 * Events the caller acts on as before EP7: own, invited, the department calendars in scope, and shared events of the
 * caller's department. Department meetings and rule-shared events add readers on top of this (below).
 */
export function eventVisibilityFilter(user: UserLike, authz: Pick<Authz, 'scope' | 'departmentIds'>) {
  if (authz.scope === 'all') return {};
  const or: Record<string, unknown>[] = [{ ownerId: user._id }, { participantIds: user._id }];
  if (authz.scope === 'department') or.push({ departmentIds: { $in: authz.departmentIds } });
  if (user.departmentId) or.push({ shared: true, departmentIds: user.departmentId });
  return { $or: or };
}

/** The same rule as `eventVisibilityFilter`, on an event in hand. */
function actsOn(
  ev: { ownerId: unknown; participantIds?: unknown[]; departmentIds?: unknown[]; shared?: boolean | null },
  user: UserLike,
  authz: Pick<Authz, 'scope' | 'departmentIds'>,
): boolean {
  if (authz.scope === 'all') return true;
  const me = String(user._id);
  if (String(ev.ownerId) === me || (ev.participantIds ?? []).some((p) => String(p) === me)) return true;
  const depts = (ev.departmentIds ?? []).map(String);
  if (authz.scope === 'department' && depts.some((d) => authz.departmentIds.includes(d))) return true;
  return !!user.departmentId && !!ev.shared && depts.includes(String(user.departmentId));
}

/**
 * How the caller sees an event [EP §13; DECISIONS §40 Q22 (b), Q23; §52 ج]: `edit` — as before EP7 (the organizer, the
 * participants, the department calendars in scope, MKT §9's shared events); `all_staff` — any employee, who reads a
 * «اجتماع للجميع»; `department` — a member of the department of a «اجتماع داخلي للقسم», who reads it; `rule` — a member
 * of a department the shared-calendar rules added, who reads it while the linked record's module says he may read that
 * record. `null` — he does not see it.
 */
export type EventAccess = 'edit' | 'all_staff' | 'department' | 'rule';
export async function eventAccess(
  req: AuthedRequest,
  authz: Pick<Authz, 'scope' | 'departmentIds'>,
  ev: {
    ownerId: unknown;
    participantIds?: unknown[];
    departmentIds?: unknown[];
    shared?: boolean | null;
    departmentMeeting?: boolean | null;
    allStaffMeeting?: boolean | null;
    ruleDepartmentIds?: unknown[];
    link?: { type?: string | null; id?: string | null } | null;
  },
  linkCache?: Map<string, boolean>,
): Promise<EventAccess | null> {
  const user = req.auth.user as UserLike;
  if (actsOn(ev, user, authz)) return 'edit';
  if (ev.allStaffMeeting) return 'all_staff';
  const mine = user.departmentId ? String(user.departmentId) : '';
  if (!mine) return null;
  if (ev.departmentMeeting && (ev.departmentIds ?? []).some((d) => String(d) === mine)) return 'department';
  if (!(ev.ruleDepartmentIds ?? []).some((d) => String(d) === mine) || !ev.link?.type || !ev.link.id) return null;
  const key = `${ev.link.type}:${ev.link.id}`;
  let ok = linkCache?.get(key);
  if (ok === undefined) {
    ok = await mayReadSharedLink(req, ev.link);
    linkCache?.set(key, ok);
  }
  return ok ? 'rule' : null;
}

/** The read filter of the events store: what `eventAccess` may let through (it decides each row). */
export function eventReadFilter(user: UserLike, authz: Pick<Authz, 'scope' | 'departmentIds'>) {
  if (authz.scope === 'all') return {};
  const base = eventVisibilityFilter(user, authz) as { $or: Record<string, unknown>[] };
  // «اجتماع للجميع» [DECISIONS §52 ج]: every employee reads it, with a department or without one.
  const everyone = { allStaffMeeting: true };
  if (!user.departmentId) return { $or: [...base.$or, everyone] };
  return {
    $or: [
      ...base.$or,
      everyone,
      { departmentMeeting: true, departmentIds: user.departmentId },
      { ruleDepartmentIds: user.departmentId },
    ],
  };
}

/** One event for the caller, with how he sees it; null when he does not see it (the caller answers 404). */
export async function findEventFor(
  req: AuthedRequest,
  authz: Pick<Authz, 'scope' | 'departmentIds'>,
  id: string,
) {
  if (!/^[0-9a-f]{24}$/i.test(id)) return null;
  const ev = await CalendarEvent.findOne({ _id: id, deletedAt: null, ...eventReadFilter(req.auth.user, authz) });
  if (!ev) return null;
  const access = await eventAccess(req, authz, ev);
  return access ? { ev, access } : null;
}

/** Record access for files and task links that hang on an event (`calendar_event`). */
export async function canAccessEvent(req: AuthedRequest, id: string): Promise<boolean> {
  if (!/^[0-9a-f]{24}$/i.test(id)) return false;
  const eff = await effectivePermission(
    req.auth.user.roles as RoleAssignment[],
    req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined,
    'calendar',
    'view',
    String(req.auth.user._id),
  );
  if (!eff) return false;
  return !!(await findEventFor(req, eff, id));
}

/** The active members of a department: the audience of its «اجتماع داخلي للقسم» [DECISIONS §40 Q22 (b)]. */
export async function departmentMemberIds(departmentId: unknown): Promise<string[]> {
  if (!departmentId) return [];
  const { User } = await import('../auth/model');
  const rows = await User.find({ departmentId, status: 'active', deletedAt: null }).select('_id').lean();
  return rows.map((u) => String(u._id));
}

/**
 * The audience of a «اجتماع للجميع» [DECISIONS §52 ج]: every active staff account, read in one query (the notices are
 * then written in one insert by the notification service).
 */
export async function activeStaffUserIds(): Promise<string[]> {
  const { User } = await import('../auth/model');
  const rows = await User.find({ status: 'active', deletedAt: null }).select('_id').lean();
  return rows.map((u) => String(u._id));
}

/**
 * Whether the caller may hold a «اجتماع للجميع» [DECISIONS §52 ج; «مؤقت حتى اعتماد المالك»]: one of his roles —
 * implied ones included, so the manager of «الحوكمة والرقابة» is `gov_manager` — is in `calendar.allStaffMeetingRoles`.
 */
export async function mayHoldAllStaffMeeting(req: AuthedRequest): Promise<boolean> {
  const roles = await getSetting('calendar.allStaffMeetingRoles');
  return (req.auth.roleCodes ?? []).some((r) => roles.includes(r));
}

export async function sharingDepartments(): Promise<{ _id: string; code: string; nameAr: string }[]> {
  const codes = await getSetting('marketing.sharedCalendarDepartments');
  const rows = await Department.find({ code: { $in: codes }, deletedAt: null }).select('code nameAr').lean();
  return rows.map((d) => ({ _id: String(d._id), code: d.code, nameAr: d.nameAr }));
}

/**
 * «التقويم المشترك» [MKT §9; DECISIONS §40 Q24]: `member` — the caller's department shares MKT §9's calendar (he adds
 * occasions); `reader` — the menu entry: a member, a member of a department a rule of `calendar.sharedRules` names, or
 * the organizer or a participant of a shared event.
 */
export async function sharedCalendarMeta(req: AuthedRequest) {
  const departments = await sharingDepartments();
  const mine = req.auth.user.departmentId ? String(req.auth.user.departmentId) : '';
  const member = departments.some((d) => d._id === mine);
  const ruleCodes = await sharedRuleDepartmentCodes();
  const ruleDepartments = (await Department.find({ code: { $in: ruleCodes }, deletedAt: null }).select('code nameAr').lean()).map(
    (d) => ({ _id: String(d._id), code: d.code, nameAr: d.nameAr }),
  );
  const me = req.auth.user._id;
  const reader =
    member ||
    ruleDepartments.some((d) => d._id === mine) ||
    !!(await CalendarEvent.exists({
      deletedAt: null,
      $and: [
        { $or: [{ ownerId: me }, { participantIds: me }] },
        { $or: [{ shared: true }, { 'ruleDepartmentIds.0': { $exists: true } }] },
      ],
    }));
  // «القسم» [DECISIONS §35 BD-r (b)]: every department of the org structure, by its Arabic name, for every reader.
  const filterDepartments = (
    await Department.find({ deletedAt: null, active: { $ne: false } })
      .select('code nameAr')
      .lean()
  )
    .map((d) => ({ _id: String(d._id), code: d.code ?? '', nameAr: d.nameAr }))
    .sort((a, b) => a.nameAr.localeCompare(b.nameAr, 'ar'));
  return {
    departments,
    member,
    reader,
    ruleDepartments,
    filterDepartments,
    myDepartmentId: mine || null,
    eventKinds: await getSetting('marketing.eventKinds'),
    prepStatuses: await getSetting('marketing.prepStatuses'),
  };
}

/**
 * Validate the shared-calendar fields and return what the server stores. On creation the caller must belong to one of
 * the sharing departments («إمكانية إضافة مناسبة أو تذكير» for the three departments); the responsible department
 * defaults to the caller's; with no participating department named, every sharing department takes part.
 */
export async function assertSharedEvent(
  req: AuthedRequest,
  input: {
    eventKind?: string;
    responsibleDepartmentId?: string;
    participatingDepartmentIds?: string[];
    prepStatus?: string;
  },
  opts: { existing?: boolean } = {},
) {
  const departments = await sharingDepartments();
  const ids = new Set(departments.map((d) => d._id));
  const mine = req.auth.user.departmentId ? String(req.auth.user.departmentId) : '';
  if (!opts.existing && req.authz?.scope !== 'all' && !ids.has(mine))
    throw forbidden(
      departments.length
        ? `التقويم المشترك لأقسام ${departments.map((d) => d.nameAr).join('، ')}`
        : 'لا توجد أقسام معرّفة للتقويم المشترك بعد',
    );
  const responsible = input.responsibleDepartmentId ?? (ids.has(mine) ? mine : undefined);
  if (!responsible || !ids.has(responsible))
    throw badRequest('حدّد القسم المسؤول من أقسام التقويم المشترك', [
      { path: 'responsibleDepartmentId', message: 'القسم المسؤول مطلوب' },
    ]);
  const participating = input.participatingDepartmentIds?.length ? input.participatingDepartmentIds : [...ids];
  if (participating.some((d) => !ids.has(d)))
    throw badRequest('الأقسام المشاركة تُختار من أقسام التقويم المشترك', [
      { path: 'participatingDepartmentIds', message: 'قسم خارج التقويم المشترك' },
    ]);
  if (input.eventKind && !(await getSetting('marketing.eventKinds')).includes(input.eventKind))
    throw badRequest('نوع المناسبة غير معروف', [{ path: 'eventKind', message: 'اختر من القائمة' }]);
  const prepStatuses = await getSetting('marketing.prepStatuses');
  if (input.prepStatus && !prepStatuses.includes(input.prepStatus))
    throw badRequest('حالة التجهيز غير معروفة', [{ path: 'prepStatus', message: 'اختر من القائمة' }]);
  return {
    shared: true,
    eventKind: input.eventKind,
    responsibleDepartmentId: responsible,
    departmentIds: [...new Set([responsible, ...participating])],
    prepStatus: input.prepStatus ?? prepStatuses[0],
  };
}

/** Who is told about a shared event: its organizer, the responsible employees and the managers of its departments. */
export async function sharedEventAudience(
  ev: { ownerId: unknown; participantIds: unknown[]; departmentIds: unknown[]; responsibleDepartmentId?: unknown },
  opts: { responsibleOnly?: boolean } = {},
): Promise<string[]> {
  const depts = opts.responsibleOnly && ev.responsibleDepartmentId ? [ev.responsibleDepartmentId] : ev.departmentIds;
  const managers = (await Promise.all(depts.map((d) => departmentManagerUserIds(String(d))))).flat();
  const heads = await Department.find({ _id: { $in: depts }, deletedAt: null }).select('managerUserId').lean();
  return [
    ...new Set([
      String(ev.ownerId),
      ...ev.participantIds.map(String),
      ...managers,
      ...heads.filter((h) => h.managerUserId).map((h) => String(h.managerUserId)),
    ]),
  ];
}

/** «ظهور المناسبة للأقسام المشاركة» [MKT §9]: the managers of the participating departments are told once, at creation. */
export async function noticeSharedEvent(
  req: AuthedRequest,
  ev: {
    _id: unknown;
    title: string;
    startAt: Date;
    ownerId: unknown;
    participantIds: unknown[];
    departmentIds: unknown[];
    location?: string | null;
  },
  alreadyTold: string[] = [],
): Promise<void> {
  const skip = new Set([String(req.auth.user._id), ...alreadyTold]);
  const to = (await sharedEventAudience(ev)).filter((u) => !skip.has(u));
  if (!to.length) return;
  const day = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    timeZone: 'Asia/Riyadh',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(ev.startAt);
  await notify({
    userIds: to,
    type: 'calendar.shared_event.created',
    bodyAr: `${ev.title} — ${day}${ev.location ? ` — ${ev.location}` : ''} — من ${req.auth.user.displayNameAr}`,
    link: `/calendar?event=${ev._id}`,
  });
}
