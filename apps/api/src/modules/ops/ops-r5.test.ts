import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { SalesRequest } from '../sales/requests.model';
import { opsApi as api, opsSetup, rentalAtOps, salesCustomer, type OpsFx } from '../../test/opsFixtures';
import { rebuildJobs } from './jobs.service';

/**
 * R5 — the container sale, Operations' side [SAL §5.1; OPS §2.4; DECISIONS §42 Q29–Q31]: «تم التواصل مع العميل»
 * recorded before the first visit date, visits kept within «عدد الزيارات», and «جُدول 1 من 4» on both sides.
 */
const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

/** A container sale with two visits asked, placed at «جديد» in Operations (the receipt's automatic hand-over is R4's test). */
async function containerSaleAtOps(fx: OpsFx) {
  const customerId = await salesCustomer(fx);
  const r = await api(fx.t.sami).post('/sales/requests', {
    type: 'containerSale',
    customerId,
    details: {
      count: 10,
      containerType: 'حاوية 1100 لتر',
      region: 'الرياض',
      visitCount: 2,
      materialCodes: ['none'],
      requestedDeliveryDate: at(24 * 10),
    },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  await SalesRequest.updateOne(
    { _id: r.body._id },
    {
      $set: { state: 'ops_new', holder: 'ops', stateEnteredAt: new Date() },
      $addToSet: { holdersInvolved: 'ops' },
    },
  );
  await rebuildJobs();
  return { id: r.body._id as string, number: r.body.number as string };
}

describe('R5 — the container sale on Operations’ side [SAL §5.1; OPS §2.4; DECISIONS §42 Q29–Q31]', () => {
  it('no first date before «تم التواصل مع العميل»; the step is the desk’s, with its outcome, logged and audited', async () => {
    const fx = await opsSetup();
    const sale = await containerSaleAtOps(fx);
    const job = await api(fx.t.turki).get(`/ops/requests/sales_request/${sale.id}`);
    expect(job.status, JSON.stringify(job.body)).toBe(200);
    expect(job.body).toMatchObject({
      contactFirst: true,
      customerContacted: null,
      visitPlan: { count: 2, scheduled: 0, done: 0 },
    });

    const visit = { type: 'deliver', scheduledStart: at(30), assigneeUserIds: [String(fx.u.fahad._id)] };
    expect((await api(fx.t.turki).post(`/ops/requests/sales_request/${sale.id}/visits`, visit)).status).toBe(
      409,
    );
    // Field staff and other departments may not record it; an outcome is required.
    expect(
      (await api(fx.t.fahad).post(`/ops/requests/sales_request/${sale.id}/contacted`, { outcome: 'تم' }))
        .status,
    ).toBe(403);
    expect(
      (await api(fx.t.sami).post(`/ops/requests/sales_request/${sale.id}/contacted`, { outcome: 'تم' }))
        .status,
    ).toBe(403);
    expect(
      (await api(fx.t.turki).post(`/ops/requests/sales_request/${sale.id}/contacted`, { outcome: '' }))
        .status,
    ).toBe(400);

    const done = await api(fx.t.turki).post(`/ops/requests/sales_request/${sale.id}/contacted`, {
      outcome: 'اتفقنا على التسليم صباحاً',
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.customerContacted).toMatchObject({
      byName: fx.u.turki.displayNameAr,
      outcome: 'اتفقنا على التسليم صباحاً',
    });
    expect(done.body.events.map((e: { type: string }) => e.type)).toContain('customer_contacted');
    expect(await AuditLog.exists({ resource: 'ops.jobs', action: 'create' })).toBeTruthy();

    const v = await api(fx.t.turki).post(`/ops/requests/sales_request/${sale.id}/visits`, visit);
    expect(v.status, JSON.stringify(v.body)).toBe(201);
  });

  it('visits stay within the count Sales set; a cancelled one frees its place; both sides read «جُدول n من 2»', async () => {
    const fx = await opsSetup();
    const sale = await containerSaleAtOps(fx);
    await api(fx.t.turki).post(`/ops/requests/sales_request/${sale.id}/contacted`, { outcome: 'تم التنسيق' });
    const mk = (h: number) =>
      api(fx.t.turki).post(`/ops/requests/sales_request/${sale.id}/visits`, {
        // A collection: a delivery is not a counted visit (OR4, DECISIONS §44 Q12).
        type: 'collect',
        scheduledStart: at(h),
        assigneeUserIds: [String(fx.u.fahad._id)],
      });
    const first = await mk(30);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect((await mk(54)).status).toBe(201);
    expect((await mk(78)).status).toBe(409);
    expect((await api(fx.t.turki).get(`/ops/requests/sales_request/${sale.id}`)).body.visitPlan).toEqual({
      count: 2,
      scheduled: 2,
      done: 0,
    });
    // Sales reads the same figure on its request.
    expect((await api(fx.t.sami).get(`/sales/requests/${sale.id}`)).body.opsVisitPlan).toEqual({
      count: 2,
      scheduled: 2,
      done: 0,
    });
    // A cancelled visit no longer counts.
    const cancel = await api(fx.t.turki).post(`/ops/visits/${first.body._id}/actions`, {
      action: 'cancel',
      reason: 'طلب العميل',
    });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    expect((await mk(78)).status).toBe(201);
  });

  it('other requests keep today’s rule: no contact step, no count limit', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const job = await api(fx.t.turki).get(`/ops/requests/sales_request/${rental.id}`);
    expect(job.body).toMatchObject({ contactFirst: false, customerContacted: null });
    expect(
      (
        await api(fx.t.turki).post(`/ops/requests/sales_request/${rental.id}/visits`, {
          type: 'deliver',
          scheduledStart: at(30),
          assigneeUserIds: [String(fx.u.fahad._id)],
        })
      ).status,
    ).toBe(201);
    expect((await api(fx.t.sami).get(`/sales/requests/${rental.id}`)).body.opsVisitPlan).toBeNull();
  });
});
