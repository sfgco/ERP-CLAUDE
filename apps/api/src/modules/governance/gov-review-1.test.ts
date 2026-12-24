import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { encrypt } from '../../core/auth/crypto';
import { Task } from '../../core/tasks/model';
import { riyadhDate } from '../../core/dates/businessDays';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import {
  dayFromToday,
  english,
  govApi as api,
  govFile,
  govSetup,
  messagesOf,
  sendTask,
  type GovFx,
} from '../../test/govFixtures';
import { Employee } from '../hr/model';
import { AttendanceDay } from '../hr/attendance.model';
import { DisciplinaryAction } from '../hr/performance.model';
import { GovApprovedAttachmentEvent } from './attachments.model';
import { GovTask } from './model';
import type { Id, FieldsOf } from '../../db';

/**
 * GOV-r — the reviewer's notes of 2026-12-20 on Governance and Oversight, items أ, ب, ج [GOV §1.3, §2; EP §16; DECISIONS
 * §34 «GOV-r»]:
 *  (أ) Governance has no team below it: «لوحة تحكم الفريق» of its members shows every department and employee, through
 *      Governance's own API;
 *  (ب) Governance reads no attendance, lateness or absence — not in its boards, not in its hub, not through HR's routes as
 *      a department manager or a direct manager — and sees the tasks done and not done of each department and employee
 *      and the count of warnings of each employee, never their details;
 *  (ج) the «الحوكمة» menu: one entry per category of «المرفقات الإدارية المعتمدة», for whoever reads a file in it.
 * Every name, number and text here is invented.
 */
let serial = 0;
async function employeeOf(
  fx: GovFx,
  who: keyof GovFx['u'],
  departmentId: Id,
  extra: Record<string, unknown> = {},
) {
  serial += 1;
  return Employee.create({
    employeeNumber: `GOVR-T-${serial}`,
    userId: fx.u[who]._id,
    firstNameAr: 'موظف',
    lastNameAr: `تجريبي ${serial}`,
    fullNameAr: `موظف تجريبي ${serial}`,
    gender: 'male',
    nationality: 'سعودي',
    identity: { type: 'national_id', numberEnc: encrypt(`20000000${serial}`) },
    workEmail: `${String(who)}.file@eayni.local`,
    mobile: '0500000023',
    departmentId,
    hireDate: new Date('2024-01-01'),
    ...extra,
  });
}
const WARNING_TEXT = 'تأخر متكرر عن موعد الدوام — وصف تجريبي';
async function warning(
  employee: { _id: Id; departmentId?: Id | null },
  issuedBy: Id,
  state: FieldsOf<typeof DisciplinaryAction>['state'],
  n: number,
) {
  return DisciplinaryAction.create({
    number: `DIS-GOVR-${n}`,
    employeeId: employee._id,
    departmentId: employee.departmentId,
    kind: 'warning_1',
    kindLabelAr: 'إنذار أول',
    payrollEffect: 'none',
    violationDate: dayFromToday(-10),
    description: WARNING_TEXT,
    issuedBy,
    state,
    stateEnteredAt: new Date(),
    ...(state === 'delivered' ? { deliveredAt: new Date() } : {}),
  });
}
const ATTENDANCE_KEYS = ['lateDays', 'absentDays', 'missingPunchDays'];
/** The attendance reports HR files under `hr.attendance.reports`, and the warnings report. */
const ATTENDANCE_REPORTS = [
  'hr.attendance_log',
  'hr.lateness_log',
  'hr.absence_log',
  'hr.hours_overtime',
  'hr.corrections',
  'hr.attendance_monthly_employee',
  'hr.attendance_totals',
];
const month = () => {
  const today = riyadhDate(new Date());
  return { first: `${today.slice(0, 8)}01`, today };
};

/** Reem (Sales) with a file, attendance days, a done and a late task, an approved Governance task and four actions. */
async function salesFacts(fx: GovFx) {
  const reem = await employeeOf(fx, 'reem', fx.dept.sales._id);
  const { first, today } = month();
  for (const [i, status] of (['late', 'absent'] as const).entries())
    await AttendanceDay.create({
      employeeId: reem._id,
      departmentId: fx.dept.sales._id,
      day: `${first.slice(0, 8)}0${i + 1}`,
      status,
      final: true,
      computedAt: new Date(),
    });
  await Task.create({
    number: 'TSK-GOVR-1',
    title: 'إعداد عرض سعر',
    assignerId: fx.u.sultan._id,
    assigneeId: fx.u.reem._id,
    departmentId: fx.dept.sales._id,
    status: 'done',
    completedAt: new Date(),
  });
  await Task.create({
    number: 'TSK-GOVR-2',
    title: 'متابعة عميل متأخرة',
    assignerId: fx.u.sultan._id,
    assigneeId: fx.u.reem._id,
    departmentId: fx.dept.sales._id,
    status: 'in_progress',
    dueAt: new Date(Date.now() - 2 * 86_400_000),
  });
  const done = await sendTask(fx);
  await GovTask.updateOne(
    { _id: done._id },
    {
      $set: {
        'assignees.0.state': 'approved',
        'assignees.0.approvedAt': new Date(),
        stage: 'completed',
        completedAt: new Date(),
      },
    },
  );
  await sendTask(fx, fx.t.ziad, { title: 'مهمة حوكمة مفتوحة' });
  // Two delivered actions count; a draft and a withdrawn one do not.
  for (const [n, state] of (['delivered', 'upheld', 'draft', 'withdrawn'] as const).entries())
    await warning(reem, fx.u.sultan._id, state, n + 1);
  return { reem, first, today };
}

describe('GOV-r (ب) — Governance reads no attendance and sees tasks done and not done and the count of warnings [DECISIONS §34 GOV-r]', () => {
  it('«لوحة الالتزام» per department: headcount, tasks done and not done, late work and the warnings count — no attendance', async () => {
    const fx = await govSetup();
    const { first, today } = await salesFacts(fx);
    for (const who of ['ziad', 'bassam', 'ceo'] as const) {
      const c = await api(fx.t[who]).get(`/governance/compliance?from=${first}&to=${today}`);
      expect(c.status, `${who} ${JSON.stringify(c.body)}`).toBe(200);
      const sales = c.body.items.find((x: { code: string }) => x.code === 'sales');
      expect(sales).toMatchObject({
        headcount: 1,
        tasksDone: 1,
        tasksOpen: 1,
        tasksLate: 1,
        govTasksDone: 1,
        govTasksOpen: 1,
        warnings: 2,
      });
      for (const row of c.body.items)
        for (const k of ATTENDANCE_KEYS) expect(row, `${who} ${k}`).not.toHaveProperty(k);
    }
    // Before the period, nothing is done; what is not done is counted now.
    const before = await api(fx.t.ziad).get('/governance/compliance?from=2020-01-01&to=2020-01-31');
    expect(before.body.items.find((x: { code: string }) => x.code === 'sales')).toMatchObject({
      tasksDone: 0,
      govTasksDone: 0,
      tasksOpen: 1,
    });
  });

  it('«الاطلاع على الموظفين»: each employee with his tasks done and not done and his warnings count — no attendance, no warning detail', async () => {
    const fx = await govSetup();
    const { first, today } = await salesFacts(fx);
    const e = await api(fx.t.hamad).get(
      `/governance/employees?departmentId=${fx.dept.sales._id}&from=${first}&to=${today}`,
    );
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(e.body).toMatchObject({ attendance: false, warnings: true });
    expect(e.body.items).toHaveLength(1);
    expect(e.body.items[0]).toMatchObject({
      tasksDone: 1,
      tasksOpen: 1,
      tasksLate: 1,
      govTasksDone: 1,
      govTasksOpen: 1,
      warnings: 2,
    });
    for (const k of ATTENDANCE_KEYS) expect(e.body.items[0]).not.toHaveProperty(k);
    const text = JSON.stringify(e.body);
    for (const v of [WARNING_TEXT, 'إنذار أول', 'warning_1', 'DIS-GOVR', 'violationDate', '0500000023'])
      expect(text, v).not.toContain(v);
  });

  it("Business Development's door keeps HR's attendance counts and gets no warnings count (its own reader)", async () => {
    const fx = await govSetup();
    const { first } = await salesFacts(fx);
    const bd = await makeDepartment('business_development', 'تطوير الأعمال');
    await makeUser('nawaf.r@eayni.local', [{ role: 'employee' }], {
      departmentId: bd._id,
      displayNameAr: 'نواف',
    });
    const e = await api(await loginAs('nawaf.r@eayni.local')).get(
      `/bd/employees?departmentId=${fx.dept.sales._id}&from=${first}&to=${first.slice(0, 8)}28`,
    );
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(e.body).toMatchObject({ attendance: true, warnings: false });
    expect(e.body.items[0]).toMatchObject({ lateDays: 1, absentDays: 1 });
    expect(e.body.items[0]).not.toHaveProperty('warnings');
  });

  it('the hub lists and runs no attendance report and no warnings report; the other HR reports stay', async () => {
    const fx = await govSetup();
    await makeDepartment('hr', 'الموارد البشرية');
    await salesFacts(fx);
    const list = await api(fx.t.ziad).get('/governance/reports?department=hr');
    expect(list.status).toBe(200);
    const keys = list.body.items.map((r: { resource: string }) => r.resource);
    for (const r of [...ATTENDANCE_REPORTS, 'hr.discipline']) expect(keys, r).not.toContain(r);
    for (const r of ['employees', 'hr.requests', 'hr.leave_balances']) expect(keys, r).toContain(r);
    for (const r of ATTENDANCE_REPORTS) {
      const run = await api(fx.t.bassam).post(`/governance/reports/${r}`, { format: 'preview', filters: {} });
      expect(run.status, r).toBe(404);
      expect(run.body.error.message, r).toBe(
        'هذا التقرير لا يُعرض للحوكمة: الحوكمة والرقابة لا تطّلع على الحضور والانصراف والتأخير',
      );
    }
    const warnings = await api(fx.t.ziad).post('/governance/reports/hr.discipline', {
      format: 'xlsx',
      filters: {},
    });
    expect(warnings.status).toBe(404);
    expect(warnings.body.error.message).toBe(
      'هذا التقرير لا يُعرض للحوكمة: يظهر للحوكمة عدد الإنذارات لكل موظف فقط، دون تفاصيلها',
    );
    // Legal's reports keep their own reason.
    expect((await api(fx.t.ziad).post('/governance/reports/users', {})).body.error.message).toBe(
      'هذا التقرير لا يُعرض للحوكمة: طلبات الشؤون القانونية وسجل الحسابات خارج الاطلاع',
    );
    const hr = await api(fx.t.ziad).get('/governance/departments/hr');
    expect(
      hr.body.reports
        .map((r: { resource: string }) => r.resource)
        .filter((r: string) => ATTENDANCE_REPORTS.includes(r) || r === 'hr.discipline'),
    ).toEqual([]);
  });

  it("HR's routes refuse Governance anyone's attendance — as a department manager and as a direct manager; its own days stay; Sales is unchanged", async () => {
    const fx = await govSetup();
    const bassamFile = await employeeOf(fx, 'bassam', fx.dept.governance._id);
    const ziadFile = await employeeOf(fx, 'ziad', fx.dept.governance._id, {
      directManagerId: bassamFile._id,
    });
    const reemFile = await employeeOf(fx, 'reem', fx.dept.sales._id);
    const { first, today } = month();
    await AttendanceDay.create({
      employeeId: ziadFile._id,
      departmentId: fx.dept.governance._id,
      day: first,
      status: 'late',
      final: true,
      computedAt: new Date(),
    });
    // The Governance manager — his department's manager and ziad's direct manager — reads no one's days but his own.
    const mine = await api(fx.t.bassam).get(`/hr/attendance/days?from=${first}&to=${today}`);
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(
      mine.body.items.filter((d: { employeeId: string }) => String(d.employeeId) !== String(bassamFile._id)),
    ).toEqual([]);
    for (const path of [
      `/hr/attendance/days?employeeId=${ziadFile._id}&from=${first}&to=${today}`,
      `/hr/attendance/punches?employeeId=${ziadFile._id}`,
    ]) {
      const res = await api(fx.t.bassam).get(path);
      expect(res.status, path).toBe(404);
      expect(messagesOf(res.body).filter(english)).toEqual([]);
    }
    expect((await api(fx.t.ziad).get(`/hr/attendance/days?employeeId=${reemFile._id}`)).status).toBe(404);
    // No attendance report through the export builder.
    const exp = await api(fx.t.bassam).post('/export', {
      resource: 'hr.attendance_log',
      fields: ['day'],
      format: 'preview',
    });
    expect(exp.status).toBe(403);
    // The grants the screens read are the same narrowed ones.
    const me = await request(testApp()).get('/api/v1/auth/me').set(auth(fx.t.bassam));
    expect(me.status).toBe(200);
    const perms = me.body.user.permissions as { resource: string; scope: string }[];
    expect(perms.find((p) => p.resource === 'hr.attendance')?.scope).toBe('own');
    expect(perms.find((p) => p.resource === 'hr.attendance.reports')).toBeUndefined();
    // His own screen still answers.
    expect((await api(fx.t.bassam).get('/hr/attendance/me')).status).toBe(200);
    // His other duties as a department and direct manager are untouched: ziad's file and his HR requests.
    expect((await api(fx.t.bassam).get(`/hr/employees/${ziadFile._id}`)).status).toBe(200);
    // Sales' manager still reads his department's days; his grants are not narrowed.
    expect(
      (await api(fx.t.sultan).get(`/hr/attendance/days?employeeId=${reemFile._id}&from=${first}&to=${today}`))
        .status,
    ).toBe(200);
    const sultan = (await request(testApp()).get('/api/v1/auth/me').set(auth(fx.t.sultan))).body.user
      .permissions as { resource: string; scope: string }[];
    expect(sultan.find((p) => p.resource === 'hr.attendance')?.scope).toBe('department');
    expect(sultan.find((p) => p.resource === 'hr.attendance.reports')?.scope).toBe('department');
  });
});

describe('GOV-r (أ) — «لوحة تحكم الفريق» of Governance is the whole organisation [DECISIONS §34 GOV-r]', () => {
  it("a member with no team reads every department and every employee through Governance's API; no one else does", async () => {
    const fx = await govSetup();
    await employeeOf(fx, 'reem', fx.dept.sales._id);
    await employeeOf(fx, 'rashed', fx.dept.ops._id);
    await employeeOf(fx, 'hamad', fx.dept.governance._id);
    // ziad has no direct report and manages no department: «فريقي» is empty, Governance's door is the organisation.
    expect((await api(fx.t.ziad).get('/hr/team')).body.items).toEqual([]);
    const meta = await api(fx.t.ziad).get('/governance/meta');
    expect(meta.body.member).toBe(true);
    const everyone = await api(fx.t.ziad).get('/governance/employees?limit=100');
    expect(everyone.status).toBe(200);
    expect(everyone.body.items.map((e: { departmentNameAr: string }) => e.departmentNameAr).sort()).toEqual(
      ['التشغيل', 'الحوكمة والرقابة', 'المبيعات'].sort(),
    );
    const depts = await api(fx.t.ziad).get('/governance/compliance');
    expect(depts.body.items.map((d: { code: string }) => d.code).sort()).toEqual([
      'governance',
      'ops',
      'sales',
    ]);
    expect(depts.body.items.find((d: { code: string }) => d.code === 'ops')).toMatchObject({ headcount: 1 });
    // The organisation's view is no one else's: a department manager, staff and the system admin are refused.
    for (const who of ['sultan', 'reem', 'rashed', 'admin'] as const) {
      expect((await api(fx.t[who]).get('/governance/employees')).status, who).toBe(403);
      expect((await api(fx.t[who]).get('/governance/compliance')).status, who).toBe(403);
      expect((await api(fx.t[who]).get('/governance/meta')).body.member, who).toBe(false);
    }
    // No personal field reaches the board.
    const text = JSON.stringify(everyone.body);
    for (const v of ['0500000023', 'file@eayni.local', 'workEmail', 'mobile', 'identity'])
      expect(text, v).not.toContain(v);
  });
});

describe('GOV-r (ج) — the «الحوكمة» menu over «المرفقات الإدارية المعتمدة» [DECISIONS §34 GOV-r]', () => {
  const upload = async (fx: GovFx, extra: Record<string, unknown>) => {
    const res = await api(fx.t.ziad).post('/governance/attachments', {
      title: 'لائحة تجريبية',
      category: 'regulations',
      audience: 'all',
      departmentIds: [],
      fileId: await govFile(fx.u.ziad, 'ملف.pdf'),
      ...extra,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { _id: string; version: number };
  };
  const library = async (fx: GovFx, who: keyof GovFx['u']) =>
    (await api(fx.t[who]).get('/governance/meta')).body.library as string[];

  it('the keepers find the five categories; every other employee the categories holding a file shared with his department', async () => {
    const fx = await govSetup();
    const all = ['regulations', 'policies', 'bylaws', 'financial_statements', 'surveys', 'procedures', 'manuals'];
    for (const who of ['ziad', 'bassam', 'ceo'] as const) expect(await library(fx, who), who).toEqual(all);
    for (const who of ['reem', 'rashed', 'sultan', 'admin'] as const)
      expect(await library(fx, who), who).toEqual([]);
    await upload(fx, {
      title: 'سياسة المبيعات',
      category: 'policies',
      audience: 'departments',
      departmentIds: [String(fx.dept.sales._id)],
    });
    expect(await library(fx, 'reem')).toEqual(['policies']);
    expect(await library(fx, 'sultan')).toEqual(['policies']);
    expect(await library(fx, 'rashed')).toEqual([]);
    await upload(fx, { title: 'استبيان رضا الموظفين', category: 'surveys' });
    expect(await library(fx, 'reem')).toEqual(['policies', 'surveys']);
    expect(await library(fx, 'rashed')).toEqual(['surveys']);
    // An account with no department reads nothing.
    expect(await library(fx, 'admin')).toEqual([]);
  });

  it('each entry lists the names of its category the reader may read; a name opens its file, and the download is logged', async () => {
    const fx = await govSetup();
    const policy = await upload(fx, {
      title: 'سياسة المبيعات',
      category: 'policies',
      audience: 'departments',
      departmentIds: [String(fx.dept.sales._id)],
    });
    await upload(fx, { title: 'لائحة الموارد البشرية', category: 'regulations' });
    const mine = await api(fx.t.reem).get('/governance/attachments?category=policies&limit=100');
    expect(mine.status).toBe(200);
    expect(mine.body.items.map((r: { title: string }) => r.title)).toEqual(['سياسة المبيعات']);
    expect(
      (await api(fx.t.reem).get('/governance/attachments?category=regulations&limit=100')).body.items.map(
        (r: { title: string }) => r.title,
      ),
    ).toEqual(['لائحة الموارد البشرية']);
    const file = await api(fx.t.reem).get(`/governance/attachments/${policy._id}/versions/1/url`);
    expect(file.status, JSON.stringify(file.body)).toBe(200);
    expect(
      await GovApprovedAttachmentEvent.countDocuments({ attachmentId: policy._id, type: 'downloaded' }),
    ).toBe(1);
    // Operations reads none of Sales' policies: the list is empty and the file answers 404, unlogged.
    expect(
      (await api(fx.t.rashed).get('/governance/attachments?category=policies&limit=100')).body.items,
    ).toEqual([]);
    expect((await api(fx.t.rashed).get(`/governance/attachments/${policy._id}/versions/1/url`)).status).toBe(
      404,
    );
    expect(
      await GovApprovedAttachmentEvent.countDocuments({ attachmentId: policy._id, type: 'downloaded' }),
    ).toBe(1);
    // Every refusal is in Arabic.
    const bad = await api(fx.t.reem).get('/governance/attachments?category=nothing');
    expect(bad.status).toBe(400);
    expect(messagesOf(bad.body).filter(english)).toEqual([]);
  });
});
