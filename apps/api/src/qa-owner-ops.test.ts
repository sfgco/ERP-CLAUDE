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
import { rebuildJobs } from './modules/ops/jobs.service';
import { OpsJob, OpsVehicleBooking, OpsVisit, OpsVisitEvent } from './modules/ops/model';
import { sweepClosedSourceVisits } from './modules/ops/sourceClosed';
import { SalesRequest } from './modules/sales/requests.model';
import { SusInitiative } from './modules/sustainability/model';

/**
 * QA owner FLW-13 [OPS §2.1, §2.4; SAL §6.2; SUS §6.2, §9; CS §6.7; DECISIONS §50 «قرارات المالك 2026-12-24»]: «لو ألغى
 * القسم المحيل طلبه أو سحبه، الزيارات المفتوحة عليه تنلغي تلقائياً مع السبب، ويوصل إشعار للموظف الميداني ولمكتب التشغيل».
 * Every step through the HTTP API by the account that really does it; the move the system makes by itself is checked in the
 * visit's log (by «النظام», with the reason and the event that caused it), in the audit and in the notification centres of
 * the field employee and the desk.
 */

type Note = { type: string; bodyAr: string; link: string };
/** The «زيارة ملغاة مع طلبها» notices in the reader's own notification centre (EP §15), read through the API. */
const notices = async (token: string): Promise<Note[]> => {
  const r = await api(token).get('/notifications?types=ops.visit.cancelled&limit=100');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.items as Note[];
};
const links = async (token: string) => (await notices(token)).map((n) => n.link).sort();
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
/** The Riyadh day of an instant (the field employee's «مهامي اليوم»). */
const riyadhDayOf = (iso: string) => new Date(Date.parse(iso) + 3 * 3600_000).toISOString().slice(0, 10);
const today = () => riyadhDayOf(new Date().toISOString());
const here = { lat: 24.71, lng: 46.67, accuracyM: 10 };
const page = (id: string) => `/ops/visits/${id}`;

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
  notices: await Notification.countDocuments({ type: 'ops.visit.cancelled' }),
});
/** The reason written on the visit: the source's step in its own words, the request, the reason given with it. */
const because = (step: string, dept: string, number: string, reason?: string) =>
  `أُلغيت تلقائياً: «${step}» على طلب ${dept} ${number}${reason ? ` — السبب: ${reason}` : ''}`;

describe('QA owner FLW-13 — a withdrawn or cancelled request takes its open visits with it [OPS §2.1, §2.4; DECISIONS §50]', () => {
  it('Sales «تم إلغاء المشروع»: the scheduled and the in-progress visits are cancelled with the reason, the done one stays; the field employees and the desk are told; log, audit and the vehicle follow; a repeat cancels nothing twice; the cancelled visit is never started [SAL §6.2; OPS §2.4]', async () => {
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
    expect(
      (
        await api(t.sami).post(`/sales/requests/${rental.id}/transition`, {
          transition: 'cancel',
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    const cancel = await api(t.saleh).post(`/sales/requests/${rental.id}/transition`, {
      transition: 'cancel',
      reason: 'ألغى العميل التعاقد',
    });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('cancelled');

    // The field employee opens his day: the visit is there, «ملغاة» with its reason, nothing left to do on it.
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
    // «مهامي» lists open visits only.
    expect(JSON.stringify((await api(t.fahad).get('/tasks/related')).body)).not.toContain(scheduled.number);
    expect(await visitRow(scheduled._id)).toMatchObject({ state: 'cancelled', reason });
    expect(await visitRow(started._id)).toMatchObject({ state: 'cancelled', reason });
    expect((await visitRow(done._id)).state).toBe('done');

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

    // Told: each field employee of his own visit, the desk of both — with the request's number and the reason.
    expect((await notices(t.fahad)).map((n) => [n.link, n.bodyAr])).toEqual([
      [page(scheduled._id), expect.stringContaining(reason)],
    ]);
    expect(await links(t.yousef)).toEqual([page(started._id)]);
    for (const desk of [t.turki, t.khalid])
      expect(await links(desk)).toEqual([page(scheduled._id), page(started._id)].sort());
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

    // A repeat — the source's event delivered now, a rebuild of the index, another read — cancels nothing twice.
    const before = await written();
    await processOutbox();
    expect(
      await Outbox.exists({
        type: 'sales.request.closed',
        aggregateId: rental.id,
        handledBy: 'ops.flw13.sales.request.closed',
      }),
    ).toBeTruthy();
    await rebuildJobs();
    await api(t.fahad).get(`/ops/visits/day?day=${riyadhDayOf(at)}`);
    expect(await written()).toEqual(before);
    // Operations wrote nothing on the Sales request.
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('cancelled');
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

    await processOutbox();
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
    expect(await links(t.turki)).toEqual([page(a._id), page(b._id)].sort());
    expect(await notices(t.reem)).toEqual([]);
    // The weights stay out of Sustainability's totals: the visit takes none.
    const w = await api(t.fahad).post(`/ops/visits/${a._id}/weights`, {
      receivedAt: today(),
      lines: [{ materialCode: 'clothes', weightKg: 80 }],
    });
    expect(w.status).toBe(400);
    expect((await api(t.reem).get(`/sustainability/initiatives/${ini.id}`)).body).toMatchObject({
      state: 'cancelled',
      receivedKg: 0,
    });
    const before = await written();
    await processOutbox();
    await rebuildJobs();
    expect(await written()).toEqual(before);
  });

  it("Sustainability «إلغاء» of a free destruction request: its scheduled visit is cancelled at the desk's next read of the intake [SUS §9; OPS §2.1]", async () => {
    const fx = await opsSetup();
    const { t } = fx;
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
    await rebuildJobs();
    const v = await visit(fx, 'sus_destruction', des.body._id, {
      type: 'receive',
      scheduledStart: inHours(5),
    });
    const cancelled = await api(t.reem).post(`/sustainability/destruction/${des.body._id}/actions`, {
      action: 'cancel',
      reason: 'تخلصت الجهة من المواد',
    });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    // No subscriber here: the desk's list reads the source and the visit goes with it.
    expect((await api(t.turki).get('/ops/requests')).status).toBe(200);
    const reason = because('إلغاء', 'التنمية المستدامة والشراكات', des.body.number, 'تخلصت الجهة من المواد');
    expect(await visitRow(v._id)).toMatchObject({ state: 'cancelled', reason });
    expect((await autoCancel(v._id)).events[0].cause).toMatchObject({
      event: 'ops.sync',
      sourceType: 'sus_destruction',
      sourceNumber: des.body.number,
    });
    expect(await links(t.fahad)).toEqual([page(v._id)]);
    expect(await links(t.khalid)).toEqual([page(v._id)]);
  });

  it('Customer Service «سحب التحويل»: the next step on a visit reads the transfer first — the open visits go, the step is refused [CS §6.7; OPS §2.4]', async () => {
    const fx = await opsSetup();
    const { t, u } = fx;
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
    expect(await links(t.fahad)).toEqual([page(x._id)]);
    expect(await links(t.yousef)).toEqual([page(y._id)]);
    expect(await links(t.turki)).toEqual([page(x._id), page(y._id)].sort());
    expect(await notices(t.arwa)).toEqual([]);
    // The desk's own «إلغاء» answers on the cancelled visit, the field employee's «لم تتم» too.
    expect((await act(t.turki, x._id, { action: 'cancel', reason: 'x' })).status).toBe(400);
    expect((await act(t.yousef, y._id, { action: 'not_done', reason: 'x' })).status).toBe(400);
    const before = await written();
    registerOpsSubscribers();
    await processOutbox();
    expect(
      await Outbox.exists({ type: 'cs.transfer.closed', aggregateId: trf.id, status: 'delivered' }),
    ).toBeTruthy();
    expect(await written()).toEqual(before);
  });

  it("Customer Service: a transfer the desk returns as not Operations' takes its visit with it at once [CS §6.7, §6.11; OPS §2.1]", async () => {
    const fx = await opsSetup();
    const { t } = fx;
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
    expect(await links(t.fahad)).toEqual([page(v._id)]);
  });

  it("«مؤقت حتى اعتماد المالك»: Sales closing or suspending the request before Operations finished, and Operations' own «ملغي», take the open visits too; «إعادة إلى المبيعات للتعديل» does not [SAL §6.2; OPS §2.1]", async () => {
    const fx = await opsSetup();
    const { t } = fx;
    const customer = await salesCustomer(fx);
    const r1 = await rentalAtOps(fx, customer);
    const r2 = await rentalAtOps(fx, customer);
    const r3 = await rentalAtOps(fx, customer);
    const r4 = await rentalAtOps(fx, customer);
    await rebuildJobs();
    const visits: { _id: string }[] = [];
    for (const r of [r1, r2, r3, r4])
      visits.push(await visit(fx, 'sales_request', r.id, { type: 'deliver', scheduledStart: inHours(6) }));
    const step = (token: string, id: string, transition: string, reason: string) =>
      api(token).post(`/sales/requests/${id}/transition`, { transition, reason });
    expect((await step(t.sami, r1.id, 'close_incomplete', 'اكتفى العميل بالعرض')).status).toBe(200);
    expect((await step(t.saleh, r2.id, 'suspend', 'إيقاف مؤقت للمشروع')).status).toBe(200);
    const opsCancel = await api(t.turki).post(`/ops/requests/sales_request/${r3.id}/actions`, {
      action: 'ops_cancel',
      reason: 'الموقع غير جاهز',
    });
    expect(opsCancel.status, JSON.stringify(opsCancel.body)).toBe(200);
    // Operations' own step reads the request back at once.
    expect((await visitRow(visits[2]._id)).state).toBe('cancelled');
    expect((await step(t.sami, r4.id, 'return_to_sales', 'تعديل عنوان التسليم')).status).toBe(200);
    expect((await api(t.turki).get('/ops/requests')).status).toBe(200);
    expect((await visitRow(visits[0]._id)).reason).toBe(
      because('تم الإغلاق دون استكمال', 'المبيعات', r1.number, 'اكتفى العميل بالعرض'),
    );
    expect((await visitRow(visits[1]._id)).reason).toBe(
      because('تم إيقاف المشروع', 'المبيعات', r2.number, 'إيقاف مؤقت للمشروع'),
    );
    expect((await visitRow(visits[2]._id)).reason).toBe(
      because('ملغي', 'المبيعات', r3.number, 'الموقع غير جاهز'),
    );
    // Back with Sales to be edited, not closed: the visit waits for the request's return.
    expect((await visitRow(visits[3]._id)).state).toBe('scheduled');
    expect(await autoCancel(visits[3]._id)).toEqual({ events: [], audits: [] });
    expect(await links(t.turki)).toEqual(
      visits
        .slice(0, 3)
        .map((v) => page(v._id))
        .sort(),
    );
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
    expect(
      (await api(t.sami).post(`/sales/requests/${rental.id}/transition`, { transition: 'close_success' }))
        .status,
    ).toBe(200);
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
    await processOutbox();
    await rebuildJobs();
    expect((await api(t.fahad).get(`/ops/visits/day?day=${riyadhDayOf(inHours(30))}`)).status).toBe(200);
    for (const v of [first, pickup, tv]) {
      expect((await visitRow(v._id)).state).toBe('scheduled');
      expect(await autoCancel(v._id)).toEqual({ events: [], audits: [] });
    }
    expect(await notices(t.fahad)).toEqual([]);
    expect(await notices(t.turki)).toEqual([]);
    // Still worked as usual: the field employee starts the pickup.
    expect((await act(t.fahad, pickup._id, { action: 'start', location: here })).status).toBe(200);
  });

  it('the daily net: a visit left open on a request the index already read as closed (closed before the rule) goes the same way, once [OPS §2.1, §2.4]', async () => {
    const fx = await opsSetup();
    const { t } = fx;
    const ini = await initiativeAtOps(fx);
    const v = await visit(fx, 'sus_initiative', ini.id, { type: 'collect', scheduledStart: inHours(5) });
    // As before the rule: the initiative cancelled and the index closed, the visit left «مجدولة».
    await SusInitiative.updateOne({ _id: ini.id }, { $set: { state: 'cancelled' } });
    await OpsJob.updateOne(
      { sourceType: 'sus_initiative', sourceId: ini.id },
      { $set: { phase: 'closed', state: 'cancelled' } },
    );
    expect((await visitRow(v._id)).state).toBe('scheduled');
    expect(await sweepClosedSourceVisits()).toEqual({ cancelled: 1 });
    expect((await visitRow(v._id)).state).toBe('cancelled');
    expect((await autoCancel(v._id)).events[0].cause).toMatchObject({
      rule: 'FLW-13',
      event: 'ops.visits.closed_sources',
      sourceNumber: ini.number,
    });
    expect(await links(t.fahad)).toEqual([page(v._id)]);
    expect(await sweepClosedSourceVisits()).toEqual({ cancelled: 0 });
  });
});
