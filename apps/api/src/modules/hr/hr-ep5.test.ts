import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { activateAccount, auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { User } from '../../core/auth/model';
import { upload } from '../../test/salesFixtures';
import { Ticket } from '../tickets/model';
import { Employee } from './model';

/**
 * Portal slice EP5 — «مهامي» and «لوحة تحكم الفريق» [EP §5.3, §9, §10, §14; DECISIONS §40 Q1, Q19]: my secondments
 * with their report state, the team's (direct reports; a department manager's department), and the open tickets
 * assigned to me among «أعمال مسندة إليّ من الأقسام». Every name here is invented.
 */
const app = () => testApp();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const ops = await makeDepartment('ops', 'التشغيل');
  const sales = await makeDepartment('sales', 'المبيعات');
  await makeUser('hr@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
  const hr = await loginAs('hr@eayni.local');
  let n = 0;
  const mk = async (email: string, first: string, departmentId: string, directManagerId?: string) => {
    const r = await request(app())
      .post('/api/v1/hr/employees')
      .set(auth(hr))
      .send({
        firstNameAr: first,
        lastNameAr: 'القحطاني',
        gender: 'male',
        nationality: 'سعودي',
        workEmail: email,
        identity: { type: 'national_id', number: `10${String(70000000 + ++n).padStart(8, '0')}` },
        hireDate: '2024-01-10',
        departmentId,
        directManagerId,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return {
      employeeId: r.body._id as string,
      userId: r.body.userId as string,
      token: await activateAccount(email, r.body.temporaryPassword),
    };
  };
  const mgr = await mk('mgr5@eayni.local', 'سعد', String(ops._id));
  const a = await mk('a5@eayni.local', 'علي', String(ops._id), mgr.employeeId);
  const b = await mk('b5@eayni.local', 'بدر', String(ops._id), mgr.employeeId);
  const outsider = await mk('o5@eayni.local', 'نايف', String(sales._id));
  const deptMgr = await mk('dm5@eayni.local', 'خالد', String(ops._id));
  await User.updateOne(
    { _id: deptMgr.userId },
    { $push: { roles: { role: 'department_manager', departmentId: ops._id } } },
  );
  // a: a mission that ended two days ago, no report yet; and one before it, reported.
  await Employee.updateOne(
    { _id: a.employeeId },
    {
      $set: {
        secondment: {
          destination: 'فرع جدة',
          startDate: daysAgo(12),
          endDate: daysAgo(2),
          remindersSent: [1],
        },
        secondmentHistory: [
          {
            destination: 'فرع الدمام',
            startDate: daysAgo(90),
            endDate: daysAgo(80),
            reportedAt: daysAgo(79),
          },
        ],
      },
    },
  );
  // b: no secondment at all; outsider: a running mission in another department.
  await Employee.updateOne(
    { _id: outsider.employeeId },
    {
      $set: {
        secondment: {
          destination: 'فرع أبها',
          startDate: daysAgo(1),
          endDate: new Date(Date.now() + 10 * 86_400_000),
        },
      },
    },
  );
  return { ops, sales, mgr, a, b, outsider, deptMgr, hr };
}

describe('Portal EP5 — «تقارير الانتداب» and the tickets work source [EP §5.3, §10, §14; DECISIONS §40 Q19]', () => {
  it('«مهامي» › «تقارير الانتداب»: my current and past secondments, each with its report state; the upload moves the state', async () => {
    const fx = await setup();
    const mine = await request(app()).get('/api/v1/hr/me/secondments').set(auth(fx.a.token));
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body.canUpload).toBe(true);
    expect(mine.body.items).toMatchObject([
      { current: true, destination: 'فرع جدة', reportState: 'due', remindersSent: [1] },
      { current: false, destination: 'فرع الدمام', reportState: 'reported', remindersSent: [] },
    ]);
    // Someone with no secondment: an empty list, no upload.
    const none = await request(app()).get('/api/v1/hr/me/secondments').set(auth(fx.b.token));
    expect(none.body).toEqual({ items: [], canUpload: false });
    // A running mission is «جارٍ».
    const running = await request(app()).get('/api/v1/hr/me/secondments').set(auth(fx.outsider.token));
    expect(running.body.items[0]).toMatchObject({ reportState: 'running' });

    const attachmentId = await upload(fx.a.token, 'report.pdf');
    const up = await request(app())
      .post('/api/v1/hr/me/secondment-report')
      .set(auth(fx.a.token))
      .send({ attachmentId, notes: 'تقرير المهمة' });
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    const after = await request(app()).get('/api/v1/hr/me/secondments').set(auth(fx.a.token));
    expect(after.body.items[0]).toMatchObject({
      current: true,
      reportState: 'reported',
      reportAttachmentId: attachmentId,
      reportNotes: 'تقرير المهمة',
    });
  });

  it('«لوحة تحكم الفريق» › «تقارير الانتداب»: the direct manager sees his reports, a department manager his department, others nothing', async () => {
    const fx = await setup();
    const team = await request(app()).get('/api/v1/hr/team/secondments').set(auth(fx.mgr.token));
    expect(team.status, JSON.stringify(team.body)).toBe(200);
    expect(team.body.items.map((i: { employeeId: string }) => i.employeeId)).toEqual([fx.a.employeeId]);
    expect(team.body.items[0].secondments.map((s: { reportState: string }) => s.reportState)).toEqual([
      'due',
      'reported',
    ]);
    // The department manager: the department's employees with a secondment, never another department's.
    const dept = await request(app()).get('/api/v1/hr/team/secondments').set(auth(fx.deptMgr.token));
    expect(dept.body.items.map((i: { employeeId: string }) => i.employeeId)).toEqual([fx.a.employeeId]);
    // An employee with no team: nothing.
    const plain = await request(app()).get('/api/v1/hr/team/secondments').set(auth(fx.b.token));
    expect(plain.status).toBe(200);
    expect(plain.body.items).toEqual([]);
    // The direct manager opens the report file and nothing else of the file (DECISIONS §19).
    const attachmentId = await upload(fx.a.token, 'report.pdf');
    await request(app()).post('/api/v1/hr/me/secondment-report').set(auth(fx.a.token)).send({ attachmentId });
    const again = await request(app()).get('/api/v1/hr/team/secondments').set(auth(fx.mgr.token));
    expect(again.body.items[0].secondments[0]).toMatchObject({
      reportState: 'reported',
      reportAttachmentId: attachmentId,
    });
    expect(
      (await request(app()).get(`/api/v1/files/${attachmentId}/url`).set(auth(fx.mgr.token))).status,
    ).toBe(200);
  });

  it('«أعمال مسندة إليّ من الأقسام» lists the open tickets assigned to me, never a closed one or another’s', async () => {
    const fx = await setup();
    const base = {
      requesterUserId: fx.b.userId,
      departmentId: fx.ops._id,
      departmentCode: 'ops',
      workflowType: 'ticket',
      type: 'issue' as const,
      body: 'وصف تجريبي',
      stateEnteredAt: new Date(),
    };
    await Ticket.create([
      {
        ...base,
        number: 'TCK-2026-90001',
        subject: 'عطل في الطابعة',
        assigneeId: fx.a.userId,
        state: 'in_progress',
        dueAt: daysAgo(1),
      },
      { ...base, number: 'TCK-2026-90002', subject: 'طلب مغلق', assigneeId: fx.a.userId, state: 'closed' },
      { ...base, number: 'TCK-2026-90003', subject: 'لغيري', assigneeId: fx.mgr.userId, state: 'new' },
    ]);
    const related = await request(app()).get('/api/v1/tasks/related').set(auth(fx.a.token));
    expect(related.status, JSON.stringify(related.body)).toBe(200);
    const tickets = related.body.items.filter((i: { source: string }) => i.source === 'ticket');
    expect(tickets).toHaveLength(1);
    expect(tickets[0]).toMatchObject({
      number: 'TCK-2026-90001',
      titleAr: 'عطل في الطابعة',
      late: true,
      link: expect.stringMatching(/^\/tickets\//),
    });
    expect(tickets[0].stateAr).not.toBe('in_progress');
    expect(tickets[0].kindAr).toContain('حل مشكلة');
  });
});
