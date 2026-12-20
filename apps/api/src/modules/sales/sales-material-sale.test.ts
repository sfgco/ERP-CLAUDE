import { describe, expect, it } from 'vitest';
import { PriceEntry, PriceItem } from './pricing.model';
import { SalesRequest } from './requests.model';
import { opsApi as api, opsSetup, salesCustomer, type OpsFx } from '../../test/opsFixtures';
import { upload } from '../../test/financeFixtures';
import { rebuildJobs } from '../ops/jobs.service';

/**
 * SAL-c — «بيع مواد» [DECISIONS §44 N9, Q39, Q40 (a), O6; SAL §5.6, §7.1; OPS §2.2; FIN §7]: a Sales request of its own
 * type, paper first, on the scrap sale's steps without the inspection at a customer's site — the price per ton read from
 * the price list hands it to Operations; the load is scheduled; the weight that leaves and the delivery note are
 * recorded; Finance invoices it from «جاهز للفوترة».
 */
const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

async function paper(price: number | null = 40_000) {
  const item = await PriceItem.create({
    kind: 'material',
    nameAr: 'ورق',
    normalizedName: 'ورق',
    category: 'ورق',
    unit: 'ton',
    active: true,
  });
  if (price !== null)
    await PriceEntry.create({
      itemId: item._id,
      priceHalalas: price,
      validFrom: new Date(Date.now() - 86_400_000),
    });
  return String(item._id);
}
/** One buyer per test: the customer file refuses a second customer with the same phone. */
const buyers = new WeakMap<OpsFx, string>();
async function sale(fx: OpsFx, priceItemId: string, extra: Record<string, unknown> = {}) {
  const customerId = buyers.get(fx) ?? (await salesCustomer(fx));
  buyers.set(fx, customerId);
  const r = await api(fx.t.sami).post('/sales/requests', {
    type: 'materialSale',
    customerId,
    details: {
      priceItemId,
      estimatedQuantityKg: 3000,
      region: 'الدمام',
      address: 'مستودع الجمعية',
      visitCount: 1,
      materialCodes: ['paper'],
      ...extra,
    },
  });
  return r;
}
const step = (
  fx: OpsFx,
  token: string,
  id: string,
  transition: string,
  payload: Record<string, unknown> = {},
  reason?: string,
) =>
  api(token).post(`/sales/requests/${id}/transition`, { transition, payload, ...(reason ? { reason } : {}) });

describe('SAL-c — «بيع مواد» [DECISIONS §44 Q40 (a); SAL §7.1]', () => {
  it('a material of the price list sold by the ton; its own number; the facts Operations needs before the price is agreed', async () => {
    const fx = await opsSetup();
    const itemId = await paper();
    const service = await PriceItem.create({
      kind: 'service',
      nameAr: 'زيارة',
      normalizedName: 'زيارة',
      unit: 'visit',
      active: true,
    });
    expect((await sale(fx, String(service._id))).status).toBe(400);
    expect(
      (
        await api(fx.t.sami).post('/sales/requests', {
          type: 'materialSale',
          customerId: await salesCustomer(fx, 'جهة أخرى', '0500000072'),
          details: {},
        })
      ).status,
    ).toBe(400);
    const r = await sale(fx, itemId, { visitCount: undefined, materialCodes: undefined });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.number).toMatch(/^MSL-\d{4}-\d{5}$/);
    expect(r.body).toMatchObject({ state: 'new', holder: 'sales' });
    // R4: no hand-over to Operations without «عدد الزيارات» and «المواد».
    expect((await step(fx, fx.t.sami, r.body._id, 'agree_price')).status).toBe(400);
  });

  it('the price per ton is the price list’s, never typed; agreeing it hands the request to Operations as new', async () => {
    const fx = await opsSetup();
    const none = await paper(null);
    const r0 = await sale(fx, none);
    expect((await step(fx, fx.t.sami, r0.body._id, 'agree_price')).status).toBe(409);

    const itemId = await paper(45_000);
    const r = await sale(fx, itemId);
    expect((await step(fx, fx.t.sami, r.body._id, 'agree_price', { agreedPriceHalalas: 1 })).status).toBe(
      400,
    );
    expect((await step(fx, fx.t.turki, r.body._id, 'agree_price')).status).toBe(403);
    const ok = await step(fx, fx.t.sami, r.body._id, 'agree_price');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const doc = await SalesRequest.findById(r.body._id).lean();
    expect(doc).toMatchObject({
      state: 'price_agreed',
      holder: 'ops',
      scrap: { direction: 'sell' },
      materialSale: { pricePerTonHalalas: 45_000, priceItemNameAr: 'ورق' },
    });
    await rebuildJobs();
    const intake = await api(fx.t.turki).get('/ops/requests?source=sales_request');
    expect(intake.status, JSON.stringify(intake.body)).toBe(200);
    expect(intake.body.items.find((j: { number: string }) => j.number === r.body.number)).toMatchObject({
      phase: 'new',
      serviceAr: 'بيع مواد',
    });
  });

  it('Operations schedules the load and records the weight that left with the delivery note; Finance finds it ready to invoice at weight × price', async () => {
    const fx = await opsSetup();
    const itemId = await paper(40_000);
    const r = await sale(fx, itemId);
    await step(fx, fx.t.sami, r.body._id, 'agree_price');
    await rebuildJobs();
    const job = await api(fx.t.turki).get(`/ops/requests/sales_request/${r.body._id}`);
    expect(job.status, JSON.stringify(job.body)).toBe(200);
    expect(job.body.actions.map((a: { code: string }) => a.code)).toEqual(
      expect.arrayContaining(['schedule_pickup', 'ops_cancel', 'ops_reject']),
    );
    expect(job.body.source.facts).toContainEqual({ labelAr: 'المادة المباعة', value: 'ورق' });
    // Operations never sees the price.
    expect(JSON.stringify(job.body)).not.toContain('40000');

    const act = (action: string, values: Record<string, unknown> = {}) =>
      api(fx.t.turki).post(`/ops/requests/sales_request/${r.body._id}/actions`, { action, values });
    const scheduled = await act('schedule_pickup', { scheduledVisitAt: at(30) });
    expect(scheduled.status, JSON.stringify(scheduled.body)).toBe(200);
    // Sales does not record Operations' weight.
    expect(
      (await step(fx, fx.t.sami, r.body._id, 'record_collection', { actualWeightKg: 2500 })).status,
    ).toBe(403);
    expect((await act('record_collection', { actualWeightKg: 2500 })).status).toBe(400);
    const note = await upload(fx.t.turki, 'delivery.pdf');
    const done = await act('record_collection', {
      actualWeightKg: 2500,
      deliveryReportAttachmentIds: [note],
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const doc = await SalesRequest.findById(r.body._id).lean();
    expect(doc).toMatchObject({
      state: 'collected',
      holder: 'sales',
      scrap: { actualWeightKg: 2500, agreedPriceHalalas: 100_000 },
    });
    expect(doc!.operations?.deliveryReportAttachmentIds?.map(String)).toEqual([note]);

    const ready = await api(fx.t.shahad).get('/finance/invoices/ready?kind=scrap');
    expect(ready.status, JSON.stringify(ready.body)).toBe(200);
    expect(ready.body.items).toEqual([
      expect.objectContaining({
        kind: 'scrap',
        kindAr: 'بيع مواد',
        number: r.body.number,
        amountHalalas: 100_000,
      }),
    ]);
    const draft = await api(fx.t.shahad).post('/finance/invoices/drafts', {
      source: 'scrap',
      salesRequestId: r.body._id,
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    expect(draft.body).toMatchObject({
      serviceType: 'materialSale',
      lines: [{ descriptionAr: 'بيع مواد — ورق', unit: 'ton', quantity: 2.5, unitPriceHalalas: 40_000 }],
    });
  });
});
