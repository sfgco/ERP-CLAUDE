import { describe, expect, it } from 'vitest';
import { Notification } from '../../core/notifications/model';
import { Task } from '../../core/tasks/model';
import { listKpiDefinitions } from '../../core/kpi/registry';
import { riyadhPeriod } from '../../core/kpi/service';
import { makeUser, loginAs } from '../../test/helpers';
import { bdApi as api, bdSetup, dayFromToday, messagesOf, english, type BdFx } from '../../test/bdFixtures';
import { closedMonths, runBdSmartAlerts } from './alerts';
import { bdKpiActual } from './kpi';
import { BdAlert, BdEvent } from './model';

/**
 * Business Development b6 [BD §1.6, §5, §6; DECISIONS §35 Q27–Q36, Q38; port P9]: the owner's thresholds stay empty and
 * an empty one never alerts; a set one alerts once per rule, period and scope; the nine KPIs (only Finance-confirmed savings
 * count); Finance's thin stage on the saving; the log with search and exports; BD's settings on its own page. Invented data.
 */
async function finance(fx: BdFx) {
  const lama = await makeUser('lama@eayni.local', [{ role: 'employee' }, { role: 'finance_staff' }], { departmentId: fx.dept.finance._id, displayNameAr: 'لمى' });
  return { lama, token: await loginAs(lama.email) };
}
async function implementedWithSaving(fx: BdFx, saving = 1_200_000) {
  const res = await api(fx.t.raghad).post('/bd/improvements', { title: 'أتمتة اعتماد العروض', description: 'اعتماد العرض من النظام بدل البريد', kind: 'process', departmentId: String(fx.dept.sales._id), source: 'analysis', durationBeforeDays: 5 });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  expect((await api(fx.t.nawaf).post(`/bd/improvements/${res.body._id}/actions/approve`, {})).status).toBe(200);
  const impl = await api(fx.t.raghad).post(`/bd/improvements/${res.body._id}/actions/implement`, { durationAfterDays: 2, durationSource: 'متوسط شهر', savingEstimateHalalas: saving });
  expect(impl.status, JSON.stringify(impl.body)).toBe(200);
  return res.body as { _id: string; number: string };
}

describe('BD b6 — settings [Q27–Q34, Q38]', () => {
  it('every threshold is empty and provisional; BD and the executive read; only the BD manager edits, with Arabic refusals', async () => {
    const fx = await bdSetup();
    const read = await api(fx.t.raghad).get('/bd/settings');
    expect(read.status).toBe(200);
    expect(read.body.canEdit).toBe(false);
    const thresholds = (read.body.items as { key: string; kind: string; value: unknown; provisional: boolean }[]).filter((i) => i.kind === 'number');
    expect(thresholds).toHaveLength(10);
    for (const i of thresholds) expect(i, i.key).toMatchObject({ value: null, provisional: true });
    expect((await api(fx.t.ceo).get('/bd/settings')).body.canEdit).toBe(false);
    expect((await api(fx.t.reem).get('/bd/settings')).status).toBe(403);
    expect((await api(fx.t.raghad).put('/bd/settings/bd.alert.onTimeMinBp', { value: 8000 })).status).toBe(403);
    expect((await api(fx.t.ceo).put('/bd/settings/bd.alert.onTimeMinBp', { value: 8000 })).status).toBe(403);
    const bad = await api(fx.t.nawaf).put('/bd/settings/bd.alert.onTimeMinBp', { value: -5 });
    expect(bad.status).toBe(400);
    expect(messagesOf(bad.body).filter(english)).toEqual([]);
    expect((await api(fx.t.nawaf).put('/bd/settings/bd.unknown', { value: 1 })).status).toBe(404);
    const ok = await api(fx.t.nawaf).put('/bd/settings/bd.alert.onTimeMinBp', { value: 8000 });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.items.find((i: { key: string }) => i.key === 'bd.alert.onTimeMinBp').value).toBe(8000);
    // Back to empty: the rule stops.
    expect((await api(fx.t.nawaf).put('/bd/settings/bd.alert.onTimeMinBp', { value: null })).body.items.find((i: { key: string }) => i.key === 'bd.alert.onTimeMinBp').value).toBeNull();
    // The platform settings screen refuses BD's group (Q38).
    expect((await api(fx.t.admin).put('/settings/bd.alert.onTimeMinBp', { value: 8000 })).status).toBeGreaterThanOrEqual(400);
  });
});

describe('BD b6 — «التنبيهات الذكية» [BD §5; Q27–Q32]', () => {
  it('an empty threshold never alerts; a set one tells BD once per rule, period and department; the register is BD\'s and the executive\'s', async () => {
    const fx = await bdSetup();
    const now = new Date();
    const { month } = closedMonths(now);
    const inMonth = new Date(`${month.from}T10:00:00+03:00`);
    const late = new Date(inMonth.getTime() + 2 * 86_400_000);
    await Task.create([
      { number: 'TSK-BD6-1', title: 'متابعة عميل تجريبي', assignerId: fx.u.sultan._id, assigneeId: fx.u.reem._id, departmentId: fx.dept.sales._id, status: 'done', dueAt: inMonth, completedAt: new Date(inMonth.getTime() - 3_600_000) },
      { number: 'TSK-BD6-2', title: 'إعداد عرض تجريبي', assignerId: fx.u.sultan._id, assigneeId: fx.u.reem._id, departmentId: fx.dept.sales._id, status: 'done', dueAt: inMonth, completedAt: late },
    ]);
    expect(await runBdSmartAlerts(now)).toBe(0);
    expect(await BdAlert.countDocuments()).toBe(0);
    expect((await api(fx.t.nawaf).put('/bd/settings/bd.alert.onTimeMinBp', { value: 8000 })).status).toBe(200);
    expect(await runBdSmartAlerts(now)).toBe(1);
    const a = await BdAlert.findOne().lean();
    expect(a).toMatchObject({ rule: 'hr.on_time', period: month.period, scope: String(fx.dept.sales._id), value: 5000, threshold: 8000 });
    expect(a!.messageAr).toMatch(/المبيعات/);
    for (const who of ['nawaf', 'raghad', 'fahad'] as const) expect(await Notification.countDocuments({ userId: fx.u[who]._id, type: 'bd.alert' }), who).toBe(1);
    // Once only: the next day's run finds nothing new. The operational-error rule reads Operations and Customer Service
    // (visits not done, late and rejected requests, complaint transfers): none of them here, so a ceiling of 0 stays silent.
    expect((await api(fx.t.nawaf).put('/bd/settings/bd.alert.opsErrorsMax', { value: 0 })).status).toBe(200);
    expect(await runBdSmartAlerts(now)).toBe(0);
    expect(await Notification.countDocuments({ userId: fx.u.raghad._id, type: 'bd.alert' })).toBe(1);
    const list = await api(fx.t.ceo).get('/bd/alerts');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({ departmentAr: 'الموارد البشرية', rule: 'hr.on_time' });
    expect(list.body.rules).toHaveLength(9);
    expect(list.body.rules.filter((r: { threshold: number | null }) => r.threshold !== null).map((r: { code: string }) => r.code)).toEqual(['ops.errors', 'hr.on_time']);
    expect(list.body.viaGovernance.map((r: { code: string }) => r.code)).toEqual(['sales.revenue', 'it.late']);
    expect((await api(fx.t.reem).get('/bd/alerts')).status).toBe(403);
    expect((await api(fx.t.raghad).post('/export', { resource: 'bd.alerts', fields: ['departmentAr', 'messageAr'], format: 'preview' })).body.rows).toHaveLength(1);
  });
});

describe('BD b6 — Finance confirms a saving (P9; Q31) and «مؤشرات الأداء» [BD §6; Q34, Q35]', () => {
  it('a recorded saving waits for Finance; only Finance decides, once; only a confirmed saving counts', async () => {
    const fx = await bdSetup();
    const fin = await finance(fx);
    const imp = await implementedWithSaving(fx);
    expect(await Notification.countDocuments({ userId: fin.lama._id, type: 'bd.saving.to_confirm' })).toBe(1);
    // The KPIs' month is Riyadh's (UTC's would be the previous month from 21:00 UTC on a month's last day).
    const month = riyadhPeriod();
    const before = await api(fx.t.raghad).get(`/bd/kpi?period=${month}`);
    expect(before.status).toBe(200);
    const kpi = (r: typeof before, code: string) => (r.body.items as { code: string; actual: number | null; detail?: Record<string, number> }[]).find((k) => k.code === code)!;
    expect(kpi(before, 'bd.savings')).toMatchObject({ actual: 0, detail: { pendingHalalas: 1_200_000 } });
    expect(kpi(before, 'bd.duration_reduction').actual).toBe(6000);
    // Readers: BD, the executive and Finance see the stage; only Finance decides.
    expect((await api(fin.token).get('/bd/savings')).body).toMatchObject({ canDecide: true, pending: 1 });
    expect((await api(fx.t.raghad).get('/bd/savings')).body.canDecide).toBe(false);
    expect((await api(fx.t.reem).get('/bd/savings')).status).toBe(403);
    for (const who of ['raghad', 'nawaf', 'ceo'] as const) expect((await api(fx.t[who]).post(`/bd/savings/${imp._id}/decision`, { decision: 'confirmed', confirmedHalalas: 1 })).status, who).toBe(403);
    const noReason = await api(fin.token).post(`/bd/savings/${imp._id}/decision`, { decision: 'rejected' });
    expect(noReason.status).toBe(400);
    expect(messagesOf(noReason.body).filter(english)).toEqual([]);
    expect((await api(fin.token).post(`/bd/savings/${imp._id}/decision`, { decision: 'confirmed' })).status).toBe(400);
    const ok = await api(fin.token).post(`/bd/savings/${imp._id}/decision`, { decision: 'confirmed', confirmedHalalas: 900_000, note: 'حسب فواتير الربع' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ state: 'confirmed', confirmedHalalas: 900_000 });
    expect((await api(fin.token).post(`/bd/savings/${imp._id}/decision`, { decision: 'rejected', note: 'مراجعة ثانية' })).status).toBe(400);
    expect(await Notification.countDocuments({ userId: fx.u.raghad._id, type: 'bd.saving.decided' })).toBe(1);
    expect(await BdEvent.countDocuments({ recordId: imp._id, type: 'saving_confirmed' })).toBe(1);
    const after = await api(fx.t.ceo).get(`/bd/kpi?period=${month}`);
    expect(kpi(after, 'bd.savings')).toMatchObject({ actual: 900_000, detail: { pendingHalalas: 0 } });
    expect((await api(fx.t.reem).get('/bd/kpi')).status).toBe(403);
  });

  it('the nine KPIs are measures of the one store; risks treated, recommendations and services counted in their period', async () => {
    const fx = await bdSetup();
    const codes = listKpiDefinitions('business_development').map((d) => d.code);
    expect(codes).toHaveLength(9);
    const risk = await api(fx.t.raghad).post('/bd/risks', { kind: 'challenge', title: 'بطء اعتماد العروض', description: 'اعتماد يدوي', departmentId: String(fx.dept.sales._id), likelihood: 'medium', impact: 'high', ownerUserId: String(fx.u.reem._id), deadline: dayFromToday(10) });
    expect(risk.status, JSON.stringify(risk.body)).toBe(201);
    expect((await api(fx.t.reem).post(`/bd/risks/${risk.body._id}/actions/treated`, { note: 'أُضيف اعتماد في النظام' })).status).toBe(200);
    const svc = await api(fx.t.raghad).post('/bd/improvements', { title: 'خدمة فرز للمجمعات', description: 'خدمة جديدة تجريبية', kind: 'new_service', departmentId: String(fx.dept.sales._id), source: 'analysis' });
    expect((await api(fx.t.nawaf).post(`/bd/improvements/${svc.body._id}/actions/approve`, {})).status).toBe(200);
    expect((await api(fx.t.raghad).post(`/bd/improvements/${svc.body._id}/actions/implement`, {})).status).toBe(200);
    // The KPIs' month is Riyadh's (UTC's would be the previous month from 21:00 UTC on a month's last day).
    const month = riyadhPeriod();
    const res = await api(fx.t.raghad).get(`/bd/kpi?period=${month}`);
    expect(res.body.items).toHaveLength(9);
    const by = Object.fromEntries((res.body.items as { code: string; actual: number | null }[]).map((k) => [k.code, k.actual]));
    expect(by['bd.challenges_treated']).toBe(1);
    expect(by['bd.new_services']).toBe(1);
    expect(by['bd.new_revenue']).toBe(0);
    expect(by['bd.plan_execution']).toBeNull();
    expect(await bdKpiActual('bd.challenges_treated', month)).toBe(1);
    expect((await api(fx.t.raghad).get('/bd/kpi?period=2026-13')).status).toBe(400);
  });
});

describe('BD b6 — «السجل» [BD §1.6]', () => {
  it('every step searched by number, title, note or person; exports for BD and the executive only', async () => {
    const fx = await bdSetup();
    const imp = await implementedWithSaving(fx);
    const all = await api(fx.t.raghad).get('/bd/log');
    expect(all.status).toBe(200);
    expect(all.body.total).toBeGreaterThanOrEqual(3);
    const byNumber = await api(fx.t.ceo).get(`/bd/log?q=${encodeURIComponent(imp.number)}`);
    expect(byNumber.body.items.every((r: { number: string }) => r.number === imp.number)).toBe(true);
    expect(byNumber.body.items.map((r: { type: string }) => r.type)).toEqual(expect.arrayContaining(['created', 'approve', 'implement']));
    expect(byNumber.body.items[0]).toMatchObject({ recordTypeAr: 'فرصة تطوير', link: `/bd/improvements/${imp._id}` });
    expect((await api(fx.t.raghad).get(`/bd/log?q=${encodeURIComponent('نواف')}`)).body.items.every((r: { byName: string }) => r.byName === 'نواف')).toBe(true);
    expect((await api(fx.t.raghad).get('/bd/log?type=risk')).body.total).toBe(0);
    expect((await api(fx.t.raghad).get('/bd/log?type=bogus')).status).toBe(400);
    expect((await api(fx.t.reem).get('/bd/log')).status).toBe(403);
    for (const who of ['raghad', 'ceo'] as const) {
      const x = await api(fx.t[who]).post('/export', { resource: 'bd.log', fields: ['number', 'typeAr', 'byName'], format: 'preview', filters: { q: imp.number } });
      expect(x.status, who).toBe(200);
      expect(x.body.rows.length).toBeGreaterThanOrEqual(3);
    }
    for (const r of ['bd.improvements', 'bd.projects', 'bd.kpi']) expect((await api(fx.t.raghad).post('/export', { resource: r, fields: r === 'bd.kpi' ? ['nameAr', 'value'] : ['number'], format: 'xlsx' })).status, r).toBe(200);
    for (const who of ['reem', 'ziad', 'hessa'] as const) expect((await api(fx.t[who]).post('/export', { resource: 'bd.log', fields: ['number'] })).status, who).toBe(403);
  });
});
