import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, testApp } from '../../test/helpers';
import { setup } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Quote } from './quotes.model';

/**
 * Sales review, slice R4 — the container sale's facts, its hand-over and the specification on its quote; the visit count
 * and the materials before Operations [SAL §5.1, §6.1, §7.3; OPS §2.1; DECISIONS §42 Q28–Q30, Q51–Q53, §44 O1]. Every
 * customer, number and amount here is invented.
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) =>
    request(app())
      .post(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
  patch: (p: string, b: object) => request(app()).patch(`/api/v1${p}`).set(auth(token)).send(b),
});
const move = (token: string, id: string, transition: string, extra: object = {}) =>
  as(token).post(`/sales/requests/${id}/transition`, { transition, ...extra });
const paths = (res: { body: { error?: { details?: { path: string }[] } } }) =>
  (res.body.error?.details ?? []).map((d) => d.path);
const SPEC = {
  count: 12,
  containerType: 'حاوية 1100 لتر',
  size: '1100 لتر',
  color: 'أخضر',
  containerMaterial: 'بلاستيك مقوى',
};

describe('Sales R4 — what a request carries before it moves on [DECISIONS §42 Q53, §44 O1]', () => {
  it("a container sale needs the visit count, the materials and the delivery date before Procurement; its contact is one of the customer's", async () => {
    const { t, customerId } = await setup();
    const sale = await as(t.reem).post('/sales/requests', {
      type: 'containerSale',
      customerId,
      details: SPEC,
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    const id = sale.body._id as string;
    for (const step of ['start_quote', 'send_quote', 'customer_approve'])
      expect((await move(t.reem, id, step)).status).toBe(200);
    const early = await move(t.reem, id, 'send_to_procurement');
    expect(early.status).toBe(400);
    expect(paths(early)).toEqual(
      expect.arrayContaining([
        'details.visitCount',
        'details.materialCodes',
        'details.requestedDeliveryDate',
      ]),
    );
    // «لا يوجد» stands alone; a material is from the one list; the contact is the customer's own.
    expect(
      (await as(t.reem).patch(`/sales/requests/${id}`, { details: { materialCodes: ['none', 'paper'] } }))
        .status,
    ).toBe(400);
    expect(
      (await as(t.reem).patch(`/sales/requests/${id}`, { details: { materialCodes: ['unobtainium'] } }))
        .status,
    ).toBe(400);
    const other = await as(t.majed).post('/crm/customers', {
      nameAr: 'مؤسسة تجريبية أخرى',
      source: 'field_visits',
      phone: '0512345670',
    });
    const foreign = await as(t.majed).post(`/crm/customers/${other.body._id}/contacts`, {
      nameAr: 'مسؤول آخر',
      phone: '0512345671',
    });
    expect(foreign.status, JSON.stringify(foreign.body)).toBe(201);
    const foreignId = (foreign.body.contacts?.at?.(-1)?._id ?? foreign.body._id) as string;
    expect(
      (await as(t.reem).patch(`/sales/requests/${id}`, { details: { siteContactId: foreignId } })).status,
    ).toBe(400);
    const own = await as(t.reem).post(`/crm/customers/${customerId}/contacts`, {
      nameAr: 'مسؤول الموقع',
      phone: '0551230000',
    });
    const ownId = (own.body.contacts?.at?.(-1)?._id ?? own.body._id) as string;
    // The specification is read-only once the customer approved it (Q52); the other facts are not.
    const locked = await as(t.reem).patch(`/sales/requests/${id}`, { details: { count: 20 } });
    expect(locked.status).toBe(409);
    expect(locked.body.error.details.code).toBe('spec_locked');
    const facts = await as(t.reem).patch(`/sales/requests/${id}`, {
      details: {
        visitCount: 3,
        materialCodes: ['none'],
        requestedDeliveryDate: '2026-12-30T09:00:00+03:00',
        siteContactId: ownId,
      },
    });
    expect(facts.status, JSON.stringify(facts.body)).toBe(200);
    expect(facts.body.details).toMatchObject({
      visitCount: 3,
      materialCodes: ['none'],
      siteContactId: ownId,
      count: 12,
    });
    // Q51: from «تمت موافقة العميل» a container sale goes to Procurement, never straight to Operations.
    expect(facts.body.actions.map((a: { code: string }) => a.code)).not.toContain('send_to_operations');
    expect((await move(t.reem, id, 'send_to_operations')).status).toBe(409);
    const up = await move(t.reem, id, 'send_to_procurement');
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(up.body.holder).toBe('procurement');
  });

  it('every other service that reaches Operations carries the two facts before it goes', async () => {
    const { t, customerId } = await setup();
    const rental = await as(t.reem).post('/sales/requests', {
      type: 'containerRental',
      customerId,
      details: { containerCount: 2, deliveryZone: 'inside_eastern' },
    });
    const id = rental.body._id as string;
    const refused = await move(t.reem, id, 'send_to_operations');
    expect(refused.status).toBe(400);
    expect(paths(refused)).toEqual(['details.visitCount', 'details.materialCodes']);
    expect(
      (
        await as(t.reem).patch(`/sales/requests/${id}`, {
          details: { visitCount: 0, materialCodes: ['paper'] },
        })
      ).status,
    ).toBe(200);
    expect((await move(t.reem, id, 'send_to_operations')).body.holder).toBe('ops');
    // A scrap visit and a destruction estimate likewise.
    const scrap = await as(t.reem).post('/sales/requests', {
      type: 'scrap',
      customerId,
      details: { materialType: 'حديد' },
    });
    expect((await move(t.reem, scrap.body._id, 'request_visit')).status).toBe(400);
    const destruction = await as(t.reem).post('/sales/requests', {
      type: 'destruction',
      customerId,
      details: { visitCount: 1, materialCodes: ['none'] },
    });
    expect((await move(t.reem, destruction.body._id, 'send_for_estimate')).body.holder).toBe('ops');
  });
});

describe('Sales R4 — «مواصفات الحاوية» on the quote [SAL §7.3; DECISIONS §42 Q52]', () => {
  it("the quote of a container sale shows the request's specification, prints it above the lines, and keeps its copy once sent", async () => {
    const { t, customerId, cardboardId } = await setup();
    await setSetting('sales.discountLimitBp', { rep: 500, manager: 1500 }, SYSTEM_ACTOR);
    const sale = await as(t.reem).post('/sales/requests', {
      type: 'containerSale',
      customerId,
      details: SPEC,
    });
    const requestId = sale.body._id as string;
    const q = await as(t.reem).post('/sales/quotes', {
      customerId,
      requestId,
      lines: [{ itemId: cardboardId, quantity: 1 }],
    });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    expect(q.body.containerSpec).toMatchObject({
      containerType: 'حاوية 1100 لتر',
      color: 'أخضر',
      containerMaterial: 'بلاستيك مقوى',
      count: 12,
    });
    const before = await as(t.reem).get(`/sales/quotes/${q.body._id}/document`);
    expect(before.text).toContain('مواصفات الحاوية');
    expect(before.text.indexOf('مواصفات الحاوية')).toBeLessThan(before.text.indexOf('Products'));
    expect(before.text).toContain('بلاستيك مقوى');
    expect(before.text).not.toMatch(/خصم|Discount/);
    expect((await as(t.reem).post(`/sales/quotes/${q.body._id}/submit`)).status).toBe(200);
    expect(
      (await as(t.reem).post(`/sales/quotes/${q.body._id}/send`, { to: ['buyer@customer.example'] })).status,
    ).toBe(200);
    expect((await Quote.findById(q.body._id).lean())!.containerSpec).toMatchObject({
      color: 'أخضر',
      count: 12,
    });
    // An edit of the request before the customer approved does not change what was sent to him.
    expect(
      (await as(t.reem).patch(`/sales/requests/${requestId}`, { details: { color: 'أزرق' } })).status,
    ).toBe(200);
    const after = await as(t.reem).get(`/sales/quotes/${q.body._id}/document`);
    expect(after.text).toContain('أخضر');
    expect(after.text).not.toContain('أزرق');
    // A quote that serves no container sale prints no specification.
    const plain = await as(t.reem).post('/sales/quotes', {
      customerId,
      lines: [{ itemId: cardboardId, quantity: 1 }],
    });
    expect(plain.body.containerSpec).toBeNull();
    expect((await as(t.reem).get(`/sales/quotes/${plain.body._id}/document`)).text).not.toContain(
      'مواصفات الحاوية',
    );
  });
});
