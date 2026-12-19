import { describe, expect, it } from 'vitest';
import type { AuthedRequest } from '../../core/http/context';
import { roleCodesOf } from '../../core/rbac/service';
import type { RoleAssignment } from '@eayni/shared';
import { opsApi as api, opsSetup, scrapAtOps, type OpsFx } from '../../test/opsFixtures';
import { makeEmployee } from '../../test/financeFixtures';
import { onReceipt } from '../sustainability/weightsPort';
import { salesOpsPort } from './opsPort';
import { SalesRequest, SalesRequestAction } from './requests.model';
import { scrapMoney } from './scrapOps';

/**
 * The Sales part of scrap for Operations [SAL §5.6; OPS §2.2; DECISIONS §44 Q38 (c); OPS_REVIEW_PLAN §3.6 finding 4,
 * §3.8]: Sales' port gives Operations where a scrap request's money stands (no amount) and its follow-up tasks (no
 * price); a task is raised and marked through Sales' own service and checks; a corrected weight reaches the request.
 * Every customer and figure here is invented.
 */
async function asReq(fx: OpsFx, who: 'turki' | 'khalid' | 'fahad'): Promise<AuthedRequest> {
  const user = fx.u[who];
  const roleCodes = await roleCodesOf(
    user.roles as RoleAssignment[],
    user.departmentId ? String(user.departmentId) : undefined,
  );
  return { auth: { user, roleCodes } } as unknown as AuthedRequest;
}
const detail = (token: string, id: string) => api(token).get(`/ops/requests/sales_request/${id}`);

describe('Sales — scrap for Operations: the money state and the SAL §5.6 tasks in the port', () => {
  it('the desk raises a task through Sales’ service; Operations reads it with no price; the checks stay Sales’', async () => {
    const fx = await opsSetup();
    // The task's assignee is an employee on duty (EP §16): the desk's own file.
    await makeEmployee(fx.u.turki, fx.dept.ops._id, 951);
    const scrap = await scrapAtOps(fx);
    await api(fx.t.turki).get('/ops/requests');
    const before = await detail(fx.t.turki, scrap.id);
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body.source.extra.scrap).toMatchObject({
      tasks: [],
      money: { direction: null, directionAr: null, stage: null, stateAr: null },
    });

    // «رفع مهمة» from Operations: a price typed there is never kept — the task repeats Sales' (none yet).
    const added = await salesOpsPort.addTask!(await asReq(fx, 'turki'), scrap.id, {
      assigneeUserId: String(fx.u.turki._id),
      taskType: 'متابعة الجمع',
      customersToContact: 2,
      visitAt: '2026-12-22T06:00:00.000Z',
      agreedPriceHalalas: 99_999,
    });
    expect(added.taskNumber).toMatch(/^TSK-/);
    const after = await detail(fx.t.turki, scrap.id);
    const tasks = after.body.source.extra.scrap.tasks;
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      assigneeUserId: String(fx.u.turki._id),
      taskType: 'متابعة الجمع',
      customersToContact: 2,
      taskStatus: 'not_done',
      transferStatus: 'not_transferred',
    });
    expect(tasks[0]).not.toHaveProperty('agreedPriceHalalas');
    expect(JSON.stringify(after.body.source.extra.scrap.tasks)).not.toContain('99999');
    // The same task on the Sales page, with no price from Operations.
    const sales = await api(fx.t.sami).get(`/sales/requests/${scrap.id}`);
    expect(sales.body.scrapTasks).toHaveLength(1);
    expect(sales.body.scrapTasks[0].agreedPriceHalalas ?? null).toBeNull();

    // The assignee marks it done; the transfer state stays with the roles of `sales.scrapTransferRoles` (Finance's).
    await salesOpsPort.updateTask!(await asReq(fx, 'turki'), scrap.id, tasks[0]._id, { taskStatus: 'done' });
    expect((await detail(fx.t.turki, scrap.id)).body.source.extra.scrap.tasks[0].taskStatus).toBe('done');
    await expect(
      salesOpsPort.updateTask!(await asReq(fx, 'turki'), scrap.id, tasks[0]._id, {
        transferStatus: 'transferred',
      }),
    ).rejects.toMatchObject({ status: 403 });
    // Field staff raise nothing on the record: refused, or the record is not theirs to open at all.
    const refused = await salesOpsPort.addTask!(await asReq(fx, 'fahad'), scrap.id, {
      assigneeUserId: String(fx.u.fahad._id),
      taskType: 'x',
    }).then(
      () => 200,
      (e: { status?: number }) => e.status,
    );
    expect([403, 404]).toContain(refused);
  });

  it('where the money stands: the direction and, past the collection, the record’s state — never an amount', () => {
    const states = {
      at_finance: { labelAr: 'لدى المالية' },
      transfer_approved: { labelAr: 'اعتمدت المالية المبلغ — بانتظار السداد' },
      closed_success: { labelAr: 'تم الإغلاق بنجاح' },
      collected: { labelAr: 'تم الاستلام' },
    };
    expect(scrapMoney({ state: 'collected', scrap: { direction: 'buy' }, states })).toEqual({
      direction: 'buy',
      directionAr: 'شراء من العميل — تدفع الجمعية',
      stage: null,
      stateAr: null,
    });
    expect(scrapMoney({ state: 'transfer_approved', scrap: { direction: 'buy' }, states })).toMatchObject({
      stage: 'finance',
      stateAr: 'اعتمدت المالية المبلغ — بانتظار السداد',
    });
    expect(scrapMoney({ state: 'at_finance', scrap: { direction: 'sell' }, states })).toMatchObject({
      directionAr: 'بيع للعميل — يدفع العميل',
      stage: 'finance',
    });
    expect(scrapMoney({ state: 'closed_success', scrap: null, states })).toMatchObject({
      stage: 'closed',
      direction: null,
    });
  });
});

describe('Sales — a corrected weight reaches the scrap request (OPS_REVIEW_PLAN §3.6 finding 4)', () => {
  it('follows a correction, logs it and audits it; a new receipt or a request with no weight yet is left alone', async () => {
    const fx = await opsSetup();
    const scrap = await scrapAtOps(fx);
    const req = await asReq(fx, 'khalid');
    // No actual weight yet: nothing to correct.
    await onReceipt(req, { type: 'sales_request', id: scrap.id }, { addKg: 50, note: 'x', corrected: true });
    expect((await SalesRequest.findById(scrap.id).lean())?.scrap?.actualWeightKg ?? null).toBeNull();

    await SalesRequest.updateOne({ _id: scrap.id }, { $set: { 'scrap.actualWeightKg': 1200 } });
    // A new receipt reaches the request through «تسجيل الوزن الفعلي», not here.
    await onReceipt(req, { type: 'sales_request', id: scrap.id }, { addKg: 300, note: 'new' });
    expect((await SalesRequest.findById(scrap.id).lean())?.scrap?.actualWeightKg).toBe(1200);
    // A correction 1200 → 1000 kg.
    await onReceipt(
      req,
      { type: 'sales_request', id: scrap.id },
      { addKg: -200, note: 'WR-1 ← WR-2: 1200 ← 1000 كجم — خطأ في الإدخال', corrected: true },
    );
    expect((await SalesRequest.findById(scrap.id).lean())?.scrap?.actualWeightKg).toBe(1000);
    const logged = await SalesRequestAction.find({ requestId: scrap.id, action: 'weight_corrected' }).lean();
    expect(logged).toHaveLength(1);
    expect(logged[0].note).toContain('1200 ← 1000');
  });
});
