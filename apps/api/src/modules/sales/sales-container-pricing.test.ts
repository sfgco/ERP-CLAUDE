import { beforeEach, describe, expect, it } from 'vitest';
import { day, prcApi, prcSetup, upload, type PrcFx } from '../../test/prcFixtures';
import { SalesOrder } from './quotes.model';

/**
 * Slice 2 of «قائمة أسعار الحاويات والتوصيل» [DECISIONS §51; SAL §5.1, §7.3]: a container sale is quoted from
 * Procurement's list, at the lowest price or above, never under it. Every name and price here is invented.
 */
type Api = ReturnType<typeof prcApi>;
let fx: PrcFx;
let reem: Api;
let nasser: Api;
let customerId: string;
let requestId: string;
let box: string;
let route: string;
let crane: string;

const DETAILS = {
  count: 3,
  containerType: 'حاوية تجريبية',
  visitCount: 1,
  materialCodes: ['none'],
  requestedDeliveryDate: '2026-12-30T09:00:00+03:00',
};
async function item(body: object): Promise<string> {
  const res = await nasser.post('/procurement/prices/items', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body._id;
}
async function price(id: string, priceHalalas: number) {
  const res = await nasser.post(`/procurement/prices/items/${id}/prices`, { priceHalalas });
  expect([200, 201], JSON.stringify(res.body)).toContain(res.status);
}
async function request(type = 'containerSale', details: object = DETAILS): Promise<string> {
  const res = await reem.post('/sales/requests', { type, customerId, details });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body._id;
}
const quote = (lines: object[], extra: object = { requestId }) =>
  reem.post('/sales/quotes', { customerId, lines, ...extra });
async function quoted(lines: object[]) {
  const res = await quote(lines);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}
const step = (id: string, path: string, body: object = {}) => reem.post(`/sales/quotes/${id}/${path}`, body);
const send = (id: string) => step(id, 'send', { to: ['buyer@customer.example'] });

beforeEach(async () => {
  fx = await prcSetup();
  reem = prcApi(fx.t.reem);
  nasser = prcApi(fx.t.nasser);
  const customer = await reem.post('/crm/customers', {
    nameAr: 'شركة تجريبية للحاويات',
    source: 'field_visits',
    phone: '0500000091',
    crNumber: '2050000091',
  });
  expect(customer.status, JSON.stringify(customer.body)).toBe(201);
  customerId = customer.body._id;
  requestId = await request();
  // 1,000.00 + 35% = 1,350.00 before VAT; the two services are before VAT as they are.
  box = await item({
    kind: 'container',
    placement: 'outdoor',
    productCode: 'T-100',
    nameAr: 'حاوية تجريبية',
    availabilityNote: 'ملاحظة داخلية',
    priceHalalas: 1_000_00,
  });
  route = await item({
    kind: 'delivery',
    vehicleType: 'سيارة تجريبية صغيرة',
    fromPlace: 'الرياض',
    toPlace: 'القصيم',
    priceHalalas: 300_00,
  });
  crane = await item({ kind: 'crane', city: 'الرياض', priceHalalas: 120_00 });
});

describe('a container sale is quoted from Procurement’s list', () => {
  it('takes the lowest price by itself, the delivery by vehicle and route, the crane by city, and computes the VAT and the total', async () => {
    const q = await quoted([
      { prcItemId: box, quantity: 3 },
      { prcItemId: route, quantity: 1 },
      { prcItemId: crane, quantity: 2 },
    ]);
    expect(q.lines).toMatchObject([
      {
        prcItemId: box,
        itemNameAr: 'حاوية تجريبية',
        unit: 'piece',
        quantity: 3,
        listPriceHalalas: 1_350_00,
        netUnitPriceHalalas: 1_350_00,
        lineTotalHalalas: 4_050_00,
        vatHalalas: 607_50,
      },
      {
        prcItemId: route,
        itemNameAr: 'توصيل (سيارة تجريبية صغيرة) من الرياض إلى القصيم',
        unit: 'trip',
        netUnitPriceHalalas: 300_00,
        vatHalalas: 45_00,
      },
      {
        prcItemId: crane,
        itemNameAr: 'رافعة — الرياض',
        unit: 'trip',
        lineTotalHalalas: 240_00,
        vatHalalas: 36_00,
      },
    ]);
    expect(q).toMatchObject({
      subtotalHalalas: 4_590_00,
      vatTotalHalalas: 688_50,
      totalHalalas: 5_278_50,
      maxDiscountBp: 0,
    });
    // The cost is nowhere on the quote, for its owner or for the manager.
    for (const who of [reem, prcApi(fx.t.sultan)]) {
      const text = JSON.stringify((await who.get(`/sales/quotes/${q._id}`)).body);
      for (const secret of ['costHalalas', 'markup', '100000']) expect(text, secret).not.toContain(secret);
    }
  });

  it('the representative raises a price; one halala under the lowest is refused on every way in, with the lowest price said', async () => {
    const raised = await quoted([{ prcItemId: box, quantity: 2, unitPriceHalalas: 1_400_00 }]);
    expect(raised.lines[0]).toMatchObject({
      listPriceHalalas: 1_350_00,
      netUnitPriceHalalas: 1_400_00,
      discountHalalas: 0,
    });
    expect(raised.subtotalHalalas).toBe(2_800_00);
    expect((await quote([{ prcItemId: box, quantity: 1, unitPriceHalalas: 1_350_00 }])).status).toBe(201);
    const low = [{ prcItemId: box, quantity: 1, unitPriceHalalas: 1_349_99 }];
    for (const [way, res] of [
      ['create', await quote(low)],
      ['preview', await reem.post('/sales/quotes/preview', { lines: low, requestId })],
      ['edit', await reem.patch(`/sales/quotes/${raised._id}`, { lines: low })],
    ] as const) {
      expect(res.status, way).toBe(400);
      expect(res.body.error.message, way).toContain('1,350.00');
      expect(res.body.error.details[0].path, way).toBe('lines.0.unitPriceHalalas');
    }
    // The same rule for a delivery and a crane; the Sales manager and an approved discount change nothing.
    for (const [id, under] of [
      [route, 299_99],
      [crane, 119_99],
    ] as const)
      expect((await quote([{ prcItemId: id, quantity: 1, unitPriceHalalas: under }])).status).toBe(400);
    const manager = prcApi(fx.t.sultan);
    expect((await manager.post('/sales/quotes', { customerId, requestId, lines: low })).status).toBe(400);
    expect((await quote([{ prcItemId: box, quantity: 1, discountPercentBp: 100 }])).status).toBe(400);
    expect((await quote([{ prcItemId: box, quantity: 1, discountHalalas: 1 }])).status).toBe(400);
  });

  it('an item without a price, a stopped one and an unknown one are not sold; a line names one item', async () => {
    const waiting = await item({ kind: 'container', placement: 'indoor', nameAr: 'سلة بلا سعر' });
    const noPrice = await quote([{ prcItemId: waiting, quantity: 1 }]);
    expect(noPrice.status).toBe(400);
    expect(noPrice.body.error.message).toContain('بلا سعر');
    // A typed price does not sell it either.
    expect((await quote([{ prcItemId: waiting, quantity: 1, unitPriceHalalas: 9_000_00 }])).status).toBe(400);
    await nasser.post(`/procurement/prices/items/${crane}/status`, { active: false });
    const stopped = await quote([{ prcItemId: crane, quantity: 1 }]);
    expect(stopped.status).toBe(400);
    expect(stopped.body.error.message).toContain('موقوف');
    expect((await quote([{ prcItemId: customerId, quantity: 1 }])).status).toBe(400);
    expect((await quote([{ quantity: 1 }])).status).toBe(400);
    expect((await quote([{ prcItemId: box, itemId: route, quantity: 1 }])).status).toBe(400);
  });

  it('the list serves the container sale only, and its containers come from no other list', async () => {
    const manager = prcApi(fx.t.sultan);
    const own = async (nameAr: string, unit: string) =>
      (await manager.post('/sales/pricelist/items', { kind: 'service', nameAr, unit, priceHalalas: 500_00 }))
        .body._id as string;
    const [piece, visit] = [await own('حاوية من قائمة المبيعات', 'piece'), await own('زيارة', 'visit')];
    const line = [{ prcItemId: box, quantity: 1 }];
    for (const res of [
      await quote(line, {}),
      await quote(line, { requestId: await request('assetReturn', { cooperationStatus: 'new' }) }),
      await reem.post(`/sales/customers/${customerId}/direct-sale`, { lines: line }),
    ]) {
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(res.body.error.message).toContain('طلب بيع الحاويات');
    }
    const bypass = await quote([{ itemId: piece, quantity: 1 }]);
    expect(bypass.status).toBe(400);
    expect(bypass.body.error.message).toContain('قائمة المشتريات');
    // Another service beside the container stays possible, at its own list's price: no price is typed on it.
    const mixed = await quoted([
      { prcItemId: box, quantity: 1 },
      { itemId: visit, quantity: 2 },
    ]);
    expect(mixed.subtotalHalalas).toBe(2_350_00);
    expect((await quote([{ itemId: visit, quantity: 1, unitPriceHalalas: 1 }])).status).toBe(400);
    // A quote is not moved onto a container sale with a line that does not belong there.
    const plain = await quote([{ itemId: piece, quantity: 1 }], {});
    expect(plain.status).toBe(201);
    expect((await reem.patch(`/sales/quotes/${plain.body._id}`, { requestId })).status).toBe(400);
    // «رحلة» is Procurement's unit: Sales' own list takes no delivery and no crane under it.
    const trip = { kind: 'service', nameAr: 'توصيل من قائمة المبيعات', unit: 'trip', priceHalalas: 1_00 };
    expect((await manager.post('/sales/pricelist/items', trip)).status).toBe(400);
  });

  it('a direct sale is not linked to a container sale, so it is no way around the lowest price', async () => {
    const manager = prcApi(fx.t.sultan);
    const visit = await manager.post('/sales/pricelist/items', {
      kind: 'service',
      nameAr: 'زيارة',
      unit: 'visit',
      priceHalalas: 500_00,
    });
    // The discount waits for an approval; refused, the direct sale is a draft its owner may edit.
    const sale = await reem.post(`/sales/customers/${customerId}/direct-sale`, {
      lines: [{ itemId: visit.body._id, quantity: 1, discountPercentBp: 100 }],
    });
    expect(sale.body.completed, JSON.stringify(sale.body)).toBe(false);
    const id = sale.body.quote._id as string;
    const refused = await prcApi(fx.t.ceo).post(`/sales/quotes/${id}/reject-approval`, { note: 'لا خصم' });
    expect(refused.body.state, JSON.stringify(refused.body)).toBe('draft');
    const linked = await reem.patch(`/sales/quotes/${id}`, {
      requestId,
      lines: [{ prcItemId: box, quantity: 1 }],
    });
    expect(linked.status).toBe(400);
    expect(linked.body.error.message).toContain('البيع المباشر لا يُربط بطلب');
    expect((await reem.patch(`/sales/quotes/${id}`, { notesForCustomer: 'ملاحظة' })).status).toBe(200);
  });
});

describe('the price in force is asked again before the quote leaves', () => {
  it('a draft older than a new price is refused at the submit, edited, then approved with no discount to approve', async () => {
    const q = await quoted([{ prcItemId: box, quantity: 1 }]);
    await price(box, 1_100_00);
    const late = await step(q._id, 'submit');
    expect(late.status).toBe(409);
    expect(late.body.error.message).toContain('1,485.00');
    const edited = await reem.patch(`/sales/quotes/${q._id}`, { lines: [{ prcItemId: box, quantity: 1 }] });
    expect(edited.body.lines[0].netUnitPriceHalalas).toBe(1_485_00);
    expect((await step(q._id, 'submit')).body.state).toBe('approved');
  });

  it('an approved quote does not go to the customer under a price raised since; one sent keeps its price', async () => {
    const [late, sent] = [
      await quoted([{ prcItemId: box, quantity: 1 }]),
      await quoted([{ prcItemId: box, quantity: 1 }]),
    ];
    for (const q of [late, sent]) expect((await step(q._id, 'submit')).body.state).toBe('approved');
    expect((await send(sent._id)).status).toBe(200);
    await price(box, 1_100_00);
    const refused = await send(late._id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toContain('ألغِ هذا العرض');
    expect((await reem.get(`/sales/quotes/${late._id}`)).body.state).toBe('approved');
    const accepted = await step(sent._id, 'respond', { response: 'accepted' });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    // The order carries the price the customer accepted and the item of Procurement's list, never a Sales item.
    const order = await SalesOrder.findOne({ quoteId: sent._id }).lean();
    expect(order!.lines[0]).toMatchObject({
      unitPriceHalalas: 1_350_00,
      unit: 'piece',
      descriptionAr: 'حاوية تجريبية',
    });
    expect(String(order!.lines[0]!.prcItemId)).toBe(box);
    expect(order!.lines[0]!.itemId).toBeUndefined();
  });

  it('a quote waiting for its approval is not approved under a price raised since: the approver sends it back', async () => {
    const manager = prcApi(fx.t.sultan);
    const ceo = prcApi(fx.t.ceo);
    const visit = await manager.post('/sales/pricelist/items', {
      kind: 'service',
      nameAr: 'زيارة',
      unit: 'visit',
      priceHalalas: 500_00,
    });
    const q = await quoted([
      { prcItemId: box, quantity: 1 },
      { itemId: visit.body._id, quantity: 1, discountPercentBp: 100 },
    ]);
    expect((await step(q._id, 'submit')).body.state).toBe('pending_approval');
    await price(box, 1_100_00);
    const late = await ceo.post(`/sales/quotes/${q._id}/approve`, {});
    expect(late.status, JSON.stringify(late.body)).toBe(409);
    expect(late.body.error.code).toBe('price_not_in_force');
    expect(late.body.error.message).toContain('ارفض الاعتماد');
    expect(
      (await ceo.post(`/sales/quotes/${q._id}/reject-approval`, { note: 'السعر تغيّر' })).body.state,
    ).toBe('draft');
  });

  it('a new version takes the lowest price of the day, and keeps a raised price while it is above it', async () => {
    const q = await quoted([
      { prcItemId: box, quantity: 1 },
      { prcItemId: route, quantity: 1, unitPriceHalalas: 500_00 },
      { prcItemId: crane, quantity: 1, unitPriceHalalas: 130_00 },
    ]);
    await step(q._id, 'submit');
    await send(q._id);
    await price(box, 1_100_00);
    await price(route, 400_00);
    await price(crane, 200_00);
    const next = await step(q._id, 'revise');
    expect([200, 201], JSON.stringify(next.body)).toContain(next.status);
    expect(next.body.lines.map((l: { netUnitPriceHalalas: number }) => l.netUnitPriceHalalas)).toEqual([
      1_485_00, 500_00, 200_00,
    ]);
    expect(next.body.lines.map((l: { prcKind: string }) => l.prcKind)).toEqual([
      'container',
      'delivery',
      'crane',
    ]);
  });

  it('a new version reads the item’s name again, and keeps a description written for the line', async () => {
    const q = await quoted([
      { prcItemId: box, quantity: 1 },
      { prcItemId: box, quantity: 1, descriptionAr: 'حاوية للفرع الثاني' },
    ]);
    await step(q._id, 'submit');
    await send(q._id);
    const renamed = await nasser.patch(`/procurement/prices/items/${box}`, { nameAr: 'حاوية باسم مصحح' });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    const next = await step(q._id, 'revise');
    expect(next.body.lines.map((l: { descriptionAr: string }) => l.descriptionAr)).toEqual([
      'حاوية باسم مصحح',
      'حاوية للفرع الثاني',
    ]);
  });
});

describe('who acts on the quote', () => {
  it('the page offers an action to whoever the API lets write it, not to whoever reads it', async () => {
    const q = await quoted([{ prcItemId: box, quantity: 1 }]);
    const flags = async (who: Api) => {
      const { canEdit, canSubmit, canSend } = (await who.get(`/sales/quotes/${q._id}`)).body;
      return { canEdit, canSubmit, canSend };
    };
    const ceo = prcApi(fx.t.ceo);
    expect(await flags(reem)).toEqual({ canEdit: true, canSubmit: true, canSend: false });
    expect(await flags(ceo)).toEqual({ canEdit: false, canSubmit: false, canSend: false });
    expect((await ceo.post(`/sales/quotes/${q._id}/submit`)).status).toBe(403);
    await step(q._id, 'submit');
    expect(await flags(reem)).toEqual({ canEdit: false, canSubmit: false, canSend: true });
    expect((await flags(ceo)).canSend).toBe(false);
  });
});

describe('after the customer accepts [FIN §7; SAL §12]', () => {
  it('Finance invoices the order without re-entry, and «الإيرادات حسب نوع المادة» lists its lines and adds up', async () => {
    const q = await quoted([
      { prcItemId: box, quantity: 2, unitPriceHalalas: 1_400_00 },
      { prcItemId: route, quantity: 1 },
      { prcItemId: crane, quantity: 1 },
    ]);
    await step(q._id, 'submit');
    await send(q._id);
    const accepted = await step(q._id, 'respond', { response: 'accepted' });
    const invoice = await prcApi(fx.t.shahad).post('/finance/invoices', {
      salesOrderId: accepted.body.salesOrder._id,
      externalNumber: 'PRG-TEST-1',
      issueDateTime: new Date(Date.now() - 60_000).toISOString(),
      dueDate: day(30),
      pdfAttachmentId: await upload(fx.t.shahad, 'program-invoice.pdf'),
    });
    expect(invoice.status, JSON.stringify(invoice.body)).toBe(201);
    expect(invoice.body.subtotalHalalas).toBe(3_220_00);
    const report = await prcApi(fx.t.sultan).post('/export', {
      resource: 'sales.report.revenue_by_material',
      fields: ['material', 'kg', 'revenue'],
      filters: { from: day(-1), to: day(1) },
      format: 'preview',
    });
    expect(report.body.rows, JSON.stringify(report.body)).toEqual([
      ['حاوية تجريبية', 0, 2_800],
      ['توصيل (سيارة تجريبية صغيرة) من الرياض إلى القصيم', 0, 300],
      ['رافعة — الرياض', 0, 120],
    ]);
  });
});

describe('what the customer receives [SAL §7.3]', () => {
  it('shows the final price only: no lowest price, no cost, no product code, no internal note', async () => {
    const q = await quoted([
      { prcItemId: box, quantity: 3, unitPriceHalalas: 1_777_00 },
      { prcItemId: route, quantity: 1 },
    ]);
    const doc = (await reem.get(`/sales/quotes/${q._id}/document`)).text;
    for (const shown of [
      'حاوية تجريبية',
      '1,777.00',
      'توصيل (سيارة تجريبية صغيرة) من الرياض إلى القصيم',
      'رحلة',
      '6,475.65',
    ])
      expect(doc, shown).toContain(shown);
    for (const hidden of ['1,350.00', '1,000.00', 'أقل سعر', 'T-100', 'ملاحظة داخلية', 'التكلفة'])
      expect(doc, hidden).not.toContain(hidden);
  });
});
