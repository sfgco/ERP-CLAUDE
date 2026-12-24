import { beforeEach, describe, expect, it } from 'vitest';
import { prcApi, prcSetup, type PrcFx } from '../../test/prcFixtures';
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
    for (const extra of [
      {},
      { requestId: await request('assetReturn', { cooperationStatus: 'new' }).catch(() => undefined) },
    ]) {
      const res = await quote(line, extra);
      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('طلب بيع الحاويات');
    }
    expect((await reem.post(`/crm/customers/${customerId}/direct-sale`, { lines: line })).status).not.toBe(
      201,
    );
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
