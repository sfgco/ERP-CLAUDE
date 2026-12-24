import { describe, expect, it } from 'vitest';
import { DEFAULT_MKT_SHARED_CALENDAR_DEPARTMENTS, SETTING_DEFINITIONS } from '@eayni/shared';
import { loginAs, makeDepartment, makeUser } from '../../test/helpers';
import { prcApi as api, prcSetup } from '../../test/prcFixtures';
import { applyBaseline } from '../../bootstrap';
import { getSetting, setSetting } from '../settings/service';
import { Setting } from '../settings/model';
import { SYSTEM_ACTOR } from '../http/context';
import { Notification } from '../notifications/model';
import { AuditLog } from '../audit/model';
import { User } from '../auth/model';
import { runEventReminders } from './jobs';
import { CalendarEvent } from './model';
import { OPS_SHARED_CALENDAR_REPAIR, addOperationsToSharedCalendar } from './repairs';

/**
 * The owner's handwritten notes of 2026-12-24 on the calendar [EP §13, §15; MKT §9; OPS §2.4; DECISIONS §52 ج, هـ]:
 * ج «اجتماع للجميع» — a meeting whose audience is «جميع الموظفين», every employee told; who holds one is our ruling
 * («مؤقت حتى اعتماد المالك»): the executive management, the Governance manager and the HR manager, and a department
 * manager for his whole department. هـ «التقويم المشترك» — Operations joins the shared departments, and «زيارة» carries
 * «نوع الزيارة» from Operations' list. Every rule is checked with a role it lets in and one it keeps out; the server
 * decides. Names and records are invented.
 */

const DAY = 86_400_000;
const at = (days: number, hours = 1) => ({
  startAt: new Date(Date.now() + days * DAY).toISOString(),
  endAt: new Date(Date.now() + days * DAY + hours * 3_600_000).toISOString(),
});
const range = () =>
  `from=${new Date(Date.now() - DAY).toISOString()}&to=${new Date(Date.now() + 30 * DAY).toISOString()}`;
const list = async (token: string, shared = false) => {
  const r = await api(token).get(`/calendar/events?${range()}&include=none${shared ? '&shared=true' : ''}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return (r.body.items as { _id: string }[]).map((e) => String(e._id));
};
const meeting = (extra: Record<string, unknown> = {}) => ({
  title: 'اجتماع عام للموظفين',
  ...at(3),
  location: 'القاعة الرئيسية',
  ...extra,
});
const allStaff = (extra: Record<string, unknown> = {}) => meeting({ allStaffMeeting: true, ...extra });

/** The Procurement fixtures, plus HR (its manager and a member), Governance (its manager and a member) and a disabled account. */
async function setup() {
  const fx = await prcSetup();
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const governance = await makeDepartment('governance', 'الحوكمة والرقابة');
  const staff = [{ role: 'employee' }];
  const u = {
    ...fx.u,
    hrm: await makeUser('hrm@eayni.local', [...staff, { role: 'hr_manager' }], { departmentId: hr._id }),
    noura: await makeUser('noura@eayni.local', staff, { departmentId: hr._id }),
    // «مسؤول الموارد البشرية»: calendar scope «الكل», not a holder of the meeting of every employee.
    hro: await makeUser('hro@eayni.local', [...staff, { role: 'hr_officer' }], { departmentId: hr._id }),
    // The manager of «الحوكمة والرقابة» is `gov_manager` by the implied role; a member is `gov_staff`.
    govm: await makeUser(
      'govm@eayni.local',
      [...staff, { role: 'department_manager', departmentId: String(governance._id) }],
      {
        departmentId: governance._id,
      },
    ),
    govs: await makeUser('govs@eayni.local', staff, { departmentId: governance._id }),
    // An employee whose account has no department yet.
    solo: await makeUser('solo@eayni.local', staff),
  };
  const gone = await makeUser('gone@eayni.local', staff, {
    departmentId: fx.dept.sales._id,
    status: 'disabled',
  });
  const t = {
    ...fx.t,
    hrm: await loginAs(u.hrm.email),
    noura: await loginAs(u.noura.email),
    hro: await loginAs(u.hro.email),
    govm: await loginAs(u.govm.email),
    govs: await loginAs(u.govs.email),
    solo: await loginAs(u.solo.email),
  };
  return { ...fx, dept: { ...fx.dept, hr, governance }, u, t, gone };
}
type Fx = Awaited<ReturnType<typeof setup>>;

describe('§52 ج — the setting', () => {
  it('«calendar.allStaffMeetingRoles»: the executive management, the Governance manager and the HR manager; provisional', () => {
    expect(SETTING_DEFINITIONS['calendar.allStaffMeetingRoles']).toMatchObject({
      provisional: true,
      group: 'general',
      default: ['executive', 'gov_manager', 'hr_manager'],
    });
  });
});

describe('§52 ج — «اجتماع للجميع»: who holds one', () => {
  it('each allowed role holds a meeting of every employee: the executive, the Governance manager (implied) and the HR manager', async () => {
    const fx = await setup();
    for (const [who, token] of [
      ['ceo', fx.t.ceo],
      ['govm', fx.t.govm],
      ['hrm', fx.t.hrm],
    ] as const) {
      expect((await api(token).get('/calendar/meta')).body, who).toEqual({ allStaffMeeting: true });
      const made = await api(token).post('/calendar/events', allStaff({ title: `اجتماع عام — ${who}` }));
      expect(made.status, `${who} ${JSON.stringify(made.body)}`).toBe(201);
      expect(made.body, who).toMatchObject({
        allStaffMeeting: true,
        departmentMeeting: false,
        departmentIds: [],
        ruleDepartmentIds: [],
        type: 'meeting',
      });
      expect(
        await AuditLog.exists({ resource: 'calendar', resourceId: made.body._id, action: 'create' }),
      ).toBeTruthy();
    }
  });

  it('every other role is refused with 403 — right after the body’s schema, before the linked record and the meeting’s shape: a staff member, a department manager, Governance staff, HR staff, the HR officer, Finance and the system admin', async () => {
    const fx = await setup();
    for (const [who, token] of [
      ['reem (Sales staff)', fx.t.reem],
      ['sultan (Sales manager)', fx.t.sultan],
      ['khalid (Operations manager)', fx.t.khalid],
      ['govs (Governance staff)', fx.t.govs],
      ['noura (HR staff)', fx.t.noura],
      ['hro (HR officer)', fx.t.hro],
      ['aziz (Finance manager)', fx.t.aziz],
      ['admin (system admin)', fx.t.admin],
    ] as const) {
      expect((await api(token).get('/calendar/meta')).body, who).toEqual({ allStaffMeeting: false });
      const r = await api(token).post('/calendar/events', allStaff());
      expect(r.status, `${who} ${JSON.stringify(r.body)}`).toBe(403);
      // The role before the meeting's shape and before the linked record (which is never looked up for him).
      expect((await api(token).post('/calendar/events', allStaff({ type: 'visit' }))).status, who).toBe(403);
      const linked = allStaff({ link: { type: 'sales_request', id: 'CSR-2026-99999' } });
      expect((await api(token).post('/calendar/events', linked)).status, who).toBe(403);
    }
    expect(await CalendarEvent.countDocuments({ allStaffMeeting: true })).toBe(0);
  });

  it('it is a meeting of no department and no linked record — never a visit, an MKT §9 occasion, a department meeting or a department calendar entry', async () => {
    const fx = await setup();
    for (const extra of [
      { type: 'visit' },
      { departmentMeeting: true },
      { shared: true, type: 'event', eventKind: 'معرض' },
      { departmentIds: [String(fx.dept.sales._id)] },
    ]) {
      const r = await api(fx.t.ceo).post('/calendar/events', allStaff(extra));
      expect(r.status, `${JSON.stringify(extra)} ${JSON.stringify(r.body)}`).toBe(400);
    }
    // A linked record's label would reach every employee: the link is refused, before the record is looked up.
    const linked = await api(fx.t.hrm).post(
      '/calendar/events',
      allStaff({ link: { type: 'sales_request', id: 'CSR-2026-99999' } }),
    );
    expect(linked.status).toBe(400);
    expect(linked.body.error.details).toEqual([{ path: 'link', message: 'بلا سجل مرتبط' }]);
    expect(await CalendarEvent.countDocuments({})).toBe(0);
  });

  it('who holds one is the setting’s: emptied, nobody may; a role added, it may', async () => {
    const fx = await setup();
    await setSetting('calendar.allStaffMeetingRoles', [], SYSTEM_ACTOR);
    expect((await api(fx.t.ceo).post('/calendar/events', allStaff())).status).toBe(403);
    await setSetting('calendar.allStaffMeetingRoles', ['finance_manager'], SYSTEM_ACTOR);
    expect((await api(fx.t.aziz).post('/calendar/events', allStaff())).status).toBe(201);
    expect((await api(fx.t.hrm).post('/calendar/events', allStaff())).status).toBe(403);
  });
});

describe('§52 ج — «اجتماع للجميع»: every employee', () => {
  async function held(fx: Fx) {
    const made = await api(fx.t.hrm).post('/calendar/events', allStaff());
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return made.body._id as string;
  }

  it('every active account is told once at creation — the organizer and a disabled account are not', async () => {
    const fx = await setup();
    const id = await held(fx);
    const active = await User.find({ status: 'active', deletedAt: null }).select('_id').lean();
    const told = await Notification.find({ type: 'meeting.created', link: `/calendar?event=${id}` }).lean();
    expect(told.map((n) => String(n.userId)).sort()).toEqual(
      active
        .map((x) => String(x._id))
        .filter((x) => x !== String(fx.u.hrm._id))
        .sort(),
    );
    expect(new Set(told.map((n) => String(n.userId))).size).toBe(told.length);
    expect(await Notification.exists({ userId: fx.gone._id })).toBeFalsy();
    expect(await Notification.exists({ userId: fx.u.hrm._id, type: 'meeting.created' })).toBeFalsy();
  });

  it('every employee sees it in his calendar, read only — with a department or without one; he changes nothing on it', async () => {
    const fx = await setup();
    const id = await held(fx);
    for (const [who, token] of [
      ['reem', fx.t.reem],
      ['turki', fx.t.turki],
      ['talal', fx.t.talal],
      ['lama', fx.t.lama],
      ['govs', fx.t.govs],
      ['noura', fx.t.noura],
      ['solo (no department)', fx.t.solo],
    ] as const) {
      expect(await list(token), who).toContain(id);
      const one = await api(token).get(`/calendar/events/${id}`);
      expect(one.status, who).toBe(200);
      expect(one.body, who).toMatchObject({ allStaffMeeting: true, viewAs: 'all_staff', readOnly: true });
      // Not in «التقويم المشترك»: it is nobody's shared occasion.
      expect(await list(token, true), who).not.toContain(id);
    }
    for (const body of [{ status: 'done' }, { title: 'عنوان آخر' }, { outcome: 'تم' }])
      expect((await api(fx.t.reem).patch(`/calendar/events/${id}`, body)).status).toBe(403);
    // The executive reads every calendar (scope «الكل») and finds it too.
    expect(await list(fx.t.ceo)).toContain(id);
    // A department calendar does not list it: it belongs to no department.
    const sales = await api(fx.t.sultan).get(
      `/calendar/events?${range()}&include=none&departmentId=${String(fx.dept.sales._id)}`,
    );
    expect((sales.body.items as { _id: string }[]).map((e) => e._id)).not.toContain(id);
  });

  it('the organizer reschedules and cancels it and every employee is told; the reminder reaches every active employee', async () => {
    const fx = await setup();
    const id = await held(fx);
    expect((await api(fx.t.hrm).get(`/calendar/events/${id}`)).body).toMatchObject({
      viewAs: 'edit',
      readOnly: false,
    });
    expect(
      (await api(fx.t.hrm).patch(`/calendar/events/${id}`, { departmentIds: [String(fx.dept.sales._id)] }))
        .status,
    ).toBe(400);
    expect((await api(fx.t.hrm).patch(`/calendar/events/${id}`, { type: 'visit' })).status).toBe(400);
    const moved = await api(fx.t.hrm).patch(`/calendar/events/${id}`, at(4));
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    for (const u of [fx.u.reem, fx.u.turki, fx.u.ceo, fx.u.noura])
      expect(await Notification.exists({ userId: u._id, titleAr: 'أُعيدت جدولة موعد' })).toBeTruthy();
    await CalendarEvent.updateOne(
      { _id: id },
      { $set: { startAt: new Date(Date.now() + 30 * 60_000), endAt: new Date(Date.now() + 90 * 60_000) } },
    );
    expect(await runEventReminders()).toBe(1);
    for (const u of [fx.u.talal, fx.u.lama, fx.u.govs, fx.u.hrm])
      expect(await Notification.exists({ userId: u._id, type: 'meeting.reminder' })).toBeTruthy();
    expect(await Notification.exists({ userId: fx.gone._id, type: 'meeting.reminder' })).toBeFalsy();
    const cancelled = await api(fx.t.hrm).patch(`/calendar/events/${id}`, { status: 'cancelled' });
    expect(cancelled.status).toBe(200);
    const cancelNotices = () => Notification.countDocuments({ titleAr: 'أُلغي موعد' });
    const told = await cancelNotices();
    expect(await Notification.countDocuments({ userId: fx.u.salem._id, titleAr: 'أُلغي موعد' })).toBe(1);
    // Cancelling it again tells nobody again.
    expect((await api(fx.t.hrm).patch(`/calendar/events/${id}`, { status: 'cancelled' })).status).toBe(200);
    expect(await cancelNotices()).toBe(told);
  });

  it('its organizer alone changes it: a named participant cannot cancel it or set its status; the system admin and the HR officer (scope «الكل») cannot reschedule or cancel it; it takes no link', async () => {
    const fx = await setup();
    const made = await api(fx.t.hrm).post(
      '/calendar/events',
      allStaff({ participantIds: [String(fx.u.talal._id)] }),
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body._id as string;
    const start = made.body.startAt as string;
    for (const body of [{ status: 'cancelled' }, { status: 'done' }, { outcome: 'تم' }]) {
      const r = await api(fx.t.talal).patch(`/calendar/events/${id}`, body);
      expect(r.status, `talal ${JSON.stringify(body)}`).toBe(403);
      expect(r.body.error.message).toBe('الاجتماع لجميع الموظفين يعدّله منظّمه وحده، ومنه الحالة والإلغاء');
    }
    for (const [who, token] of [
      ['admin (system admin)', fx.t.admin],
      ['hro (HR officer)', fx.t.hro],
    ] as const) {
      expect((await api(token).get(`/calendar/events/${id}`)).status, who).toBe(200);
      for (const body of [at(6), { status: 'cancelled' }, { title: 'عنوان آخر' }])
        expect(
          (await api(token).patch(`/calendar/events/${id}`, body)).status,
          `${who} ${JSON.stringify(body)}`,
        ).toBe(403);
    }
    const after = await CalendarEvent.findById(id).lean();
    expect(after).toMatchObject({ status: 'scheduled', title: 'اجتماع عام للموظفين' });
    expect(after!.startAt.toISOString()).toBe(start);
    expect(await Notification.exists({ titleAr: { $in: ['أُلغي موعد', 'أُعيدت جدولة موعد'] } })).toBeFalsy();
    // The organizer cannot link it to a record either.
    const linked = await api(fx.t.hrm).patch(`/calendar/events/${id}`, {
      link: { type: 'sales_request', id: 'CSR-2026-99999' },
    });
    expect(linked.status).toBe(400);
    expect(linked.body.error.details).toEqual([{ path: 'link', message: 'بلا سجل مرتبط' }]);
  });
});

describe('§52 ج — «جميع موظفي القسم»: a department manager, for his own department', () => {
  it('the Sales manager holds a meeting of his whole department (every member told and sees it); for another department he is refused', async () => {
    const fx = await setup();
    const made = await api(fx.t.sultan).post(
      '/calendar/events',
      meeting({ title: 'اجتماع قسم المبيعات', departmentMeeting: true }),
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ departmentMeeting: true, allStaffMeeting: false });
    expect(made.body.departmentIds.map(String)).toEqual([String(fx.dept.sales._id)]);
    expect(await Notification.exists({ userId: fx.u.reem._id, type: 'meeting.created' })).toBeTruthy();
    expect(await Notification.exists({ userId: fx.u.talal._id, type: 'meeting.created' })).toBeFalsy();
    expect(await list(fx.t.reem)).toContain(made.body._id);
    expect(await list(fx.t.talal)).not.toContain(made.body._id);
    // Refused: another department's — the Sales manager for Procurement, the Procurement manager for Sales.
    expect(
      (
        await api(fx.t.sultan).post(
          '/calendar/events',
          meeting({ departmentMeeting: true, departmentIds: [String(fx.dept.procurement._id)] }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await api(fx.t.nasser).post(
          '/calendar/events',
          meeting({ departmentMeeting: true, departmentIds: [String(fx.dept.sales._id)] }),
        )
      ).status,
    ).toBe(403);
  });
});

describe('§52 هـ — Operations on «التقويم المشترك»', () => {
  const occasion = (fx: Fx, extra: Record<string, unknown> = {}) => ({
    title: 'معرض البيئة التجريبي',
    type: 'event',
    shared: true,
    eventKind: 'معرض',
    responsibleDepartmentId: String(fx.dept.marketing._id),
    ...at(5),
    ...extra,
  });

  it('the default shares it with Operations: its members are members, see an occasion of every sharing department and add their own', async () => {
    expect(DEFAULT_MKT_SHARED_CALENDAR_DEPARTMENTS).toEqual(['marketing', 'sales', 'sustainability', 'ops']);
    const fx = await setup();
    const meta = (await api(fx.t.turki).get('/calendar/shared/meta')).body;
    expect(meta).toMatchObject({ member: true, reader: true });
    expect(meta.departments.map((d: { code: string }) => d.code).sort()).toEqual([
      'marketing',
      'ops',
      'sales',
    ]);
    // Marketing's occasion with no participating department named: every sharing department, Operations included.
    const made = await api(fx.t.lama).post('/calendar/events', occasion(fx));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.departmentIds.map(String)).toContain(String(fx.dept.ops._id));
    const id = made.body._id as string;
    for (const token of [fx.t.turki, fx.t.omar, fx.t.khalid]) expect(await list(token, true)).toContain(id);
    expect((await api(fx.t.omar).get(`/calendar/events/${id}`)).status).toBe(200);
    expect(
      await Notification.exists({ userId: fx.u.khalid._id, type: 'calendar.shared_event.created' }),
    ).toBeTruthy();
    // Not widened: an occasion of Marketing and Sales only stays theirs; Procurement still is not a member.
    const two = await api(fx.t.lama).post(
      '/calendar/events',
      occasion(fx, { participatingDepartmentIds: [String(fx.dept.sales._id)] }),
    );
    expect(two.status).toBe(201);
    expect(await list(fx.t.turki, true)).not.toContain(two.body._id);
    expect((await api(fx.t.turki).get(`/calendar/events/${two.body._id}`)).status).toBe(404);
    expect((await api(fx.t.talal).post('/calendar/events', occasion(fx))).status).toBe(403);
    // An Operations member adds an occasion Operations is responsible for.
    const own = await api(fx.t.turki).post(
      '/calendar/events',
      occasion(fx, { title: 'يوم التوعية بالفرز', responsibleDepartmentId: String(fx.dept.ops._id) }),
    );
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    expect(String(own.body.responsibleDepartmentId)).toBe(String(fx.dept.ops._id));
  });

  it('a database that stored the list before gets Operations once, with an audit row; an admin who removes it afterwards keeps his choice', async () => {
    const fx = await setup();
    const key = 'marketing.sharedCalendarDepartments';
    // Nothing stored: the default has Operations, nothing is written.
    expect(await addOperationsToSharedCalendar()).toBe(false);
    expect(await Setting.exists({ key })).toBeFalsy();
    await setSetting(key, ['marketing', 'sales', 'sustainability'], SYSTEM_ACTOR);
    expect((await api(fx.t.turki).get('/calendar/shared/meta')).body.member).toBe(false);
    expect(await addOperationsToSharedCalendar()).toBe(true);
    expect(await getSetting(key)).toEqual(['marketing', 'sales', 'sustainability', 'ops']);
    expect((await api(fx.t.turki).get('/calendar/shared/meta')).body.member).toBe(true);
    const audit = await AuditLog.find({
      resource: 'settings',
      resourceId: key,
      'meta.repair': OPS_SHARED_CALENDAR_REPAIR,
    }).lean();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ system: true, action: 'update' });
    // Idempotent, and once only: removed by the admin, it is not added again.
    expect(await addOperationsToSharedCalendar()).toBe(false);
    await setSetting(key, ['marketing', 'sales', 'sustainability'], SYSTEM_ACTOR);
    expect(await addOperationsToSharedCalendar()).toBe(false);
    expect(await getSetting(key)).toEqual(['marketing', 'sales', 'sustainability']);
    expect(await AuditLog.countDocuments({ 'meta.repair': OPS_SHARED_CALENDAR_REPAIR })).toBe(1);
  });

  it('the baseline after the deploy runs it', async () => {
    await setSetting('marketing.sharedCalendarDepartments', ['marketing', 'sales'], SYSTEM_ACTOR);
    await applyBaseline();
    expect(await getSetting('marketing.sharedCalendarDepartments')).toEqual(['marketing', 'sales', 'ops']);
  });
});

describe('§52 هـ — «نوع الزيارة» on a «زيارة»', () => {
  const visit = (extra: Record<string, unknown> = {}) => ({
    title: 'زيارة موقع عميل تجريبي',
    type: 'visit',
    ...at(2),
    ...extra,
  });

  it('a visit takes a type from Operations’ list; an unknown type, or a type on another kind of event, is refused with 400', async () => {
    const fx = await setup();
    const made = await api(fx.t.reem).post('/calendar/events', visit({ visitType: 'inspect' }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.visitType).toBe('inspect');
    expect((await api(fx.t.reem).get(`/calendar/events/${made.body._id}`)).body.visitType).toBe('inspect');
    // Optional: a visit that is not one of Operations' («زيارة عميل» of Sales) leaves it empty.
    const plain = await api(fx.t.reem).post('/calendar/events', visit());
    expect(plain.status).toBe(201);
    expect(plain.body.visitType).toBeUndefined();
    for (const body of [
      visit({ visitType: 'tour' }),
      visit({ visitType: '' }),
      meeting({ visitType: 'collect' }),
    ]) {
      const r = await api(fx.t.reem).post('/calendar/events', body);
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    expect(await CalendarEvent.countDocuments({ visitType: { $exists: true } })).toBe(1);
  });

  it('the organizer changes or removes it; it leaves with the type «زيارة»; a meeting cannot take one; a participant cannot change it', async () => {
    const fx = await setup();
    const made = await api(fx.t.reem).post('/calendar/events', visit({ visitType: 'collect' }));
    const id = made.body._id as string;
    expect((await api(fx.t.reem).patch(`/calendar/events/${id}`, { visitType: 'tour' })).status).toBe(400);
    const changed = await api(fx.t.reem).patch(`/calendar/events/${id}`, { visitType: 'deliver' });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body.visitType).toBe('deliver');
    expect(await AuditLog.exists({ resource: 'calendar', resourceId: id, action: 'update' })).toBeTruthy();
    const removed = await api(fx.t.reem).patch(`/calendar/events/${id}`, { visitType: null });
    expect(removed.status).toBe(200);
    expect(removed.body.visitType).toBeUndefined();
    await api(fx.t.reem).patch(`/calendar/events/${id}`, { visitType: 'receive' });
    const toMeeting = await api(fx.t.reem).patch(`/calendar/events/${id}`, { type: 'meeting' });
    expect(toMeeting.status).toBe(200);
    expect(toMeeting.body.visitType).toBeUndefined();
    expect((await api(fx.t.reem).patch(`/calendar/events/${id}`, { visitType: 'collect' })).status).toBe(400);
    // Back to a visit with its type in one change.
    const back = await api(fx.t.reem).patch(`/calendar/events/${id}`, {
      type: 'visit',
      visitType: 'inspect',
    });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.visitType).toBe('inspect');
    // A named participant sets the status and the outcome only; the type of the visit is the organizer's.
    const other = await api(fx.t.reem).post(
      '/calendar/events',
      visit({ visitType: 'collect', participantIds: [String(fx.u.talal._id)] }),
    );
    expect(
      (await api(fx.t.talal).patch(`/calendar/events/${other.body._id}`, { visitType: 'inspect' })).status,
    ).toBe(403);
  });

  it('an Operations member adds a «زيارة» with its type to «التقويم المشترك»', async () => {
    const fx = await setup();
    const made = await api(fx.t.turki).post('/calendar/events', {
      ...visit({ visitType: 'inspect', title: 'زيارة معاينة مشتركة' }),
      shared: true,
      responsibleDepartmentId: String(fx.dept.ops._id),
      participatingDepartmentIds: [String(fx.dept.sales._id)],
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ shared: true, type: 'visit', visitType: 'inspect' });
    expect(await list(fx.t.reem, true)).toContain(made.body._id);
  });
});
