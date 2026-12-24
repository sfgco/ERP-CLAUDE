import { describe, expect, it, vi } from 'vitest';
import { AuditLog } from './core/audit/model';
import { Notification } from './core/notifications/model';
import { Outbox } from './core/outbox/model';
import { StageLog } from './core/workflow/model';
import { loginAs, makeDepartment, makeUser } from './test/helpers';
import { opsApi as api, opsSetup, salesCustomer } from './test/opsFixtures';
import { upload } from './test/salesFixtures';
import { day, deptAct, inboxAct, prcSetup, requestBody } from './test/prcFixtures';
import { PrcRequest } from './modules/procurement/model';
import { FinCase } from './modules/finance/cases.model';
import { OpsJob } from './modules/ops/model';
import { WeightReceipt } from './modules/ops/weights/model';
import { SalesRequest, SalesRequestAction } from './modules/sales/requests.model';
import { SALES_WORKFLOW_BY_TYPE } from './modules/sales/workflows';
import { FINANCE_OPTION_TYPES, OPS_STAGE_STATES } from '@eayni/shared';
import type { Id } from './db';
import type { NotificationType } from '@eayni/shared';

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
async function told(type: NotificationType, requestId: string): Promise<string[]> {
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
      // FLW-1b: the rep chooses «تحويل للمالية» on the form.
      needsFinanceApproval: true,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body._id as string;
    const number = made.body.number as string;
    expect(number).toMatch(/^CLN-\d{4}-\d{5}$/);
    expect(made.body).toMatchObject({ state: 'new', holder: 'sales' });
    expect(
      await AuditLog.exists({ resource: 'sales.requests', resourceId: id, action: 'create' }),
    ).toBeTruthy();
    // «مسار الطلب» shows the way ahead: Finance, then Operations (DECISIONS §42 Q16; FLW-1b).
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
    expect((await sales(t.admin).move(id, 'finance_approve')).status).toBe(403);
    // Operations cannot take the request while Finance holds it: it was never referred to Operations, so its desk
    // does not reach it.
    expect(
      (
        await api(fx.t.turki).post(`/ops/requests/sales_request/${id}/actions`, {
          action: 'ops_review',
          values: {},
        })
      ).status,
    ).toBe(404);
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
    const after = await sales(t.sami).move(id, 'send_to_operations');
    expect(after.status).toBe(400);
    expect(after.body.error.message).toContain('من الحالة الحالية');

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
    // FLW-3 (owner 2026-12-24): the approval-only file left «معتمد» for «مغلق» with its source.
    expect((await api(t.aziz).get('/finance/inbox?source=sales_request&queue=approved')).body.total).toBe(0);
    const finRow = (await api(t.aziz).get('/finance/inbox?source=sales_request&queue=done')).body;
    expect(finRow.items.map((i: { number: string }) => i.number)).toEqual([number]);
    expect(finRow.items[0]).toMatchObject({
      stateAr: 'تم الإغلاق بنجاح',
      finState: 'closed',
      finStateAr: 'مغلق',
    });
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
    // Where «إحالة إلى التشغيل» is no step of the state, the workflow's own answer stands (review note 3).
    const atNew = await move(fx.t.sami, id, 'send_to_operations');
    expect(atNew.status).toBe(400);
    expect(atNew.body.error.message).toContain('من الحالة الحالية');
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

    // The answer is the two contracts' (review note 1): a rental has no Finance stage, so «نعم» is refused on it —
    // new or edited — and a rental recorded without it goes to Operations as before.
    const rentalBody = {
      type: 'containerRental',
      customerId,
      details: { containerCount: 1, deliveryZone: 'inside_eastern', visitCount: 1, materialCodes: ['none'] },
    };
    const refused = await api(fx.t.sami).post('/sales/requests', {
      ...rentalBody,
      needsFinanceApproval: true,
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error.details).toEqual([expect.objectContaining({ path: 'needsFinanceApproval' })]);
    const rental = await api(fx.t.sami).post('/sales/requests', rentalBody);
    expect(rental.status, JSON.stringify(rental.body)).toBe(201);
    expect(
      (await api(fx.t.sami).patch(`/sales/requests/${rental.body._id}`, { needsFinanceApproval: true }))
        .status,
    ).toBe(400);
    expect((await move(fx.t.sami, rental.body._id, 'send_to_operations')).body).toMatchObject({
      state: 'ops_new',
    });

    // An edit of a route answer keeps the old value in the audit log (review note 4). Taking «تحويل للمالية» off a
    // recorded request is the Sales manager's (FLW-1b).
    const edited = await api(fx.t.sami).post('/sales/requests', {
      type: 'cleaningContract',
      customerId,
      details: { mode: 'direct_collection', visitCount: 1, materialCodes: ['paper'] },
      needsFinanceApproval: true,
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(201);
    expect(
      (await api(fx.t.saleh).patch(`/sales/requests/${edited.body._id}`, { needsFinanceApproval: false }))
        .status,
    ).toBe(200);
    const row = await AuditLog.findOne({
      resource: 'sales.requests',
      resourceId: edited.body._id,
      action: 'update',
    }).lean();
    expect(row?.before).toMatchObject({
      needsFinanceApproval: true,
      needsProcurement: false,
      needsOperations: true,
    });
    expect(row?.after).toMatchObject({ needsFinanceApproval: false });
  });

  it('FLW-1: Procurement’s page shows no «إحالة إلى التشغيل» the API refuses while Finance’s approval is awaited (review note 2) [SAL §5.2, §6.1; PRC §10.1]', async () => {
    const fx = await opsSetup();
    const procurement = await makeDepartment('procurement', 'المشتريات');
    const talal = await makeUser('talal@eayni.local', [{ role: 'employee' }], {
      departmentId: procurement._id,
    });
    const talalT = await loginAs(talal.email);
    const move = (id: string, transition: string, extra: Record<string, unknown> = {}) =>
      api(fx.t.sami).post(`/sales/requests/${id}/transition`, { transition, ...extra });
    const customerId = await salesCustomer(fx);
    const made = await api(fx.t.sami).post('/sales/requests', {
      type: 'sortingContract',
      customerId,
      details: { visitCount: 1, materialCodes: ['paper'] },
      needsProcurement: true,
      needsOperations: true,
      needsFinanceApproval: true,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body._id as string;
    for (const s of ['start_quote', 'send_quote', 'customer_approve', 'contract', 'send_to_procurement'])
      expect((await move(id, s)).status, s).toBe(200);
    // Sales takes it back for a change and contracts again: Procurement still reaches it, at «التعاقد», unapproved.
    expect((await move(id, 'return_to_sales', { reason: 'تعديل الكميات' })).status).toBe(200);
    expect((await move(id, 'contract')).status).toBe(200);
    const page = await api(talalT).get(`/procurement/inbox/sales_request/${id}`);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(page.body.state).toBe('contracting');
    expect((page.body.actions as { code: string }[]).map((a) => a.code)).not.toContain('send_to_operations');
    const pressed = await inboxAct(talalT, 'sales_request', id, { action: 'send_to_operations', values: {} });
    expect(pressed.status).toBe(409);
    expect((await SalesRequest.findById(id).lean())!.state).toBe('contracting');
  });

  describe('FLW-1b: «تحويل للمالية» is an option of sorting and cleaning contracts (owner, 2026-12-24) [SAL §5.2, §5.3 «عند الحاجة», §6.1; DECISIONS §50]', () => {
    type Fx = Awaited<ReturnType<typeof opsSetup>>;
    const move = (token: string, id: string, transition: string, extra: Record<string, unknown> = {}) =>
      api(token).post(`/sales/requests/${id}/transition`, { transition, ...extra });
    const page = async (fx: Fx, id: string) => (await api(fx.t.sami).get(`/sales/requests/${id}`)).body;
    /** «مسار الطلب» as the page draws it. */
    const strip = async (fx: Fx, id: string) =>
      ((await page(fx, id)).route.stages as { holder: string; status: string }[])
        .map((s) => `${s.holder}:${s.status}`)
        .join(' ');
    const codes = async (fx: Fx, id: string) =>
      ((await page(fx, id)).actions as { code: string }[]).map((a) => a.code);
    const option = async (id: string) => (await SalesRequest.findById(id).lean())!.needsFinanceApproval;
    const setOption = (token: string, id: string, v: boolean) =>
      api(token).patch(`/sales/requests/${id}`, { needsFinanceApproval: v });
    async function setup() {
      const fx = await opsSetup();
      const aziz = await makeUser('aziz@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }], {
        departmentId: fx.dept.finance._id,
      });
      const azizT = await loginAs(aziz.email);
      const customerId = await salesCustomer(fx);
      const contract = async (
        type: 'sortingContract' | 'cleaningContract',
        extra: Record<string, unknown> = {},
      ) => {
        const made = await api(fx.t.sami).post('/sales/requests', {
          type,
          customerId,
          details: {
            visitCount: 1,
            materialCodes: ['paper'],
            ...(type === 'cleaningContract' ? { mode: 'direct_collection' } : {}),
          },
          needsProcurement: false,
          needsOperations: true,
          ...extra,
        });
        expect(made.status, JSON.stringify(made.body)).toBe(201);
        return made.body._id as string;
      };
      const toContracting = async (id: string) => {
        for (const s of ['start_quote', 'send_quote', 'customer_approve', 'contract'])
          expect((await move(fx.t.sami, id, s)).status, s).toBe(200);
      };
      const approve = async (id: string) =>
        expect(
          (await api(azizT).post(`/finance/cases/sales_request/${id}/actions`, { action: 'finance_approve' }))
            .status,
        ).toBe(200);
      return { fx, azizT, contract, toContracting, approve };
    }

    it('not chosen — on the form or left out by a call — the contract goes to Operations directly and the strip shows no Finance before or after the referral', async () => {
      const { fx, contract, toContracting } = await setup();
      for (const [type, extra] of [
        ['sortingContract', { needsFinanceApproval: false }],
        ['cleaningContract', {}],
      ] as const) {
        const id = await contract(type, extra);
        expect(await option(id), type).toBeFalsy();
        // Before the fix the strip said «المالية ← التشغيل» here, and the referral skipped Finance.
        expect(await strip(fx, id), type).toBe('ops:next');
        await toContracting(id);
        expect(await strip(fx, id), type).toBe('ops:next');
        expect(await codes(fx, id), type).toContain('send_to_operations');
        const sent = await move(fx.t.sami, id, 'send_to_operations');
        expect(sent.status, JSON.stringify(sent.body)).toBe(200);
        expect(sent.body).toMatchObject({ state: 'ops_new', holder: 'ops' });
        // …and after it Finance does not appear either: the request never passed there.
        expect(await strip(fx, id), type).toBe('ops:current');
        expect((await SalesRequest.findById(id).lean())!.holdersInvolved).not.toContain('finance');
      }
    });

    it('chosen on the form: «إحالة إلى التشغيل» waits for Finance’s approval and the strip shows Finance before and after; nobody takes it off while Finance holds it or after it approved', async () => {
      const { fx, contract, toContracting, approve } = await setup();
      const id = await contract('sortingContract', { needsFinanceApproval: true });
      expect(await strip(fx, id)).toBe('finance:next ops:next');
      await toContracting(id);
      expect(await strip(fx, id)).toBe('finance:next ops:next');
      expect(await codes(fx, id)).not.toContain('send_to_operations');
      expect((await move(fx.t.sami, id, 'send_to_operations')).status).toBe(409);
      expect((await move(fx.t.sami, id, 'send_to_finance')).status).toBe(200);
      expect(await strip(fx, id)).toBe('finance:current ops:next');
      // Finance holds the file: the option is not taken off, by the manager either (the edit lock).
      for (const token of [fx.t.saleh, fx.t.sami]) {
        const off = await setOption(token, id, false);
        expect(off.status).toBe(409);
        expect(off.body.error.details.code).toBe('edit_locked');
      }
      await approve(id);
      expect(await strip(fx, id)).toBe('finance:done ops:next');
      // Approved: locked too.
      expect((await setOption(fx.t.saleh, id, false)).status).toBe(409);
      expect(await option(id)).toBe(true);
      expect((await move(fx.t.sami, id, 'send_to_operations')).body).toMatchObject({
        state: 'ops_new',
        holder: 'ops',
      });
      expect(await strip(fx, id)).toBe('finance:done ops:current');
      // Back to Sales for a change: the approval no longer stands, so Finance is ahead again on the strip, as
      // «إحالة إلى التشغيل» waits for it again (FLW-1).
      expect((await move(fx.t.sami, id, 'return_to_sales', { reason: 'تعديل مدة العقد' })).status).toBe(200);
      expect((await page(fx, id)).route.stages).toContainEqual({ holder: 'finance', status: 'next' });
    });

    it('once recorded, only the Sales manager takes the option off (403 for the rep, audited with the old value); turning it on stays open to the rep', async () => {
      const { fx, contract, toContracting } = await setup();
      const id = await contract('cleaningContract', { needsFinanceApproval: true });
      await toContracting(id);
      const byRep = await setOption(fx.t.sami, id, false);
      expect(byRep.status).toBe(403);
      expect(byRep.body.error.message).toContain('مدير المبيعات');
      expect(await option(id)).toBe(true);
      expect(await strip(fx, id)).toBe('finance:next ops:next');
      const byManager = await setOption(fx.t.saleh, id, false);
      expect(byManager.status, JSON.stringify(byManager.body)).toBe(200);
      expect(await option(id)).toBe(false);
      const row = await AuditLog.findOne({
        resource: 'sales.requests',
        resourceId: id,
        action: 'update',
        actorUserId: String(fx.u.saleh._id),
      }).lean();
      expect(row?.before).toMatchObject({ needsFinanceApproval: true });
      expect(row?.after).toMatchObject({ needsFinanceApproval: false });
      // Off now: the strip drops Finance and the contract goes to Operations directly.
      expect(await strip(fx, id)).toBe('ops:next');
      expect(await codes(fx, id)).toContain('send_to_operations');
      // The rep turns it on again — open to whoever may edit the request — and the strip follows.
      const on = await setOption(fx.t.sami, id, true);
      expect(on.status, JSON.stringify(on.body)).toBe(200);
      expect(await strip(fx, id)).toBe('finance:next ops:next');
      expect(await codes(fx, id)).not.toContain('send_to_operations');
      // Off when it is already off changes nothing and is nobody's privilege.
      const plain = await contract('sortingContract');
      expect((await setOption(fx.t.sami, plain, false)).status).toBe(200);
    });

    it('«تحويل إلى المالية» on a contract recorded without the option chooses it, audited; once Finance acted on it the option stays, even for the manager', async () => {
      const { fx, contract, toContracting, approve } = await setup();
      const id = await contract('cleaningContract');
      await toContracting(id);
      expect(await strip(fx, id)).toBe('ops:next');
      const sent = await move(fx.t.sami, id, 'send_to_finance');
      expect(sent.status, JSON.stringify(sent.body)).toBe(200);
      expect(sent.body.needsFinanceApproval).toBe(true);
      expect(await strip(fx, id)).toBe('finance:current ops:next');
      const row = await AuditLog.findOne({
        resource: 'sales.requests',
        resourceId: id,
        action: 'transition',
        'meta.transition': 'send_to_finance',
      }).lean();
      expect(row?.before).toMatchObject({ state: 'contracting', needsFinanceApproval: false });
      expect(row?.after).toMatchObject({ state: 'at_finance', needsFinanceApproval: true });
      // Finance asks for completion: Sales holds it again, and its workflow goes back to Finance — the option stays.
      const info = await api(fx.t.shahad).post(`/finance/cases/sales_request/${id}/actions`, {
        action: 'finance_request_info',
        reason: 'أرفقوا نسخة العقد الموقعة',
      });
      expect(info.status, JSON.stringify(info.body)).toBe(200);
      expect((await SalesRequest.findById(id).lean())!).toMatchObject({
        state: 'finance_needs_info',
        holder: 'sales',
      });
      const off = await setOption(fx.t.saleh, id, false);
      expect(off.status).toBe(409);
      expect(off.body.error.details.code).toBe('finance_option_locked');
      expect(await strip(fx, id)).toBe('finance:next ops:next');
      expect((await move(fx.t.sami, id, 'finance_resubmit')).status).toBe(200);
      await approve(id);
      expect((await move(fx.t.sami, id, 'send_to_operations')).body).toMatchObject({ state: 'ops_new' });
      expect(await strip(fx, id)).toBe('finance:done ops:current');
    });

    it('review note 3: after Finance refused the contract the option stays (409 for the manager); after «إعادة إلى المبيعات للتعديل» cleared the decision the manager takes it off and the contract goes to Operations directly', async () => {
      const { fx, azizT, contract, toContracting } = await setup();
      const id = await contract('sortingContract', { needsFinanceApproval: true });
      await toContracting(id);
      expect((await move(fx.t.sami, id, 'send_to_finance')).status).toBe(200);
      const refused = await api(azizT).post(`/finance/cases/sales_request/${id}/actions`, {
        action: 'finance_reject',
        reason: 'السعر أقل من التكلفة',
      });
      expect(refused.status, JSON.stringify(refused.body)).toBe(200);
      expect((await SalesRequest.findById(id).lean())!).toMatchObject({
        state: 'finance_rejected',
        holder: 'sales',
        finance: { decision: 'rejected' },
      });
      const locked = await setOption(fx.t.saleh, id, false);
      expect(locked.status).toBe(409);
      expect(locked.body.error.details.code).toBe('finance_option_locked');
      expect(await option(id)).toBe(true);
      // Sent again to Finance and taken back for a change: the decision no longer stands.
      expect((await move(fx.t.sami, id, 'finance_resubmit')).status).toBe(200);
      expect((await move(fx.t.sami, id, 'return_to_sales', { reason: 'تعديل السعر' })).status).toBe(200);
      const back = (await SalesRequest.findById(id).lean())!;
      expect(back.state).toBe('customer_approved');
      expect(back.finance?.decision).toBeFalsy();
      // The rep still may not take it off; the manager may.
      expect((await setOption(fx.t.sami, id, false)).status).toBe(403);
      const off = await setOption(fx.t.saleh, id, false);
      expect(off.status, JSON.stringify(off.body)).toBe(200);
      expect(await option(id)).toBe(false);
      expect(
        await AuditLog.exists({
          resource: 'sales.requests',
          resourceId: id,
          action: 'update',
          'before.needsFinanceApproval': true,
          'after.needsFinanceApproval': false,
        }),
      ).toBeTruthy();
      expect((await move(fx.t.sami, id, 'contract')).status).toBe(200);
      expect((await page(fx, id)).route.stages).not.toContainEqual({ holder: 'finance', status: 'next' });
      expect((await move(fx.t.sami, id, 'send_to_operations')).body).toMatchObject({ state: 'ops_new' });
    });

    it('review note 1: once referred to Operations the option changes no more — not when Operations refused, cancelled or finished it, so «إعادة الإحالة إلى التشغيل» never passes a Finance step chosen too late', async () => {
      const { fx, contract, toContracting } = await setup();
      // The list both sides read is exactly the Operations stage of the two contracts' workflows.
      for (const type of FINANCE_OPTION_TYPES)
        expect(
          Object.keys(SALES_WORKFLOW_BY_TYPE[type].states)
            .filter((s) => s.startsWith('ops_'))
            .sort(),
          type,
        ).toEqual([...OPS_STAGE_STATES].sort());
      const opsAct = (id: string, action: string) =>
        api(fx.t.turki).post(`/ops/requests/sales_request/${id}/actions`, {
          action,
          reason: 'الموقع خارج نطاق الخدمة',
        });
      const referred = async (type: 'sortingContract' | 'cleaningContract', extra = {}) => {
        const id = await contract(type, extra);
        await toContracting(id);
        expect((await move(fx.t.sami, id, 'send_to_operations')).status).toBe(200);
        return id;
      };
      // Referred without the option; Operations refuses it and Sales holds it at «مرفوض».
      const id = await referred('cleaningContract');
      const rejected = await opsAct(id, 'ops_reject');
      expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
      expect((await SalesRequest.findById(id).lean())!).toMatchObject({
        state: 'ops_rejected',
        holder: 'sales',
      });
      // Before the fix the rep ticked it here (200) and «إعادة الإحالة إلى التشغيل» reached Operations unapproved.
      for (const token of [fx.t.sami, fx.t.saleh]) {
        const on = await setOption(token, id, true);
        expect(on.status).toBe(409);
        expect(on.body.error.details.code).toBe('finance_option_after_operations');
      }
      expect(await option(id)).toBe(false);
      // Sending the value it already has is no change, and is not refused.
      expect((await setOption(fx.t.sami, id, false)).status).toBe(200);
      expect((await move(fx.t.sami, id, 'resend_to_operations')).body).toMatchObject({ state: 'ops_new' });
      // Cancelled by Operations: the same.
      const cancelledId = await referred('sortingContract');
      expect((await opsAct(cancelledId, 'ops_cancel')).status).toBe(200);
      expect((await SalesRequest.findById(cancelledId).lean())!.state).toBe('ops_cancelled');
      expect((await setOption(fx.t.saleh, cancelledId, true)).body.error.details.code).toBe(
        'finance_option_after_operations',
      );
      // Finished by Operations (its visits are Operations' tests — placed here directly), with the option on and no
      // decision standing: the manager does not take it off either.
      const doneId = await referred('sortingContract');
      await SalesRequest.updateOne(
        { _id: doneId },
        { $set: { state: 'ops_completed', holder: 'sales', needsFinanceApproval: true } },
      );
      const off = await setOption(fx.t.saleh, doneId, false);
      expect(off.status).toBe(409);
      expect(off.body.error.details.code).toBe('finance_option_after_operations');
      expect(await option(doneId)).toBe(true);
    });

    it('review note 2: a change of the option is written only over the value it was decided on — a concurrent edit is not overwritten', async () => {
      const { fx, contract } = await setup();
      const id = await contract('sortingContract');
      const doc = (await SalesRequest.findById(id).lean())!;
      // The rep's «off» is decided on the loaded «off» (no change, no manager needed); meanwhile the store turns it
      // on. Before the fix the rep's write landed over it and took the option off without the manager.
      const spy = vi.spyOn(SalesRequest, 'updateOne');
      spy.mockImplementationOnce((async (...args: unknown[]) => {
        await SalesRequest.collection.updateOne({ _id: doc._id }, { $set: { needsFinanceApproval: true } });
        return (SalesRequest.updateOne as (...a: unknown[]) => unknown)(...args);
      }) as never);
      try {
        const raced = await setOption(fx.t.sami, id, false);
        expect(raced.status).toBe(409);
      } finally {
        spy.mockRestore();
      }
      expect(await option(id)).toBe(true);
      // Read again, the rep's «off» is a removal now: the manager's.
      expect((await setOption(fx.t.sami, id, false)).status).toBe(403);
    });
  });
});

describe('QA flows — Purchase request → Procurement → Finance → supply [PRC §2–§6; FIN §11; EP §9.1]', () => {
  it('a department manager’s purchase walked to its receipt and the supplier’s payment: the request keeps its number, the department follows every state [PRC §2, §3, §4, §5, §6; FIN §11, §12; EP §9.1]', async () => {
    const fx = await prcSetup();
    const { u, t } = fx;
    let id = '';
    const dept = (token: string) => api(token).get(`/procurement/requests/${id}`);
    const inbox = (token: string, action: string, extra: Record<string, unknown> = {}) =>
      inboxAct(token, 'prc_request', id, { action, values: {}, ...extra });
    const finAct = (token: string, action: string, extra: Record<string, unknown> = {}) =>
      api(token).post(`/finance/cases/prc_request/${id}/actions`, { action, ...extra });
    const stages = async () =>
      (await StageLog.find({ recordType: 'prc_request', recordId: id }).sort({ at: 1 }).lean()).map(
        (s) => s.transition,
      );
    const toldN = (type: NotificationType, user: { _id: Id }) =>
      Notification.countDocuments({ type, userId: user._id });

    // ---- 1. The requesting department: «طلب شراء جديد» is raised by its manager [PRC §2; EP §9.1] ---------------------
    // An employee who is neither the manager nor his named delegate raises nothing.
    expect((await api(t.omar).post('/procurement/requests', requestBody())).status).toBe(403);
    const draft = await api(t.khalid).post(
      '/procurement/requests',
      requestBody({ estimatedBudgetHalalas: 120_000, notes: 'لتغليف حاويات الملابس' }),
    );
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    id = draft.body._id as string;
    const number = draft.body.number as string;
    expect(number).toMatch(/^PRQ-\d{4}-\d{5}$/);
    expect(draft.body).toMatchObject({ state: 'draft', departmentAr: 'التشغيل', requesterName: 'khalid' });
    expect(
      await AuditLog.exists({ resource: 'procurement.requests', resourceId: id, action: 'create' }),
    ).toBeTruthy();
    // A draft is the department's: Procurement does not see it.
    expect((await api(t.talal).get(`/procurement/requests/${id}`)).status).toBe(404);
    const sent = await deptAct(t.khalid, id, { action: 'send' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ number, state: 'new', stateAr: 'جديد' });
    id = sent.body._id as string;

    // ---- 2. Hand-off department → Procurement [PRC §2 «يرسل الطلب إلى المشتريات»] -----------------------------------
    const prcInbox = await api(t.talal).get('/procurement/inbox?source=prc_request');
    expect(prcInbox.status, JSON.stringify(prcInbox.body)).toBe(200);
    expect(prcInbox.body.items.map((i: { number: string }) => i.number)).toEqual([number]);
    for (const p of [u.nasser, u.talal, u.salem])
      expect(await toldN('procurement.request.received', p)).toBe(1);
    expect(await toldN('procurement.request.received', u.khalid)).toBe(0);
    expect(await Outbox.exists({ type: 'procurement.request.sent', aggregateId: id })).toBeTruthy();
    // The department has no Procurement door.
    expect((await inbox(t.khalid, 'take')).status).toBe(403);

    // ---- 3. Procurement: take, quotes, comparison, recommendation [PRC §3] ------------------------------------------
    const taken = await inbox(t.talal, 'take');
    expect(taken.status, JSON.stringify(taken.body)).toBe(200);
    expect((await dept(t.khalid)).body).toMatchObject({
      number,
      state: 'under_review',
      stateAr: 'قيد المراجعة',
      buyerName: 'talal',
    });
    const quote = async (partyId: unknown, net: number, deliveryDays: number) =>
      api(t.talal).post(`/procurement/inbox/prc_request/${id}/quotes`, {
        supplier: { partyId: String(partyId) },
        netHalalas: net,
        vatRateBp: 1500,
        vatHalalas: Math.round(net * 0.15),
        totalHalalas: net + Math.round(net * 0.15),
        deliveryDays,
        validUntil: day(30),
        attachmentId: await upload(t.talal, 'quote.pdf'),
      });
    // Only Procurement adds quotes.
    expect(
      (
        await api(t.khalid).post(`/procurement/inbox/prc_request/${id}/quotes`, {
          supplier: { partyId: String(fx.p.paper._id) },
          netHalalas: 1,
          vatRateBp: 0,
          vatHalalas: 0,
          totalHalalas: 1,
          deliveryDays: 1,
          validUntil: day(30),
          attachmentId: await upload(t.khalid),
        })
      ).status,
    ).toBe(403);
    expect((await quote(fx.p.paper._id, 100_000, 7)).status).toBe(201);
    const second = await quote(fx.p.tools._id, 120_000, 3);
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const cheapest = second.body.quotes.find((q: { totalHalalas: number }) => q.totalHalalas === 115_000);
    const rec = await api(t.talal).post(`/procurement/inbox/prc_request/${id}/recommendation`, {
      quoteId: cheapest._id,
      reason: 'الأقل سعراً بمواصفات مطابقة',
    });
    expect(rec.status, JSON.stringify(rec.body)).toBe(200);
    // The department reads the comparison, it does not edit it.
    expect((await dept(t.khalid)).body.comparison).toEqual([
      expect.objectContaining({
        supplierName: 'مؤسسة ورق تجريبية',
        totalHalalas: 115_000,
        recommended: true,
      }),
      expect.objectContaining({
        supplierName: 'شركة عدد تجريبية',
        totalHalalas: 138_000,
        recommended: false,
      }),
    ]);

    // ---- 4. Hand-off Procurement → Finance under the same number [PRC §4; FIN §11] -----------------------------------
    // Staff prepare; the Procurement manager sends.
    expect((await inbox(t.talal, 'send_to_finance')).status).toBe(403);
    const toFin = await inbox(t.nasser, 'send_to_finance', { values: { notes: 'العرض الأقل' } });
    expect(toFin.status, JSON.stringify(toFin.body)).toBe(200);
    expect(toFin.body).toMatchObject({ number, state: 'at_finance', stateAr: 'بانتظار اعتماد المالية' });
    const finRow = (await api(t.shahad).get('/finance/inbox?source=prc_request')).body.items;
    expect(finRow).toHaveLength(1);
    expect(finRow[0]).toMatchObject({
      sourceType: 'prc_request',
      sourceId: id,
      number,
      kind: 'approval_only',
      departmentAr: 'التشغيل',
    });
    expect(finRow[0].sourceAmountHalalas).toBe(115_000);
    expect(await toldN('procurement.request.sent_to_finance', u.aziz)).toBe(1);
    expect((await dept(t.khalid)).body).toMatchObject({ state: 'at_finance', finance: { decision: null } });

    // ---- 5. Who may not approve [FIN §12; MKT §10 «لا يعتمد مالياً»] ----------------------------------------------------
    for (const [who, token] of [
      ['requester', t.khalid],
      ['sender', t.nasser],
      ['buyer', t.talal],
      ['finance staff', t.shahad],
      ['system admin', t.admin],
    ] as const)
      expect((await finAct(token, 'finance_approve')).status, who).toBe(403);
    expect((await inbox(t.nasser, 'finance_approve')).status).toBe(403);

    // ---- 6. Finance approves [PRC §4 «معتمد»] -------------------------------------------------------------------------------
    const approved = await finAct(t.aziz, 'finance_approve', { values: { notes: 'ضمن ميزانية التشغيل' } });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ number, finState: 'approved' });
    expect((await dept(t.khalid)).body).toMatchObject({
      number,
      state: 'approved',
      finance: { decision: 'approved', approvedHalalas: 115_000, supplierName: 'مؤسسة ورق تجريبية' },
    });
    for (const p of [u.khalid, u.talal])
      expect(await toldN('procurement.request.finance_decided', p)).toBe(1);
    // FLW-4 [DECISIONS §50]: khalid's delegate did not prepare this request, yet he reads it (read only) and is told.
    expect(await toldN('procurement.request.finance_decided', u.turki)).toBe(1);
    expect((await dept(t.turki)).body).toMatchObject({
      number,
      state: 'approved',
      departmentReader: true,
      actions: [],
    });
    expect(await AuditLog.exists({ resourceId: id, action: 'transition' })).toBeTruthy();

    // ---- 7. Procurement supplies: the order, the supply, the receipt [PRC §5] ----------------------------------------
    const orderBody = {
      lines: [{ description: 'أوراق تغليف للحاويات', quantity: 20, unit: 'كرتون', unitPriceHalalas: 5_000 }],
      vatRatePercent: 15,
      expectedDeliveryDate: day(7),
      deliveryPlace: 'مستودع تجريبي',
    };
    // The order is the Procurement manager's.
    expect((await api(t.talal).post(`/procurement/inbox/prc_request/${id}/order`, orderBody)).status).toBe(
      403,
    );
    const o = await api(t.nasser).post(`/procurement/inbox/prc_request/${id}/order`, orderBody);
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    const orderId = o.body._id as string;
    const lineId = o.body.lines[0]._id as string;
    expect((await dept(t.khalid)).body).toMatchObject({
      number,
      state: 'awaiting_supply',
      order: { number: o.body.number },
    });
    expect(await toldN('procurement.order.issued', u.khalid)).toBe(1);
    expect(
      (await api(t.talal).post(`/procurement/orders/${orderId}/start`, { note: 'أكد المورد موعد التوريد' }))
        .status,
    ).toBe(200);
    expect((await dept(t.khalid)).body).toMatchObject({ state: 'in_supply', stateAr: 'قيد التوريد' });
    const receipt = async (token: string, received: number, rejected = 0) =>
      api(token).post(`/procurement/orders/${orderId}/receipts`, {
        receivedAt: day(0),
        lines: [{ lineId, received, rejected }],
        documentAttachmentIds: [await upload(token, 'receipt.pdf')],
      });
    // The department confirms receipts; it does not record them.
    expect((await receipt(t.khalid, 20)).status).toBe(403);
    const partial = await receipt(t.talal, 12, 2);
    expect(partial.status, JSON.stringify(partial.body)).toBe(201);
    expect((await dept(t.khalid)).body).toMatchObject({
      state: 'partially_received',
      stateAr: 'استلام جزئي',
    });
    expect(await toldN('procurement.receipt.recorded', u.khalid)).toBe(1);
    expect(await toldN('procurement.receipt.recorded', u.aziz)).toBe(1);
    const full = await receipt(t.salem, 10);
    expect(full.status, JSON.stringify(full.body)).toBe(201);
    expect(full.body).toMatchObject({ supplyState: 'received', receivedPercent: 100 });
    expect((await dept(t.khalid)).body).toMatchObject({ number, state: 'received', stateAr: 'تم الاستلام' });
    expect(await AuditLog.countDocuments({ resource: 'procurement.receipts' })).toBe(2);
    // The requesting department confirms what arrived — never the recorder.
    const rows = (await api(t.khalid).get(`/procurement/orders/${orderId}`)).body.receipts.filter(
      (x: { kind: string }) => x.kind === 'receipt',
    );
    expect(
      (await api(t.talal).post(`/procurement/orders/${orderId}/receipts/${rows[0]._id}/confirm`, {})).status,
    ).toBe(403);
    const confirmed = await api(t.khalid).post(
      `/procurement/orders/${orderId}/receipts/${rows[0]._id}/confirm`,
      { note: 'وصلت سليمة عدا كرتونين' },
    );
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(await toldN('procurement.receipt.confirmed', u.talal)).toBe(1);

    // ---- 8. The supplier's invoice to Finance and its payment [PRC §6; FIN §3, §6, §12] ------------------------------
    const raised = await api(t.talal).post(`/procurement/orders/${orderId}/invoices`, {
      supplierInvoiceNumber: 'INV-QA-0001',
      invoiceDate: day(0),
      dueDate: day(30),
      netHalalas: 100_000,
      vatRateBp: 1500,
      vatHalalas: 15_000,
      totalHalalas: 115_000,
      invoiceAttachmentId: await upload(t.talal, 'invoice.pdf'),
      receiptIds: rows.map((x: { _id: string }) => x._id),
    });
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    const invId = raised.body.raised.id as string;
    expect((await api(t.nasser).post(`/procurement/invoices/${invId}/send`, {})).status).toBe(200);
    // Finance's file names the purchase it belongs to — the order and the request's own number.
    const invFile = (await api(t.shahad).get(`/finance/cases/fin_request/${invId}`)).body;
    expect(invFile.facts.find((f: { labelAr: string }) => f.labelAr === 'أمر الشراء').value).toBe(
      `${o.body.number} — ${number}`,
    );
    const fin = (token: string, action: string, extra: Record<string, unknown> = {}) =>
      api(token).post(`/finance/cases/fin_request/${invId}/actions`, { action, ...extra });
    expect((await fin(t.shahad, 'start_review')).status).toBe(200);
    expect(
      (
        await api(t.shahad).put(`/finance/cases/fin_request/${invId}/figures`, {
          lines: [
            {
              expenseTypeCode: 'operational',
              taxCategory: 'standard',
              netHalalas: 100_000,
              vatHalalas: 15_000,
            },
          ],
        })
      ).status,
    ).toBe(200);
    expect((await fin(t.shahad, 'submit_for_approval')).status).toBe(200);
    // Who typed Finance's figures does not approve them; the Procurement people who raised it do not either.
    expect((await fin(t.shahad, 'approve')).status).toBe(403);
    expect((await fin(t.nasser, 'approve')).status).toBe(403);
    expect((await fin(t.aziz, 'approve')).status).toBe(200);
    const pay = async (token: string) =>
      api(token).post(`/finance/cases/fin_request/${invId}/payments`, {
        amountHalalas: 115_000,
        paidAt: day(0),
        method: 'bank_transfer',
        reference: 'TRF-QA-1',
        proofAttachmentId: await upload(token, 'transfer.pdf'),
      });
    // Segregation of duties [FIN §12]: who approved does not pay; the system admin has no payment door.
    const byApprover = await pay(t.aziz);
    expect(byApprover.status).toBe(403);
    expect(byApprover.body.error.message).toContain('فصل المهام');
    expect((await pay(t.admin)).status).toBe(403);
    expect((await pay(t.shahad)).status).toBe(201);
    const invoicing = (await api(t.nasser).get(`/procurement/orders/${orderId}/invoicing`)).body;
    expect(invoicing.invoices[0]).toMatchObject({ prcStateAr: 'تم الصرف', paidHalalas: 115_000 });
    for (const p of [u.talal, u.nasser]) expect(await toldN('finance.request.paid', p)).toBe(1);

    // ---- 9. The end: the department reads the outcome; one record, one number, an append-only log ------------------
    const end = (await dept(t.khalid)).body;
    expect(end).toMatchObject({
      number,
      state: 'received',
      finance: { decision: 'approved', approvedHalalas: 115_000 },
      order: { number: o.body.number },
    });
    expect(end.log.length).toBeGreaterThanOrEqual(8);
    expect(await stages()).toEqual([
      'send',
      'take',
      'send_to_finance',
      'finance_approve',
      'issue_order',
      'start_supply',
      'receive_partial',
      'receive_full',
    ]);
    expect(await PrcRequest.countDocuments({})).toBe(1);
    expect(await FinCase.countDocuments({ sourceType: 'prc_request', sourceId: id })).toBe(1);
  });

  it('FLW-2: the department’s delegate is told only of the purchase requests he can open [PRC §9; EP §15; DECISIONS §31 Q2]', async () => {
    const fx = await prcSetup();
    const { u, t } = fx;
    const toldOf = async (type: NotificationType, user: { _id: Id }, requestId: string) =>
      Notification.exists({ type, userId: user._id, 'data.requestId': requestId });
    const opens = async (requestId: string) =>
      (await api(t.turki).get(`/procurement/requests/${requestId}`)).status;
    const toFinance = async (requestId: string) => {
      const q = await api(t.talal).post(`/procurement/inbox/prc_request/${requestId}/quotes`, {
        supplier: { partyId: String(fx.p.paper._id) },
        netHalalas: 100_000,
        vatRateBp: 1500,
        vatHalalas: 15_000,
        totalHalalas: 115_000,
        deliveryDays: 7,
        validUntil: day(30),
        attachmentId: await upload(t.talal),
      });
      expect(q.status, JSON.stringify(q.body)).toBe(201);
      await api(t.talal).post(`/procurement/inbox/prc_request/${requestId}/recommendation`, {
        quoteId: q.body.quotes[0]._id,
        reason: 'الوحيد',
      });
      expect(
        (await inboxAct(t.nasser, 'prc_request', requestId, { action: 'send_to_finance', values: {} }))
          .status,
      ).toBe(200);
    };

    // khalid raised and sent it; turki, his named delegate, neither prepared nor answered it.
    const plain = (
      await deptAct(t.khalid, (await api(t.khalid).post('/procurement/requests', requestBody())).body._id, {
        action: 'send',
      })
    ).body;
    expect((await inboxAct(t.talal, 'prc_request', plain._id, { action: 'take' })).status).toBe(200);
    await toFinance(plain._id);
    expect(
      (
        await api(t.aziz).post(`/finance/cases/prc_request/${plain._id}/actions`, {
          action: 'finance_approve',
        })
      ).status,
    ).toBe(200);
    // FLW-4 [DECISIONS §50]: every delegate of the department reads it now, so he is told of Finance's decision too.
    expect(await opens(plain._id)).toBe(200);
    expect(await toldOf('procurement.request.finance_decided', u.turki, plain._id)).toBeTruthy();
    expect(await toldOf('procurement.request.finance_decided', u.khalid, plain._id)).toBeTruthy();
    // The same for a refusal by the Procurement manager.
    const refused = (
      await deptAct(t.khalid, (await api(t.khalid).post('/procurement/requests', requestBody())).body._id, {
        action: 'send',
      })
    ).body;
    expect(
      (
        await inboxAct(t.nasser, 'prc_request', refused._id, {
          action: 'procurement_reject',
          reason: 'يتوفر في المخزون',
        })
      ).status,
    ).toBe(200);
    expect(await opens(refused._id)).toBe(200);
    expect(await toldOf('procurement.request.rejected', u.turki, refused._id)).toBeTruthy();
    expect(await toldOf('procurement.request.rejected', u.khalid, refused._id)).toBeTruthy();

    // While Procurement's completion request is open every delegate may answer it — and every delegate is told.
    const asked = (
      await deptAct(t.khalid, (await api(t.khalid).post('/procurement/requests', requestBody())).body._id, {
        action: 'send',
      })
    ).body;
    expect((await inboxAct(t.talal, 'prc_request', asked._id, { action: 'take' })).status).toBe(200);
    expect(
      (
        await inboxAct(t.talal, 'prc_request', asked._id, {
          action: 'ask_department',
          reason: 'أرفقوا المواصفات',
        })
      ).status,
    ).toBe(200);
    expect(await toldOf('procurement.request.returned', u.turki, asked._id)).toBeTruthy();
    expect(await opens(asked._id)).toBe(200);
    expect(
      (
        await deptAct(t.turki, asked._id, {
          action: 'answer',
          note: 'أُرفقت المواصفات',
          attachmentIds: [await upload(t.turki, 'specs.pdf')],
        })
      ).status,
    ).toBe(200);
    // Having answered it, he keeps opening it — and he is told of Finance's decision.
    await toFinance(asked._id);
    expect(
      (
        await api(t.aziz).post(`/finance/cases/prc_request/${asked._id}/actions`, {
          action: 'finance_approve',
        })
      ).status,
    ).toBe(200);
    expect(await opens(asked._id)).toBe(200);
    expect(await toldOf('procurement.request.finance_decided', u.turki, asked._id)).toBeTruthy();

    // A cancellation by the Procurement manager from «معتمد» (review note 6): FLW-4 — the delegate who did not answer
    // the request is told of it and opens it, as the one who answered.
    const cancel = (requestId: string) =>
      inboxAct(t.nasser, 'prc_request', requestId, {
        action: 'cancel',
        reason: 'ألغى القسم الحاجة قبل التوريد',
      });
    expect((await cancel(plain._id)).status).toBe(200);
    expect(await opens(plain._id)).toBe(200);
    expect(await toldOf('procurement.request.cancelled', u.turki, plain._id)).toBeTruthy();
    expect(await toldOf('procurement.request.cancelled', u.khalid, plain._id)).toBeTruthy();
    expect((await cancel(asked._id)).status).toBe(200);
    expect(await opens(asked._id)).toBe(200);
    expect(await toldOf('procurement.request.cancelled', u.turki, asked._id)).toBeTruthy();
  });
});
