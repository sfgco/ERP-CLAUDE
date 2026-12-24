import { describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  DEFAULT_APPRAISAL_TEMPLATE,
  appraisalHrScore,
  type AppraisalHrIndicators,
  type AttendanceDayStatus,
  type DisciplinaryState,
  type HrRequestType,
  type ParticipantStatus,
} from '@eayni/shared';
import { activateAccount, auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { AuditLog } from '../../core/audit/model';
import { StageLog } from '../../core/workflow/model';
import { riyadhDate } from '../../core/dates/businessDays';
import { User } from '../../core/auth/model';
import { Role } from '../../core/rbac/model';
import { clearRoleCache, registerScopeCaps } from '../../core/rbac/service';
import { Employee } from './model';
import { AttendanceDay } from './attendance.model';
import { addDays } from './attendance.service';
import { HrRequest } from './requests.model';
import { Appraisal, DisciplinaryAction } from './performance.model';
import { Training, TrainingParticipant } from './training.model';

/**
 * «مؤشرات الموارد البشرية» on the appraisal [HR §3.7, §3.4, §3.5, §3.8; DECISIONS §52 ي]: the figures are read from
 * HR's own records of the cycle's period (Asia/Riyadh days) at view time, never stored on the appraisal; HR, the direct
 * manager (the appraisal's or the org chart's) and the employee (once approved) read them, behind the appraisal's own
 * visibility; a reader who may not see the attendance (Governance — GOV-r ب) gets none of its figures; nobody writes
 * them; the score waits for the owner's weights (`hr.appraisal.hrWeights`, empty) and counts only what is shown.
 */
const app = () => testApp();
const DAY = 86_400_000;
const today = () => riyadhDate(new Date());
const api = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, body?: object) => request(app()).post(`/api/v1${p}`).set(auth(token)).send(body),
  put: (p: string, body?: object) => request(app()).put(`/api/v1${p}`).set(auth(token)).send(body),
  patch: (p: string, body?: object) => request(app()).patch(`/api/v1${p}`).set(auth(token)).send(body),
  del: (p: string) => request(app()).delete(`/api/v1${p}`).set(auth(token)),
});
const FROM = '2026-03-01';
const TO = '2026-03-31';
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const ops = await makeDepartment('ops', 'التشغيل');
  const gov = await makeDepartment('governance', 'الحوكمة والرقابة');
  await makeUser('hr@eayni.local', [{ role: 'employee' }, { role: 'hr_manager' }]);
  await makeUser('hro@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
  await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
  await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]);
  await makeUser(
    'dm@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(ops._id) }],
    { departmentId: ops._id },
  );
  const [hr, hro, admin, dm, ceo] = await Promise.all(
    ['hr', 'hro', 'admin', 'dm', 'ceo'].map((u) => loginAs(`${u}@eayni.local`)),
  );
  let n = 0;
  const mk = async (
    email: string,
    first: string,
    directManagerId?: string,
    departmentId = String(ops._id),
  ) => {
    const r = await api(hr).post('/hr/employees', {
      firstNameAr: first,
      lastNameAr: 'التجربة',
      gender: 'male',
      nationality: 'سعودي',
      workEmail: email,
      identity: {
        type: 'national_id',
        number: `10${String(71000000 + ++n).padStart(8, '0')}`,
        expiryDate: new Date(Date.now() + 400 * DAY),
      },
      hireDate: '2024-01-10',
      departmentId,
      directManagerId,
      basicSalaryHalalas: 500_000,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return {
      employeeId: r.body._id as string,
      userId: r.body.userId as string,
      token: await activateAccount(email, r.body.temporaryPassword),
    };
  };
  const mgr = await mk('mgr@eayni.local', 'مدير');
  const a = await mk('a@eayni.local', 'موظف', mgr.employeeId);
  const report = await mk('report@eayni.local', 'تابع', a.employeeId);
  const other = await mk('other@eayni.local', 'زميل', mgr.employeeId);
  const otherMgr = await mk('othermgr@eayni.local', 'مشرف');
  await mk('otherreport@eayni.local', 'تابع آخر', otherMgr.employeeId);
  // «الحوكمة والرقابة»: its manager (department manager → «مدير الحوكمة والرقابة») is the direct manager of two members.
  const gmgr = await mk('gmgr@eayni.local', 'قائد', undefined, String(gov._id));
  await User.updateOne(
    { _id: gmgr.userId },
    { $set: { roles: [{ role: 'employee' }, { role: 'department_manager', departmentId: gov._id }] } },
  );
  const gstaff = await mk('gstaff@eayni.local', 'عضو', gmgr.employeeId, String(gov._id));
  const gpeer = await mk('gpeer@eayni.local', 'عضو آخر', gmgr.employeeId, String(gov._id));

  const tpl = await api(hr).post('/hr/performance/templates', DEFAULT_APPRAISAL_TEMPLATE);
  expect(tpl.status).toBe(201);
  const cycle = await api(hr).post('/hr/performance/cycles', {
    year: 2026,
    kind: 'semi_annual_1',
    from: FROM,
    to: TO,
    opensAt: today(),
    dueAt: addDays(today(), 30),
    templateId: tpl.body._id,
  });
  expect(cycle.status, JSON.stringify(cycle.body)).toBe(201);
  expect((await api(hr).post(`/hr/performance/cycles/${cycle.body._id}/open`)).status).toBe(200);
  const appraisal = await Appraisal.findOne({ employeeId: a.employeeId }).lean();
  expect(appraisal).toBeTruthy();
  const ofEmployee = async (employeeId: string) =>
    String((await Appraisal.findOne({ employeeId }).select('_id').lean())!._id);
  return {
    hr,
    hro,
    admin,
    dm,
    ceo,
    ops,
    mgr,
    a,
    report,
    other,
    otherMgr,
    gmgr,
    gstaff,
    gpeer,
    appraisalId: String(appraisal!._id),
    gAppraisalId: await ofEmployee(gstaff.employeeId),
    gPeerAppraisalId: await ofEmployee(gpeer.employeeId),
  };
}

/** HR's records of employee `a` around the period — inside, on both edges, and just outside. */
async function seed(s: Awaited<ReturnType<typeof setup>>) {
  const { a, report, mgr } = s;
  const day = (d: string, status: AttendanceDayStatus, extra: Record<string, unknown> = {}) =>
    AttendanceDay.create({
      employeeId: a.employeeId,
      day: d,
      status,
      scheduled: true,
      final: true,
      computedAt: new Date(),
      ...extra,
    });
  const window = (d: string) => ({ expectedStart: at(d, '08:00'), expectedEnd: at(d, '16:00') });
  await day('2026-02-28', 'late', { ...window('2026-02-28'), lateMinutes: 30, workedMinutes: 450 }); // before the period
  await day('2026-03-01', 'late', { ...window('2026-03-01'), lateMinutes: 15, workedMinutes: 465 }); // first day
  await day('2026-03-02', 'late', { ...window('2026-03-02'), lateMinutes: 20, workedMinutes: 460 });
  await day('2026-03-03', 'absent', { ...window('2026-03-03') });
  await day('2026-03-04', 'missing_out', { ...window('2026-03-04') });
  await day('2026-03-05', 'present', { ...window('2026-03-05'), workedMinutes: 480 });
  await day('2026-03-06', 'on_leave', { leaveType: 'annual' }); // no required hours on leave
  await day('2026-03-07', 'weekend', { scheduled: false });
  await day('2026-03-31', 'present', { ...window('2026-03-31'), workedMinutes: 480 }); // last day
  await day('2026-04-01', 'absent', { ...window('2026-04-01') }); // after the period

  let seq = 0;
  const req = (
    employeeId: string,
    requesterUserId: string,
    type: HrRequestType,
    details: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ) =>
    HrRequest.create({
      number: `HRQ-2026-${String(++seq).padStart(5, '0')}`,
      type,
      employeeId,
      requesterUserId,
      details,
      state: 'approved',
      stateEnteredAt: new Date(),
      ...extra,
    });
  const utc = (d: string) => new Date(`${d}T00:00:00Z`); // details dates are UTC midnights of Riyadh days
  // Correction requests by the corrected day: two inside, one after.
  await req(
    a.employeeId,
    a.userId,
    'attendance_correction',
    { day: '2026-03-04', kind: 'missing_out', requestedTime: '16:00', reason: 'نسيت' },
    { state: 'awaiting_manager' },
  );
  await req(a.employeeId, a.userId, 'attendance_correction', {
    day: '2026-03-31',
    kind: 'missing_in',
    requestedTime: '08:00',
    reason: 'نسيت',
  });
  await req(a.employeeId, a.userId, 'attendance_correction', {
    day: '2026-04-02',
    kind: 'missing_in',
    requestedTime: '08:00',
    reason: 'نسيت',
  });
  // Leaves: annual 2 days inside; sick across the end (2 of 5 days inside); an approved-then-closed exam day; a
  // rejected one and one before the period are not counted.
  await req(a.employeeId, a.userId, 'leave', {
    leaveType: 'annual',
    startDate: utc('2026-03-06'),
    endDate: utc('2026-03-07'),
  });
  await req(a.employeeId, a.userId, 'leave', {
    leaveType: 'sick',
    startDate: utc('2026-03-30'),
    endDate: utc('2026-04-03'),
  });
  await req(
    a.employeeId,
    a.userId,
    'leave',
    { leaveType: 'exam', startDate: utc('2026-03-10'), endDate: utc('2026-03-10') },
    { state: 'closed', decision: { outcome: 'approved', at: new Date() } },
  );
  await req(
    a.employeeId,
    a.userId,
    'leave',
    { leaveType: 'annual', startDate: utc('2026-03-15'), endDate: utc('2026-03-16') },
    { state: 'rejected' },
  );
  await req(a.employeeId, a.userId, 'leave', {
    leaveType: 'annual',
    startDate: utc('2026-02-20'),
    endDate: utc('2026-02-25'),
  });

  // Late requests: a stage `a` left after its time inside the period (Riyadh 2026-03-01 00:30 = 2026-02-28 21:30 UTC),
  // one on time, one late but after the period; and a request of his report still waiting on him past its time.
  const r1 = await req(report.employeeId, report.userId, 'permission', { date: utc('2026-03-02') });
  const r2 = await req(report.employeeId, report.userId, 'permission', { date: utc('2026-03-03') });
  const r3 = await req(report.employeeId, report.userId, 'permission', { date: utc('2026-04-01') });
  await StageLog.create({
    recordType: 'hr_request',
    recordId: String(r1._id),
    fromState: 'awaiting_manager',
    toState: 'awaiting_hr',
    transition: 'manager_approve',
    actorUserId: a.userId,
    at: new Date('2026-02-28T21:30:00Z'),
    overdue: true,
  });
  await StageLog.create({
    recordType: 'hr_request',
    recordId: String(r2._id),
    fromState: 'awaiting_manager',
    toState: 'awaiting_hr',
    transition: 'manager_approve',
    actorUserId: a.userId,
    at: at('2026-03-05', '10:00'),
    overdue: false,
  });
  await StageLog.create({
    recordType: 'hr_request',
    recordId: String(r3._id),
    fromState: 'awaiting_manager',
    toState: 'awaiting_hr',
    transition: 'manager_approve',
    actorUserId: a.userId,
    at: new Date('2026-03-31T21:30:00Z'),
    overdue: true,
  }); // 2026-04-01 00:30 Riyadh
  await req(
    report.employeeId,
    report.userId,
    'permission',
    { date: utc('2026-03-20') },
    {
      state: 'awaiting_manager',
      pendingWith: 'manager',
      directManagerUserId: a.userId,
      dueAt: at('2026-03-22', '12:00'),
    },
  );

  // Warnings and penalties by violation date, delivered and after only.
  let dn = 0;
  const action = (
    violationDate: string,
    state: DisciplinaryState,
    kind = 'written_warning',
    kindLabelAr = 'إنذار كتابي',
  ) =>
    DisciplinaryAction.create({
      number: `DSC-2026-${String(++dn).padStart(5, '0')}`,
      employeeId: a.employeeId,
      kind,
      kindLabelAr,
      violationDate,
      description: 'تأخر متكرر',
      issuedBy: mgr.userId,
      state,
      stateEnteredAt: new Date(),
    });
  await action('2026-03-03', 'delivered');
  await action('2026-03-20', 'upheld', 'deduction', 'حسم من الأجر');
  await action('2026-03-21', 'draft'); // not delivered
  await action('2026-04-01', 'delivered'); // after the period

  // Completed trainings by the course's end, on Riyadh days: 2026-03-01 00:30 Riyadh is in, 2026-04-01 01:00 is out.
  let tn = 0;
  const course = async (endAt: Date, status: ParticipantStatus = 'completed') => {
    const t = await Training.create({
      number: `TRN-2026-${String(++tn).padStart(5, '0')}`,
      title: `دورة ${tn}`,
      startAt: new Date(endAt.getTime() - DAY),
      endAt,
      state: 'completed',
    });
    await TrainingParticipant.create({ trainingId: t._id, employeeId: a.employeeId, status });
  };
  await course(new Date('2026-02-28T21:30:00Z'));
  await course(at('2026-03-15', '12:00'));
  await course(at('2026-03-16', '12:00'), 'not_completed');
  await course(new Date('2026-03-31T22:00:00Z'));
  return { r1 };
}

const fig = (b: AppraisalHrIndicators, key: string) => b.indicators.find((i) => i.key === key)!;
const path = (id: string) => `/hr/performance/appraisals/${id}/hr-indicators`;
const ATTENDANCE_KEYS = [
  'lateDays',
  'lateMinutes',
  'absentDays',
  'missingPunchDays',
  'correctionRequests',
  'workedMinutes',
  'requiredMinutes',
];

describe('DECISIONS §52 ي — HR indicators on the appraisal [HR §3.7, §3.4]', () => {
  it('HR manager: every figure from the period on Riyadh days, with links to the records, and no score while the weights are empty', async () => {
    const s = await setup();
    const { r1 } = await seed(s);
    const res = await api(s.hr).get(path(s.appraisalId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const b = res.body as AppraisalHrIndicators;
    expect(b.reader).toBe('hr');
    expect(b.period).toEqual({ from: FROM, to: TO });
    // The period's days nobody opened are computed first, as the linked list does (no shift here: «غير مجدول»), so
    // the figures are those of the page behind them: 8 seeded + 23 computed.
    expect(b.attendanceShown).toBe(true);
    expect(b.attendanceDays).toBe(31);
    expect(fig(b, 'lateDays').value).toBe(2);
    expect(fig(b, 'lateMinutes').value).toBe(35);
    expect(fig(b, 'absentDays').value).toBe(1);
    expect(fig(b, 'missingPunchDays').value).toBe(1);
    expect(fig(b, 'workedMinutes').value).toBe(465 + 460 + 480 + 480);
    expect(fig(b, 'requiredMinutes').value).toBe(6 * 480);
    expect(fig(b, 'correctionRequests').value).toBe(2);
    expect(fig(b, 'leaveDays').value).toBe(2 + 2 + 1);
    expect(Object.fromEntries(fig(b, 'leaveDays').breakdown!.map((x) => [x.key, x.value]))).toEqual({
      annual: 2,
      sick: 2,
      exam: 1,
    });
    expect(fig(b, 'disciplinaryActions').value).toBe(2);
    expect(
      fig(b, 'disciplinaryActions')
        .breakdown!.map((x) => x.labelAr)
        .sort(),
    ).toEqual(['إنذار كتابي', 'حسم من الأجر'].sort());
    expect(fig(b, 'trainingsCompleted').value).toBe(2);
    expect(fig(b, 'lateRequests').value).toBe(2);
    // Links: route + filter for attendance, each record for the rest — HR may open them all.
    expect(fig(b, 'lateDays').link).toBe(
      `/hr/attendance?employeeId=${s.a.employeeId}&from=${FROM}&to=${TO}&status=late`,
    );
    expect(fig(b, 'missingPunchDays').link).toContain('missingPunch=1');
    // Late minutes also count on a `missing_out` day: their link is the exceptions list, not the «متأخر» days only.
    expect(fig(b, 'lateMinutes').link).toBe(
      `/hr/attendance?employeeId=${s.a.employeeId}&from=${FROM}&to=${TO}&exceptionsOnly=1`,
    );
    expect(fig(b, 'correctionRequests').records!.every((r) => r.link?.startsWith('/hr/requests/'))).toBe(
      true,
    );
    expect(fig(b, 'disciplinaryActions').records!.every((r) => r.link?.startsWith('/hr/discipline/'))).toBe(
      true,
    );
    expect(fig(b, 'trainingsCompleted').records!.every((r) => r.link?.startsWith('/hr/training/'))).toBe(
      true,
    );
    expect(fig(b, 'lateRequests').records!.map((r) => r.id)).toContain(String(r1._id));
    // The owner's weights are empty: figures, no score.
    expect(b.weights).toEqual({});
    expect(b.score).toBeNull();
    expect(b.provisional).toBe(true);
    // The link's window opens: one employee's attendance list may span the whole period (and a year).
    const days = await api(s.hr).get(
      `/hr/attendance/days?employeeId=${s.a.employeeId}&from=2026-01-01&to=2026-12-31&status=late`,
    );
    expect(days.status, JSON.stringify(days.body)).toBe(200);
    expect((await api(s.hr).get('/hr/attendance/days?from=2026-01-01&to=2026-12-31')).status).toBe(400);
    // Reading another employee's attendance and actions is audited as sensitive.
    expect(
      await AuditLog.countDocuments({
        action: 'view',
        resource: 'hr.appraisals',
        resourceId: s.appraisalId,
        sensitive: true,
        'meta.section': 'hr_indicators',
      }),
    ).toBe(1);
  });

  it('HR officer reads the section', async () => {
    const s = await setup();
    await seed(s);
    const res = await api(s.hro).get(path(s.appraisalId));
    expect(res.status).toBe(200);
    expect(res.body.reader).toBe('hr');
    expect(
      (await api(s.hro).get(`/hr/performance/appraisals/${s.appraisalId}`)).body.canReadHrIndicators,
    ).toBe(true);
  });

  it('the direct manager by the org chart reads it, and opens only the records he may see', async () => {
    const s = await setup();
    await seed(s);
    const res = await api(s.mgr.token).get(path(s.appraisalId));
    expect(res.status).toBe(200);
    const b = res.body as AppraisalHrIndicators;
    expect(b.reader).toBe('direct_manager');
    expect(fig(b, 'lateDays').value).toBe(2);
    expect(fig(b, 'lateDays').link).toContain('/hr/attendance?');
    expect(fig(b, 'disciplinaryActions').records).toHaveLength(2);
    // The late requests are his report's report's: the count shows, the records do not open for him.
    expect(fig(b, 'lateRequests').value).toBe(2);
    expect(fig(b, 'lateRequests').records).toEqual([]);
    expect(
      await AuditLog.countDocuments({
        resource: 'hr.appraisals',
        resourceId: s.appraisalId,
        'meta.section': 'hr_indicators',
        'meta.reader': 'direct_manager',
      }),
    ).toBe(1);
  });

  it('the employee reads it only once his appraisal is approved, with his own pages as links, unaudited', async () => {
    const s = await setup();
    await seed(s);
    expect((await api(s.a.token).get(path(s.appraisalId))).status).toBe(404);
    await Appraisal.updateOne(
      { _id: s.appraisalId },
      { $set: { state: 'approved', approvedAt: new Date() } },
    );
    const res = await api(s.a.token).get(path(s.appraisalId));
    expect(res.status).toBe(200);
    const b = res.body as AppraisalHrIndicators;
    expect(b.reader).toBe('subject');
    // His own attendance page, on the appraisal's period.
    expect(fig(b, 'lateDays').link).toBe(`/me/profile/attendance?from=${FROM}&to=${TO}`);
    expect(fig(b, 'disciplinaryActions').link).toBe('/me/profile/warnings');
    expect(fig(b, 'correctionRequests').records!.every((r) => r.link?.startsWith('/me/requests/'))).toBe(
      true,
    );
    expect(
      await AuditLog.countDocuments({ resourceId: s.appraisalId, 'meta.section': 'hr_indicators' }),
    ).toBe(0);
  });

  it('another manager (direct manager of someone else) is refused', async () => {
    const s = await setup();
    expect((await api(s.otherMgr.token).get(path(s.appraisalId))).status).toBe(404);
  });

  it('the department manager who is not the direct manager is refused (never a role)', async () => {
    const s = await setup();
    expect((await api(s.dm).get(`/hr/performance/appraisals/${s.appraisalId}`)).status).toBe(200); // he sees the appraisal…
    expect(
      (await api(s.dm).get(`/hr/performance/appraisals/${s.appraisalId}`)).body.canReadHrIndicators,
    ).toBe(false);
    expect((await api(s.dm).get(path(s.appraisalId))).status).toBe(404); // …not the HR indicators
  });

  it('another employee is refused', async () => {
    const s = await setup();
    expect((await api(s.other.token).get(path(s.appraisalId))).status).toBe(404);
  });

  it('the system admin without an HR role is refused', async () => {
    const s = await setup();
    expect((await api(s.admin).get(path(s.appraisalId))).status).toBe(404);
  });

  it('the executive sees the appraisal but not the HR indicators', async () => {
    const s = await setup();
    const page = await api(s.ceo).get(`/hr/performance/appraisals/${s.appraisalId}`);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(page.body.canReadHrIndicators).toBe(false);
    expect((await api(s.ceo).get(path(s.appraisalId))).status).toBe(404);
  });

  it("a Governance member is refused — another department's appraisal and his peer's; the Governance manager another department's", async () => {
    const s = await setup();
    for (const id of [s.appraisalId, s.gPeerAppraisalId])
      expect((await api(s.gstaff.token).get(path(id))).status).toBe(404);
    expect((await api(s.gmgr.token).get(path(s.appraisalId))).status).toBe(404);
  });

  it('GOV-r ب: the Governance manager as direct manager reads the card with no attendance figure, and the score counts only what he is shown', async () => {
    const s = await setup();
    // HR's records of his member in the period: a late day, a correction request and a delivered warning.
    await AttendanceDay.create({
      employeeId: s.gstaff.employeeId,
      day: '2026-03-02',
      status: 'late',
      scheduled: true,
      final: true,
      computedAt: new Date(),
      lateMinutes: 25,
      workedMinutes: 455,
      expectedStart: at('2026-03-02', '08:00'),
      expectedEnd: at('2026-03-02', '16:00'),
    });
    await HrRequest.create({
      number: 'HRQ-2026-09001',
      type: 'attendance_correction',
      employeeId: s.gstaff.employeeId,
      requesterUserId: s.gstaff.userId,
      details: { day: '2026-03-02', kind: 'missing_in', requestedTime: '08:00', reason: 'نسيت' },
      state: 'approved',
      stateEnteredAt: new Date(),
    });
    await DisciplinaryAction.create({
      number: 'DSC-2026-09001',
      employeeId: s.gstaff.employeeId,
      kind: 'written_warning',
      kindLabelAr: 'إنذار كتابي',
      violationDate: '2026-03-02',
      description: 'تأخر',
      issuedBy: s.gmgr.userId,
      state: 'delivered',
      stateEnteredAt: new Date(),
    });
    await setSetting(
      'hr.appraisal.hrWeights',
      {
        lateDays: 100,
        lateMinutes: 10,
        hoursShortfall: 10,
        correctionRequests: 50,
        disciplinaryActions: 300,
      },
      SYSTEM_ACTOR,
    );
    // HR's own route refuses him his member's days …
    expect(
      (
        await api(s.gmgr.token).get(
          `/hr/attendance/days?employeeId=${s.gstaff.employeeId}&from=${FROM}&to=${TO}`,
        )
      ).status,
    ).toBe(404);
    // … and the appraisal gives him none of them: no figure, no count of days, no link, no weight.
    const res = await api(s.gmgr.token).get(path(s.gAppraisalId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const b = res.body as AppraisalHrIndicators;
    expect(b.reader).toBe('direct_manager');
    expect(b.attendanceShown).toBe(false);
    expect(b).not.toHaveProperty('attendanceDays');
    expect(b.indicators.map((i) => i.key).filter((k) => ATTENDANCE_KEYS.includes(k))).toEqual([]);
    expect(JSON.stringify(b)).not.toContain('/hr/attendance');
    expect(JSON.stringify(b)).not.toContain('HRQ-2026-09001');
    expect(fig(b, 'disciplinaryActions').value).toBe(1);
    expect(b.weights).toEqual({ disciplinaryActions: 300 });
    expect(b.score!.lines.map((l) => l.key)).toEqual(['disciplinaryActions']);
    expect(b.score!.scoreBp).toBe(10_000 - 300);
    // HR reads the same appraisal whole, and its score counts every weight.
    const full = (await api(s.hr).get(path(s.gAppraisalId))).body as AppraisalHrIndicators;
    expect(full.attendanceShown).toBe(true);
    expect(fig(full, 'lateDays').value).toBe(1);
    expect(fig(full, 'lateMinutes').value).toBe(25);
    expect(fig(full, 'correctionRequests').value).toBe(1);
    expect(full.score!.scoreBp).toBe(10_000 - 100 - 250 - Math.round(((480 - 455) / 60) * 10) - 50 - 300);
  });

  it("the appraisal's own visibility comes first: a narrowed HR scope gets 404 for the indicators as for the appraisal", async () => {
    const s = await setup();
    const other = await makeDepartment('probe', 'قسم تجريبي');
    // An HR officer whose appraisals reach only his own department (a cap, as Governance's on attendance). Roles
    // survive the per-test wipe (test/setup.ts): upsert the probe role, and remove it at the end.
    await Role.updateOne(
      { code: 'hr_scope_probe' },
      { $set: { nameAr: 'نطاق تجريبي', system: false, departmentScoped: false, grants: [], fieldRules: [] } },
      { upsert: true },
    );
    clearRoleCache();
    registerScopeCaps(['hr_scope_probe'], { 'hr.appraisals': 'department' });
    try {
      await makeUser(
        'hrn@eayni.local',
        [{ role: 'employee' }, { role: 'hr_officer' }, { role: 'hr_scope_probe' }],
        { departmentId: other._id },
      );
      const hrn = await loginAs('hrn@eayni.local');
      expect((await api(hrn).get(`/hr/performance/appraisals/${s.appraisalId}`)).status).toBe(404);
      expect((await api(hrn).get(path(s.appraisalId))).status).toBe(404);
      expect((await api(s.hro).get(path(s.appraisalId))).status).toBe(200);
    } finally {
      await Role.deleteOne({ code: 'hr_scope_probe' });
      clearRoleCache();
    }
  });

  it('after a manager change the manager the appraisal was given to keeps the card, and the new one by the org chart reads it', async () => {
    const s = await setup();
    await seed(s);
    await Employee.updateOne({ _id: s.a.employeeId }, { $set: { directManagerId: s.otherMgr.employeeId } });
    // The manager who scores it (`managerUserId`) keeps the card; the employee's attendance is no longer his to see
    // (HR's own team scope), so its figures are left out for him.
    const old = await api(s.mgr.token).get(path(s.appraisalId));
    expect(old.status, JSON.stringify(old.body)).toBe(200);
    expect(old.body.reader).toBe('direct_manager');
    expect(old.body.attendanceShown).toBe(false);
    expect(fig(old.body, 'disciplinaryActions').value).toBe(2);
    expect(
      (await api(s.mgr.token).get(`/hr/performance/appraisals/${s.appraisalId}`)).body.canReadHrIndicators,
    ).toBe(true);
    // The new direct manager by the org chart reads it, attendance included.
    const now = await api(s.otherMgr.token).get(path(s.appraisalId));
    expect(now.status, JSON.stringify(now.body)).toBe(200);
    expect(now.body.reader).toBe('direct_manager');
    expect(now.body.attendanceShown).toBe(true);
    expect(fig(now.body, 'lateDays').value).toBe(2);
  });

  it('computes the score once the owner sets weights (provisional formula)', async () => {
    const s = await setup();
    await seed(s);
    await setSetting(
      'hr.appraisal.hrWeights',
      { lateDays: 100, absentDays: 500, hoursShortfall: 10, trainingsCompleted: 200 },
      SYSTEM_ACTOR,
    );
    const b = (await api(s.hr).get(path(s.appraisalId))).body as AppraisalHrIndicators;
    // 10 000 − 2×100 − 1×500 − ((2880 − 1885) ÷ 60)×10 + 2×200
    const shortfall = Math.round(((2880 - 1885) / 60) * 10);
    expect(b.score!.scoreBp).toBe(10_000 - 200 - 500 - shortfall + 400);
    expect(b.score!.lines.find((l) => l.key === 'trainingsCompleted')!.pointsBp).toBe(400);
    // Never below 0 or above 100 %.
    const values = {
      lateDays: 0,
      lateMinutes: 0,
      absentDays: 50,
      missingPunchDays: 0,
      correctionRequests: 0,
      workedMinutes: 0,
      requiredMinutes: 0,
      disciplinaryActions: 0,
      leaveDays: 0,
      trainingsCompleted: 9,
      lateRequests: 0,
    };
    expect(appraisalHrScore({ absentDays: 500 }, values)!.scoreBp).toBe(0);
    expect(appraisalHrScore({ trainingsCompleted: 500 }, values)!.scoreBp).toBe(10_000);
    expect(appraisalHrScore({}, values)).toBeNull();
    // The setting refuses an unknown key or a negative weight.
    await expect(
      setSetting('hr.appraisal.hrWeights', { leaveDays: 10 } as never, SYSTEM_ACTOR),
    ).rejects.toThrow();
    await expect(setSetting('hr.appraisal.hrWeights', { lateDays: -1 }, SYSTEM_ACTOR)).rejects.toThrow();
  });

  it('the manager cannot write the section, and nothing of it is stored on the appraisal', async () => {
    const s = await setup();
    await seed(s);
    const body = { indicators: [{ key: 'lateDays', value: 0 }], score: { scoreBp: 10_000 } };
    for (const token of [s.mgr.token, s.hr]) {
      expect((await api(token).post(path(s.appraisalId), body)).status).toBe(404);
      expect((await api(token).put(path(s.appraisalId), body)).status).toBe(404);
      expect((await api(token).patch(path(s.appraisalId), body)).status).toBe(404);
      expect((await api(token).del(path(s.appraisalId))).status).toBe(404);
    }
    expect((await api(s.mgr.token).get(path(s.appraisalId))).status).toBe(200);
    const doc = (await Appraisal.findById(s.appraisalId).lean()) as Record<string, unknown>;
    expect(Object.keys(doc).some((k) => /indicator|hrScore|lateDays/i.test(k))).toBe(false);
    // Changing HR's records changes the figure at the next view: read, never copied.
    await AttendanceDay.updateOne(
      { employeeId: s.a.employeeId, day: '2026-03-05' },
      { $set: { status: 'late', lateMinutes: 5 } },
    );
    expect(fig((await api(s.mgr.token).get(path(s.appraisalId))).body, 'lateDays').value).toBe(3);
  });
});
