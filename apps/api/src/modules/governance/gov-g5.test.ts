import { describe, expect, it } from 'vitest';
import { encrypt } from '../../core/auth/crypto';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Task } from '../../core/tasks/model';
import { riyadhDate } from '../../core/dates/businessDays';
import { Employee } from '../hr/model';
import { AttendanceDay } from '../hr/attendance.model';
import { ItProject } from '../it/projects.model';
import { dayFromToday, english, govApi as api, govSetup, messagesOf, sendTask, type GovFx } from '../../test/govFixtures';
import { GovNote, GovTask } from './model';
import { runLateWork } from './lateWork';

/**
 * Governance g5 [GOV §1.1, §1.2, §1.3, §1.6, §1.11, §2; answer b; DECISIONS §34 Q20–Q23]: the read-only hub with its
 * confidentiality rules, both dashboards, the late-work alert, the log and its exports, the executive's view. Every name,
 * number and text here is invented.
 */
const MOBILE = '0500000017';
async function employeeOf(fx: GovFx, who: 'reem' | 'majed', n: number) {
  return Employee.create({
    employeeNumber: `GOV-T-${n}`,
    userId: fx.u[who]._id,
    firstNameAr: 'موظف',
    lastNameAr: `تجريبي ${n}`,
    fullNameAr: `موظف تجريبي ${n}`,
    gender: 'female',
    nationality: 'سعودي',
    identity: { type: 'national_id', numberEnc: encrypt(`10000000${n}`) },
    workEmail: `${who}@eayni.local`,
    mobile: MOBILE,
    departmentId: fx.dept.sales._id,
    hireDate: new Date('2024-01-01'),
  });
}
const lateCoreTask = (fx: GovFx, n = 1) =>
  Task.create({ number: `TSK-GOV-${n}`, title: 'متابعة عرض سعر متأخرة', assignerId: fx.u.sultan._id, assigneeId: fx.u.reem._id, departmentId: fx.dept.sales._id, status: 'in_progress', dueAt: new Date(Date.now() - 2 * 86_400_000) });

describe('GOV g5 — the read-only hub and its confidentiality [GOV §1.1, §2; answer b; Q22, Q23]', () => {
  it('every department\'s reports are listed except Legal\'s and the accounts; personal columns are left out, salaries stay', async () => {
    const fx = await govSetup();
    const res = await api(fx.t.ziad).get('/governance/reports');
    expect(res.status).toBe(200);
    const items = res.body.items as { resource: string; departmentCode: string; fields: { key: string }[]; omitted: number }[];
    const keys = items.map((r) => r.resource);
    for (const k of ['employees', 'hr.requests', 'fin.report.revenue', 'ops.report.visits', 'cs.report.conversations', 'procurement.report.requests', 'it.report.projects', 'gov.tasks']) expect(keys, k).toContain(k);
    expect(keys.filter((k) => k.startsWith('legal.') || k === 'users')).toEqual([]);
    const emp = items.find((r) => r.resource === 'employees')!;
    const fk = emp.fields.map((f) => f.key);
    for (const k of ['mobile', 'workEmail', 'identityType', 'identityExpiry', 'birthDate', 'identity.number', 'religion']) expect(fk, k).not.toContain(k);
    expect(fk).toEqual(expect.arrayContaining(['fullNameAr', 'departmentName', 'positionName', 'status', 'basicSalaryHalalas']));
    expect(emp.omitted).toBeGreaterThanOrEqual(7);
    for (const r of items) expect(r.fields.filter((f) => /phone|mobile|email|iban|bank|address|birth|religion|identity|iqama|passport/i.test(f.key)), r.resource).toEqual([]);
    const cs = items.find((r) => r.resource === 'cs.report.conversations')!;
    expect(cs.fields.filter((f) => /summary|body|message|text|details|notes?$/i.test(f.key))).toEqual([]);
    expect((await api(fx.t.ziad).get('/governance/reports?department=hr')).body.items.every((r: { departmentCode: string }) => r.departmentCode === 'hr')).toBe(true);
  });

  it('a report runs read-only with no personal value in it, every run audited; the module screens and the core export still refuse Governance', async () => {
    const fx = await govSetup();
    await employeeOf(fx, 'reem', 1);
    const run = await api(fx.t.ziad).post('/governance/reports/employees', {});
    expect(run.status, JSON.stringify(run.body)).toBe(200);
    expect(run.body.total).toBe(1);
    expect(run.body.header).toContain('الاسم');
    const text = JSON.stringify(run.body);
    for (const v of [MOBILE, 'reem@eayni.local', '100000001', 'الجوال', 'رقم الهوية']) expect(text, v).not.toContain(v);
    expect(await AuditLog.countDocuments({ resource: 'governance.hub', action: 'view', 'meta.report': 'employees' })).toBe(1);
    // Asking for a personal column is refused by name; Legal's reports and the accounts do not exist for Governance.
    const personal = await api(fx.t.ziad).post('/governance/reports/employees', { fields: ['fullNameAr', 'mobile'] });
    expect(personal.status).toBe(400);
    expect(messagesOf(personal.body)).toContain('هذا الحقل من البيانات الشخصية ولا يُعرض للحوكمة: الجوال');
    for (const r of ['legal.report.requests', 'users']) {
      const x = await api(fx.t.ziad).post(`/governance/reports/${r}`, {});
      expect(x.status, r).toBe(404);
      expect(x.body.error.message).toBe('هذا التقرير لا يُعرض للحوكمة: طلبات الشؤون القانونية وسجل الحسابات خارج الاطلاع');
    }
    const xlsx = await api(fx.t.ziad).post('/governance/reports/employees', { format: 'xlsx' });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect(await AuditLog.countDocuments({ resource: 'governance.hub', action: 'export', 'meta.report': 'employees' })).toBe(1);
    const pdf = await api(fx.t.ziad).post('/governance/reports/employees', { format: 'pdf' });
    expect(pdf.status).toBe(200);
    expect(pdf.text).toContain('دون البيانات الشخصية');
    expect(pdf.text).not.toContain(MOBILE);
    // Governance's roles hold no grant on another module: its screens and the core export answer 403 as before.
    for (const path of ['/finance/expenses', '/finance/dashboard', '/ops/dashboard']) expect((await api(fx.t.ziad).get(path)).status, path).toBe(403);
    expect((await api(fx.t.ziad).post('/export', { resource: 'employees', fields: ['fullNameAr'] })).status).toBe(403);
  });

  it('the departments and the employees: facts only, no phone, address, identity or bank', async () => {
    const fx = await govSetup();
    await employeeOf(fx, 'reem', 2);
    await lateCoreTask(fx);
    const list = await api(fx.t.hamad).get('/governance/departments');
    expect(list.status).toBe(200);
    const sales = list.body.items.find((d: { code: string }) => d.code === 'sales');
    expect(sales).toMatchObject({ nameAr: 'المبيعات', headcount: 1, tasksOpen: 1, tasksLate: 1 });
    expect(sales.reports).toBeGreaterThan(0);
    const one = await api(fx.t.hamad).get('/governance/departments/sales');
    expect(one.status).toBe(200);
    expect(one.body.reports.every((r: { departmentCode: string }) => r.departmentCode === 'sales')).toBe(true);
    expect((await api(fx.t.hamad).get('/governance/departments/nowhere')).status).toBe(404);
    const emps = await api(fx.t.hamad).get(`/governance/employees?departmentId=${fx.dept.sales._id}`);
    expect(emps.status).toBe(200);
    expect(emps.body.items).toHaveLength(1);
    expect(emps.body.items[0]).toMatchObject({ fullNameAr: 'موظف تجريبي 2', departmentNameAr: 'المبيعات', statusAr: 'على رأس العمل', tasksLate: 1 });
    const text = JSON.stringify(emps.body);
    for (const v of [MOBILE, 'reem@eayni.local', 'mobile', 'identity', 'iban', 'address', 'workEmail']) expect(text, v).not.toContain(v);
    expect(await AuditLog.countDocuments({ resource: 'governance.employees', action: 'view' })).toBe(1);
  });
});

describe('GOV g5 — who reads [GOV §1, §2; Q21]', () => {
  it('Governance and the executive read; anyone else is refused before the query is read; the executive writes nothing', async () => {
    const fx = await govSetup();
    const reads = ['/governance/dashboard?period=bad', '/governance/compliance?from=bad', '/governance/departments', '/governance/departments/sales', '/governance/employees?limit=0', '/governance/reports', '/governance/log?type=zzz'];
    for (const who of ['reem', 'sultan', 'rashed', 'admin'] as const) {
      for (const path of reads) {
        const res = await api(fx.t[who]).get(path);
        expect(res.status, `${who} ${path}`).toBe(403);
        expect(messagesOf(res.body).filter(english)).toEqual([]);
      }
      expect((await api(fx.t[who]).post('/governance/reports/employees', { format: 'zzz' })).status, who).toBe(403);
    }
    for (const path of ['/governance/dashboard', '/governance/compliance', '/governance/departments', '/governance/employees', '/governance/reports', '/governance/log']) expect((await api(fx.t.ceo).get(path)).status, path).toBe(200);
    expect((await api(fx.t.ceo).post('/governance/reports/employees', {})).status).toBe(200);
    for (const path of ['/governance/tasks', '/governance/notes', '/governance/notices', '/governance/targets']) expect((await api(fx.t.ceo).post(path, {})).status, path).toBe(403);
  });

  it('wrong input is answered in Arabic only, field by field', async () => {
    const fx = await govSetup();
    const cases: [string, string][] = [
      ['/governance/log?type=zzz&from=2026&late=maybe&page=0', 'النوع: مهمة أو إشعار أو ملاحظة رقابية أو إجراء تصحيحي'],
      ['/governance/dashboard?period=2026-13', 'الفترة شهر (سنة-شهر) أو ربع سنة (سنة-Q1) أو سنة'],
      ['/governance/compliance?from=1-1-2026', 'من تاريخ بصيغة سنة-شهر-يوم'],
      ['/governance/employees?departmentId=x&limit=500', 'الإدارة غير صالحة'],
    ];
    for (const [path, expected] of cases) {
      const res = await api(fx.t.ziad).get(path);
      expect(res.status, path).toBe(400);
      const msgs = messagesOf(res.body);
      expect(msgs, path).toContain(expected);
      expect(msgs.filter(english), path).toEqual([]);
    }
    const body = await api(fx.t.ziad).post('/governance/reports/employees', { fields: 'x', format: 'doc', limit: 0, filters: 'y' });
    expect(body.status).toBe(400);
    expect(messagesOf(body.body)).toEqual(expect.arrayContaining(['الحقول قائمة', 'صيغة التقرير: معاينة أو Excel أو PDF', 'عدد الصفوف من 1', 'عوامل التصفية كائن']));
    expect(messagesOf(body.body).filter(english)).toEqual([]);
    const range = await api(fx.t.ziad).get('/governance/compliance?from=2026-12-10&to=2026-12-01');
    expect(range.status).toBe(400);
    expect(messagesOf(range.body)).toContain('إلى تاريخ لا يسبق من تاريخ');
  });
});

describe('GOV g5 — the dashboards [GOV §1.2, §1.3]', () => {
  it('«لوحة الأداء»: each Governance card equals the list it opens; the target counts equal the targets list', async () => {
    const fx = await govSetup();
    await sendTask(fx);
    const late = await sendTask(fx, fx.t.ziad, { title: 'مهمة متأخرة' });
    await GovTask.updateOne({ _id: late._id }, { dueDate: dayFromToday(-3) });
    await lateCoreTask(fx);
    const d = await api(fx.t.ziad).get('/governance/dashboard');
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.period).toBe(riyadhDate(new Date()).slice(0, 7));
    const card = (section: string, key: string) => (d.body[section] as { key: string; value: number; link: string; unit: string }[]).find((c) => c.key === key)!;
    for (const [key, status] of [['govTasksNew', 'new'], ['govTasksInProgress', 'in_progress'], ['govTasksLate', 'late'], ['govTasksCompleted', 'completed']] as const) {
      const list = await api(fx.t.ziad).get(`/governance/tasks?status=${status}&limit=1`);
      expect(card('governance', key).value, key).toBe(list.body.total);
      expect(card('governance', key).link).toBe(`/governance/tasks?status=${status}`);
    }
    expect(card('governance', 'govTasksLate').value).toBe(1);
    expect(card('administrative', 'tasksLate').value).toBe(1);
    const targets = await api(fx.t.ziad).get(`/governance/targets?period=${d.body.period}`);
    for (const s of ['below', 'achieved', 'exceeded', 'no_data', 'no_source']) expect(card('targets', `target_${s}`).value, s).toBe(targets.body.counts[s]);
    for (const key of ['revenue', 'expensesPaid', 'receivable', 'payable']) expect(typeof card('financial', key).value, key).toBe('number');
    expect(card('operational', 'weightKg').link).toBe('/governance/departments/ops?report=ops.report.weights');
    const quarter = await api(fx.t.ceo).get(`/governance/dashboard?period=${d.body.period.slice(0, 4)}-Q1`);
    expect(quarter.status).toBe(200);
    expect(quarter.body.periodAr).toMatch(/^الربع الأول/);
    expect(card('operational', 'csResponse').unit).toBe('hours');
  });

  it('«لوحة الالتزام»: per department and per employee — late work, open notes and unread notices; no attendance (GOV-r (b))', async () => {
    const fx = await govSetup();
    const emp = await employeeOf(fx, 'reem', 3);
    const late = await sendTask(fx);
    await GovTask.updateOne({ _id: late._id }, { dueDate: dayFromToday(-1) });
    await lateCoreTask(fx);
    const note = await api(fx.t.ziad).post('/governance/notes', { departmentId: String(fx.dept.sales._id), kind: 'administrative', title: 'تأخر تحديث السجلات', description: 'سجلات غير محدثة' });
    await api(fx.t.ziad).post(`/governance/notes/${note.body._id}/actions`, { responsibleUserId: String(fx.u.reem._id), required: 'تحديث السجلات', deadline: dayFromToday(5) });
    await GovNote.updateOne({ _id: note.body._id }, { $set: { 'actions.0.deadline': dayFromToday(-2) } });
    await api(fx.t.ziad).post('/governance/notices', { recipientKind: 'employee', recipientUserIds: [String(fx.u.reem._id)], title: 'تنبيه تجريبي', body: 'نص تنبيه تجريبي', type: 'alert' });
    const today = riyadhDate(new Date());
    const first = `${today.slice(0, 8)}01`;
    // HR's computed days (one per day; the unique key is employee + day): one late, one absent, one closed day with a
    // missing punch, and one missing punch of a day not yet closed. Governance reads none of them (DECISIONS §34 GOV-r (b)).
    const days = [['late', true], ['absent', true], ['missing_out', true], ['missing_in', false]] as const;
    for (const [i, [status, final]] of days.entries()) await AttendanceDay.create({ employeeId: emp._id, departmentId: fx.dept.sales._id, day: `${first.slice(0, 8)}0${i + 1}`, status, final, computedAt: new Date() });
    const c = await api(fx.t.ziad).get(`/governance/compliance?from=${first}&to=${today.slice(0, 8)}28`);
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const sales = c.body.items.find((x: { code: string }) => x.code === 'sales');
    expect(sales).toMatchObject({ govTasksLate: 1, actionsLate: 1, notesOpen: 1, unreadNotices: 1, tasksLate: 1 });
    for (const k of ['lateDays', 'absentDays', 'missingPunchDays']) expect(sales).not.toHaveProperty(k);
    const gov = c.body.items.find((x: { code: string }) => x.code === 'governance');
    expect(gov).toMatchObject({ govTasksLate: 0, actionsLate: 0 });
    // The late Governance task of the compliance board is the one the tasks list shows for that department.
    expect((await api(fx.t.ziad).get(`/governance/tasks?status=late&departmentId=${fx.dept.sales._id}`)).body.total).toBe(sales.govTasksLate);
    const e = await api(fx.t.ziad).get(`/governance/employees?departmentId=${fx.dept.sales._id}&from=${first}&to=${today.slice(0, 8)}28`);
    expect(e.body.items[0]).toMatchObject({ govTasksOpen: 1, govTasksLate: 1, actionsOpen: 1, actionsLate: 1, tasksLate: 1, unreadNotices: 1, warnings: 0 });
    for (const k of ['lateDays', 'absentDays', 'missingPunchDays']) expect(e.body.items[0]).not.toHaveProperty(k);
  });
});

describe('GOV g5 — «تنبيه تأخر تنفيذ المهام والمشاريع» [GOV §1.6; Q20]', () => {
  it('Governance is told once of each task or project that has newly passed its date', async () => {
    const fx = await govSetup();
    await lateCoreTask(fx);
    await ItProject.create({ number: 'ITP-T-1', nameAr: 'مشروع تجريبي متأخر', description: 'وصف تجريبي', managerUserId: fx.u.admin._id, startDate: dayFromToday(-30), dueDate: dayFromToday(-1), state: 'in_progress' });
    const first = await runLateWork();
    expect(first.alerted).toBe(2);
    for (const who of ['bassam', 'ziad', 'hamad'] as const) expect(await Notification.countDocuments({ type: 'gov.late_work', userId: fx.u[who]._id }), who).toBe(1);
    expect(await Notification.countDocuments({ type: 'gov.late_work', userId: fx.u.reem._id })).toBe(0);
    const n = await Notification.findOne({ type: 'gov.late_work', userId: fx.u.ziad._id }).lean();
    expect(n!.bodyAr).toContain('TSK-GOV-1');
    expect(n!.bodyAr).toContain('ITP-T-1');
    expect(n!.link).toBe('/governance/compliance');
    expect((await runLateWork()).alerted).toBe(0);
    expect(await Notification.countDocuments({ type: 'gov.late_work', userId: fx.u.ziad._id })).toBe(1);
    // A new late task is told the next day, alone.
    await lateCoreTask(fx, 2);
    expect((await runLateWork()).alerted).toBe(1);
  });
});

describe('GOV g5 — «السجل» and the exports [GOV §1.11, §2 «تصدير التقارير — Excel وPDF»]', () => {
  it('every task, notice, note and corrective action, searchable; exported through the builder by Governance and the executive only', async () => {
    const fx = await govSetup();
    const task = await sendTask(fx);
    await api(fx.t.ziad).post('/governance/notices', { recipientKind: 'department', recipientDepartmentIds: [String(fx.dept.sales._id)], title: 'تعميم بشأن الحضور', body: 'نص تعميم تجريبي', type: 'circular' });
    const note = await api(fx.t.hamad).post('/governance/notes', { departmentId: String(fx.dept.ops._id), kind: 'violation', title: 'مخالفة في سجل الأوزان', description: 'أوزان غير مسجلة' });
    await api(fx.t.hamad).post(`/governance/notes/${note.body._id}/actions`, { responsibleUserId: String(fx.u.rashed._id), required: 'تسجيل الأوزان الناقصة', deadline: dayFromToday(3) });
    const all = await api(fx.t.ziad).get('/governance/log');
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    expect(all.body.counts).toEqual({ task: 1, notice: 1, note: 1, action: 1 });
    expect(all.body.total).toBe(4);
    expect(all.body.items.find((r: { type: string }) => r.type === 'task')).toMatchObject({ number: task.number, departmentNameAr: 'المبيعات', lastEventAr: expect.any(String) });
    expect(all.body.items.find((r: { type: string }) => r.type === 'action')).toMatchObject({ people: 'راشد', departmentNameAr: 'التشغيل', link: `/governance/notes/${note.body._id}` });
    // Search by number, by words with another spelling of the same letters, by department, employee and type.
    expect((await api(fx.t.ziad).get(`/governance/log?q=${encodeURIComponent(task.number)}`)).body.items.map((r: { number: string }) => r.number)).toEqual([task.number]);
    expect((await api(fx.t.ziad).get(`/governance/log?q=${encodeURIComponent('الاوزان')}`)).body.counts).toMatchObject({ note: 1, action: 1 });
    expect((await api(fx.t.ziad).get(`/governance/log?departmentId=${fx.dept.ops._id}`)).body.total).toBe(2);
    expect((await api(fx.t.ziad).get(`/governance/log?userId=${fx.u.rashed._id}&type=action`)).body.total).toBe(1);
    expect((await api(fx.t.ziad).get('/governance/log?type=notice')).body.items[0].stateAr).toBe('تعميم');
    expect((await api(fx.t.ziad).get('/governance/log?late=true')).body.total).toBe(0);
    // Exports: the core builder, permission `governance.reports` — Governance and the executive.
    for (const who of ['ziad', 'ceo'] as const) {
      const x = await api(fx.t[who]).post('/export', { resource: 'gov.tasks', fields: ['number', 'title', 'stateAr', 'due'], format: 'preview' });
      expect(x.status, who).toBe(200);
      expect(x.body.rows).toEqual([[task.number, 'تحديث سجل العملاء', expect.stringContaining('جديدة'), dayFromToday(7)]]);
    }
    for (const r of ['gov.notices', 'gov.notes', 'gov.actions']) expect((await api(fx.t.ziad).post('/export', { resource: r, fields: ['number', 'title'], format: 'xlsx' })).status, r).toBe(200);
    expect((await api(fx.t.ziad).post('/export', { resource: 'gov.targets', fields: ['number', 'statusAr'], format: 'preview' })).status).toBe(200);
    for (const who of ['reem', 'sultan'] as const) expect((await api(fx.t[who]).post('/export', { resource: 'gov.tasks', fields: ['number'] })).status, who).toBe(403);
  });
});
