import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { SETTING_DEFINITIONS } from '@eayni/shared';
import { prcApi as api, prcSetup, requestBody } from '../../test/prcFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { SalesRequest } from '../sales/requests.model';

/**
 * R7 — «طلب تعاون مع موردين» [SAL §5; PRC §2; DECISIONS §42 Q22 (a), Q23, Q24 (a), Q44 (a)]: a setting names the
 * request types each department may ask for — Sales «خدمات» only («مؤقت حتى اعتماد المالك»), every other department all
 * of them — and a Sales request names the Sales service it serves, with the Sales request it serves if there is one. The
 * number and the route through Procurement and Finance are unchanged. Names and numbers are invented.
 */
const SALES_SUPPLIER = {
  typeCode: 'services',
  items: [{ description: 'مورد نقل حاويات لعميل تجريبي', quantity: 1, unit: 'خدمة' }],
};

describe('R7 — Sales asks Procurement only to bring in a supplier for a service it sells', () => {
  it('the setting: Sales «خدمات» only, provisional; a department not listed asks for every type', () => {
    expect(SETTING_DEFINITIONS['procurement.departmentRequestTypes']).toMatchObject({
      default: { sales: ['services'] },
      provisional: true,
    });
  });

  it('the Sales manager: only «خدمات», «الخدمة البيعية» required to send, the Sales request linked by its number; Procurement reads both', async () => {
    const fx = await prcSetup();
    const meta = (await api(fx.t.sultan).get('/procurement/meta')).body;
    expect(meta.departments).toEqual([
      expect.objectContaining({
        _id: String(fx.dept.sales._id),
        typeCodes: ['services'],
        salesService: true,
      }),
    ]);
    expect(meta.salesServices.map((s: { code: string }) => s.code)).toEqual([
      'containerSale',
      'sortingContract',
      'cleaningContract',
      'destruction',
      'containerRental',
      'scrap',
      'assetReturn',
    ]);

    // A type the rule does not allow is refused, on a draft and on an edit.
    const wrong = await api(fx.t.sultan).post('/procurement/requests', requestBody());
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.details).toEqual([expect.objectContaining({ path: 'typeCode' })]);
    const draft = await api(fx.t.sultan).post('/procurement/requests', requestBody(SALES_SUPPLIER));
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    expect(
      (await api(fx.t.sultan).patch(`/procurement/requests/${draft.body._id}`, { typeCode: 'tools' })).status,
    ).toBe(400);
    // «إرسال» needs «الخدمة البيعية».
    expect(draft.body.missing).toEqual([{ path: 'salesServiceType', message: 'اختر الخدمة البيعية' }]);
    const early = await api(fx.t.sultan).post(`/procurement/requests/${draft.body._id}/actions`, {
      action: 'send',
    });
    expect(early.status).toBe(400);
    expect(early.body.error.message).toBe('اختر الخدمة البيعية');

    // The Sales request it serves, by its number; an unknown number is refused.
    const sr = await SalesRequest.create({
      number: 'CSR-2026-97001',
      type: 'containerSale',
      workflowType: 'containerSale',
      customerId: new Types.ObjectId(),
      title: 'بيع حاويات تجريبي',
      ownerUserId: fx.u.reem._id,
      departmentId: fx.dept.sales._id,
      state: 'new',
      stateEnteredAt: new Date(),
    });
    expect(
      (
        await api(fx.t.sultan).patch(`/procurement/requests/${draft.body._id}`, {
          salesServiceType: 'containerSale',
          salesRequestNumber: 'CSR-2026-99999',
        })
      ).status,
    ).toBe(400);
    const done = await api(fx.t.sultan).patch(`/procurement/requests/${draft.body._id}`, {
      salesServiceType: 'containerSale',
      salesRequestNumber: 'csr-2026-97001',
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({
      salesServiceType: 'containerSale',
      salesServiceAr: 'بيع الحاويات',
      salesRequest: { id: String(sr._id), label: 'CSR-2026-97001 — بيع حاويات تجريبي' },
      missing: [],
    });
    const sent = await api(fx.t.sultan).post(`/procurement/requests/${draft.body._id}/actions`, {
      action: 'send',
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.number).toBe(draft.body.number);

    // Procurement sees the same number with the service beside its type, and both facts on the file.
    const inbox = await api(fx.t.nasser).get('/procurement/inbox');
    expect(inbox.body.items.find((i: { number: string }) => i.number === draft.body.number)).toMatchObject({
      typeAr: 'خدمات — بيع الحاويات',
    });
    const file = JSON.stringify(
      (await api(fx.t.nasser).get(`/procurement/inbox/prc_request/${draft.body._id}`)).body,
    );
    for (const text of ['الخدمة البيعية', 'بيع الحاويات', 'طلب المبيعات المرتبط', 'CSR-2026-97001'])
      expect(file).toContain(text);
  });

  it('every other department as today: all six types, no Sales service; a rep raises nothing; with Sales off the setting, Sales as before', async () => {
    const fx = await prcSetup();
    const meta = (await api(fx.t.khalid).get('/procurement/meta')).body;
    expect(meta.departments).toEqual([
      expect.objectContaining({ _id: String(fx.dept.ops._id), typeCodes: null, salesService: false }),
    ]);
    expect((await api(fx.t.khalid).post('/procurement/requests', requestBody())).status).toBe(201);
    expect(
      (
        await api(fx.t.khalid).post(
          '/procurement/requests',
          requestBody({ salesServiceType: 'containerSale' }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await api(fx.t.khalid).post(
          '/procurement/requests',
          requestBody({ salesRequestNumber: 'CSR-2026-97001' }),
        )
      ).status,
    ).toBe(400);
    // reem is neither the manager nor a delegate: no door at all (PRC §2; DECISIONS §31 Q2).
    expect((await api(fx.t.reem).post('/procurement/requests', requestBody(SALES_SUPPLIER))).status).toBe(
      403,
    );

    await setSetting('procurement.departmentRequestTypes', {}, SYSTEM_ACTOR);
    expect((await api(fx.t.sultan).get('/procurement/meta')).body.departments).toEqual([
      expect.objectContaining({ typeCodes: null, salesService: false }),
    ]);
    const plain = await api(fx.t.sultan).post('/procurement/requests', requestBody());
    expect(plain.status, JSON.stringify(plain.body)).toBe(201);
    expect(plain.body.missing).toEqual([]);
  });
});
