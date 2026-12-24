import { describe, expect, it } from 'vitest';
import { AuditLog } from './core/audit/model';
import { Notification } from './core/notifications/model';
import { Outbox } from './core/outbox/model';
import { processOutbox } from './core/outbox/service';
import { csApi as api, day } from './test/csFixtures';
import {
  initiativeAtOps,
  opsSetup,
  rentalAtOps,
  salesCustomer,
  transferToOps,
  type OpsFx,
} from './test/opsFixtures';
import { upload } from './test/salesFixtures';
import { registerOpsSubscribers } from './modules/ops/events';
import { rebuildJobs, sweepOpenVisitSources } from './modules/ops/jobs.service';
import { OpsJob, OpsVehicleBooking, OpsVisit, OpsVisitEvent } from './modules/ops/model';
import { SalesRequest } from './modules/sales/requests.model';
import { SusInitiative } from './modules/sustainability/model';

/**
 * QA owner FLW-13 [OPS §2.1, §2.4; SAL §6.2; SUS §6.2, §9; CS §6.7; DECISIONS §50 «قرارات المالك 2026-12-24»]: «لو ألغى
 * القسم المحيل طلبه أو سحبه، الزيارات المفتوحة عليه تنلغي تلقائياً مع السبب، ويوصل إشعار للموظف الميداني ولمكتب التشغيل».
 * Every step through the HTTP API by the account that really does it; the move the system makes by itself is checked in the
 * visit's log (by «النظام», with the reason and the event that caused it), in the audit and in the notification centres of
 * the field employee (one notice per visit) and the desk (one per request), the one who took the closing step left out.
 * The notices go through the outbox: `deliver()` runs the worker.
 */

type Note = { type: string; bodyAr: string; link: string };
/** The notices of a type in the reader's own notification centre (EP §15), read through the API. */
const notices = async (token: string, type = 'ops.visit.cancelled'): Promise<Note[]> => {
  const r = await api(token).get(`/notifications?types=${type}&limit=100`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.items as Note[];
};
const links = async (token: string, type?: string) => (await notices(token, type)).map((n) => n.link).sort();
/** The outbox worker, as the scheduled function runs it; an event published while delivering waits for the next pass. */
const deliver = async () => {
  for (let i = 0; i < 3; i++) await processOutbox(500);
};
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
/** The Riyadh day of an instant (the field employee's «مهامي اليوم»). */
const riyadhDayOf = (iso: string) => new Date(Date.parse(iso) + 3 * 3600_000).toISOString().slice(0, 10);
const today = () => riyadhDayOf(new Date().toISOString());
const here = { lat: 24.71, lng: 46.67, accuracyM: 10 };
const page = (id: string) => `/ops/visits/${id}`;
const jobPage = (type: string, id: string) => `/ops/requests/${type}/${id}`;

/** A visit the desk sets on a request, assigned to the field employee unless the body names others. */
async function visit(fx: OpsFx, type: string, id: string, body: Record<string, unknown>) {
  const r = await api(fx.t.turki).post(`/ops/requests/${type}/${id}/visits`, {
    assigneeUserIds: [String(fx.u.fahad._id)],
    ...body,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { _id: string; number: string };
}
const act = (token: string, id: string, body: Record<string, unknown>) =>
  api(token).post(`/ops/visits/${id}/actions`, body);
const visitRow = async (id: string) => (await OpsVisit.findById(id).lean())!;
/** The visit's automatic cancel: its rows in the visit's log and in the audit. */
const autoCancel = async (id: string) => ({
  events: await OpsVisitEvent.find({ visitId: id, type: 'source_closed' }).lean(),
  audits: await AuditLog.find({
    resource: 'ops.visits',
    resourceId: id,
    action: 'transition',
    system: true,
  }).lean(),
});
/** Everything FLW-13 writes, counted — a repeat must leave it as it is. */
const written = async () => ({
  events: await OpsVisitEvent.countDocuments({ type: 'source_closed' }),
  audits: await AuditLog.countDocuments({ resource: 'ops.visits', system: true }),
  notices: await Notification.countDocuments({
    type: { $in: ['ops.visit.cancelled', 'ops.visit.finish_required', 'ops.job.suspended'] },
  }),
  outbox: await Outbox.countDocuments({
    type: { $in: ['ops.visits.cancelled_by_source', 'ops.visit.finish_required', 'ops.request.suspended'] },
  }),
});
/** The source's step in its own words, the request, the reason given with it. */
const closing = (step: string, dept: string, number: string, reason?: string) =>
  `«${step}» على طلب ${dept} ${number}${reason ? ` — السبب: ${reason}` : ''}`;
const because = (step: string, dept: string, number: string, reason?: string) =>
  `أُلغيت تلقائياً: ${closing(step, dept, number, reason)}`;
const transition = (token: string, id: string, code: string, reason?: string) =>
  api(token).post(`/sales/requests/${id}/transition`, { transition: code, ...(reason ? { reason } : {}) });

describe('QA owner FLW-13 — a withdrawn or cancelled request takes its open visits with it [OPS §2.1, §2.4; DECISIONS §50]', () => {
  it('Sales «تم إلغاء المشروع»: the scheduled and the in-progress visits are cancelled with the reason, the done one stays; one notice per visit to its field employee, one per request to the desk; log, audit and the vehicle follow; a repeat moves and tells nothing twice; the cancelled visit is never started [SAL §6.2; OPS §2.4]', async () => {
    const fx = await opsSetup();
    const { t, u } = fx;
    registerOpsSubscribers();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const at = inHours(2);
    const done = await visit(fx, 'sales_request', rental.id, { type: 'deliver', scheduledStart: at });
    const scheduled = await visit(fx, 'sales_request', rental.id, { type: 'collect', scheduledStart: at });
    const started = await visit(fx, 'sales_request', rental.id, {
      type: 'collect',
      scheduledStart: at,
      assigneeUserIds: [String(u.yousef._id)],
    });
    // A vehicle booked for the scheduled visit (OPS §2.3 ثالثاً «جدول المهام والحجوزات»).
    const car = await api(t.khalid).post('/ops/vehicles', {
      plate: 'FLW13-1',
      typeLabel: 'شاحنة صغيرة',
      homeRegion: 'الرياض',
      serviceAreas: [{ region: 'الرياض' }],
    });
    expect(car.status, JSON.stringify(car.body)).toBe(201);
    const booked = await api(t.turki).post('/ops/vehicles/bookings', {
      vehicleId: car.body._id,
      from: at,
      to: inHours(3),
      visitId: scheduled._id,
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    // The delivery took place (a non-final visit: the request stays with Operations); the second pickup is under way.
    expect((await act(t.fahad, done._id, { action: 'start', location: here })).status).toBe(200);
    const photo = await upload(t.fahad, 'before.jpg', 'image/jpeg');
    expect((await api(t.fahad).patch(page(done._id), { photosBefore: [photo] })).status).toBe(200);
    const finished = await act(t.fahad, done._id, {
      action: 'finish',
      location: here,
      proofAttachmentId: await upload(t.fahad, 'receipt.pdf'),
    });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    expect((await act(t.yousef, started._id, { action: 'start', location: here })).status).toBe(200);
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('ops_in_progress');

    // Refused: the rep may not cancel the project — the Sales manager does [SAL §6.2].
    expect((await transition(t.sami, rental.id, 'cancel', 'x')).status).toBe(403);
    const cancel = await transition(t.saleh, rental.id, 'cancel', 'ألغى العميل التعاقد');
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('cancelled');

    // The field employee opens his day: his own requests are read first; the visit is «ملغاة» with its reason.
    const reason = because('تم إلغاء المشروع', 'المبيعات', rental.number, 'ألغى العميل التعاقد');
    const myDay = await api(t.fahad).get(`/ops/visits/day?day=${riyadhDayOf(at)}`);
    expect(myDay.status, JSON.stringify(myDay.body)).toBe(200);
    expect(myDay.body.items.find((v: { _id: string }) => v._id === scheduled._id)).toMatchObject({
      state: 'cancelled',
      stateAr: 'ملغاة',
      finishRuleAr: '',
      reason,
    });
    expect(myDay.body.items.find((v: { _id: string }) => v._id === done._id)).toMatchObject({
      state: 'done',
    });
    expect(myDay.body.earlierOpen).toEqual([]);
    expect(await visitRow(scheduled._id)).toMatchObject({ state: 'cancelled', reason });
    expect(await visitRow(started._id)).toMatchObject({ state: 'cancelled', reason });
    expect((await visitRow(done._id)).state).toBe('done');
    // «مهامي» lists open visits only.
    expect(JSON.stringify((await api(t.fahad).get('/tasks/related')).body)).not.toContain(scheduled.number);

    // Written like any other step: the visit's log by «النظام» with the reason and its cause, and the audit.
    const v = await api(t.turki).get(page(started._id));
    expect(v.body).toMatchObject({
      state: 'cancelled',
      stateAr: 'ملغاة',
      reason,
      can: { confirm: false, start: false, work: false, finish: false, notDone: false, cancel: false },
    });
    expect(v.body.events.at(-1)).toMatchObject({
      type: 'source_closed',
      byName: 'النظام',
      from: 'قيد التنفيذ',
      to: 'ملغاة',
      note: reason,
    });
    for (const [id, from] of [
      [scheduled._id, 'scheduled'],
      [started._id, 'in_progress'],
    ]) {
      const { events, audits } = await autoCancel(id);
      expect(events).toHaveLength(1);
      expect(events[0].cause).toMatchObject({
        rule: 'FLW-13',
        event: 'ops.sync',
        sourceType: 'sales_request',
        sourceId: rental.id,
        sourceNumber: rental.number,
        sourceState: 'cancelled',
        step: 'cancel',
        stepAr: 'تم إلغاء المشروع',
        byUserId: String(u.saleh._id),
      });
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        system: true,
        before: { state: from },
        after: { state: 'cancelled', reason },
        meta: { rule: 'FLW-13', step: 'cancel', sourceNumber: rental.number },
      });
    }
    expect(await autoCancel(done._id)).toEqual({ events: [], audits: [] });
    // The release of the desk's «إلغاء»: the vehicle booked for it is free again.
    expect((await OpsVehicleBooking.findOne({ visitId: scheduled._id }).lean())!.state).toBe('cancelled');
    // The notices were written with the move, as one outbox event of the request.
    const event = await Outbox.findOne({ type: 'ops.visits.cancelled_by_source' }).lean();
    expect(event).toMatchObject({ aggregateType: 'ops_job', status: 'pending' });
    expect((event!.payload as { visits: { id: string }[] }).visits.map((x) => x.id).sort()).toEqual(
      [scheduled._id, started._id].sort(),
    );
    expect(await notices(t.fahad)).toEqual([]);

    await deliver();
    // Told: each field employee of his own visit; the desk once of the request, both visits named.
    expect((await notices(t.fahad)).map((n) => [n.link, n.bodyAr])).toEqual([
      [page(scheduled._id), expect.stringContaining(reason)],
    ]);
    expect(await links(t.yousef)).toEqual([page(started._id)]);
    for (const desk of [t.turki, t.khalid]) {
      const [n, ...more] = await notices(desk);
      expect(more).toEqual([]);
      expect(n).toMatchObject({
        link: jobPage('sales_request', rental.id),
        bodyAr: expect.stringContaining(reason),
      });
      expect(n.bodyAr).toContain(scheduled.number);
      expect(n.bodyAr).toContain(started.number);
    }
    expect(await notices(t.saleh)).toEqual([]);
    expect(await notices(t.sami)).toEqual([]);

    // The cancelled visit is not confirmed, started or worked on, whoever tries.
    const start = await act(t.fahad, scheduled._id, { action: 'start', location: here });
    expect(start.status).toBe(400);
    expect(start.body.error.message).toContain('ملغاة');
    expect((await act(t.fahad, scheduled._id, { action: 'confirm' })).status).toBe(400);
    expect((await act(t.turki, scheduled._id, { action: 'start', location: here })).status).toBe(400);
    const w = await api(t.yousef).post(`/ops/visits/${started._id}/weights`, {
      receivedAt: today(),
      lines: [{ materialCode: 'paper', weightKg: 10 }],
    });
    expect(w.status).toBe(400);
    expect(w.body.error.message).toContain('الزيارة ملغاة');

    // A repeat — the source's event delivered, a rebuild of the index, the daily net, another read — writes nothing twice.
    const before = await written();
    expect(
      await Outbox.exists({
        type: 'sales.request.closed',
        aggregateId: rental.id,
        handledBy: 'ops.flw13.sales.request.closed',
      }),
    ).toBeTruthy();
    await rebuildJobs();
    await sweepOpenVisitSources();
    await api(t.fahad).get(`/ops/visits/day?day=${riyadhDayOf(at)}`);
    await deliver();
    expect(await written()).toEqual(before);
    // Operations wrote nothing on the Sales request.
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('cancelled');
  });

  it('the outbox event alone cancels the visits — `sales.request.closed` (no read of the intake, no step on a visit) [SAL §6.2; OPS §2.4]', async () => {
    const fx = await opsSetup();
    const { t } = fx;
    registerOpsSubscribers();
    const rental = await rentalAtOps(fx);
    const v = await visit(fx, 'sales_request', rental.id, { type: 'deliver', scheduledStart: inHours(4) });
    expect((await transition(t.saleh, rental.id, 'cancel', 'ألغى العميل')).status).toBe(200);
    expect((await visitRow(v._id)).state).toBe('scheduled');
    await deliver();
    expect(await visitRow(v._id)).toMatchObject({
      state: 'cancelled',
      reason: because('تم إلغاء المشروع', 'المبيعات', rental.number, 'ألغى العميل'),
    });
    const ev = await Outbox.findOne({ type: 'sales.request.closed', aggregateId: rental.id }).lean();
    expect((await autoCancel(v._id)).events[0].cause).toMatchObject({
      event: 'sales.request.closed',
      eventId: String(ev!._id),
    });
    expect(await links(t.fahad)).toEqual([page(v._id)]);
  });

  it('Sustainability «إلغاء» of an initiative: its in-progress and postponed visits are cancelled by the event alone, before any read of the intake [SUS §6.2; OPS §2.4]', async () => {
    const fx = await opsSetup();
    const { t, u } = fx;
    registerOpsSubscribers();
    const ini = await initiativeAtOps(fx);
    const at = inHours(2);
    const a = await visit(fx, 'sus_initiative', ini.id, { type: 'collect', scheduledStart: at });
    const b = await visit(fx, 'sus_initiative', ini.id, {
      type: 'collect',
      scheduledStart: at,
      assigneeUserIds: [String(u.yousef._id)],
    });
    expect((await act(t.fahad, a._id, { action: 'start', location: here })).status).toBe(200);
    // The desk postpones the other visit — the initiative too, from where Sustainability may cancel it.
    expect((await act(t.turki, b._id, { action: 'postpone', reason: 'تعذر الوصول للموقع' })).status).toBe(
      200,
    );
    expect((await SusInitiative.findById(ini.id).lean())!.state).toBe('ops_postponed');
    // Refused: Operations does not cancel Sustainability's request.
    expect(
      (
        await api(t.turki).post(`/sustainability/initiatives/${ini.id}/actions`, {
          action: 'cancel',
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    const cancelled = await api(t.reem).post(`/sustainability/initiatives/${ini.id}/actions`, {
      action: 'cancel',
      reason: 'ألغت الجهة المبادرة',
    });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.state).toBe('cancelled');
    expect((await visitRow(a._id)).state).toBe('in_progress'); // nothing read the intake yet

    await deliver();
    const reason = because('إلغاء', 'التنمية المستدامة والشراكات', ini.number, 'ألغت الجهة المبادرة');
    expect(await visitRow(a._id)).toMatchObject({ state: 'cancelled', reason });
    expect(await visitRow(b._id)).toMatchObject({ state: 'cancelled', reason });
    const event = await Outbox.findOne({
      type: 'sustainability.initiative.cancelled',
      aggregateId: ini.id,
    }).lean();
    expect(event?.status).toBe('delivered');
    for (const [id, from] of [
      [a._id, 'in_progress'],
      [b._id, 'postponed'],
    ]) {
      const { events, audits } = await autoCancel(id);
      expect(events.map((e) => [e.byName, e.from, e.to, e.note])).toEqual([
        ['النظام', from === 'in_progress' ? 'قيد التنفيذ' : 'مؤجلة', 'ملغاة', reason],
      ]);
      expect(events[0].cause).toMatchObject({
        rule: 'FLW-13',
        event: 'sustainability.initiative.cancelled',
        eventId: String(event!._id),
        sourceType: 'sus_initiative',
        step: 'cancel',
        stepAr: 'إلغاء',
      });
      expect(audits.map((x) => x.before)).toEqual([{ state: from }]);
    }
    expect(await links(t.fahad)).toEqual([page(a._id)]);
    expect(await links(t.yousef)).toEqual([page(b._id)]);
    expect(await links(t.turki)).toEqual([jobPage('sus_initiative', ini.id)]);
    expect(await notices(t.reem)).toEqual([]);
    // The weights stay out of Sustainability's totals: the visit takes none.
    expect(
      (
        await api(t.fahad).post(`/ops/visits/${a._id}/weights`, {
          receivedAt: today(),
          lines: [{ materialCode: 'clothes', weightKg: 80 }],
        })
      ).status,
    ).toBe(400);
    expect((await api(t.reem).get(`/sustainability/initiatives/${ini.id}`)).body).toMatchObject({
      state: 'cancelled',
      receivedKg: 0,
    });
    const before = await written();
    await deliver();
    await rebuildJobs();
    expect(await written()).toEqual(before);
  });

  it('Sustainability «إلغاء» of a free destruction request: the event `sustainability.destruction.cancelled` alone cancels its visit [SUS §9; OPS §2.1]', async () => {
    const fx = await opsSetup();
    const { t } = fx;
    registerOpsSubscribers();
    const ini = await initiativeAtOps(fx);
    const des = await api(t.reem).post('/sustainability/destruction', {
      entityId: ini.entityId,
      contact: { name: 'مسؤول تجريبي', mobile: '0500000081' },
      materialCodes: ['paper'],
      estimatedQuantityKg: 300,
      location: 'حي تجريبي — مستودع الجهة',
      region: 'الرياض',
      requestedPickupDate: day(3),
    });
    expect(des.status, JSON.stringify(des.body)).toBe(201);
    const v = await visit(fx, 'sus_destruction', des.body._id, {
      type: 'receive',
      scheduledStart: inHours(5),
    });
    expect(
      (
        await api(t.reem).post(`/sustainability/destruction/${des.body._id}/actions`, {
          action: 'cancel',
          reason: 'تخلصت الجهة من المواد',
        })
      ).status,
    ).toBe(200);
    expect((await visitRow(v._id)).state).toBe('scheduled');
    await deliver();
    expect(await visitRow(v._id)).toMatchObject({
      state: 'cancelled',
      reason: because('إلغاء', 'التنمية المستدامة والشراكات', des.body.number, 'تخلصت الجهة من المواد'),
    });
    expect((await autoCancel(v._id)).events[0].cause).toMatchObject({
      event: 'sustainability.destruction.cancelled',
      sourceType: 'sus_destruction',
      sourceNumber: des.body.number,
    });
    expect(await links(t.fahad)).toEqual([page(v._id)]);
    expect(await links(t.khalid)).toEqual([jobPage('sus_destruction', des.body._id)]);
  });

  it('Customer Service «سحب التحويل»: the next step on a visit reads the transfer first — the open visits go, the step is refused [CS §6.7; OPS §2.4]', async () => {
    const fx = await opsSetup();
    const { t, u } = fx;
    registerOpsSubscribers();
    const trf = await transferToOps(fx);
    const at = inHours(2);
    const x = await visit(fx, 'cs_transfer', trf.id, { type: 'collect', scheduledStart: at });
    const y = await visit(fx, 'cs_transfer', trf.id, {
      type: 'collect',
      scheduledStart: at,
      assigneeUserIds: [String(u.yousef._id)],
    });
    expect((await act(t.yousef, y._id, { action: 'start', location: here })).status).toBe(200);
    // Refused: the receiving desk does not withdraw Customer Service's transfer [CS §6.12].
    expect(
      (await api(t.turki).post(`/cs/transfers/${trf.id}/actions`, { action: 'withdraw', reason: 'x' }))
        .status,
    ).toBe(403);
    const withdrawn = await api(t.arwa).post(`/cs/transfers/${trf.id}/actions`, {
      action: 'withdraw',
      reason: 'العميل ألغى الطلب',
    });
    expect(withdrawn.body.state).toBe('closed');
    // No read and no outbox yet: the field employee presses «بدء».
    const start = await act(t.fahad, x._id, { action: 'start', location: here });
    expect(start.status).toBe(400);
    expect(start.body.error.message).toContain('ملغاة');
    const reason = because('سحب التحويل', 'خدمة العملاء', trf.number, 'العميل ألغى الطلب');
    expect(await visitRow(x._id)).toMatchObject({ state: 'cancelled', reason });
    expect(await visitRow(y._id)).toMatchObject({ state: 'cancelled', reason });
    expect((await autoCancel(y._id)).events[0].cause).toMatchObject({
      rule: 'FLW-13',
      sourceType: 'cs_transfer',
      sourceState: 'closed',
      step: 'withdraw',
      stepAr: 'سحب التحويل',
    });
    expect((await autoCancel(y._id)).audits).toHaveLength(1);
    // The desk's own «إلغاء» answers on the cancelled visit, the field employee's «لم تتم» too.
    expect((await act(t.turki, x._id, { action: 'cancel', reason: 'x' })).status).toBe(400);
    expect((await act(t.yousef, y._id, { action: 'not_done', reason: 'x' })).status).toBe(400);
    await deliver();
    expect(await links(t.fahad)).toEqual([page(x._id)]);
    expect(await links(t.yousef)).toEqual([page(y._id)]);
    expect(await links(t.turki)).toEqual([jobPage('cs_transfer', trf.id)]);
    expect(await notices(t.arwa)).toEqual([]);
    expect(
      await Outbox.exists({ type: 'cs.transfer.closed', aggregateId: trf.id, status: 'delivered' }),
    ).toBeTruthy();
    const before = await written();
    await deliver();
    await rebuildJobs();
    expect(await written()).toEqual(before);
  });

  it("Customer Service: a transfer the desk returns as not Operations' from its own page takes its visit at once; the desk member who returned it is not told [CS §6.7, §6.11; OPS §2.1]", async () => {
    const fx = await opsSetup();
    const { t } = fx;
    registerOpsSubscribers();
    const trf = await transferToOps(fx);
    const v = await visit(fx, 'cs_transfer', trf.id, { type: 'collect', scheduledStart: inHours(4) });
    const returned = await api(t.turki).post(`/ops/requests/cs_transfer/${trf.id}/actions`, {
      action: 'return_misrouted',
      reason: 'استفسار عن فاتورة، ليس طلب جمع',
    });
    expect(returned.status, JSON.stringify(returned.body)).toBe(200);
    expect(returned.body.phase).toBe('closed');
    expect(await visitRow(v._id)).toMatchObject({
      state: 'cancelled',
      reason: because(
        'إعادة الطلب: ليس من اختصاص القسم',
        'خدمة العملاء',
        trf.number,
        'استفسار عن فاتورة، ليس طلب جمع',
      ),
    });
    await deliver();
    expect(await links(t.fahad)).toEqual([page(v._id)]);
    expect(await links(t.khalid)).toEqual([jobPage('cs_transfer', trf.id)]);
    expect(await notices(t.turki)).toEqual([]);
  });

  it("Customer Service: the event `cs.transfer.returned` alone takes the visit when the desk returns the transfer from Customer Service's page [CS §6.7, §6.12]", async () => {
    const fx = await opsSetup();
    const { t } = fx;
    registerOpsSubscribers();
    const trf = await transferToOps(fx);
    const v = await visit(fx, 'cs_transfer', trf.id, { type: 'collect', scheduledStart: inHours(4) });
    const returned = await api(t.turki).post(`/cs/transfers/${trf.id}/actions`, {
      action: 'return_misrouted',
      reason: 'ليس من اختصاص التشغيل',
    });
    expect(returned.status, JSON.stringify(returned.body)).toBe(200);
    expect((await visitRow(v._id)).state).toBe('scheduled');
    await deliver();
    expect((await visitRow(v._id)).state).toBe('cancelled');
    expect((await autoCancel(v._id)).events[0].cause).toMatchObject({
      event: 'cs.transfer.returned',
      step: 'return_misrouted',
    });
    expect(await links(t.fahad)).toEqual([page(v._id)]);
    expect(await notices(t.turki)).toEqual([]);
  });

  it("«مؤقت حتى اعتماد المالك»: Sales «تم إيقاف المشروع» cancels nothing — the field employee and the desk are told and the desk decides; Sales closing for good before Operations finished, and Operations' own «ملغي» and «مرفوض», take the visits; «إعادة إلى المبيعات للتعديل» does not [SAL §6.2; OPS §2.1]", async () => {
    const fx = await opsSetup();
    const { t } = fx;
    registerOpsSubscribers();
    const customer = await salesCustomer(fx);
    const rentals = [];
    for (let i = 0; i < 5; i++) rentals.push(await rentalAtOps(fx, customer));
    const [incomplete, suspended, opsCancelled, edited, success] = rentals;
    await rebuildJobs();
    const visits = new Map<string, { _id: string; number: string }>();
    for (const r of [incomplete, suspended, opsCancelled, edited, success])
      visits.set(
        r.id,
        await visit(fx, 'sales_request', r.id, { type: 'deliver', scheduledStart: inHours(6) }),
      );
    const of = (r: { id: string }) => visits.get(r.id)!;

    expect((await transition(t.sami, incomplete.id, 'close_incomplete', 'اكتفى العميل بالعرض')).status).toBe(
      200,
    );
    expect((await transition(t.sami, success.id, 'close_success')).status).toBe(200);
    expect((await transition(t.saleh, suspended.id, 'suspend', 'إيقاف مؤقت للمشروع')).status).toBe(200);
    const opsCancel = await api(t.turki).post(`/ops/requests/sales_request/${opsCancelled.id}/actions`, {
      action: 'ops_cancel',
      reason: 'الموقع غير جاهز',
    });
    expect(opsCancel.status, JSON.stringify(opsCancel.body)).toBe(200);
    // Operations' own step reads the request back at once.
    expect((await visitRow(of(opsCancelled)._id)).state).toBe('cancelled');
    expect((await transition(t.sami, edited.id, 'return_to_sales', 'تعديل عنوان التسليم')).status).toBe(200);
    await deliver();
    expect((await visitRow(of(incomplete)._id)).reason).toBe(
      because('تم الإغلاق دون استكمال', 'المبيعات', incomplete.number, 'اكتفى العميل بالعرض'),
    );
    expect((await visitRow(of(success)._id)).reason).toBe(
      because('تم الإغلاق بنجاح', 'المبيعات', success.number),
    );
    expect((await visitRow(of(opsCancelled)._id)).reason).toBe(
      because('ملغي', 'المبيعات', opsCancelled.number, 'الموقع غير جاهز'),
    );

    // Suspended: the visit stays, is not started while the request is stopped, and its people and the desk are told once.
    expect((await visitRow(of(suspended)._id)).state).toBe('scheduled');
    expect(await autoCancel(of(suspended)._id)).toEqual({ events: [], audits: [] });
    const text = closing('تم إيقاف المشروع', 'المبيعات', suspended.number, 'إيقاف مؤقت للمشروع');
    const told = async (token: string, link: string) =>
      (await notices(token, 'ops.job.suspended')).filter((n) => n.link === link).map((n) => n.bodyAr);
    expect(await told(t.fahad, page(of(suspended)._id))).toEqual([expect.stringContaining(text)]);
    expect(await told(t.turki, jobPage('sales_request', suspended.id))).toEqual([
      expect.stringContaining('يقرر مكتب التشغيل'),
    ]);
    expect(await notices(t.saleh, 'ops.job.suspended')).toEqual([]);
    const start = await act(t.fahad, of(suspended)._id, { action: 'start', location: here });
    expect(start.status).toBe(400);
    expect(start.body.error.message).toContain('الطلب مغلق لدى التشغيل');
    await rebuildJobs();
    await deliver();
    expect(await told(t.fahad, page(of(suspended)._id))).toHaveLength(1);
    // «إعادة إلى المبيعات للتعديل» is a step Sales may take back too: the same notice, read with the request.
    expect(await told(t.fahad, page(of(edited)._id))).toEqual([
      expect.stringContaining(
        closing('إعادة إلى المبيعات للتعديل', 'المبيعات', edited.number, 'تعديل عنوان التسليم'),
      ),
    ]);
    expect(await told(t.khalid, jobPage('sales_request', edited.id))).toHaveLength(1);
    // The desk decides: Sales resumes and the visit is still there for it.
    expect((await transition(t.saleh, suspended.id, 'resume')).status).toBe(200);
    await rebuildJobs();
    expect((await visitRow(of(suspended)._id)).state).toBe('scheduled');

    // Back with Sales to be edited, not closed: the visit waits; sent again and refused by Operations, it goes.
    expect((await visitRow(of(edited)._id)).state).toBe('scheduled');
    expect(await autoCancel(of(edited)._id)).toEqual({ events: [], audits: [] });
    expect((await transition(t.sami, edited.id, 'send_to_operations')).status).toBe(200);
    const rejected = await api(t.turki).post(`/ops/requests/sales_request/${edited.id}/actions`, {
      action: 'ops_reject',
      reason: 'خارج نطاق الخدمة',
    });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(await visitRow(of(edited)._id)).toMatchObject({
      state: 'cancelled',
      reason: because('مرفوض', 'المبيعات', edited.number, 'خارج نطاق الخدمة'),
    });
    await deliver();
    // The desk once per request; the desk member who took Operations' own step is left out of it.
    expect(await links(t.khalid)).toEqual(
      [incomplete, opsCancelled, edited, success].map((r) => jobPage('sales_request', r.id)).sort(),
    );
    expect(await links(t.turki)).toEqual(
      [incomplete, success].map((r) => jobPage('sales_request', r.id)).sort(),
    );
    expect(await links(t.fahad)).toEqual(
      [incomplete, opsCancelled, edited, success].map((r) => page(of(r)._id)).sort(),
    );
  });

  it('«مؤقت حتى اعتماد المالك»: a visit with weights recorded is never cancelled by itself — it stays for the desk to finish, its field employee and the desk are told once; the weights stay counted [OPS §2.4; SUS §10; CS §6.7]', async () => {
    const fx = await opsSetup();
    const { t } = fx;
    registerOpsSubscribers();
    const trf = await transferToOps(fx);
    const weighed = await visit(fx, 'cs_transfer', trf.id, { type: 'collect', scheduledStart: inHours(2) });
    const other = await visit(fx, 'cs_transfer', trf.id, { type: 'collect', scheduledStart: inHours(3) });
    expect((await act(t.fahad, weighed._id, { action: 'start', location: here })).status).toBe(200);
    expect(
      (
        await api(t.fahad).post(`/ops/visits/${weighed._id}/weights`, {
          receivedAt: today(),
          lines: [{ materialCode: 'paper', weightKg: 30 }],
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api(t.arwa).post(`/cs/transfers/${trf.id}/actions`, {
          action: 'withdraw',
          reason: 'العميل ألغى الطلب',
        })
      ).body.state,
    ).toBe('closed');
    await deliver();
    expect((await visitRow(weighed._id)).state).toBe('in_progress');
    expect(await autoCancel(weighed._id)).toEqual({ events: [], audits: [] });
    expect((await visitRow(other._id)).state).toBe('cancelled');
    const text = closing('سحب التحويل', 'خدمة العملاء', trf.number, 'العميل ألغى الطلب');
    for (const who of [t.fahad, t.turki, t.khalid])
      expect((await notices(who, 'ops.visit.finish_required')).map((n) => [n.link, n.bodyAr])).toEqual([
        [page(weighed._id), expect.stringContaining(text)],
      ]);
    expect((await notices(t.fahad, 'ops.visit.finish_required'))[0].bodyAr).toContain('«تمت» أو «لم تتم»');
    // Told once, however often the request is read again.
    await rebuildJobs();
    await sweepOpenVisitSources();
    await deliver();
    expect(await notices(t.fahad, 'ops.visit.finish_required')).toHaveLength(1);
    // New weights are refused on the closed request; the field employee finishes the visit, its 30 kg stay counted.
    expect(
      (
        await api(t.fahad).post(`/ops/visits/${weighed._id}/weights`, {
          receivedAt: today(),
          lines: [{ materialCode: 'paper', weightKg: 5 }],
        })
      ).status,
    ).toBe(400);
    expect((await act(t.fahad, weighed._id, { action: 'finish', location: here })).body.state).toBe('done');
    expect((await api(t.turki).get('/ops/weights?sourceType=cs_transfer')).body).toMatchObject({
      total: 1,
      totalKg: 30,
    });
  });

  it('a request Operations finished is not touched: its later visits stay when Sales or Customer Service closes it [OPS §2.1; SAL §6.2; CS §6.7]', async () => {
    const fx = await opsSetup();
    const { t } = fx;
    registerOpsSubscribers();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const first = await visit(fx, 'sales_request', rental.id, {
      type: 'deliver',
      scheduledStart: inHours(3),
    });
    const completed = await api(t.turki).post(`/ops/requests/sales_request/${rental.id}/actions`, {
      action: 'ops_complete',
      values: {},
    });
    expect(completed.status, JSON.stringify(completed.body)).toBe(200);
    expect(completed.body.phase).toBe('completed');
    // A second pickup on the finished request (FLW-12 keeps it open).
    const pickup = await visit(fx, 'sales_request', rental.id, {
      type: 'collect',
      scheduledStart: inHours(30),
    });
    expect((await transition(t.sami, rental.id, 'close_success')).status).toBe(200);
    const trf = await transferToOps(fx);
    const tv = await visit(fx, 'cs_transfer', trf.id, { type: 'collect', scheduledStart: inHours(4) });
    const result = await api(t.turki).post(`/ops/requests/cs_transfer/${trf.id}/actions`, {
      action: 'complete',
      values: { result: 'تم الجمع بالتنسيق مع العميل' },
    });
    expect(result.body.phase).toBe('completed');
    expect((await api(t.arwa).post(`/cs/transfers/${trf.id}/actions`, { action: 'close' })).body.state).toBe(
      'closed',
    );
    await deliver();
    await rebuildJobs();
    await sweepOpenVisitSources();
    expect((await api(t.fahad).get(`/ops/visits/day?day=${riyadhDayOf(inHours(30))}`)).status).toBe(200);
    await deliver();
    for (const v of [first, pickup, tv]) {
      expect((await visitRow(v._id)).state).toBe('scheduled');
      expect(await autoCancel(v._id)).toEqual({ events: [], audits: [] });
    }
    for (const type of ['ops.visit.cancelled', 'ops.visit.finish_required', 'ops.job.suspended']) {
      expect(await notices(t.fahad, type)).toEqual([]);
      expect(await notices(t.turki, type)).toEqual([]);
    }
    // Still worked as usual: the field employee starts the pickup.
    expect((await act(t.fahad, pickup._id, { action: 'start', location: here })).status).toBe(200);
  });

  it("the day screen reads only the caller's own requests: an account with no visit moves nothing; the field employee's read takes his visit [OPS §7]", async () => {
    const fx = await opsSetup();
    const { t } = fx;
    const ini = await initiativeAtOps(fx);
    const v = await visit(fx, 'sus_initiative', ini.id, { type: 'collect', scheduledStart: inHours(5) });
    expect(
      (
        await api(t.reem).post(`/sustainability/initiatives/${ini.id}/actions`, {
          action: 'cancel',
          reason: 'ألغت الجهة المبادرة',
        })
      ).status,
    ).toBe(200);
    const jobBefore = await OpsJob.findOne({ sourceId: ini.id }).lean();
    // Other accounts' «مهامي اليوم»: another field employee, Sales, Sustainability — nothing read, nothing moved.
    for (const who of [t.yousef, t.sami, t.reem])
      expect((await api(who).get('/ops/visits/day')).status).toBe(200);
    expect((await visitRow(v._id)).state).toBe('scheduled');
    expect((await OpsJob.findOne({ sourceId: ini.id }).lean())!.updatedAt).toEqual(jobBefore!.updatedAt);
    // The field employee whose visit it is: his request is read, the visit goes.
    expect((await api(t.fahad).get('/ops/visits/day')).status).toBe(200);
    expect((await visitRow(v._id)).state).toBe('cancelled');
  });

  it('the on-time report: a first visit cancelled with its request by the source is no Operations failure — out of the rate, shown as cancelled by the source [OPS §5; DECISIONS §44 Q21]', async () => {
    const fx = await opsSetup();
    const { t } = fx;
    registerOpsSubscribers();
    const customer = await salesCustomer(fx);
    const kept = await rentalAtOps(fx, customer);
    const cancelled = await rentalAtOps(fx, customer);
    await rebuildJobs();
    const own = await visit(fx, 'sales_request', kept.id, { type: 'deliver', scheduledStart: inHours(1) });
    await visit(fx, 'sales_request', cancelled.id, { type: 'deliver', scheduledStart: inHours(1) });
    // The kept request's first visit did not take place: an Operations failure, «تمت في يومها: لا».
    expect((await act(t.fahad, own._id, { action: 'not_done', reason: 'الموقع مغلق' })).status).toBe(200);
    expect((await transition(t.saleh, cancelled.id, 'cancel', 'ألغى العميل')).status).toBe(200);
    await deliver();
    expect((await OpsJob.findOne({ sourceId: cancelled.id }).lean())!.onTime).toMatchObject({
      outcome: 'source_cancelled',
      doneOnDay: false,
    });
    const r = await api(t.khalid).get(`/ops/reports/monthly?period=${today().slice(0, 7)}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const sales = r.body.onTime.blocks.find((b: { key: string }) => b.key === 'sales');
    expect(sales).toMatchObject({ total: 2, onTime: 0, bySource: 1, onTimeBp: 0 });
    expect(sales.requests.find((x: { number: string }) => x.number === cancelled.number)).toMatchObject({
      done: 'source',
      onTime: false,
    });
    expect(sales.requests.find((x: { number: string }) => x.number === kept.number)).toMatchObject({
      done: 'no',
    });
  });

  it('the daily net: every request with an open visit is read again — one closed before the rule (its closing never read) goes the same way, once [OPS §2.1, §2.4]', async () => {
    const fx = await opsSetup();
    const { t } = fx;
    registerOpsSubscribers();
    const ini = await initiativeAtOps(fx);
    const v = await visit(fx, 'sus_initiative', ini.id, { type: 'collect', scheduledStart: inHours(5) });
    // As before the rule: the initiative cancelled, its event and every read missed — the index still «قيد التنفيذ».
    await SusInitiative.updateOne({ _id: ini.id }, { $set: { state: 'cancelled' } });
    expect((await OpsJob.findOne({ sourceId: ini.id }).lean())!.phase).not.toBe('closed');
    expect(await sweepOpenVisitSources()).toEqual({ requests: 1, cancelled: 1 });
    expect((await visitRow(v._id)).state).toBe('cancelled');
    expect((await OpsJob.findOne({ sourceId: ini.id }).lean())!.phase).toBe('closed');
    expect((await autoCancel(v._id)).events[0].cause).toMatchObject({
      rule: 'FLW-13',
      event: 'ops.visits.closed_sources',
      sourceNumber: ini.number,
    });
    await deliver();
    expect(await links(t.fahad)).toEqual([page(v._id)]);
    expect(await sweepOpenVisitSources()).toEqual({ requests: 0, cancelled: 0 });
  });
});
