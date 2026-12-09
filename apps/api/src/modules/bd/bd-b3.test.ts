import { describe, expect, it } from 'vitest';
import { FIN_PROJECT_REF_TYPES } from '@eayni/shared';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Task, TaskEvent } from '../../core/tasks/model';
import { GovNotice } from '../governance/model';
import { runLateWork } from '../governance/lateWork';
import { BdProject } from './model';
import { bdApi as api, bdFile, bdSetup, dayFromToday, expectArabicOnEmptyBodies, type BdFx } from '../../test/bdFixtures';

/**
 * Business Development b3 [BD §4, §1.4, §1.5, §1.7; DECISIONS §35 Q13–Q19; ports P4–P7]: development projects with their
 * stages in the platform's one tasks store, obstacles, computed progress, the BD manager's approval of completion, the
 * cost read from Finance; «إدارة المهام» on the platform's tasks; «الإشعارات» on Governance's notice machinery with BD as
 * the sender; BD's late projects in the late-work alert. Invented data only.
 */
async function newProject(fx: BdFx, extra: Record<string, unknown> = {}, token = fx.t.raghad) {
  const res = await api(token).post('/bd/projects', {
    nameAr: 'تحسين دورة إصدار عروض الأسعار',
    goal: 'تقليل مدة إصدار العرض من خمسة أيام إلى يومين',
    departmentId: String(fx.dept.sales._id),
    responsibleUserId: String(fx.u.reem._id),
    startDate: dayFromToday(0),
    endDate: dayFromToday(30),
    plannedBudgetHalalas: 2_500_000,
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; number: string; state: string; progress: number; can: Record<string, boolean> };
}

describe('BD b3 — «إدارة المشاريع التطويرية» [BD §4; Q13, Q14]', () => {
  it('a BD member opens a project: number, follower and «جديد» are the system\'s; the responsible and the department manager are told', async () => {
    const fx = await bdSetup();
    const file = await bdFile(fx.u.raghad);
    const p = await newProject(fx, { attachmentIds: [file], number: 'BDP-1999-00001', state: 'completed' });
    expect(p.number).toMatch(/^BDP-\d{4}-\d{5}$/);
    expect(p).toMatchObject({ state: 'new', stateAr: 'جديد', followerName: 'رغد', responsibleName: 'ريم', progress: 0, plannedBudgetHalalas: 2_500_000 });
    expect((p as unknown as { files: unknown[] }).files).toHaveLength(1);
    expect(await Notification.countDocuments({ userId: fx.u.reem._id, type: 'bd.project.created' })).toBe(1);
    expect(await Notification.countDocuments({ userId: fx.u.sultan._id, type: 'bd.project.created' })).toBe(1);
    expect(await AuditLog.countDocuments({ resource: 'bd.projects', action: 'create' })).toBe(1);
    // «الميزانية — التكلفة المعتمدة» is Finance's (Q14): no Finance request yet.
    expect((p as unknown as { finance: unknown }).finance).toBeNull();
    expect(FIN_PROJECT_REF_TYPES).toContain('bd_project');
  });

  it('the responsible is an active employee of the concerned department or of BD; dates in order; every missing field in Arabic', async () => {
    const fx = await bdSetup();
    const wrong = await api(fx.t.raghad).post('/bd/projects', { nameAr: 'مشروع', goal: 'هدف المشروع', departmentId: String(fx.dept.sales._id), responsibleUserId: String(fx.u.rashed._id), startDate: dayFromToday(0), endDate: dayFromToday(5) });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toMatch(/موظف نشط في الإدارة المعنية/);
    const bdOwn = await newProject(fx, { responsibleUserId: String(fx.u.fahad._id) });
    expect(bdOwn).toMatchObject({ responsibleName: 'فهد' });
    const order = await api(fx.t.raghad).post('/bd/projects', { nameAr: 'مشروع', goal: 'هدف المشروع', departmentId: String(fx.dept.sales._id), responsibleUserId: String(fx.u.reem._id), startDate: dayFromToday(5), endDate: dayFromToday(1) });
    expect(order.status).toBe(400);
    expect(order.body.error.message).toMatch(/لا يسبق تاريخ البداية/);
    await expectArabicOnEmptyBodies(fx.t.raghad, ['/bd/projects', '/bd/tasks', '/bd/notices']);
    for (const who of ['reem', 'sultan', 'ceo', 'admin'] as const) expect((await api(fx.t[who]).post('/bd/projects', {})).status, who).toBe(403);
  });

  it('who reads a project: BD and the executive all; the responsible and the concerned manager theirs; anyone else 404', async () => {
    const fx = await bdSetup();
    const p = await newProject(fx);
    for (const who of ['raghad', 'nawaf', 'ceo', 'reem', 'sultan'] as const) expect((await api(fx.t[who]).get(`/bd/projects/${p._id}`)).status, who).toBe(200);
    expect((await api(fx.t.rashed).get(`/bd/projects/${p._id}`)).status).toBe(404);
    expect((await api(fx.t.rashed).get('/bd/projects')).body.items).toHaveLength(0);
    expect((await api(fx.t.reem).get('/bd/projects')).body.items).toHaveLength(1);
  });
});

describe('BD b3 — stages, progress, obstacles and completion [BD §4; Q15–Q17; port P6]', () => {
  it('a stage is a platform task with the project as its source, assigned on BD\'s behalf; progress is computed from the stages', async () => {
    const fx = await bdSetup();
    const p = await newProject(fx);
    const outside = await api(fx.t.raghad).post(`/bd/projects/${p._id}/tasks`, { title: 'مراجعة النموذج', assigneeUserId: String(fx.u.rashed._id), dueDate: dayFromToday(5) });
    expect(outside.status).toBe(400);
    const res = await api(fx.t.raghad).post(`/bd/projects/${p._id}/tasks`, { title: 'مراجعة نموذج العرض الحالي', assigneeUserId: String(fx.u.reem._id), dueDate: dayFromToday(5) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await api(fx.t.raghad).post(`/bd/projects/${p._id}/tasks`, { title: 'تجربة النموذج الجديد', assigneeUserId: String(fx.u.majed._id), dueDate: dayFromToday(12) });
    const tasks = await Task.find({ 'source.type': 'bd_project', 'source.id': p._id }).lean();
    expect(tasks).toHaveLength(2);
    expect(String(tasks[0].assignerId)).toBe(String(fx.u.raghad._id));
    // The history and the audit name the BD member, not the system (P6).
    expect(await TaskEvent.countDocuments({ taskId: tasks[0]._id, actorUserId: fx.u.raghad._id })).toBe(1);
    // A stage in progress makes the project «جارٍ»; one of two done is 50%.
    await Task.updateOne({ _id: tasks[0]._id }, { $set: { status: 'done' } });
    const view = (await api(fx.t.raghad).get(`/bd/projects/${p._id}`)).body;
    expect(view).toMatchObject({ state: 'running', progress: 50, progressFrom: 'tasks' });
    // A typed figure is refused while there are stages (Q15).
    const typed = await api(fx.t.raghad).post(`/bd/projects/${p._id}/progress`, { percent: 80, reason: 'تقدير الفريق' });
    expect(typed.status).toBe(400);
    // The tasks register lists BD's tasks.
    const list = (await api(fx.t.nawaf).get('/bd/tasks?view=all')).body;
    expect(list.items.length).toBe(2);
    expect(list.items[0].source.type).toBe('bd_project');
  });

  it('an obstacle that stops the project makes it «متعثر» until resolved; the BD manager is told', async () => {
    const fx = await bdSetup();
    const p = await newProject(fx);
    expect((await api(fx.t.reem).post(`/bd/projects/${p._id}/start`)).status).toBe(200);
    const stopped = await api(fx.t.reem).post(`/bd/projects/${p._id}/obstacles`, { text: 'تأخر توفير بيانات الأسعار من المورد', stops: true });
    expect(stopped.status, JSON.stringify(stopped.body)).toBe(201);
    expect(stopped.body).toMatchObject({ state: 'stalled', stateAr: 'متعثر' });
    expect(await Notification.countDocuments({ userId: fx.u.nawaf._id, type: 'bd.project.obstacle' })).toBe(1);
    expect((await api(fx.t.rashed).post(`/bd/projects/${p._id}/obstacles`, { text: 'x' })).status).toBe(404);
    expect((await api(fx.t.ceo).post(`/bd/projects/${p._id}/obstacles`, { text: 'ملاحظة' })).status).toBe(403);
    const seq = stopped.body.obstacles[0].seq;
    const back = await api(fx.t.raghad).post(`/bd/projects/${p._id}/obstacles/${seq}/resolve`, { resolution: 'وصلت البيانات من المورد' });
    expect(back.body).toMatchObject({ state: 'running' });
    expect(back.body.obstacles[0].resolution).toBe('وصلت البيانات من المورد');
  });

  it('«مكتمل» needs every stage done and the BD manager\'s approval', async () => {
    const fx = await bdSetup();
    const p = await newProject(fx);
    await api(fx.t.raghad).post(`/bd/projects/${p._id}/tasks`, { title: 'مرحلة وحيدة', assigneeUserId: String(fx.u.reem._id), dueDate: dayFromToday(3) });
    expect((await api(fx.t.raghad).post(`/bd/projects/${p._id}/complete`, {})).status).toBe(403);
    const early = await api(fx.t.nawaf).post(`/bd/projects/${p._id}/complete`, {});
    expect(early.status).toBe(400);
    expect(early.body.error.message).toMatch(/مرحلة لم تنجز/);
    await Task.updateMany({ 'source.id': p._id }, { $set: { status: 'done' } });
    const done = await api(fx.t.nawaf).post(`/bd/projects/${p._id}/complete`, { note: 'تحقق الهدف' });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ state: 'completed', stateAr: 'مكتمل', progress: 100 });
    expect(await Notification.countDocuments({ userId: fx.u.reem._id, type: 'bd.project.completed' })).toBe(1);
    expect((await api(fx.t.raghad).patch(`/bd/projects/${p._id}`, { endDate: dayFromToday(40), reason: 'تمديد' })).status).toBe(400);
  });

  it('an edit keeps the fields before and after with the reason; nothing changed is refused', async () => {
    const fx = await bdSetup();
    const p = await newProject(fx);
    const none = await api(fx.t.raghad).patch(`/bd/projects/${p._id}`, { reason: 'لا شيء' });
    expect(none.status).toBe(400);
    const res = await api(fx.t.raghad).patch(`/bd/projects/${p._id}`, { endDate: dayFromToday(45), reason: 'إضافة مرحلة تجربة' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const ev = res.body.events.find((e: { type: string }) => e.type === 'updated');
    expect(ev.note).toBe('إضافة مرحلة تجربة');
  });
});

describe('BD b3 — «الإشعارات» on Governance\'s machinery with BD as the sender [BD §1.7; Q19; port P5]', () => {
  it('BD\'s notice is numbered and listed apart; its recipients read it in «إشعاراتي من تطوير الأعمال»; Governance\'s register is unchanged', async () => {
    const fx = await bdSetup();
    const res = await api(fx.t.raghad).post('/bd/notices', { recipientKind: 'department', recipientDepartmentIds: [String(fx.dept.sales._id)], title: 'طلب بيانات الربع', body: 'نرجو تحديث بيانات الفرص البيعية قبل نهاية الأسبوع', type: 'reminder' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.number).toMatch(/^BDN-\d{4}-\d{5}$/);
    expect(res.body.recipientCount).toBe(3);
    expect(await GovNotice.countDocuments({ senderDepartmentCode: 'business_development' })).toBe(1);
    const note = await Notification.findOne({ userId: fx.u.reem._id, type: 'bd.notice' }).lean();
    expect(note?.link).toBe(`/bd/my-notices/${res.body._id}`);
    expect(note?.titleAr).toMatch(/من تطوير الأعمال/);
    expect((await api(fx.t.ziad).get('/governance/notices')).body.items).toHaveLength(0);
    expect((await api(fx.t.nawaf).get('/bd/notices')).body.items).toHaveLength(1);
    const opened = await api(fx.t.reem).get(`/bd/my-notices/${res.body._id}`);
    expect(opened.status).toBe(200);
    expect(opened.body.readAt).toBeTruthy();
    const view = (await api(fx.t.nawaf).get(`/bd/notices/${res.body._id}`)).body;
    expect(view.readCount).toBe(1);
    expect((await api(fx.t.reem).get(`/governance/my-notices/${res.body._id}`)).status).toBe(404);
    expect((await api(fx.t.ceo).post('/bd/notices', {})).status).toBe(403);
  });
});

describe('BD b3 — late projects reach the late-work alert [BD §1.5; Q28; port P4]', () => {
  it('a development project past its end date is told once to Governance and to BD', async () => {
    const fx = await bdSetup();
    const p = await newProject(fx, { startDate: dayFromToday(-20), endDate: dayFromToday(-2) });
    expect((await api(fx.t.raghad).get(`/bd/projects/${p._id}`)).body.late).toBe(true);
    const first = await runLateWork();
    expect(first.alerted).toBeGreaterThanOrEqual(1);
    expect((await runLateWork()).alerted).toBe(0);
    expect(await Notification.countDocuments({ userId: fx.u.ziad._id, type: 'gov.late_work' })).toBe(1);
    expect(await Notification.countDocuments({ userId: fx.u.raghad._id, type: 'gov.late_work', link: '/bd/projects?late=true' })).toBe(1);
    expect(await BdProject.countDocuments()).toBe(1);
  });
});
