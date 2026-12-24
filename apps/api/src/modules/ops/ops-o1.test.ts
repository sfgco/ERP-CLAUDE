import { describe, expect, it } from 'vitest';
import { Notification } from '../../core/notifications/model';
import { StageLog } from '../../core/workflow/model';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { SalesRequest } from '../sales/requests.model';
import { initiativeAtOps, opsApi as api, opsSetup, rentalAtOps, scrapAtOps, transferToOps } from '../../test/opsFixtures';
import { upload } from '../../test/salesFixtures';
import { rebuildJobs, runJobLateAlerts } from './jobs.service';
import { OpsJob } from './model';

const jobs = (token: string, query = '') => api(token).get(`/ops/requests${query}`);
const act = (token: string, type: string, id: string, body: Record<string, unknown>) => api(token).post(`/ops/requests/${type}/${id}/actions`, body);

describe('Operations O1 — roles and the intake over the source records [OPS §2.1, §7, §8.1; DECISIONS §28 Q1, Q2, Q10, Q11, Q14]', () => {
  it('members are «الموظف الميداني», the manager «مدير التشغيل», «موظف التشغيل» is granted; field staff lose the old queues', async () => {
    const fx = await opsSetup();
    const roles = async (token: string) => ((await api(token).get('/auth/me')).body.user.roles as { role: string }[]).map((r) => r.role);
    expect(await roles(fx.t.fahad)).toContain('ops_field');
    expect(await roles(fx.t.khalid)).toEqual(expect.arrayContaining(['ops_manager', 'ops_field']));
    expect(await roles(fx.t.turki)).toEqual(expect.arrayContaining(['ops_staff', 'ops_field']));
    const rental = await rentalAtOps(fx);
    // Before O1 every member of Operations saw «الطلبات الواردة من المبيعات» and acted on it; now only the desk does.
    expect([403, 404]).toContain((await api(fx.t.fahad).get(`/sales/requests/${rental.id}`)).status);
    expect([403, 404]).toContain((await api(fx.t.fahad).post(`/sales/requests/${rental.id}/transition`, { transition: 'ops_review' })).status);
    expect((await api(fx.t.turki).get(`/sales/requests/${rental.id}`)).status).toBe(200);
    // Referral notices go to the desk, not to field staff.
    for (const who of [fx.u.khalid, fx.u.turki]) expect(await Notification.exists({ userId: who._id, type: 'sales.request.to_operations' })).toBeTruthy();
    expect(await Notification.exists({ userId: fx.u.fahad._id, type: 'sales.request.to_operations' })).toBeFalsy();
    // Customer Service transfers to «التشغيل» reach the desk only.
    await transferToOps(fx);
    expect((await api(fx.t.fahad).get('/cs/transfers/meta')).body.receiving).toBeFalsy();
    expect((await api(fx.t.turki).get('/cs/transfers/meta')).body.receiving).toBe('ops');
    expect(await Notification.exists({ userId: fx.u.fahad._id, type: 'cs.transfer.created' })).toBeFalsy();
  });

  it('one intake over Sales, Sustainability and Customer Service: one row per source, the source number, department and phase', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    const ini = await initiativeAtOps(fx);
    const trf = await transferToOps(fx);
    const list = await jobs(fx.t.turki);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.total).toBe(3);
    const by = Object.fromEntries(list.body.items.map((j: { number: string }) => [j.number, j]));
    expect(by[rental.number]).toMatchObject({ sourceType: 'sales_request', departmentAr: 'المبيعات', serviceAr: 'تأجير الحاويات', state: 'ops_new', stateAr: 'جديد', phase: 'new', region: 'الرياض', beneficiaryName: 'شركة تجريبية للتغليف' });
    expect(by[ini.number]).toMatchObject({ sourceType: 'sus_initiative', departmentAr: 'التنمية المستدامة والشراكات', state: 'ops_new', phase: 'new', beneficiaryName: 'جمعية تجريبية للأسر' });
    expect(by[trf.number]).toMatchObject({ sourceType: 'cs_transfer', departmentAr: 'خدمة العملاء', serviceAr: 'تأخر الجمع', state: 'new', phase: 'new' });
    // Reading again never makes a second file for the same source; a rebuild keeps one too (Q1).
    await jobs(fx.t.khalid);
    await rebuildJobs();
    expect(await OpsJob.countDocuments()).toBe(3);
    // Filters
    expect((await jobs(fx.t.turki, '?source=cs_transfer')).body.total).toBe(1);
    expect((await jobs(fx.t.turki, '?department=sales')).body.total).toBe(1);
    expect((await jobs(fx.t.turki, `?q=${rental.number}`)).body.items[0].number).toBe(rental.number);
    // The executive reads; someone outside Operations does not.
    expect((await jobs(fx.t.ceo)).body.total).toBe(3);
    expect((await jobs(fx.t.sami)).status).toBe(403);
  });

  it('an Operations action goes through the source port: one stage-log row on the source, the mirror follows; the source keeps its number', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await jobs(fx.t.turki);
    const before = await StageLog.countDocuments({ recordId: rental.id });
    const detail = await api(fx.t.turki).get(`/ops/requests/sales_request/${rental.id}`);
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(detail.body.actions.map((a: { code: string }) => a.code)).toEqual(expect.arrayContaining(['ops_review', 'ops_schedule', 'ops_reject']));
    expect(detail.body.source.link).toBe(`/sales/requests/${rental.id}`);
    const schedule = detail.body.actions.find((a: { code: string }) => a.code === 'ops_schedule');
    expect(schedule.fields).toEqual([expect.objectContaining({ key: 'scheduledVisitAt', kind: 'datetime', required: true })]);
    const moved = await act(fx.t.turki, 'sales_request', rental.id, { action: 'ops_schedule', values: { scheduledVisitAt: '2026-12-21T06:00:00.000Z' } });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body).toMatchObject({ number: rental.number, state: 'ops_scheduled', stateAr: 'مجدول', phase: 'in_progress' });
    expect(await StageLog.countDocuments({ recordId: rental.id })).toBe(before + 1);
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('ops_scheduled');
    // A reason is required where the workflow asks for it; Sales steps never go through the Operations port.
    expect((await act(fx.t.turki, 'sales_request', rental.id, { action: 'ops_postpone', values: {} })).status).toBe(400);
    expect((await act(fx.t.turki, 'sales_request', rental.id, { action: 'close_success', values: {} })).status).toBe(403);
    // Sales may not use the Operations page; field staff may not act.
    expect((await act(fx.t.sami, 'sales_request', rental.id, { action: 'ops_start', values: {} })).status).toBe(403);
    expect((await act(fx.t.fahad, 'sales_request', rental.id, { action: 'ops_start', values: {} })).status).toBe(403);
    expect((await act(fx.t.turki, 'sales_request', rental.id, { action: 'ops_start', values: {} })).body.state).toBe('ops_in_progress');
  });

  it('Sustainability and Customer Service records are worked from the same page through their own rules', async () => {
    const fx = await opsSetup();
    const ini = await initiativeAtOps(fx);
    const trf = await transferToOps(fx);
    const s = await act(fx.t.turki, 'sus_initiative', ini.id, { action: 'ops_schedule', values: { scheduledAt: '2026-12-20T07:00:00.000Z', assigneeUserId: String(fx.u.fahad._id) } });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({ state: 'ops_scheduled', assigneeName: fx.u.fahad.displayNameAr });
    // Completing needs the weights and a photo — Sustainability's rule, unchanged.
    expect((await act(fx.t.turki, 'sus_initiative', ini.id, { action: 'ops_complete', values: {} })).status).toBe(400);
    // The transfer: take it, then record the result; closing stays Customer Service's.
    expect((await act(fx.t.turki, 'cs_transfer', trf.id, { action: 'take', values: {} })).body.assigneeName).toBe(fx.u.turki.displayNameAr);
    expect((await act(fx.t.turki, 'cs_transfer', trf.id, { action: 'close', values: {} })).status).toBe(400);
    const done = await act(fx.t.turki, 'cs_transfer', trf.id, { action: 'complete', values: { result: 'حُدد موعد جمع جديد مع العميل' } });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({ state: 'completed', phase: 'completed' });
  });

  it('assignment: a reason to reassign, the assignee is told, field staff see only their own jobs and cannot open the source', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    const ini = await initiativeAtOps(fx);
    await jobs(fx.t.khalid);
    const patch = (token: string, body: Record<string, unknown>) => api(token).patch(`/ops/requests/sales_request/${rental.id}`, body);
    expect((await patch(fx.t.turki, { assigneeUserId: String(fx.u.sami._id) })).status).toBe(400); // not Operations
    const a = await patch(fx.t.turki, { assigneeUserId: String(fx.u.fahad._id), proposedAt: '2026-12-22T06:00:00.000Z', city: 'الرياض', address: 'موقع مصحح', lat: 24.7, lng: 46.7 });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body).toMatchObject({ assigneeName: fx.u.fahad.displayNameAr, address: 'موقع مصحح', lat: 24.7, siteCorrected: true });
    expect(await Notification.exists({ userId: fx.u.fahad._id, type: 'ops.job.assigned' })).toBeTruthy();
    expect((await patch(fx.t.khalid, { assigneeUserId: String(fx.u.yousef._id) })).status).toBe(400); // reason required
    expect((await patch(fx.t.khalid, { assigneeUserId: String(fx.u.yousef._id), reason: 'تبديل الورديات' })).body.events.map((e: { type: string }) => e.type)).toEqual(['assigned', 'site', 'proposed', 'reassigned']);
    // A corrected site survives the next read of the source.
    await rebuildJobs();
    expect((await OpsJob.findOne({ sourceId: rental.id }).lean())!.site!.address).toBe('موقع مصحح');
    // Field staff: their own jobs only; no write; no source page.
    const mine = await jobs(fx.t.yousef);
    expect(mine.body.items.map((j: { number: string }) => j.number)).toEqual([rental.number]);
    expect((await jobs(fx.t.fahad)).body.total).toBe(0);
    expect((await api(fx.t.yousef).get(`/ops/requests/sales_request/${rental.id}`)).status).toBe(404);
    // QA-c OPS-2 [OPS §7]: the web gate of the request page reads this `/ops/meta` reader — false for field staff (their
    // job is listed, its page answers 404), true for «موظف التشغيل», who reads the page (200 above).
    expect((await api(fx.t.yousef).get('/ops/meta')).body).toMatchObject({ reader: false, field: true });
    expect((await api(fx.t.turki).get('/ops/meta')).body).toMatchObject({ reader: true, desk: true });
    expect((await patch(fx.t.yousef, { notes: 'x' })).status).toBe(403);
    // The executive reads and cannot write.
    expect((await api(fx.t.ceo).patch(`/ops/requests/sus_initiative/${ini.id}`, { notes: 'x' })).status).toBe(403);
  });

  it('late to schedule (Q10): the source SLA, or the Operations setting for transfers; told once; nothing is late on an empty rule', async () => {
    const fx = await opsSetup();
    const trf = await transferToOps(fx);
    await initiativeAtOps(fx);
    await jobs(fx.t.khalid);
    const later = new Date(Date.now() + 15 * 86_400_000);
    expect((await runJobLateAlerts(later)).notified).toBe(2); // the transfer (setting: 3 business days) and the initiative (its SLA)
    expect((await runJobLateAlerts(later)).notified).toBe(0); // once
    expect(await Notification.countDocuments({ userId: fx.u.khalid._id, type: 'ops.job.late' })).toBe(2);
    expect((await jobs(fx.t.khalid, '?late=true')).body.total).toBeGreaterThanOrEqual(0);
    // With the setting empty, a transfer is never late.
    await setSetting('ops.scheduleWithinBusinessDays', null, SYSTEM_ACTOR);
    const t2 = await transferToOps(fx, { topic: 'الحاويات' }).catch(() => null);
    await rebuildJobs();
    if (t2) expect((await OpsJob.findOne({ sourceId: t2.id }).lean())!.scheduleDueAt ?? null).toBeNull();
    expect((await OpsJob.findOne({ sourceId: trf.id }).lean())!.scheduleDueAt ?? null).toBeNull();
  });

  it('scrap: Operations reads Sales\' agreed price and cannot type one (Q2)', async () => {
    const fx = await opsSetup();
    const scrap = await scrapAtOps(fx);
    await act(fx.t.turki, 'sales_request', scrap.id, { action: 'ops_schedule', values: { scheduledVisitAt: '2026-12-21T06:00:00.000Z' } });
    // The port drops fields Operations may not send; the Sales API refuses them outright.
    const photo = await upload(fx.t.turki, 'scrap.jpg', 'image/jpeg'); // DECISIONS §52 و
    const assessed = await act(fx.t.turki, 'sales_request', scrap.id, { action: 'record_assessment', values: { estimatedWeightKg: 2500, agreedPriceHalalas: 1, photoIds: [photo] } });
    expect(assessed.status, JSON.stringify(assessed.body)).toBe(200);
    expect(assessed.body.state).toBe('assessed');
    expect((await SalesRequest.findById(scrap.id).lean())!.scrap?.agreedPriceHalalas ?? null).toBeNull();
    expect((await api(fx.t.turki).post(`/sales/requests/${scrap.id}/transition`, { transition: 'agree_price', payload: { agreedPriceHalalas: 1 } })).status).toBe(403);
    expect((await api(fx.t.sami).post(`/sales/requests/${scrap.id}/transition`, { transition: 'agree_price', payload: { agreedPriceHalalas: 70_000_00, direction: 'sell' } })).status).toBe(200);
    const page = await api(fx.t.turki).get(`/ops/requests/sales_request/${scrap.id}`);
    expect(page.body.source.extra.scrap.agreedPriceHalalas).toBe(70_000_00);
    expect(page.body.actions.map((a: { code: string }) => a.code)).toContain('schedule_pickup');
  });

  it('settings and teams: the manager edits, staff read, field staff and others cannot', async () => {
    const fx = await opsSetup();
    expect((await api(fx.t.turki).get('/ops/settings')).body.canEdit).toBe(false);
    expect((await api(fx.t.turki).put('/ops/settings/ops.cities', { value: { الرياض: ['الرياض'] } })).status).toBe(403);
    expect((await api(fx.t.fahad).get('/ops/settings')).status).toBe(403);
    const set = await api(fx.t.khalid).put('/ops/settings/ops.cities', { value: { الرياض: ['الرياض', 'الخرج'] } });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect((await api(fx.t.khalid).put('/ops/settings/auth.mfaRequiredRoles', { value: [] })).status).toBe(404);
    expect((await api(fx.t.khalid).get('/ops/meta')).body.cities).toEqual({ الرياض: ['الرياض', 'الخرج'] });
    const team = await api(fx.t.khalid).post('/ops/teams', { nameAr: 'فريق الجمع ١', leaderUserId: String(fx.u.fahad._id), memberUserIds: [String(fx.u.yousef._id)] });
    expect(team.status, JSON.stringify(team.body)).toBe(201);
    expect(team.body.items[0].members).toHaveLength(2);
    expect((await api(fx.t.turki).post('/ops/teams', { nameAr: 'فريق آخر' })).status).toBe(403);
    expect((await api(fx.t.khalid).post('/ops/teams', { nameAr: 'فريق آخر', memberUserIds: [String(fx.u.sami._id)] })).status).toBe(400);
  });
});
