import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { runJobs } from '../../core/jobs/registry';
import { GovEvent, GovTask } from './model';
import { runTaskReminders } from './jobs';
import { dayFromToday, english, govApi as api, govFile, govSetup, messagesOf, sendTask } from '../../test/govFixtures';
import type { Id } from '../../db';
import type { NotificationType } from '@eayni/shared';

/**
 * Governance g1 [GOV §1.8, §1.9, §1.11, §2 «إسناد المهام» «متابعة المهام», §3; DECISIONS §34 Q1–Q9, Q27]: who may assign,
 * the fields of a task, one task for one or more responsible employees, the reply with proof, approval by Governance,
 * the computed state, «مهامي», the reminder two working days before and the overdue alert, the settings. Every name and
 * text here is invented.
 */
const notes = async (userId: Id, type: NotificationType) => Notification.countDocuments({ userId, type });

describe('GOV g1 — who may assign a task [GOV §1.8, §2; Q1, Q21]', () => {
  it('every member of Governance assigns; another department, its manager, the executive and the system admin are refused before the body is read', async () => {
    const fx = await govSetup();
    await sendTask(fx, fx.t.ziad);
    await sendTask(fx, fx.t.bassam);
    const cases: [keyof typeof fx.t, RegExp][] = [
      ['reem', /لقسم الحوكمة والرقابة فقط/],
      ['sultan', /لقسم الحوكمة والرقابة فقط/],
      ['ceo', /الإدارة التنفيذية تطّلع على أعمال الحوكمة ولا تنفّذها/],
      ['admin', /لقسم الحوكمة والرقابة فقط/],
    ];
    for (const [who, msg] of cases) {
      const res = await api(fx.t[who]).post('/governance/tasks', {});
      expect(res.status, who).toBe(403);
      expect(res.body.error.message, who).toMatch(msg);
    }
    expect(await GovTask.countDocuments()).toBe(2);
  });

  it('meta: Governance and the executive read the registers; everyone else is told where his tasks are', async () => {
    const fx = await govSetup();
    expect((await api(fx.t.ziad).get('/governance/meta')).body).toMatchObject({ member: true, manager: false, reader: true });
    expect((await api(fx.t.bassam).get('/governance/meta')).body).toMatchObject({ member: true, manager: true });
    expect((await api(fx.t.ceo).get('/governance/meta')).body).toMatchObject({ member: false, executive: true, reader: true });
    const reem = (await api(fx.t.reem).get('/governance/meta')).body;
    expect(reem).toMatchObject({ member: false, reader: false });
    expect(reem.noPlaceAr).toMatch(/مهامي/);
  });
});

describe('GOV g1 — «خانات إرسال المهام» [GOV §3]', () => {
  it('number, assignment date and state are the system\'s; the responsible employees are notified', async () => {
    const fx = await govSetup();
    const res = await api(fx.t.ziad).post('/governance/tasks', {
      number: 'GTK-1999-00001',
      assignedAt: '2000-01-01T00:00:00Z',
      stage: 'completed',
      title: 'تحديث سجل العملاء',
      departmentId: String(fx.dept.sales._id),
      assigneeUserIds: [String(fx.u.reem._id), String(fx.u.majed._id)],
      details: 'مراجعة سجل العملاء وتحديث البيانات الناقصة',
      priority: 'urgent',
      dueDate: dayFromToday(5),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.number).toMatch(/^GTK-\d{4}-\d{5}$/);
    expect(res.body.number).not.toBe('GTK-1999-00001');
    expect(new Date(res.body.assignedAt).getFullYear()).toBeGreaterThan(2020);
    expect(res.body).toMatchObject({ status: 'new', statusAr: 'جديدة', priorityAr: 'عاجل', departmentNameAr: 'المبيعات' });
    expect(res.body.assignees.map((a: { nameAr: string }) => a.nameAr)).toEqual(['ريم', 'ماجد']);
    expect(await notes(fx.u.reem._id, 'gov.task.assigned')).toBe(1);
    expect(await notes(fx.u.majed._id, 'gov.task.assigned')).toBe(1);
    expect(await AuditLog.countDocuments({ resource: 'governance.tasks', action: 'create' })).toBe(1);
    // One task, one number for both responsible employees (Q3).
    expect(await GovTask.countDocuments()).toBe(1);
  });

  it('every missing field is named in Arabic; an empty body never answers in English', async () => {
    const fx = await govSetup();
    const res = await api(fx.t.ziad).post('/governance/tasks', {});
    expect(res.status).toBe(400);
    const msgs = messagesOf(res.body);
    for (const m of ['عنوان المهمة مطلوب', 'اختر الإدارة', 'اختر الموظف المسؤول', 'تفاصيل المهمة مطلوبة', 'اختر الأولوية: عادي أو عاجل', 'تاريخ التسليم مطلوب']) expect(msgs).toContain(m);
    expect(msgs.filter(english)).toEqual([]);
    const none = await api(fx.t.ziad).post('/governance/tasks', { assigneeUserIds: [] });
    expect(messagesOf(none.body)).toContain('اختر الموظف المسؤول: موظف واحد على الأقل');
  });

  it('the responsible employees belong to the chosen department (Q4); the due date never precedes today', async () => {
    const fx = await govSetup();
    const res = await api(fx.t.ziad).post('/governance/tasks', {
      title: 'تحديث سجل العملاء',
      departmentId: String(fx.dept.sales._id),
      assigneeUserIds: [String(fx.u.rashed._id)],
      details: 'مراجعة سجل العملاء',
      priority: 'normal',
      dueDate: dayFromToday(-1),
    });
    expect(res.status).toBe(400);
    expect(messagesOf(res.body)).toEqual(expect.arrayContaining(['راشد ليس من موظفي المبيعات', 'تاريخ التسليم لا يسبق اليوم']));
    // The picker lists the department's people by name only.
    const people = await api(fx.t.ziad).get(`/governance/people?departmentId=${fx.dept.sales._id}`);
    expect(people.body.items.map((p: { nameAr: string }) => p.nameAr).sort()).toEqual(['ريم', 'سلطان', 'ماجد'].sort());
    expect(Object.keys(people.body.items[0]).sort()).toEqual(['nameAr', 'userId']);
    expect((await api(fx.t.reem).get(`/governance/people?departmentId=${fx.dept.sales._id}`)).status).toBe(403);
  });
});

describe('GOV g1 — «رد الموظف» and «اعتماد الإنجاز» [GOV §3; Q2, Q5–Q7]', () => {
  it('the responsible starts, replies with proof; Governance approves; the task is «مكتملة» when every reply is approved', async () => {
    const fx = await govSetup();
    const task = await sendTask(fx, fx.t.ziad, { assigneeUserIds: [String(fx.u.reem._id), String(fx.u.majed._id)] });
    const started = await api(fx.t.reem).post(`/governance/tasks/${task._id}/start`);
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({ status: 'in_progress', statusAr: 'قيد التنفيذ' });
    // A reply needs a text and at least one proof file (Q6).
    const noProof = await api(fx.t.reem).post(`/governance/tasks/${task._id}/reply`, { text: 'تم التحديث' });
    expect(noProof.status).toBe(400);
    expect(noProof.body.error.message).toBe('أرفق إثبات الإنجاز');
    const empty = await api(fx.t.reem).post(`/governance/tasks/${task._id}/reply`, {});
    expect(messagesOf(empty.body)).toEqual(expect.arrayContaining(['نص الرد مطلوب', 'أرفق إثبات الإنجاز']));
    expect(messagesOf(empty.body).filter(english)).toEqual([]);
    for (const who of ['reem', 'majed'] as const) {
      const file = await govFile(fx.u[who]);
      const res = await api(fx.t[who]).post(`/governance/tasks/${task._id}/reply`, { text: 'تم التحديث وأرفقت الإثبات', attachmentIds: [file] });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    expect(await notes(fx.u.ziad._id, 'gov.task.replied')).toBe(2);
    // A second reply while the first waits is refused with the reason.
    const again = await api(fx.t.reem).post(`/governance/tasks/${task._id}/reply`, { text: 'رد آخر', attachmentIds: [await govFile(fx.u.reem)] });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toMatch(/بانتظار اعتماد/);
    // Approval: any member of Governance (Q2), one reply at a time.
    const a1 = await api(fx.t.hamad).post(`/governance/tasks/${task._id}/assignees/${fx.u.reem._id}/approve`, {});
    expect(a1.status).toBe(200);
    expect(a1.body.status).toBe('in_progress');
    const a2 = await api(fx.t.bassam).post(`/governance/tasks/${task._id}/assignees/${fx.u.majed._id}/approve`, { note: 'معتمد' });
    expect(a2.body).toMatchObject({ status: 'completed', statusAr: 'مكتملة' });
    expect(a2.body.completedAt).toBeTruthy();
    expect(await notes(fx.u.reem._id, 'gov.task.approved')).toBe(1);
    const twice = await api(fx.t.bassam).post(`/governance/tasks/${task._id}/assignees/${fx.u.majed._id}/approve`, {});
    expect(twice.status).toBe(409);
    expect(twice.body.error.message).toBe('اعتُمد إنجاز هذا الموظف من قبل');
    const types = (await GovEvent.find({ recordId: task._id }).sort({ at: 1 }).lean()).map((e) => e.type);
    expect(types).toEqual(['created', 'started', 'replied', 'replied', 'approved', 'approved']);
  });

  it('Governance returns a reply with a reason; the responsible replies again', async () => {
    const fx = await govSetup();
    const task = await sendTask(fx);
    await api(fx.t.reem).post(`/governance/tasks/${task._id}/reply`, { text: 'تم الإنجاز', attachmentIds: [await govFile(fx.u.reem)] });
    const noReason = await api(fx.t.ziad).post(`/governance/tasks/${task._id}/assignees/${fx.u.reem._id}/return`, {});
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.message).toBe('اذكر سبب الإعادة');
    const back = await api(fx.t.ziad).post(`/governance/tasks/${task._id}/assignees/${fx.u.reem._id}/return`, { reason: 'الإثبات لا يشمل كل العملاء' });
    expect(back.status).toBe(200);
    expect(back.body.assignees[0]).toMatchObject({ state: 'returned', stateAr: 'معادة للاستكمال', returnReason: 'الإثبات لا يشمل كل العملاء' });
    expect(await notes(fx.u.reem._id, 'gov.task.returned')).toBe(1);
    const again = await api(fx.t.reem).post(`/governance/tasks/${task._id}/reply`, { text: 'أكملت الإثبات لكل العملاء', attachmentIds: [await govFile(fx.u.reem)] });
    expect(again.status).toBe(200);
    expect(again.body.assignees[0].state).toBe('replied');
  });

  it('who may answer and who may approve: 403 with the reason, before the body is read', async () => {
    const fx = await govSetup();
    const task = await sendTask(fx);
    // Not responsible: a Governance member sees the task but does not answer it; another employee does not see it at all.
    const gov = await api(fx.t.ziad).post(`/governance/tasks/${task._id}/reply`, {});
    expect(gov.status).toBe(403);
    expect(gov.body.error.message).toBe('الرد على المهمة للموظف المسؤول عنها فقط');
    expect((await api(fx.t.majed).post(`/governance/tasks/${task._id}/reply`, {})).status).toBe(404);
    expect((await api(fx.t.majed).get(`/governance/tasks/${task._id}`)).status).toBe(404);
    // Approval: Governance only; the executive reads and does not approve (Q21).
    for (const who of ['reem', 'sultan', 'ceo'] as const) {
      const res = await api(fx.t[who]).post(`/governance/tasks/${task._id}/assignees/${fx.u.reem._id}/approve`, {});
      expect(res.status, who).toBe(403);
    }
    expect((await api(fx.t.ceo).get(`/governance/tasks/${task._id}`)).status).toBe(200);
  });

  it('a Governance member responsible for a task never approves his own reply (Q2)', async () => {
    const fx = await govSetup();
    const task = await sendTask(fx, fx.t.bassam, { departmentId: String(fx.dept.governance._id), assigneeUserIds: [String(fx.u.ziad._id)] });
    await api(fx.t.ziad).post(`/governance/tasks/${task._id}/reply`, { text: 'تم الإنجاز', attachmentIds: [await govFile(fx.u.ziad)] });
    const own = await api(fx.t.ziad).post(`/governance/tasks/${task._id}/assignees/${fx.u.ziad._id}/approve`, {});
    expect(own.status).toBe(403);
    expect(own.body.error.message).toMatch(/لا تعتمد ردك/);
    expect((await api(fx.t.hamad).post(`/governance/tasks/${task._id}/assignees/${fx.u.ziad._id}/approve`, {})).status).toBe(200);
  });

  it('a responsible employee sees his own reply, the others by name and state only', async () => {
    const fx = await govSetup();
    const task = await sendTask(fx, fx.t.ziad, { assigneeUserIds: [String(fx.u.reem._id), String(fx.u.majed._id)] });
    await api(fx.t.majed).post(`/governance/tasks/${task._id}/reply`, { text: 'رد ماجد الخاص', attachmentIds: [await govFile(fx.u.majed)] });
    const seen = (await api(fx.t.reem).get(`/governance/tasks/${task._id}`)).body;
    const majed = seen.assignees.find((a: { nameAr: string }) => a.nameAr === 'ماجد');
    expect(majed).toMatchObject({ state: 'replied', reply: null });
    expect(JSON.stringify(seen)).not.toContain('رد ماجد الخاص');
    expect(JSON.stringify((await api(fx.t.ziad).get(`/governance/tasks/${task._id}`)).body)).toContain('رد ماجد الخاص');
  });
});

describe('GOV g1 — «حالة المهمة» and the lists [GOV §2 «متابعة المهام», §3; Q9]', () => {
  it('«متأخرة» is computed from the due date; filters by state, department, employee and text; the responsible sees his own only', async () => {
    const fx = await govSetup();
    const a = await sendTask(fx, fx.t.ziad, { title: 'مهمة جارية للمبيعات' });
    const b = await sendTask(fx, fx.t.ziad, { title: 'مهمة للتشغيل', departmentId: String(fx.dept.ops._id), assigneeUserIds: [String(fx.u.rashed._id)] });
    await GovTask.updateOne({ _id: b._id }, { $set: { dueDate: dayFromToday(-2) } });
    const late = (await api(fx.t.ziad).get('/governance/tasks?status=late')).body;
    expect(late.items.map((t: { _id: string }) => t._id)).toEqual([b._id]);
    expect(late.items[0]).toMatchObject({ statusAr: 'متأخرة', late: true });
    expect((await api(fx.t.ziad).get(`/governance/tasks?departmentId=${fx.dept.sales._id}`)).body.total).toBe(1);
    expect((await api(fx.t.ziad).get(`/governance/tasks?assigneeUserId=${fx.u.rashed._id}`)).body.total).toBe(1);
    expect((await api(fx.t.ziad).get(`/governance/tasks?q=${encodeURIComponent('للتشغيل')}`)).body.total).toBe(1);
    expect((await api(fx.t.ziad).get(`/governance/tasks?q=${encodeURIComponent(a.number)}`)).body.total).toBe(1);
    expect((await api(fx.t.ceo).get('/governance/tasks')).body.total).toBe(2);
    expect((await api(fx.t.reem).get('/governance/tasks')).body.items.map((t: { _id: string }) => t._id)).toEqual([a._id]);
    expect((await api(fx.t.sultan).get('/governance/tasks')).body.total).toBe(0);
    const bad = await api(fx.t.ziad).get('/governance/tasks?status=done&page=0');
    expect(bad.status).toBe(400);
    expect(messagesOf(bad.body).filter(english)).toEqual([]);
  });

  it('the task shows in the responsible\'s «مهامي» with its number and state, and leaves it once replied', async () => {
    const fx = await govSetup();
    const task = await sendTask(fx);
    const items = (await api(fx.t.reem).get('/tasks/related')).body.items as { source: string; number: string; stateAr: string; link: string }[];
    const row = items.find((i) => i.source === 'gov_task');
    expect(row).toMatchObject({ number: task.number, stateAr: 'جديدة', link: `/governance/tasks/${task._id}` });
    await api(fx.t.reem).post(`/governance/tasks/${task._id}/reply`, { text: 'تم الإنجاز', attachmentIds: [await govFile(fx.u.reem)] });
    const after = (await api(fx.t.reem).get('/tasks/related')).body.items as { source: string }[];
    expect(after.some((i) => i.source === 'gov_task')).toBe(false);
  });
});

describe('GOV g1 — reminders on working days [GOV §1.9 «(يومين عمل)»; Q8]', () => {
  it('one reminder when the due date is two working days away or less, one overdue alert to the responsible, the sender and the Governance manager', async () => {
    const fx = await govSetup();
    const far = await sendTask(fx, fx.t.ziad, { dueDate: dayFromToday(20) });
    const near = await sendTask(fx, fx.t.ziad, { dueDate: dayFromToday(1) });
    const r1 = await runTaskReminders();
    expect(r1.reminded).toBe(1);
    expect(await notes(fx.u.reem._id, 'gov.task.reminder')).toBe(1);
    expect((await runTaskReminders()).reminded).toBe(0);
    await GovTask.updateOne({ _id: near._id }, { $set: { dueDate: dayFromToday(-1) } });
    const r2 = await runTaskReminders();
    expect(r2.overdue).toBe(1);
    for (const who of ['reem', 'ziad', 'bassam'] as const) expect(await notes(fx.u[who]._id, 'gov.task.overdue'), who).toBe(1);
    expect((await runTaskReminders()).overdue).toBe(0);
    expect(await GovEvent.countDocuments({ recordId: far._id, type: { $in: ['reminded', 'overdue_alerted'] } })).toBe(0);
    // The job is registered with the platform's scheduler.
    const out = await runJobs(new Date(), ['gov.taskReminders']);
    expect(out).toHaveProperty('gov.taskReminders');
  });

  it('an approved reply is never reminded; the lead time is the setting (owner: two working days)', async () => {
    const fx = await govSetup();
    const task = await sendTask(fx, fx.t.ziad, { dueDate: dayFromToday(1) });
    await api(fx.t.reem).post(`/governance/tasks/${task._id}/reply`, { text: 'تم الإنجاز', attachmentIds: [await govFile(fx.u.reem)] });
    expect((await runTaskReminders()).reminded).toBe(0);
    const s = (await api(fx.t.ziad).get('/governance/settings')).body;
    expect(s.canEdit).toBe(false);
    expect(s.items.find((i: { key: string }) => i.key === 'gov.reminderBusinessDays')).toMatchObject({ value: 2, provisional: false });
    expect(s.items.find((i: { key: string }) => i.key === 'gov.overdueRepeatBusinessDays')).toMatchObject({ value: null, provisional: true });
  });
});

describe('GOV g1 — settings by the Governance manager [Q27]', () => {
  it('only the Governance manager edits; the system admin is sent to the Governance page; values are checked in Arabic', async () => {
    const fx = await govSetup();
    for (const who of ['ziad', 'ceo', 'reem'] as const) expect((await api(fx.t[who]).put('/governance/settings/gov.reminderBusinessDays', {})).status, who).toBe(403);
    const admin = await api(fx.t.admin).put('/settings/gov.reminderBusinessDays', { value: 3 });
    expect(admin.status).toBe(403);
    expect(admin.body.error.message).toMatch(/إعدادات الحوكمة والرقابة/);
    const bad = await api(fx.t.bassam).put('/governance/settings/gov.reminderBusinessDays', { value: 0 });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toBe('عدد أيام العمل من 1');
    const empty = await api(fx.t.bassam).put('/governance/settings/gov.reminderBusinessDays', {});
    expect(empty.body.error.message).toBe('القيمة مطلوبة');
    const ok = await api(fx.t.bassam).put('/governance/settings/gov.overdueRepeatBusinessDays', { value: 3 });
    expect(ok.status).toBe(200);
    expect(ok.body.items.find((i: { key: string }) => i.key === 'gov.overdueRepeatBusinessDays').value).toBe(3);
    expect((await api(fx.t.bassam).put('/governance/settings/legal.mailboxAddress', { value: 'x' })).status).toBe(404);
  });

  it('the overdue alert repeats only after the owner sets its working days', async () => {
    const fx = await govSetup();
    const task = await sendTask(fx);
    await GovTask.updateOne({ _id: task._id }, { $set: { dueDate: dayFromToday(-10) } });
    const t0 = new Date();
    expect((await runTaskReminders(t0)).overdue).toBe(1);
    const later = new Date(t0.getTime() + 8 * 86_400_000);
    expect((await runTaskReminders(later)).overdue).toBe(0);
    await setSetting('gov.overdueRepeatBusinessDays', 2, SYSTEM_ACTOR);
    expect((await runTaskReminders(later)).overdue).toBe(1);
  });
});

describe('GOV g1 — every write answers an empty body in Arabic [GOV; the rule of every module]', () => {
  it('no English message on any Governance write', async () => {
    const fx = await govSetup();
    const task = await sendTask(fx);
    const writes: [string, string, string][] = [
      ['ziad', 'post', '/governance/tasks'],
      ['reem', 'post', `/governance/tasks/${task._id}/reply`],
      ['ziad', 'post', `/governance/tasks/${task._id}/assignees/${fx.u.reem._id}/return`],
      ['bassam', 'put', '/governance/settings/gov.reminderBusinessDays'],
    ];
    for (const [who, method, path] of writes) {
      const res = await (api(fx.t[who as keyof typeof fx.t]) as unknown as Record<string, (p: string, b?: object) => Promise<{ status: number; body: never }>>)[method](path, {});
      expect(res.status, path).toBe(400);
      expect(messagesOf(res.body).filter(english), path).toEqual([]);
      expect(messagesOf(res.body).length, path).toBeGreaterThan(0);
    }
  });
});
