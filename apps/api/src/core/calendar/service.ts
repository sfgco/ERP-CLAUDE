import type { RoleAssignment } from '@eayni/shared';
import type { Authz, AuthedRequest } from '../http/context';
import { badRequest, forbidden } from '../http/errors';
import { getSetting } from '../settings/service';
import { notify } from '../notifications/service';
import { effectivePermission } from '../rbac/service';
import { departmentManagerUserIds } from '../tasks/jobs';
import { Department } from '../org/model';
import { CalendarEvent } from './model';

/**
 * Shared calendar of Marketing, Sales and «التنمية» [MKT §9; DECISIONS §25 Q14]. It lives in the one events store: a
 * shared event carries `shared: true`, its responsible department and the participating departments in
 * `departmentIds`, and is visible to every member of those departments. Which departments share the calendar is the
 * setting `marketing.sharedCalendarDepartments`.
 */

/** «متطلبات التجهيز», «تاريخ بدء التجهيز», «حالة التجهيز»: edited by the responsible department only. */
export const PREP_KEYS = ['prepRequirements', 'prepStartAt', 'prepStatus'] as const;

type UserLike = { _id: unknown; departmentId?: unknown };

/** Events the caller may see: own, invited, the department calendars in scope, and shared events of the caller's department. */
export function eventVisibilityFilter(user: UserLike, authz: Pick<Authz, 'scope' | 'departmentIds'>) {
  if (authz.scope === 'all') return {};
  const or: Record<string, unknown>[] = [{ ownerId: user._id }, { participantIds: user._id }];
  if (authz.scope === 'department') or.push({ departmentIds: { $in: authz.departmentIds } });
  if (user.departmentId) or.push({ shared: true, departmentIds: user.departmentId });
  return { $or: or };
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
  return !!(await CalendarEvent.exists({ _id: id, deletedAt: null, ...eventVisibilityFilter(req.auth.user, eff) }));
}

export async function sharingDepartments(): Promise<{ _id: string; code: string; nameAr: string }[]> {
  const codes = await getSetting('marketing.sharedCalendarDepartments');
  const rows = await Department.find({ code: { $in: codes }, deletedAt: null }).select('code nameAr').lean();
  return rows.map((d) => ({ _id: String(d._id), code: d.code, nameAr: d.nameAr }));
}

export async function sharedCalendarMeta(req: AuthedRequest) {
  const departments = await sharingDepartments();
  const mine = req.auth.user.departmentId ? String(req.auth.user.departmentId) : '';
  return {
    departments,
    member: departments.some((d) => d._id === mine),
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
    throw forbidden('التقويم المشترك لأقسام التسويق والمبيعات والتنمية');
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
