import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { activateAccount, auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { User } from '../../core/auth/model';
import { riyadhDate, riyadhDayStartOf } from '../../core/dates/businessDays';
import { Employee } from './model';
import { EmployeeReport, ReportRequest } from './reports.model';
import { runReportRequestReminders } from './reports.service';

/**
 * Portal slice EP4 — reports requested by top management [EP §14.2.6, §15.13; DECISIONS §40 Q3–Q5]. Every name here is
 * invented.
 */
const app = () => testApp();
const day = (offsetDays: number) => riyadhDate(new Date(Date.now() + offsetDays * 86_400_000));

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const ops = await makeDepartment('ops', 'التشغيل');
  const other = await makeDepartment('sales', 'المبيعات');
  await makeUser('hr@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
  await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]);
  const hr = await loginAs('hr@eayni.local');
  let n = 0;
  const mk = async (email: string, first: string, directManagerId?: string) => {
    const r = await request(app())
      .post('/api/v1/hr/employees')
      .set(auth(hr))
      .send({
        firstNameAr: first,
        lastNameAr: 'العتيبي',
        gender: 'male',
        nationality: 'سعودي',
        workEmail: email,
        identity: { type: 'national_id', number: `10${String(60000000 + ++n).padStart(8, '0')}` },
        hireDate: '2024-01-10',
        departmentId: String(ops._id),
        directManagerId,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return {
      employeeId: r.body._id as string,
      userId: r.body.userId as string,
      token: await activateAccount(email, r.body.temporaryPassword),
    };
  };
  const mgr = await mk('mgr@eayni.local', 'سعد');
  const a = await mk('a@eayni.local', 'علي', mgr.employeeId);
  const b = await mk('b@eayni.local', 'بدر', mgr.employeeId);
  const lead = await mk('lead@eayni.local', 'ليث', mgr.employeeId);
  const c = await mk('c@eayni.local', 'سامي', lead.employeeId);
  await User.updateOne(
    { _id: mgr.userId },
    { $push: { roles: { role: 'department_manager', departmentId: ops._id } } },
  );
  const ceoUser = await User.findOne({ email: 'ceo@eayni.local' }).lean();
  return {
    other,
    ceo: { userId: String(ceoUser!._id), token: await loginAs('ceo@eayni.local') },
    mgr: { ...mgr, token: await loginAs('mgr@eayni.local') },
    a,
    b,
    lead,
    c,
  };
}
const ask = (token: string, body: Record<string, unknown>) =>
  request(app()).post('/api/v1/hr/employee-reports/requests').set(auth(token)).send(body);
const pending = (token: string, kind?: string) =>
  request(app())
    .get(`/api/v1/hr/employee-reports/requests${kind ? `?kind=${kind}` : ''}`)
    .set(auth(token));
const submit = (token: string, body: Record<string, unknown>) =>
  request(app())
    .post('/api/v1/hr/employee-reports')
    .set(auth(token))
    .send({ type: 'visit', title: 'تقرير زيارة', body: 'تمت الزيارة…', attachmentIds: [], ...body });

describe('EP4 — reports requested by top management [EP §14, §15.13; DECISIONS §40 Q3–Q5]', () => {
  it("a request keeps who asked: the executive's reach the home card, a manager's stay in «تقارير مطلوبة منك»", async () => {
    const { ceo, mgr, a, b } = await setup();
    const fromCeo = await ask(ceo.token, { employeeUserId: a.userId, type: 'visit', dueDate: day(3) });
    expect(fromCeo.status, JSON.stringify(fromCeo.body)).toBe(201);
    expect(fromCeo.body.requesterKind).toBe('executive');
    const fromMgr = await ask(mgr.token, { employeeUserId: b.userId, type: 'visit' });
    expect(fromMgr.body.requesterKind).toBe('manager');
    const card = await pending(a.token, 'executive');
    expect(card.body.items).toHaveLength(1);
    expect(card.body.items[0]).toMatchObject({ requesterKind: 'executive', overdue: false });
    expect((await pending(b.token, 'executive')).body.items).toHaveLength(0);
    expect((await pending(b.token)).body.items).toHaveLength(1);
    // An employee with no team asks nobody.
    expect((await ask(a.token, { employeeUserId: b.userId, type: 'visit' })).status).toBe(403);
  });

  it('the answering report carries who asked: he is told and reads it; the direct manager still receives it', async () => {
    const { ceo, mgr, a, b } = await setup();
    const r = await ask(ceo.token, { employeeUserId: a.userId, type: 'visit', dueDate: day(2) });
    const sent = await submit(a.token, { requestId: r.body._id });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const report = await EmployeeReport.findById(sent.body._id).lean();
    expect(String(report!.requestedByUserId)).toBe(ceo.userId);
    expect(String(report!.managerUserId)).toBe(mgr.userId);
    expect(await Notification.exists({ userId: ceo.userId, type: 'report.request.submitted' })).toBeTruthy();
    expect(await Notification.exists({ userId: mgr.userId, link: `/reports/${sent.body._id}` })).toBeTruthy();
    expect(
      (await request(app()).get(`/api/v1/hr/employee-reports/${sent.body._id}`).set(auth(ceo.token))).status,
    ).toBe(200);
    expect(
      (await request(app()).get(`/api/v1/hr/employee-reports/${sent.body._id}`).set(auth(b.token))).status,
    ).toBe(404);
    // The card no longer lists it.
    expect((await pending(a.token, 'executive')).body.items).toHaveLength(0);
  });

  it("a requester outside the report's department and team still reads the report he asked for", async () => {
    const { other, mgr, lead, c, b } = await setup();
    const r = await ask(mgr.token, { employeeUserId: c.userId, type: 'visit' });
    expect(r.status).toBe(201);
    // The employee moves to another department before answering — the test's own shortcut.
    await Employee.updateOne({ _id: c.employeeId }, { $set: { departmentId: other._id } });
    const sent = await submit(c.token, { requestId: r.body._id });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    // The direct manager receives it; the one who asked (not the direct manager) is told.
    expect(String((await EmployeeReport.findById(sent.body._id).lean())!.managerUserId)).toBe(lead.userId);
    expect(await Notification.exists({ userId: mgr.userId, type: 'report.request.submitted' })).toBeTruthy();
    expect(
      (await request(app()).get(`/api/v1/hr/employee-reports/${sent.body._id}`).set(auth(mgr.token))).status,
    ).toBe(200);
    expect(
      (await request(app()).get(`/api/v1/hr/employee-reports/${sent.body._id}`).set(auth(b.token))).status,
    ).toBe(404);
  });

  it('one reminder before the due date and one overdue notice, to the employee and the one who asked, never twice; an answered request is not reminded', async () => {
    const { ceo, a, b } = await setup();
    const soon = await ask(ceo.token, { employeeUserId: a.userId, type: 'visit', dueDate: day(1) });
    const late = await ask(ceo.token, { employeeUserId: b.userId, type: 'visit', dueDate: day(-2) });
    const answered = await ask(ceo.token, { employeeUserId: a.userId, type: 'weekly', dueDate: day(-3) });
    expect((await submit(a.token, { type: 'weekly', requestId: answered.body._id })).status).toBe(201);
    // Today's due date is not late yet.
    const today = await ask(ceo.token, { employeeUserId: b.userId, type: 'weekly', dueDate: day(0) });
    expect(
      (await pending(b.token)).body.items.find((i: { _id: string }) => i._id === today.body._id).overdue,
    ).toBe(false);
    expect(
      (await pending(b.token)).body.items.find((i: { _id: string }) => i._id === late.body._id).overdue,
    ).toBe(true);

    // The job runs at 06:00 Riyadh (core/jobs): a due date typed as a day is stored at 00:00 UTC (03:00 Riyadh), so a run
    // between 00:00 and 03:00 Riyadh would not yet reach tomorrow's due date within one day.
    const at = new Date(`${day(0)}T06:00:00+03:00`);
    const first = await runReportRequestReminders(at);
    expect(first.overdue).toBe(1);
    expect(first.dueSoon).toBeGreaterThanOrEqual(1);
    expect(await Notification.countDocuments({ userId: a.userId, type: 'report.request.due_soon' })).toBe(1);
    expect(await Notification.countDocuments({ userId: b.userId, type: 'report.request.overdue' })).toBe(1);
    expect(await Notification.countDocuments({ userId: ceo.userId, type: 'report.request.overdue' })).toBe(1);
    expect(await Notification.countDocuments({ userId: ceo.userId, type: 'report.request.due_soon' })).toBe(
      first.dueSoon,
    );
    // Never twice.
    expect(await runReportRequestReminders(at)).toEqual({ dueSoon: 0, overdue: 0 });
    expect(await Notification.countDocuments({ userId: a.userId, type: 'report.request.due_soon' })).toBe(1);
    // The answered one was never reminded.
    const done = await ReportRequest.findById(answered.body._id).lean();
    expect(done!.remindedOverdue).toBe(false);
    expect((await ReportRequest.findById(soon.body._id).lean())!.remindedDueSoon).toBe(true);
  });

  it('«a day before» is counted in Riyadh days: just after midnight a report due tomorrow is reminded, one due the day after is not', async () => {
    const { ceo, a } = await setup();
    const start = riyadhDayStartOf(day(0)).getTime();
    const plus = (n: number) => riyadhDate(new Date(start + n * 86_400_000 + 12 * 3_600_000));
    const tomorrow = await ask(ceo.token, { employeeUserId: a.userId, type: 'visit', dueDate: plus(1) });
    const later = await ask(ceo.token, { employeeUserId: a.userId, type: 'weekly', dueDate: plus(2) });
    expect(tomorrow.status, JSON.stringify(tomorrow.body)).toBe(201);
    expect(later.status, JSON.stringify(later.body)).toBe(201);
    // 00:07 in Riyadh: the clock is barely past midnight, the day is what counts.
    expect(await runReportRequestReminders(new Date(start + 7 * 60_000))).toEqual({ dueSoon: 1, overdue: 0 });
    expect((await ReportRequest.findById(tomorrow.body._id).lean())!.remindedDueSoon).toBe(true);
    expect((await ReportRequest.findById(later.body._id).lean())!.remindedDueSoon).toBe(false);
  });
});
