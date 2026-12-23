import { describe, expect, it } from 'vitest';
import { AuditLog } from './core/audit/model';
import { Notification } from './core/notifications/model';
import { Outbox } from './core/outbox/model';
import { StageLog } from './core/workflow/model';
import { loginAs, makeUser } from './test/helpers';
import { opsApi as api, opsSetup, salesCustomer } from './test/opsFixtures';
import { upload } from './test/salesFixtures';
import { FinCase } from './modules/finance/cases.model';
import { OpsJob } from './modules/ops/model';
import { WeightReceipt } from './modules/ops/weights/model';
import { SalesRequest, SalesRequestAction } from './modules/sales/requests.model';

/**
 * QA «السيناريوهات من أولها لآخرها بين الأقسام» (DECISIONS §50): the cross-department hand-offs walked from the first
 * step to the last like a tester, every step through the HTTP API by the account that really does it. At each hand-off:
 * the record's state, the receiving department's own queue under the same number, the notice, the append-only log and
 * the audit entry; at the key steps an account that must not act is refused.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const here = { lat: 24.71, lng: 46.67, accuracyM: 12 };

/** The users told of `type` about this record (in-app centre). */
async function told(type: string, requestId: string): Promise<string[]> {
  const rows = await Notification.find({ type, 'data.requestId': requestId }).select('userId').lean();
  return [...new Set(rows.map((n) => String(n.userId)))].sort();
}
const ids = (...users: { _id: unknown }[]) => users.map((u) => String(u._id)).sort();

describe('QA flows — Sales service request → Finance → Operations → closed [SAL §6; FIN §11; OPS §2.1]', () => {
  it('a cleaning contract walked from the rep to «تم الإغلاق بنجاح» through Finance and Operations: one record, one number [SAL §5.3, §6.1, §6.2; FIN §11, §12; OPS §2.1, §2.4]', async () => {
    const fx = await opsSetup();
    // The Finance manager decides (DECISIONS §20 Q3); the system admin has no financial approval (FIN §12).
    const aziz = await makeUser('aziz@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }], {
      departmentId: fx.dept.finance._id,
    });
    const admin = await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
    const t = { ...fx.t, aziz: await loginAs(aziz.email), admin: await loginAs(admin.email) };
    const { u } = fx;
    const sales = (token: string) => ({
      get: (id: string) => api(token).get(`/sales/requests/${id}`),
      move: (id: string, transition: string, extra: Record<string, unknown> = {}) =>
        api(token).post(`/sales/requests/${id}/transition`, { transition, ...extra }),
    });
    const stages = async (id: string) =>
      (await StageLog.find({ recordType: 'sales_request', recordId: id }).sort({ at: 1 }).lean()).map(
        (s) => s.transition,
      );
    const audited = (id: string, transition: string) =>
      AuditLog.exists({
        resource: 'sales.requests',
        resourceId: id,
        action: 'transition',
        'meta.transition': transition,
      });

    // ---- 1. Sales: the rep records the customer's need [SAL §5.3 «البيانات المطلوبة»] ---------------------------------
    const customerId = await salesCustomer(fx);
    const made = await api(t.sami).post('/sales/requests', {
      type: 'cleaningContract',
      customerId,
      details: {
        mode: 'direct_collection',
        serviceLocation: 'حي تجريبي — مبنى الإدارة',
        wasteType: 'نفايات عامة',
        visitCount: 1,
        materialCodes: ['paper'],
        contractDurationMonths: 12,
      },
      needsProcurement: false,
      needsOperations: true,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body._id as string;
    const number = made.body.number as string;
    expect(number).toMatch(/^CLN-\d{4}-\d{5}$/);
    expect(made.body).toMatchObject({ state: 'new', holder: 'sales' });
    expect(
      await AuditLog.exists({ resource: 'sales.requests', resourceId: id, action: 'create' }),
    ).toBeTruthy();
    // «مسار الطلب» shows the way ahead: Finance, then Operations (DECISIONS §42 Q16).
    expect((await sales(t.sami).get(id)).body.route.stages).toEqual([
      { holder: 'finance', status: 'next' },
      { holder: 'ops', status: 'next' },
    ]);

    // Quote → sent → the customer approves → the contract [SAL §5.3 «آلية العمل»].
    for (const step of ['start_quote', 'send_quote', 'customer_approve', 'contract']) {
      const res = await sales(t.sami).move(id, step);
      expect(res.status, `${step} ${JSON.stringify(res.body)}`).toBe(200);
    }
    expect((await sales(t.sami).get(id)).body).toMatchObject({ state: 'contracting', holder: 'sales' });

    // ---- 2. Hand-off Sales → Finance [SAL §6.1 «المرحلة الثالثة»; FIN §11] ---------------------------------------------
    // Nothing in Finance's inbox before Sales sends it.
    expect((await api(fx.t.shahad).get('/finance/inbox?source=sales_request')).body.total).toBe(0);
    const toFin = await sales(t.sami).move(id, 'send_to_finance');
    expect(toFin.status, JSON.stringify(toFin.body)).toBe(200);
    expect(toFin.body).toMatchObject({
      number,
      state: 'at_finance',
      holder: 'finance',
      stateAr: 'بانتظار اعتماد المالية',
    });
    // Finance's own queue, under the same number — no second record.
    const inbox = await api(fx.t.shahad).get('/finance/inbox?source=sales_request');
    expect(inbox.status, JSON.stringify(inbox.body)).toBe(200);
    expect(inbox.body.items).toHaveLength(1);
    expect(inbox.body.items[0]).toMatchObject({
      sourceType: 'sales_request',
      sourceId: id,
      number,
      departmentAr: 'المبيعات',
      kind: 'approval_only',
      finState: 'under_review',
    });
    expect(
      (await api(t.aziz).get('/finance/inbox?source=sales_request')).body.items.map(
        (i: { number: string }) => i.number,
      ),
    ).toEqual([number]);
    // Both Finance seats are told; the rep who sent it is not.
    expect(await told('sales.request.to_finance', id)).toEqual(ids(fx.u.shahad, aziz));
    expect(await Outbox.exists({ type: 'sales.request.sent_to_finance', aggregateId: id })).toBeTruthy();
    expect(await audited(id, 'send_to_finance')).toBeTruthy();
    expect(await stages(id)).toEqual([
      'start_quote',
      'send_quote',
      'customer_approve',
      'contract',
      'send_to_finance',
    ]);

    // ---- 3. Who may not decide at Finance [FIN §12; DECISIONS §20 Q3, §29 Q4] ------------------------------------------
    const finAct = (token: string, action: string, extra: Record<string, unknown> = {}) =>
      api(token).post(`/finance/cases/sales_request/${id}/actions`, { action, ...extra });
    // The rep (the request's owner) on either door.
    expect((await sales(t.sami).move(id, 'finance_approve')).status).toBe(403);
    expect((await finAct(t.sami, 'finance_approve')).status).toBe(403);
    // The Sales manager.
    expect((await sales(fx.t.saleh).move(id, 'finance_approve')).status).toBe(403);
    // A Finance employee reviews; she does not approve.
    expect((await finAct(fx.t.shahad, 'finance_approve')).status).toBe(403);
    // The system admin has no financial approval and no Finance inbox.
    expect((await api(t.admin).get('/finance/inbox')).status).toBe(403);
    expect((await finAct(t.admin, 'finance_approve')).status).toBe(403);
    expect([403, 404]).toContain((await sales(t.admin).move(id, 'finance_approve')).status);
    // Operations cannot take the request while Finance holds it.
    expect(
      (
        await api(fx.t.turki).post(`/ops/requests/sales_request/${id}/actions`, {
          action: 'ops_review',
          values: {},
        })
      ).status,
    ).not.toBe(200);
    expect((await SalesRequest.findById(id).lean())!.state).toBe('at_finance');

    // ---- 4. Finance decides: the Finance manager approves through Finance's own page [SAL §6.1; FIN §5] --------------
    const file = await api(t.aziz).get(`/finance/cases/sales_request/${id}`);
    expect(file.status, JSON.stringify(file.body)).toBe(200);
    expect(file.body).toMatchObject({ number, sourceLink: `/sales/requests/${id}` });
    const approved = await finAct(t.aziz, 'finance_approve', {
      values: { notes: 'العقد ضمن التسعيرة المعتمدة' },
    });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ number, finState: 'approved', finStateAr: 'معتمد' });
    // The Sales record moved by its own workflow, once; Sales reads Finance's decision, read-only.
    const afterFin = (await sales(t.sami).get(id)).body;
    expect(afterFin).toMatchObject({
      number,
      state: 'contracting',
      holder: 'sales',
      finance: { decision: 'approved', notes: 'العقد ضمن التسعيرة المعتمدة' },
    });
    expect(String(afterFin.finance.decidedByUserId)).toBe(String(aziz._id));
    // «إرسال إشعار إلى المبيعات … بحالة الطلب»: the rep and the Sales manager are told.
    expect(await told('sales.request.finance_decided', id)).toEqual(ids(u.sami, u.saleh));
    expect(await Outbox.exists({ type: 'sales.request.finance_decided', aggregateId: id })).toBeTruthy();
    expect(await audited(id, 'finance_approve')).toBeTruthy();
    // The approved request is not edited behind Finance's back (S2 approval fix 1).
    expect((await api(t.sami).patch(`/sales/requests/${id}`, { details: { visitCount: 4 } })).status).toBe(
      409,
    );

    // ---- 5. Hand-off Sales → Operations [SAL §6.1 «المرحلة الخامسة»; OPS §2.1] -------------------------------------------
    const toOps = await sales(t.sami).move(id, 'send_to_operations');
    expect(toOps.status, JSON.stringify(toOps.body)).toBe(200);
    expect(toOps.body).toMatchObject({ number, state: 'ops_new', holder: 'ops' });
    // «يجب جدولة الزيارات مع العميل خلال 3 أيام عمل»: the Operations stage carries its deadline.
    expect(toOps.body.dueAt).toBeTruthy();
    // Operations' own intake, under the same number.
    const intake = await api(fx.t.turki).get('/ops/requests?source=sales_request');
    expect(intake.status, JSON.stringify(intake.body)).toBe(200);
    expect(intake.body.items.map((j: { number: string }) => j.number)).toEqual([number]);
    expect(intake.body.items[0]).toMatchObject({
      sourceType: 'sales_request',
      sourceId: id,
      departmentAr: 'المبيعات',
      state: 'ops_new',
      phase: 'new',
    });
    // The desk is told; field staff are not.
    expect(await told('sales.request.to_operations', id)).toEqual(ids(u.khalid, u.turki));
    expect(await Outbox.exists({ type: 'sales.request.sent_to_operations', aggregateId: id })).toBeTruthy();
    expect(await audited(id, 'send_to_operations')).toBeTruthy();

    // ---- 6. Operations schedules: the desk books a final «جمع» visit for a field employee [OPS §2.4] ------------------
    const newVisit = (token: string, body: Record<string, unknown>) =>
      api(token).post(`/ops/requests/sales_request/${id}/visits`, body);
    const visitBody = {
      type: 'collect',
      scheduledStart: inHours(2),
      assigneeUserIds: [String(u.fahad._id)],
      final: true,
    };
    // Sales and field staff do not schedule Operations' visits.
    expect((await newVisit(t.sami, visitBody)).status).toBe(403);
    expect((await newVisit(fx.t.fahad, visitBody)).status).toBe(403);
    const v = await newVisit(fx.t.turki, visitBody);
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    expect(v.body).toMatchObject({ sourceNumber: number, departmentAr: 'المبيعات', final: true });
    // Scheduled within the deadline: the stage's deadline is met and cleared; the referring side is told.
    expect((await sales(t.sami).get(id)).body).toMatchObject({
      state: 'ops_scheduled',
      holder: 'ops',
      dueAt: null,
      overdue: false,
    });
    expect(await Notification.exists({ userId: u.fahad._id, type: 'ops.visit.assigned' })).toBeTruthy();
    expect(await told('sales.request.updated', id)).toEqual(ids(u.sami, u.saleh));
    // Sales follows, it does not act on Operations' steps.
    expect((await sales(t.sami).move(id, 'ops_start')).status).toBe(403);

    // ---- 7. Operations executes: the field employee confirms, starts on site, records the weights, finishes ----------
    const visit = (action: string, extra: Record<string, unknown> = {}) =>
      api(fx.t.fahad).post(`/ops/visits/${v.body._id}/actions`, { action, ...extra });
    expect((await visit('confirm')).status).toBe(200);
    expect((await visit('start', { location: here })).status).toBe(200);
    expect((await sales(t.sami).get(id)).body.state).toBe('ops_in_progress');
    // «جمع» needs the weights before it finishes (DECISIONS §28 Q17).
    expect((await visit('finish', { location: here })).status).toBe(400);
    const photo = await upload(fx.t.fahad, 'collection.jpg', 'image/jpeg');
    const weighed = await api(fx.t.fahad).post(`/ops/visits/${v.body._id}/weights`, {
      receivedAt: today(),
      lines: [{ materialCode: 'paper', weightKg: 420 }],
      photoAttachmentIds: [photo],
    });
    expect(weighed.status, JSON.stringify(weighed.body)).toBe(200);
    const finished = await visit('finish', { location: here });
    expect(finished.status, JSON.stringify(finished.body)).toBe(200);
    expect(finished.body).toMatchObject({ stateAr: 'تمت', sourceNotice: '' });
    // The final visit completes the Operations stage of the Sales record — in the name of who did it.
    const done = (await sales(t.sami).get(id)).body;
    expect(done).toMatchObject({ number, state: 'ops_completed', holder: 'sales' });
    expect(done.operations.completedAt).toBeTruthy();
    expect(done.operations.weightsKg).toBe(420);
    expect(await told('sales.request.operations_completed', id)).toEqual(ids(u.sami, u.saleh));
    expect(await Outbox.exists({ type: 'sales.request.operations_completed', aggregateId: id })).toBeTruthy();
    // One weights row in the one store, on the Sales record.
    expect(await WeightReceipt.countDocuments({ sourceType: 'sales_request', sourceId: id })).toBe(1);
    // «إشعار المبيعات والمالية باستكمال العملية» [OPS §2.1 step 8, §4]: Finance is told once, weights and no amount.
    const finNotice = await Notification.find({ type: 'ops.finance.notice', 'data.sourceId': id })
      .select('userId bodyAr')
      .lean();
    expect([...new Set(finNotice.map((n) => String(n.userId)))].sort()).toEqual(ids(fx.u.shahad, aziz));
    expect(finNotice[0].bodyAr).toContain('420 كجم');
    const executed = await api(fx.t.shahad).get(`/ops/finance/operations?number=${number}`);
    expect(executed.status, JSON.stringify(executed.body)).toBe(200);
    expect(JSON.stringify(executed.body)).toContain(number);

    // ---- 8. Sales closes with its outcome [SAL §6.2] ----------------------------------------------------------------------
    // Operations does not close a Sales request.
    expect(
      (
        await api(fx.t.turki).post(`/ops/requests/sales_request/${id}/actions`, {
          action: 'close_success',
          values: {},
        })
      ).status,
    ).toBe(403);
    const closed = await sales(t.sami).move(id, 'close_success');
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body).toMatchObject({
      number,
      state: 'closed_success',
      stateAr: 'تم الإغلاق بنجاح',
      closingOutcome: 'closed_success',
    });
    // «في حال الإغلاق بنجاح، يتم إرسال إشعار تلقائي إلى قسم التشغيل».
    expect(await told('sales.request.closed', id)).toEqual(ids(u.khalid, u.turki));
    expect(await Outbox.exists({ type: 'sales.request.closed_success', aggregateId: id })).toBeTruthy();
    expect(await audited(id, 'close_success')).toBeTruthy();
    // A closed request takes no further step.
    expect((await sales(t.sami).move(id, 'send_to_operations')).status).not.toBe(200);

    // ---- 9. The end: what every department sees ------------------------------------------------------------------------
    const end = (await sales(t.sami).get(id)).body;
    expect(end.route).toMatchObject({
      closed: true,
      atSales: false,
      stages: [
        { holder: 'finance', status: 'done' },
        { holder: 'ops', status: 'done' },
      ],
    });
    expect(end.finance).toMatchObject({ decision: 'approved' });
    expect(end.history.map((h: { action: string }) => h.action)).toEqual([
      'created',
      'start_quote',
      'send_quote',
      'customer_approve',
      'contract',
      'send_to_finance',
      'finance_approve',
      'send_to_operations',
      'ops_schedule',
      'ops_start',
      'ops_complete',
      'close_success',
    ]);
    expect(await stages(id)).toEqual([
      'start_quote',
      'send_quote',
      'customer_approve',
      'contract',
      'send_to_finance',
      'finance_approve',
      'send_to_operations',
      'ops_schedule',
      'ops_start',
      'ops_complete',
      'close_success',
    ]);
    // Finance's file and Operations' intake show the outcome under the same number; nobody made a second record.
    // An approval-only file stays in «معتمد» once Finance approved it, as every approval-only source does (FLW note).
    const finRow = (await api(t.aziz).get('/finance/inbox?source=sales_request&queue=approved')).body;
    expect(finRow.items.map((i: { number: string }) => i.number)).toEqual([number]);
    expect(finRow.items[0]).toMatchObject({ stateAr: 'تم الإغلاق بنجاح', finState: 'approved' });
    const opsRow = (await api(fx.t.khalid).get('/ops/requests?source=sales_request')).body.items[0];
    expect(opsRow).toMatchObject({ number, state: 'closed_success', phase: 'completed' });
    expect(await SalesRequest.countDocuments({})).toBe(1);
    expect(await FinCase.countDocuments({ sourceType: 'sales_request', sourceId: id })).toBe(1);
    expect(await OpsJob.countDocuments({ sourceType: 'sales_request', sourceId: id })).toBe(1);
    // History is append-only: one action row per step.
    expect(await SalesRequestAction.countDocuments({ requestId: id })).toBe(12);
  });

  it('FLW-1: a contract recorded as needing Finance’s approval does not reach Operations before Finance approves it [SAL §5.2, §5.3 «عند الحاجة», §6.1; golden rule 1]', async () => {
    const fx = await opsSetup();
    const aziz = await makeUser('aziz@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }], {
      departmentId: fx.dept.finance._id,
    });
    const azizT = await loginAs(aziz.email);
    const move = (token: string, id: string, transition: string, extra: Record<string, unknown> = {}) =>
      api(token).post(`/sales/requests/${id}/transition`, { transition, ...extra });
    const codes = async (id: string) =>
      ((await api(fx.t.sami).get(`/sales/requests/${id}`)).body.actions as { code: string }[]).map(
        (a) => a.code,
      );
    const customerId = await salesCustomer(fx);
    const made = await api(fx.t.sami).post('/sales/requests', {
      type: 'sortingContract',
      customerId,
      details: { visitCount: 2, materialCodes: ['paper'] },
      needsProcurement: false,
      needsOperations: true,
      needsFinanceApproval: true,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body._id as string;
    for (const s of ['start_quote', 'send_quote', 'customer_approve', 'contract'])
      expect((await move(fx.t.sami, id, s)).status, s).toBe(200);
    // Before the fix the request went from «التعاقد» straight to Operations, and «مسار الطلب» silently dropped Finance.
    expect(await codes(id)).not.toContain('send_to_operations');
    const early = await move(fx.t.sami, id, 'send_to_operations');
    expect(early.status).toBe(409);
    expect(early.body.error.message).toContain('اعتماد المالية');
    expect((await SalesRequest.findById(id).lean())!.state).toBe('contracting');
    // Through Finance, then on to Operations.
    expect((await move(fx.t.sami, id, 'send_to_finance')).status).toBe(200);
    expect(
      (await api(azizT).post(`/finance/cases/sales_request/${id}/actions`, { action: 'finance_approve' }))
        .status,
    ).toBe(200);
    expect(await codes(id)).toContain('send_to_operations');
    expect((await move(fx.t.sami, id, 'send_to_operations')).body).toMatchObject({
      state: 'ops_new',
      holder: 'ops',
    });
    // A change after it left Sales clears the decision: the request goes back through Finance before Operations again.
    expect((await move(fx.t.sami, id, 'return_to_sales', { reason: 'تعديل مدة العقد' })).status).toBe(200);
    expect((await move(fx.t.sami, id, 'contract')).status).toBe(200);
    expect((await move(fx.t.sami, id, 'send_to_operations')).status).toBe(409);
  });
});
