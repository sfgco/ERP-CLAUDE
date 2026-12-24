import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OPS_VISIT_TYPES, OPS_VISIT_TYPE_AR } from '@eayni/shared';
import {
  SHARED_EVENT_TYPES,
  VISIT_TYPE_OPTIONS,
  audienceBody,
  audienceOptions,
  linkAllowed,
  mayActOnEvent,
  visitTypeBody,
  visitTypeLabel,
} from '@/pages/calendar/eventForm';

/**
 * The owner's notes on the calendar [EP §13; MKT §9; OPS §2.4; DECISIONS §52 ج, هـ]: the event form offers «جميع
 * الموظفين» only to whom the server allows, sends the audience of a meeting only, and «نوع الزيارة» from Operations' own
 * list and labels on a «زيارة» only. The server checks every one of them again.
 */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const locale = JSON.parse(read('../locales/ar/common.json')) as {
  calendar: Record<string, unknown> & { audiences: Record<string, string>; types: Record<string, string> };
  mkt: { shared: Record<string, string> };
};

describe('§52 ج — «المدعوون» of a new meeting', () => {
  it('«جميع الموظفين» is offered only when the server allows it; «جميع موظفي القسم» only with a department', () => {
    expect(audienceOptions({ hasDepartment: true, mayAllStaff: true })).toEqual([
      'invited',
      'department',
      'all_staff',
    ]);
    expect(audienceOptions({ hasDepartment: true, mayAllStaff: false })).toEqual(['invited', 'department']);
    expect(audienceOptions({ hasDepartment: false, mayAllStaff: true })).toEqual(['invited', 'all_staff']);
    expect(audienceOptions({ hasDepartment: false, mayAllStaff: false })).toEqual(['invited']);
  });

  it('the audience is sent for a meeting only; another type is for its participants', () => {
    expect(audienceBody('meeting', 'all_staff')).toEqual({ departmentMeeting: false, allStaffMeeting: true });
    expect(audienceBody('meeting', 'department')).toEqual({
      departmentMeeting: true,
      allStaffMeeting: false,
    });
    expect(audienceBody('meeting', 'invited')).toEqual({ departmentMeeting: false, allStaffMeeting: false });
    expect(audienceBody('meeting', undefined)).toEqual({ departmentMeeting: false, allStaffMeeting: false });
    for (const type of ['visit', 'training', 'event'])
      expect(audienceBody(type, 'all_staff')).toEqual({ departmentMeeting: false, allStaffMeeting: false });
  });

  it('every audience, its hints and the read-only note have their Arabic text', () => {
    expect(locale.calendar.audiences).toEqual({
      invited: 'المشاركون المحددون',
      department: 'جميع موظفي القسم',
      all_staff: 'جميع الموظفين',
    });
    for (const key of [
      'audience',
      'audienceInvitedHint',
      'audienceAllStaffHint',
      'participantsAllStaffHint',
      'readOnlyAllStaff',
      'allStaffBadge',
    ])
      expect(typeof locale.calendar[key], key).toBe('string');
    expect(locale.calendar).not.toHaveProperty('allStaffMeeting'); // the dialog says it through «المدعوون»
    const page = read('../pages/calendar/CalendarPage.tsx');
    expect(page).toContain("get<{ allStaffMeeting: boolean }>('/calendar/meta')");
    expect(page).toContain('...audienceBody(');
  });
});

describe('§52 ج — a meeting of every employee is its organizer’s alone, and links to no record', () => {
  const ev = (extra: Record<string, unknown> = {}) => ({
    readOnly: false,
    status: 'scheduled',
    ownerId: 'owner',
    participantIds: ['guest'],
    ...extra,
  });

  it('«تحديث الحالة» and the organizer’s buttons: a meeting of every employee offers them to its organizer only', () => {
    expect(mayActOnEvent(ev(), 'owner')).toBe(true);
    expect(mayActOnEvent(ev(), 'guest')).toBe(true);
    expect(mayActOnEvent(ev(), 'someone')).toBe(false);
    expect(mayActOnEvent(ev({ allStaffMeeting: true }), 'owner')).toBe(true);
    expect(mayActOnEvent(ev({ allStaffMeeting: true }), 'guest')).toBe(false);
    expect(mayActOnEvent(ev({ readOnly: true }), 'owner')).toBe(false);
    expect(mayActOnEvent(ev({ status: 'cancelled' }), 'owner')).toBe(false);
    expect(mayActOnEvent(ev(), undefined)).toBe(false);
    expect(read('../pages/calendar/EventDialog.tsx')).toContain('{mayAct && (');
  });

  it('the linked record is offered and sent for every event but a meeting of every employee', () => {
    expect(linkAllowed('meeting', 'all_staff')).toBe(false);
    expect(linkAllowed('meeting', 'department')).toBe(true);
    expect(linkAllowed('meeting', 'invited')).toBe(true);
    expect(linkAllowed('visit', 'all_staff')).toBe(true);
    const page = read('../pages/calendar/CalendarPage.tsx');
    expect(page).toContain('linkAllowed(type, audience) && (');
    expect(page).toContain('linkAllowed(v.type, chosenAudience(v))');
  });
});

describe('§52 هـ — «نوع الزيارة» and Operations on «التقويم المشترك»', () => {
  it('the list is Operations’ own, with its own Arabic labels — never a copy in the locale', () => {
    expect(VISIT_TYPE_OPTIONS.map((o) => o.code)).toEqual([...OPS_VISIT_TYPES]);
    expect(VISIT_TYPE_OPTIONS.map((o) => o.labelAr)).toEqual(
      OPS_VISIT_TYPES.map((c) => OPS_VISIT_TYPE_AR[c]),
    );
    expect(locale.calendar).not.toHaveProperty('visitTypes');
    expect(visitTypeLabel('inspect')).toBe(OPS_VISIT_TYPE_AR.inspect);
    expect(visitTypeLabel('tour')).toBeUndefined();
    expect(visitTypeLabel(undefined)).toBeUndefined();
    expect(locale.calendar.visitType).toBe('نوع الزيارة');
  });

  it('it is sent for a «زيارة» only, and only a code of the list', () => {
    expect(visitTypeBody('visit', 'collect')).toEqual({ visitType: 'collect' });
    expect(visitTypeBody('visit', '')).toEqual({});
    expect(visitTypeBody('visit', 'tour')).toEqual({});
    expect(visitTypeBody('meeting', 'collect')).toEqual({});
    expect(visitTypeBody('event', 'deliver')).toEqual({});
  });

  it('the shared calendar adds an occasion or a «زيارة», and names its departments from the server instead of a fixed three', () => {
    expect([...SHARED_EVENT_TYPES]).toEqual(['event', 'visit']);
    for (const x of SHARED_EVENT_TYPES) expect(typeof locale.calendar.types[x]).toBe('string');
    expect(locale.mkt.shared.notMember).toContain('{{names}}');
    // No sharing department at all: its own sentence, never «لأقسام» with nothing after it.
    expect(locale.mkt.shared.notMemberNone).toBe(
      'لا توجد أقسام معرّفة للتقويم المشترك بعد؛ تظهر لك المناسبات للاطلاع.',
    );
    expect(read('../pages/marketing/SharedCalendarPage.tsx')).toContain("t('mkt.shared.notMemberNone')");
    expect(locale.mkt.shared.notMember).not.toContain('التسويق والمبيعات والتنمية');
    const page = read('../pages/marketing/SharedCalendarPage.tsx');
    expect(page).toContain('...visitTypeBody(f.type, f.visitType)');
    expect(page).toContain('names: m.departments.map((d) => d.nameAr)');
  });
});
