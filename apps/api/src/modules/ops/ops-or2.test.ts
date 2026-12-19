import { describe, expect, it } from 'vitest';
import { Notification } from '../../core/notifications/model';
import { initiativeAtOps, opsApi as api, opsSetup, rentalAtOps } from '../../test/opsFixtures';
import { rebuildJobs } from './jobs.service';

/**
 * OR2 — discussions on Operations records [SAL §10.3; OPS §2.1, §2.4; DECISIONS §44 Q6–Q8]: a thread opened from
 * Operations' request page is tied to the source record, so the referring department finds the same thread on its own
 * page; a visit has its own threads. The desk may open them on every source the intake shows; an outsider may not.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const thread = (recordType: string, recordId: string, targetDepartmentId: unknown, title = 'موعد التسليم') => ({
  recordType,
  recordId,
  title,
  details: 'نحتاج تأكيد موعد التسليم مع العميل قبل الجدولة',
  targetDepartmentId: String(targetDepartmentId),
});

describe('OR2 — discussions from Operations’ pages [DECISIONS §44 Q6–Q8]', () => {
  it('a thread on a Sales request is the request’s own: Sales sees it on its page, replies; only the opener closes it', async () => {
    const fx = await opsSetup();
    const r = await rentalAtOps(fx);
    await rebuildJobs();
    const d = await api(fx.t.khalid).post('/discussions', thread('sales_request', r.id, fx.dept.sales._id));
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(d.body).toMatchObject({ number: expect.stringMatching(/^DSC-\d{4}-\d{5}$/), state: 'new' });
    expect(await Notification.exists({ userId: fx.u.saleh._id, type: { $regex: /^discussion\./ } })).toBeTruthy();
    // Sales' request page lists the threads of the request: the same one.
    const onSales = await api(fx.t.saleh).get(`/discussions?view=department&recordType=sales_request&recordId=${r.id}`);
    expect(onSales.status).toBe(200);
    expect(onSales.body.items.map((x: { _id: string }) => x._id)).toEqual([d.body._id]);
    expect((await api(fx.t.saleh).post(`/discussions/${d.body._id}/messages`, { body: 'الموعد مؤكد يوم الأحد' })).status).toBe(201);
    expect((await api(fx.t.saleh).post(`/discussions/${d.body._id}/state`, { state: 'closed', note: 'انتهى' })).status).not.toBe(200);
    const closed = await api(fx.t.khalid).post(`/discussions/${d.body._id}/state`, { state: 'closed', note: 'تأكد الموعد' });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body.state).toBe('closed');
  });

  it('a thread on an initiative reaches Sustainability; a visit has its own threads', async () => {
    const fx = await opsSetup();
    const ini = await initiativeAtOps(fx);
    await rebuildJobs();
    const d = await api(fx.t.turki).post('/discussions', thread('sustainability_initiative', ini.id, fx.dept.sustainability._id, 'أوقات عمل الجهة'));
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect((await api(fx.t.reem).get(`/discussions/${d.body._id}`)).status).toBe(200);

    const r = await rentalAtOps(fx);
    await rebuildJobs();
    const v = await api(fx.t.turki).post(`/ops/requests/sales_request/${r.id}/visits`, { type: 'deliver', scheduledStart: inHours(5), assigneeUserIds: [String(fx.u.fahad._id)] });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    const onVisit = await api(fx.t.khalid).post('/discussions', thread('ops_visit', v.body._id, fx.dept.sales._id, 'الوصول إلى الموقع'));
    expect(onVisit.status, JSON.stringify(onVisit.body)).toBe(201);
    expect((await api(fx.t.khalid).get(`/discussions?recordType=ops_visit&recordId=${v.body._id}`)).body.items).toHaveLength(1);
  });

  it('an employee who may not open the record cannot open a thread on it', async () => {
    const fx = await opsSetup();
    const r = await rentalAtOps(fx);
    const res = await api(fx.t.omar).post('/discussions', thread('sales_request', r.id, fx.dept.sales._id));
    expect(res.status).toBe(400);
  });
});
