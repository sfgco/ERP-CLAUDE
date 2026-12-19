import { describe, expect, it } from 'vitest';
import { opsApi as api, opsSetup, rentalAtOps, scrapAtOps } from '../../test/opsFixtures';
import { makeEmployee } from '../../test/financeFixtures';
import { SalesRequest } from '../sales/requests.model';
import { OpsJob, OpsJobEvent } from './model';

/**
 * OR9 — following scrap on Operations' pages [SAL §5.6; OPS §2.2; DECISIONS §44 Q38 (c); OPS_REVIEW_PLAN §3.8]: the
 * SAL §5.6 follow-up tasks raised and marked from Operations' request page through Sales' own service and checks;
 * where the money stands, never an amount; every scrap request at Operations listed, those at Finance among them.
 * Every customer and figure here is invented.
 */
const job = (token: string, id: string) => api(token).get(`/ops/requests/sales_request/${id}`);
const addTask = (token: string, id: string, body: Record<string, unknown>) =>
  api(token).post(`/ops/requests/sales_request/${id}/tasks`, body);
const markTask = (token: string, id: string, taskId: string, body: Record<string, unknown>) =>
  api(token).patch(`/ops/requests/sales_request/${id}/tasks/${taskId}`, body);

describe('OR9 — the follow-up tasks of a scrap request on Operations’ page', () => {
  it('the desk raises a task through Sales’ service; it shows on both pages; the assignee or the manager marks it', async () => {
    const fx = await opsSetup();
    // The assignee is an employee on duty (EP §16).
    await makeEmployee(fx.u.fahad, fx.dept.ops._id, 961);
    const scrap = await scrapAtOps(fx);
    await api(fx.t.khalid).get('/ops/requests');

    // Who may raise and mark: the desk raises; the manager marks any task.
    const asStaff = await job(fx.t.turki, scrap.id);
    expect(asStaff.status, JSON.stringify(asStaff.body)).toBe(200);
    expect(asStaff.body.can).toMatchObject({ tasks: true, markTasks: false });
    expect((await job(fx.t.khalid, scrap.id)).body.can).toMatchObject({ tasks: true, markTasks: true });

    // A price typed in Operations is refused: Sales' agreed price is the one figure Operations reads.
    const priced = await addTask(fx.t.turki, scrap.id, {
      assigneeUserId: String(fx.u.fahad._id),
      taskType: 'متابعة الجمع',
      agreedPriceHalalas: 50_000,
    });
    expect(priced.status).toBe(400);
    // Field staff raise nothing here.
    expect(
      (await addTask(fx.t.fahad, scrap.id, { assigneeUserId: String(fx.u.fahad._id), taskType: 'x' })).status,
    ).toBe(403);

    // The platform's assignee rules hold (EP §16): «موظف التشغيل» assigns to himself or his direct reports only.
    const outOfScope = await addTask(fx.t.turki, scrap.id, {
      assigneeUserId: String(fx.u.fahad._id),
      taskType: 'متابعة الجمع',
    });
    expect(outOfScope.status).toBe(403);
    expect(outOfScope.body.error.code).toBe('assignee_out_of_scope');
    // The Operations manager assigns anyone of his department.
    const added = await addTask(fx.t.khalid, scrap.id, {
      assigneeUserId: String(fx.u.fahad._id),
      taskType: 'متابعة الجمع',
      customersToContact: 3,
      visitAt: '2026-12-23T06:00:00.000Z',
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const tasks = added.body.source.extra.scrap.tasks;
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      assigneeUserId: String(fx.u.fahad._id),
      taskType: 'متابعة الجمع',
      customersToContact: 3,
      taskStatus: 'not_done',
      transferStatus: 'not_transferred',
    });
    expect(tasks[0].taskNumber).toMatch(/^TSK-/);
    expect(tasks[0]).not.toHaveProperty('agreedPriceHalalas');
    // Operations' log keeps a line for it (append-only).
    const jobDoc = await OpsJob.findOne({ sourceType: 'sales_request', sourceId: scrap.id }).lean();
    expect(await OpsJobEvent.countDocuments({ jobId: jobDoc!._id, type: 'scrap_task' })).toBe(1);
    // The same task on the Sales page.
    const sales = await api(fx.t.sami).get(`/sales/requests/${scrap.id}`);
    expect(sales.body.scrapTasks).toHaveLength(1);
    expect(sales.body.scrapTasks[0].taskType).toBe('متابعة الجمع');

    // «موظف التشغيل» who is neither the assignee nor a manager cannot mark it (Sales' check).
    expect((await markTask(fx.t.turki, scrap.id, tasks[0]._id, { taskStatus: 'done' })).status).toBe(403);
    // The transfer state is not Operations' to set on this route.
    expect(
      (await markTask(fx.t.khalid, scrap.id, tasks[0]._id, { transferStatus: 'transferred' })).status,
    ).toBe(400);
    expect((await markTask(fx.t.khalid, scrap.id, tasks[0]._id, {})).status).toBe(400);
    // The manager marks it: «تمت» on both pages.
    const marked = await markTask(fx.t.khalid, scrap.id, tasks[0]._id, { taskStatus: 'done' });
    expect(marked.status, JSON.stringify(marked.body)).toBe(200);
    expect(marked.body.source.extra.scrap.tasks[0].taskStatus).toBe('done');
    expect((await api(fx.t.sami).get(`/sales/requests/${scrap.id}`)).body.scrapTasks[0].taskStatus).toBe(
      'done',
    );
    expect(await OpsJobEvent.countDocuments({ jobId: jobDoc!._id, type: 'scrap_task_done' })).toBe(1);
  });

  it('a request that is not scrap has no follow-up tasks here', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await api(fx.t.khalid).get('/ops/requests');
    expect((await job(fx.t.khalid, rental.id)).body.can.tasks).toBe(false);
    const r = await addTask(fx.t.khalid, rental.id, {
      assigneeUserId: String(fx.u.fahad._id),
      taskType: 'x',
    });
    expect(r.status).toBe(400);
    // A source with no tasks at all answers 404.
    expect(
      (
        await api(fx.t.khalid).post(`/ops/requests/cs_transfer/${rental.id}/tasks`, {
          assigneeUserId: String(fx.u.fahad._id),
          taskType: 'x',
        })
      ).status,
    ).toBe(404);
  });
});

describe('OR9 — where the money stands, on the list and on the request page', () => {
  it('a scrap request at Finance is still in Operations’ list, with its state and no amount', async () => {
    const fx = await opsSetup();
    const scrap = await scrapAtOps(fx);
    await api(fx.t.khalid).get('/ops/requests');
    // Collected with its weight, then sent by Sales to Finance for approval (a purchase).
    await SalesRequest.updateOne(
      { _id: scrap.id },
      {
        $set: {
          state: 'at_finance',
          holder: 'finance',
          'scrap.direction': 'buy',
          'scrap.actualWeightKg': 1200,
        },
      },
    );

    const list = await api(fx.t.khalid).get('/ops/requests?service=scrap&limit=100');
    expect(list.status).toBe(200);
    const row = list.body.items.find((j: { sourceId: string }) => j.sourceId === scrap.id);
    expect(row).toMatchObject({ state: 'at_finance' });
    expect(row.stateAr).toBeTruthy();

    const d = await job(fx.t.khalid, scrap.id);
    expect(d.status).toBe(200);
    expect(d.body.source.extra.scrap.money).toMatchObject({ direction: 'buy', stage: 'finance' });
    expect(d.body.source.extra.scrap.money.stateAr).toBeTruthy();
    expect(d.body.source.extra.scrap.actualWeightKg).toBe(1200);
    // No amount in the money state (golden rule 5; DECISIONS §30 Q8).
    expect(Object.keys(d.body.source.extra.scrap.money).sort()).toEqual([
      'direction',
      'directionAr',
      'stage',
      'stateAr',
    ]);
  });
});
