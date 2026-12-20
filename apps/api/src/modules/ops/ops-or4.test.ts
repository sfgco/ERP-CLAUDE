import { describe, expect, it } from 'vitest';
import { SalesContract } from '../sales/contracts.model';
import { SalesRequest } from '../sales/requests.model';
import { opsApi as api, opsSetup, rentalAtOps, salesCustomer, type OpsFx } from '../../test/opsFixtures';
import { rebuildJobs } from './jobs.service';

/**
 * OR4 — «بيانات المبيعات» on Operations' request page [OPS §2.1; SAL §5, §7.4; DECISIONS §44 Q12–Q15, O1, O2]: what
 * Sales recorded, read through its port in one block — the visits asked with what is scheduled and done (a delivery is
 * not counted), the contract (its type with its duration and dates, the service, one-off or periodic) and the named
 * materials. Operations never types them.
 */
const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

/** A Sales request of any type, placed at «جديد» in Operations (each type's own route to Operations is Sales' test). */
async function atOps(fx: OpsFx, type: string, details: Record<string, unknown>) {
  const customerId = await salesCustomer(fx);
  const r = await api(fx.t.sami).post('/sales/requests', { type, customerId, details });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  await SalesRequest.updateOne(
    { _id: r.body._id },
    {
      $set: { state: 'ops_new', holder: 'ops', stateEnteredAt: new Date() },
      $addToSet: { holdersInvolved: 'ops' },
    },
  );
  await rebuildJobs();
  return { id: r.body._id as string, customerId };
}
const job = (fx: OpsFx, id: string) => api(fx.t.turki).get(`/ops/requests/sales_request/${id}`);

describe('OR4 — «بيانات المبيعات» in Operations [OPS §2.1; SAL §5; DECISIONS §44 Q12–Q14]', () => {
  it('a cleaning contract shows its count, its contract and service, its waste type and its materials — in one block', async () => {
    const fx = await opsSetup();
    const r = await atOps(fx, 'cleaningContract', {
      mode: 'direct_collection',
      serviceType: 'نظافة مبانٍ',
      wasteType: 'نفايات مكتبية',
      visitCount: 3,
      contractDurationMonths: 6,
      contractStart: '2027-01-01T00:00:00.000Z',
      contractEnd: '2027-06-30T00:00:00.000Z',
      materialCodes: ['paper'],
    });
    const j = await job(fx, r.id);
    expect(j.status, JSON.stringify(j.body)).toBe(200);
    expect(j.body.source.extra.salesFacts).toEqual({
      visitCount: 3,
      contract: {
        typeAr: null,
        durationMonths: 6,
        start: '2027-01-01T00:00:00.000Z',
        end: '2027-06-30T00:00:00.000Z',
        number: null,
        items: [],
      },
      serviceAr: expect.stringMatching(/^عقد النظافة.* — نظافة مبانٍ — جمع مباشر$/),
      periodic: false,
      materials: ['ورق'],
    });
    expect(j.body.visitPlan).toEqual({ count: 3, scheduled: 0, done: 0 });
    const labels = (j.body.source.facts as { labelAr: string; value: string }[]).map((f) => f.labelAr);
    expect(j.body.source.facts).toContainEqual({ labelAr: 'نوع النفايات', value: 'نفايات مكتبية' });
    // The two facts moved to the block are not repeated in the flat list.
    expect(labels).not.toContain('عدد الزيارات');
    expect(labels).not.toContain('المواد');
  });

  it('a sorting contract shows its type and duration; under a periodic contract it reads «دوري», the contract’s dates and items without a price', async () => {
    const fx = await opsSetup();
    const r = await atOps(fx, 'sortingContract', {
      contractType: 'فرز شهري',
      contractDurationMonths: 12,
      materialTypes: ['كرتون', 'بلاستيك'],
      visitCount: 2,
    });
    // A request recorded before R4 keeps its free-text materials; they are shown once, in the block.
    await SalesRequest.updateOne({ _id: r.id }, { $unset: { 'details.materialCodes': 1 } });
    const f = (await job(fx, r.id)).body.source.extra.salesFacts;
    expect(f).toMatchObject({
      periodic: false,
      materials: ['كرتون', 'بلاستيك'],
      contract: { typeAr: 'فرز شهري', durationMonths: 12, number: null },
    });
    const labels = ((await job(fx, r.id)).body.source.facts as { labelAr: string }[]).map((x) => x.labelAr);
    expect(labels).not.toContain('أنواع المواد');

    await SalesContract.create({
      number: 'CON-2027-00001',
      customerId: r.customerId,
      contractType: 'عقد فرز دوري',
      requestId: r.id,
      ownerUserId: fx.u.sami._id,
      departmentId: fx.dept.sales._id,
      startDate: new Date('2027-01-01T00:00:00.000Z'),
      endDate: new Date('2027-12-31T00:00:00.000Z'),
      durationMonths: 12,
      items: [{ descriptionAr: 'فرز كرتون', quantity: 4, unit: 'visit', agreedPriceHalalas: 150000 }],
      state: 'active',
    });
    const j = await job(fx, r.id);
    expect(j.body.source.extra.salesFacts).toMatchObject({
      periodic: true,
      contract: {
        typeAr: 'عقد فرز دوري',
        durationMonths: 12,
        start: '2027-01-01T00:00:00.000Z',
        end: '2027-12-31T00:00:00.000Z',
        number: 'CON-2027-00001',
        items: [{ descriptionAr: 'فرز كرتون', quantity: 4, unitAr: expect.any(String) }],
      },
    });
    // Operations never sees a price.
    expect(JSON.stringify(j.body.source.extra.salesFacts)).not.toContain('150000');
  });

  it('a delivery is not a counted visit: «جُدول n من N» leaves it out, and the count never refuses one', async () => {
    const fx = await opsSetup();
    const r = await atOps(fx, 'containerSale', {
      count: 4,
      containerType: 'حاوية 1100 لتر',
      region: 'الرياض',
      visitCount: 1,
      materialCodes: ['none'],
      requestedDeliveryDate: at(240),
    });
    await api(fx.t.turki).post(`/ops/requests/sales_request/${r.id}/contacted`, { outcome: 'تم التنسيق' });
    const visit = (type: string, h: number) =>
      api(fx.t.turki).post(`/ops/requests/sales_request/${r.id}/visits`, {
        type,
        scheduledStart: at(h),
        assigneeUserIds: [String(fx.u.fahad._id)],
      });
    expect((await visit('deliver', 30)).status).toBe(201);
    expect((await job(fx, r.id)).body.visitPlan).toEqual({ count: 1, scheduled: 0, done: 0 });
    expect((await visit('collect', 54)).status).toBe(201);
    expect((await visit('collect', 78)).status).toBe(409);
    expect((await visit('deliver', 102)).status).toBe(201);
    expect((await job(fx, r.id)).body.visitPlan).toEqual({ count: 1, scheduled: 1, done: 0 });
    // Sales reads the same figure on its request.
    expect((await api(fx.t.sami).get(`/sales/requests/${r.id}`)).body.opsVisitPlan).toEqual({
      count: 1,
      scheduled: 1,
      done: 0,
    });
  });

  it('Operations cannot change what Sales recorded; Sales’ change shows at once; a request with no count shows «—» and still schedules', async () => {
    const fx = await opsSetup();
    const r = await atOps(fx, 'cleaningContract', {
      mode: 'provide_container',
      visitCount: 2,
      materialCodes: ['none'],
    });
    expect(
      (await api(fx.t.turki).patch(`/ops/requests/sales_request/${r.id}`).send({ visitCount: 5 })).status,
    ).toBe(400);
    expect(
      (
        await api(fx.t.turki)
          .patch(`/ops/requests/sales_request/${r.id}`)
          .send({ materialCodes: ['paper'] })
      ).status,
    ).toBe(400);
    await SalesRequest.updateOne({ _id: r.id }, { $set: { 'details.visitCount': 4 } });
    const j = await job(fx, r.id);
    expect(j.body.source.extra.salesFacts).toMatchObject({
      visitCount: 4,
      materials: ['لا يوجد'],
      periodic: false,
      contract: { typeAr: null, durationMonths: null, start: null, end: null },
    });
    expect(j.body.visitPlan).toMatchObject({ count: 4 });

    const rental = await rentalAtOps(fx, r.customerId);
    await SalesRequest.updateOne(
      { _id: rental.id },
      { $unset: { 'details.visitCount': 1, 'details.materialCodes': 1 } },
    );
    await rebuildJobs();
    const old = await job(fx, rental.id);
    expect(old.body.source.extra.salesFacts).toMatchObject({
      visitCount: null,
      materials: [],
      serviceAr: expect.stringContaining('تأجير'),
    });
    expect(old.body.visitPlan).toBeNull();
    const v = await api(fx.t.turki).post(`/ops/requests/sales_request/${rental.id}/visits`, {
      type: 'collect',
      scheduledStart: at(30),
      assigneeUserIds: [String(fx.u.fahad._id)],
    });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
  });
});
