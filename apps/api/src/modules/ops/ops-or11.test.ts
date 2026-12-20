import { describe, expect, it } from 'vitest';
import { PriceEntry, PriceItem } from '../sales/pricing.model';
import { opsApi as api, opsSetup, salesCustomer } from '../../test/opsFixtures';
import { upload } from '../../test/financeFixtures';
import { rebuildJobs } from './jobs.service';

/**
 * OR11 — «بيع مواد» in Operations [OPS §2.1, §2.2, §7; DECISIONS §44 Q40 (a), Q41 (a)]: the sale in the intake by its
 * type, one responsible employee set by the manager whose «مهامي» lists it while it is open, and the load, the weight
 * that left and the delivery note on the request page — never the price.
 */
const at = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

describe('OR11 — the material sale on Operations’ side', () => {
  it('the manager sets the responsible employee; the open sale is in his «مهامي»; the stage shows the load, the weight out and the delivery note', async () => {
    const fx = await opsSetup();
    const item = await PriceItem.create({
      kind: 'material',
      nameAr: 'كرتون',
      normalizedName: 'كرتون',
      unit: 'ton',
      active: true,
    });
    await PriceEntry.create({
      itemId: item._id,
      priceHalalas: 50_000,
      validFrom: new Date(Date.now() - 86_400_000),
    });
    const customerId = await salesCustomer(fx);
    const r = await api(fx.t.sami).post('/sales/requests', {
      type: 'materialSale',
      customerId,
      details: { priceItemId: String(item._id), region: 'الدمام', visitCount: 1, materialCodes: ['paper'] },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(
      (
        await api(fx.t.sami).post(`/sales/requests/${r.body._id}/transition`, {
          transition: 'agree_price',
          payload: {},
        })
      ).status,
    ).toBe(200);
    await rebuildJobs();
    const path = `/ops/requests/sales_request/${r.body._id}`;

    // The manager sets the responsible employee; the employee finds the sale in «مهامي».
    const assigned = await api(fx.t.khalid)
      .patch(path)
      .send({ assigneeUserId: String(fx.u.fahad._id) });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    const mine = await api(fx.t.fahad).get('/tasks/related');
    expect(mine.status).toBe(200);
    expect(mine.body.items).toContainEqual(
      expect.objectContaining({
        source: 'ops_job',
        number: r.body.number,
        kindAr: 'بيع مواد — تحميل',
        link: path,
      }),
    );
    expect(
      (await api(fx.t.yousef).get('/tasks/related')).body.items.map((i: { number: string }) => i.number),
    ).not.toContain(r.body.number);

    // The load, then the weight that left with its delivery note — on the stage, without the price.
    const act = (action: string, values: Record<string, unknown>) =>
      api(fx.t.turki).post(`${path}/actions`, { action, values });
    const loadAt = at(30);
    expect((await act('schedule_pickup', { scheduledVisitAt: loadAt })).status).toBe(200);
    const note = await upload(fx.t.turki, 'delivery.pdf');
    expect(
      (await act('record_collection', { actualWeightKg: 1800, deliveryReportAttachmentIds: [note] })).status,
    ).toBe(200);
    const job = await api(fx.t.khalid).get(path);
    expect(job.body.source.extra.materialSale).toEqual({
      materialAr: 'كرتون',
      loadAt,
      weightOutKg: 1800,
      deliveryReportAttachmentIds: [note],
    });
    expect(JSON.stringify(job.body.source.extra.materialSale)).not.toContain('50000');
    // Done at Operations: it leaves the employee's «مهامي».
    expect(
      (await api(fx.t.fahad).get('/tasks/related')).body.items.map((i: { number: string }) => i.number),
    ).not.toContain(r.body.number);
  });
});
