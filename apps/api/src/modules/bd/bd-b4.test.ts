import { describe, expect, it } from 'vitest';
import { Notification } from '../../core/notifications/model';
import { Task } from '../../core/tasks/model';
import { AuditLog } from '../../core/audit/model';
import { bdApi as api, bdSetup, dayFromToday, english, expectArabicOnEmptyBodies, messagesOf, type BdFx } from '../../test/bdFixtures';

/**
 * Business Development b4 [BD §1.4, §1.7, §4 «التوصيات»; DECISIONS §35 Q20–Q25]: operating plans with activities and the BD
 * manager's approval, development opportunities, risks and challenges, recommendations followed by a platform task — each
 * on the register engine: numbers, states, who acts (403 before 400), reasons, events, notifications. Invented data only.
 */
const year = Number(dayFromToday(0).slice(0, 4));
async function plan(fx: BdFx) {
  const res = await api(fx.t.raghad).post('/bd/plans', { title: 'خطة تطوير المبيعات', year, scopeDepartmentId: String(fx.dept.sales._id), summary: 'رفع التحويل وتقليل مدة العروض' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; number: string; state: string };
}
const activity = (fx: BdFx, extra: Record<string, unknown> = {}) => ({ title: 'تدريب الفريق على النموذج الجديد', departmentId: String(fx.dept.sales._id), responsibleUserId: String(fx.u.reem._id), startDate: dayFromToday(0), endDate: dayFromToday(20), weight: 1, ...extra });

describe('BD b4 — «الخطط التشغيلية» [BD §1.7; Q20, Q21]', () => {
  it('a BD member drafts a plan and its activities; only the BD manager approves; the activities\' responsible are told', async () => {
    const fx = await bdSetup();
    const p = await plan(fx);
    expect(p.number).toMatch(/^BOP-\d{4}-\d{5}$/);
    expect(p).toMatchObject({ state: 'draft', stateAr: 'مسودة', scopeNameAr: 'المبيعات' });
    const empty = await api(fx.t.nawaf).post(`/bd/plans/${p._id}/actions/approve`, {});
    expect(empty.status).toBe(400);
    expect(empty.body.error.message).toMatch(/أضف نشاطًا واحدًا على الأقل/);
    expect((await api(fx.t.reem).post(`/bd/plans/${p._id}/activities`, activity(fx))).status).toBe(403);
    const added = await api(fx.t.raghad).post(`/bd/plans/${p._id}/activities`, activity(fx));
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    await api(fx.t.raghad).post(`/bd/plans/${p._id}/activities`, activity(fx, { title: 'مراجعة الأسعار الشهرية', responsibleUserId: String(fx.u.majed._id), weight: 3 }));
    expect((await api(fx.t.raghad).post(`/bd/plans/${p._id}/actions/approve`, {})).status).toBe(403);
    expect((await api(fx.t.ceo).post(`/bd/plans/${p._id}/actions/approve`, {})).status).toBe(403);
    const approved = await api(fx.t.nawaf).post(`/bd/plans/${p._id}/actions/approve`, {});
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ state: 'approved', approvedByName: 'نواف' });
    expect(await Notification.countDocuments({ userId: fx.u.reem._id, type: 'bd.plan.approved' })).toBe(1);
    // After approval, an activity is added only with a reason.
    const late = await api(fx.t.raghad).post(`/bd/plans/${p._id}/activities`, activity(fx, { title: 'نشاط إضافي' }));
    expect(late.status).toBe(400);
    expect(late.body.error.message).toMatch(/اذكر سبب إضافة النشاط/);
  });

  it('an activity\'s responsible moves it; the plan runs; «نسبة تنفيذ الخطة» is the weight done over the weight not cancelled', async () => {
    const fx = await bdSetup();
    const p = await plan(fx);
    await api(fx.t.raghad).post(`/bd/plans/${p._id}/activities`, activity(fx));
    await api(fx.t.raghad).post(`/bd/plans/${p._id}/activities`, activity(fx, { title: 'مراجعة الأسعار الشهرية', responsibleUserId: String(fx.u.majed._id), weight: 3 }));
    expect((await api(fx.t.reem).post(`/bd/plans/${p._id}/activities/1/state`, { state: 'done' })).status).toBe(400); // a draft is not executed
    await api(fx.t.nawaf).post(`/bd/plans/${p._id}/actions/approve`, {});
    expect((await api(fx.t.majed).post(`/bd/plans/${p._id}/activities/1/state`, { state: 'done' })).status).toBe(403);
    const done = await api(fx.t.reem).post(`/bd/plans/${p._id}/activities/1/state`, { state: 'done' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({ state: 'running', executionBp: 2500 });
    const noNote = await api(fx.t.majed).post(`/bd/plans/${p._id}/activities/2/state`, { state: 'not_done' });
    expect(noNote.status).toBe(400);
    expect(messagesOf(noNote.body).filter(english)).toEqual([]);
    const cancelled = await api(fx.t.raghad).post(`/bd/plans/${p._id}/activities/2/state`, { state: 'cancelled', note: 'أُدمج في نشاط آخر' });
    expect(cancelled.body.executionBp).toBe(10_000);
    expect((await api(fx.t.nawaf).post(`/bd/plans/${p._id}/actions/close`, {})).status).toBe(400);
    expect((await api(fx.t.nawaf).post(`/bd/plans/${p._id}/actions/close`, { note: 'انتهت السنة' })).body.state).toBe('closed');
  });
});

describe('BD b4 — «فرص التطوير» [BD §1.7; Q23]', () => {
  it('kinds come from the settings list; the BD manager approves or rejects with a reason; a process improvement records its durations', async () => {
    const fx = await bdSetup();
    const bad = await api(fx.t.raghad).post('/bd/improvements', { title: 'أتمتة اعتماد العروض', description: 'اعتماد العرض من النظام', kind: 'x', departmentId: String(fx.dept.sales._id), source: 'analysis' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toMatch(/نوع الفرصة غير معروف/);
    const res = await api(fx.t.raghad).post('/bd/improvements', { title: 'أتمتة اعتماد العروض', description: 'اعتماد العرض من النظام بدل البريد', kind: 'process', departmentId: String(fx.dept.sales._id), source: 'analysis', durationBeforeDays: 5 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.number).toMatch(/^BDI-\d{4}-\d{5}$/);
    const id = res.body._id;
    expect((await api(fx.t.raghad).post(`/bd/improvements/${id}/actions/approve`, {})).status).toBe(403);
    expect((await api(fx.t.nawaf).post(`/bd/improvements/${id}/actions/reject`, {})).status).toBe(400);
    const ok = await api(fx.t.nawaf).post(`/bd/improvements/${id}/actions/approve`, {});
    expect(ok.body).toMatchObject({ state: 'approved', decidedByName: 'نواف' });
    expect(await Notification.countDocuments({ userId: fx.u.raghad._id, type: 'bd.improvement.decided' })).toBe(1);
    const noAfter = await api(fx.t.raghad).post(`/bd/improvements/${id}/actions/implement`, {});
    expect(noAfter.status).toBe(400);
    const impl = await api(fx.t.raghad).post(`/bd/improvements/${id}/actions/implement`, { durationAfterDays: 2, durationSource: 'متوسط شهر من سجل العروض', savingEstimateHalalas: 1_200_000 });
    expect(impl.status, JSON.stringify(impl.body)).toBe(200);
    expect(impl.body).toMatchObject({ state: 'implemented', reductionBp: 6000, savingEstimateHalalas: 1_200_000, savingConfirmation: { state: 'pending' } });
  });
});

describe('BD b4 — «المخاطر والتحديات» [BD §1.7; Q24]', () => {
  it('the owner is told and treats it; levels come from the settings; closing without treatment is BD\'s with a reason', async () => {
    const fx = await bdSetup();
    const wrongLevel = await api(fx.t.raghad).post('/bd/risks', { kind: 'risk', title: 'تأخر توريد الحاويات', description: 'مورد واحد للحاويات', departmentId: String(fx.dept.ops._id), likelihood: 'x', impact: 'high', ownerUserId: String(fx.u.rashed._id) });
    expect(wrongLevel.status).toBe(400);
    const res = await api(fx.t.raghad).post('/bd/risks', { kind: 'risk', title: 'تأخر توريد الحاويات', description: 'مورد واحد للحاويات', departmentId: String(fx.dept.ops._id), likelihood: 'medium', impact: 'high', ownerUserId: String(fx.u.rashed._id), deadline: dayFromToday(14) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ kindAr: 'خطر', likelihoodAr: 'متوسط', impactAr: 'مرتفع', ownerName: 'راشد' });
    expect(await Notification.countDocuments({ userId: fx.u.rashed._id, type: 'bd.risk.recorded' })).toBe(1);
    expect((await api(fx.t.rashed).post(`/bd/risks/${res.body._id}/actions/close`, { note: 'لا داعي' })).status).toBe(403);
    expect((await api(fx.t.reem).post(`/bd/risks/${res.body._id}/actions/treat`, {})).status).toBe(404);
    const treated = await api(fx.t.rashed).post(`/bd/risks/${res.body._id}/actions/treated`, { note: 'تم التعاقد مع مورد ثانٍ' });
    expect(treated.status, JSON.stringify(treated.body)).toBe(200);
    expect(treated.body.state).toBe('treated');
  });
});

describe('BD b4 — «التوصيات ومتابعة تنفيذها» [BD §1.4, §4; Q25]', () => {
  it('the BD manager approves; a follow-up task goes to the responsible; «منفذة» only once the task is done', async () => {
    const fx = await bdSetup();
    const res = await api(fx.t.raghad).post('/bd/recommendations', { text: 'اعتماد نموذج موحد لعروض الأسعار', source: 'analysis', departmentId: String(fx.dept.sales._id), responsibleUserId: String(fx.u.reem._id), dueDate: dayFromToday(15) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.number).toMatch(/^BDC-\d{4}-\d{5}$/);
    const id = res.body._id;
    expect((await api(fx.t.raghad).post(`/bd/recommendations/${id}/actions/approve`, {})).status).toBe(403);
    const ok = await api(fx.t.nawaf).post(`/bd/recommendations/${id}/actions/approve`, {});
    expect(ok.body).toMatchObject({ state: 'executing', approvedByName: 'نواف' });
    const task = await Task.findOne({ 'source.type': 'bd_recommendation', 'source.id': id }).lean();
    expect(String(task?.assigneeId)).toBe(String(fx.u.reem._id));
    expect(ok.body.tasks).toHaveLength(1);
    for (const who of ['reem', 'sultan'] as const) expect(await Notification.countDocuments({ userId: fx.u[who]._id, type: 'bd.recommendation.approved' }), who).toBe(1);
    // The responsible and the concerned manager read it; another department does not.
    for (const who of ['reem', 'sultan', 'ceo'] as const) expect((await api(fx.t[who]).get(`/bd/recommendations/${id}`)).status, who).toBe(200);
    expect((await api(fx.t.rashed).get(`/bd/recommendations/${id}`)).status).toBe(404);
    const early = await api(fx.t.raghad).post(`/bd/recommendations/${id}/actions/implement`, {});
    expect(early.status).toBe(400);
    expect(early.body.error.message).toMatch(/مهمة لم تنجز/);
    await Task.updateOne({ _id: task!._id }, { $set: { status: 'done' } });
    expect((await api(fx.t.raghad).post(`/bd/recommendations/${id}/actions/implement`, {})).body.state).toBe('implemented');
    expect(await AuditLog.countDocuments({ resource: 'bd.recommendations' })).toBeGreaterThanOrEqual(3);
  });

  it('every write answers an empty body in Arabic; the executive reads and never writes', async () => {
    const fx = await bdSetup();
    await expectArabicOnEmptyBodies(fx.t.raghad, ['/bd/plans', '/bd/improvements', '/bd/risks', '/bd/recommendations']);
    for (const path of ['/bd/plans', '/bd/improvements', '/bd/risks', '/bd/recommendations']) {
      expect((await api(fx.t.ceo).get(path)).status, path).toBe(200);
      expect((await api(fx.t.ceo).post(path, {})).status, path).toBe(403);
    }
    expect((await api(fx.t.raghad).post('/bd/plans/000000000000000000000000/actions/nope', {})).status).toBe(404);
  });
});
