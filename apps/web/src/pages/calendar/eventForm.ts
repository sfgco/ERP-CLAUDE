import { OPS_VISIT_TYPES, OPS_VISIT_TYPE_AR, type OpsVisitType } from '@eayni/shared';

/**
 * Who a new meeting is for [EP §13; DECISIONS §40 Q22 (b), §52 ج]: the named participants only, every member of the
 * organizer's department («اجتماع داخلي للقسم»), or every employee («اجتماع للجميع»). The server decides who may hold
 * which (`GET /calendar/meta` says whether the caller may hold the last); the form only offers what it allows.
 */
export type MeetingAudience = 'invited' | 'department' | 'all_staff';

export function audienceOptions(opts: { hasDepartment: boolean; mayAllStaff: boolean }): MeetingAudience[] {
  return [
    'invited',
    ...(opts.hasDepartment ? (['department'] as const) : []),
    ...(opts.mayAllStaff ? (['all_staff'] as const) : []),
  ];
}

/** The audience as the API reads it: only a meeting has one; any other type is for its participants. */
export function audienceBody(
  type: string,
  audience: MeetingAudience | undefined,
): { departmentMeeting: boolean; allStaffMeeting: boolean } {
  const meeting = type === 'meeting';
  return {
    departmentMeeting: meeting && audience === 'department',
    allStaffMeeting: meeting && audience === 'all_staff',
  };
}

/**
 * Who acts on an event in its dialog [EP §13.11; DECISIONS §17, §52 ج]: the organizer and the named participants, as
 * before — but a meeting of every employee is changed by its organizer alone (status and cancellation included), as
 * the server enforces.
 */
export function mayActOnEvent(
  ev: {
    readOnly: boolean;
    status: string;
    ownerId?: string;
    participantIds?: string[];
    allStaffMeeting?: boolean;
  },
  meId: string | undefined,
): boolean {
  if (ev.readOnly || ev.status === 'cancelled' || !meId) return false;
  if (ev.ownerId === meId) return true;
  return !ev.allStaffMeeting && !!ev.participantIds?.includes(meId);
}

/** A meeting of every employee links to no record (DECISIONS §52 ج): its label would reach every employee. */
export const linkAllowed = (type: string, audience: MeetingAudience | undefined): boolean =>
  !audienceBody(type, audience).allStaffMeeting;

/**
 * «نوع الزيارة» [OPS §2.4; DECISIONS §52 هـ]: Operations' list with its own Arabic labels (never copied). Optional; sent
 * only for an event of type «زيارة».
 */
export const VISIT_TYPE_OPTIONS = OPS_VISIT_TYPES.map((code) => ({ code, labelAr: OPS_VISIT_TYPE_AR[code] }));

export function visitTypeBody(type: string, visitType: string | undefined): { visitType?: OpsVisitType } {
  if (type !== 'visit' || !visitType) return {};
  return (OPS_VISIT_TYPES as readonly string[]).includes(visitType)
    ? { visitType: visitType as OpsVisitType }
    : {};
}

/**
 * What «التقويم المشترك» adds [MKT §9; DECISIONS §52 هـ]: an occasion («فعالية»), or a «زيارة» with its type now that
 * Operations shares the calendar.
 */
export const SHARED_EVENT_TYPES = ['event', 'visit'] as const;
export type SharedEventType = (typeof SHARED_EVENT_TYPES)[number];

/** The label of a stored «نوع الزيارة», or nothing. */
export const visitTypeLabel = (code?: string | null): string | undefined =>
  code && code in OPS_VISIT_TYPE_AR ? OPS_VISIT_TYPE_AR[code as OpsVisitType] : undefined;
