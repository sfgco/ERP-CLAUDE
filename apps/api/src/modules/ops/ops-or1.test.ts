import { describe, expect, it } from 'vitest';
import { conversation, transfer } from '../../test/csFixtures';
import { initiativeAtOps, opsApi as api, opsSetup, rentalAtOps, type OpsFx } from '../../test/opsFixtures';
import { rebuildJobs } from './jobs.service';

/**
 * OR1 — the intake [OPS §2.1, §8.1; OPS_REVIEW_PLAN §3.1, §2.4; DECISIONS §44 Q1–Q5]:
 *  - the customer's kind, read from the one customer file each time («فرد» / «منشأة»; an entity has none), as a column
 *    and a filter;
 *  - the service type and the period as controls (the meta lists the services the intake holds, for the desk only);
 *  - a Customer Service transfer is assigned to the desk only;
 *  - «الزيارات المجدولة» and the list it opens agree when a visit is cancelled.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const riyadhDay = (offset = 0) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);
type Card = { number: string; customerKind: string | null; serviceType: string; sourceType: string };

async function individualTransfer(fx: OpsFx) {
  const ind = await api(fx.t.arwa).post('/cs/customers', { kind: 'individual', nameAr: 'عميل فرد تجريبي', phone: '0500000064' });
  expect(ind.status, JSON.stringify(ind.body)).toBe(201);
  const c = await api(fx.t.arwa).post('/cs/conversations', conversation({ customerId: ind.body._id, contact: undefined, type: 'complaint', subject: 'تأخر الجمع' }));
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const t = await api(fx.t.arwa).post(`/cs/conversations/${c.body._id}/transfers`, transfer());
  expect(t.status, JSON.stringify(t.body)).toBe(201);
  return t.body as { _id: string; number: string };
}
const numbers = (body: { items: Card[] }) => body.items.map((j) => j.number).sort();

describe('OR1 — the intake [DECISIONS §44 Q3]', () => {
  it('shows the customer’s kind from the one file and filters by it; an initiative’s entity has none', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    const ini = await initiativeAtOps(fx);
    const trf = await individualTransfer(fx);
    const all = await api(fx.t.khalid).get('/ops/requests');
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    const by = Object.fromEntries((all.body.items as Card[]).map((j) => [j.number, j]));
    expect(by[rental.number].customerKind).toBe('organization');
    expect(by[trf.number].customerKind).toBe('individual');
    expect(by[ini.number].customerKind).toBeNull();
    expect(numbers((await api(fx.t.khalid).get('/ops/requests?kind=individual')).body)).toEqual([trf.number]);
    expect(numbers((await api(fx.t.khalid).get('/ops/requests?kind=organization')).body)).toEqual([rental.number]);
    expect((await api(fx.t.khalid).get('/ops/requests?kind=company')).status).toBe(400);
  });

  it('the service type and the period narrow the table; the services are the desk’s to read', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await initiativeAtOps(fx);
    await rebuildJobs();
    const meta = await api(fx.t.khalid).get('/ops/meta');
    expect(meta.body.services).toEqual(expect.arrayContaining([{ code: 'containerRental', labelAr: expect.any(String) }]));
    expect((await api(fx.t.fahad).get('/ops/meta')).body.services).toEqual([]);
    expect(numbers((await api(fx.t.khalid).get('/ops/requests?service=containerRental')).body)).toEqual([rental.number]);
    expect((await api(fx.t.khalid).get(`/ops/requests?from=${riyadhDay(1)}`)).body.total).toBe(0);
    expect((await api(fx.t.khalid).get(`/ops/requests?from=${riyadhDay(-1)}&to=${riyadhDay(0)}`)).body.total).toBe(2);
  });

  it('a Customer Service transfer is assigned to the desk only (the server refuses a field employee)', async () => {
    const fx = await opsSetup();
    const trf = await individualTransfer(fx);
    await rebuildJobs();
    const field = await api(fx.t.khalid).patch(`/ops/requests/cs_transfer/${trf._id}`, { assigneeUserId: String(fx.u.fahad._id) });
    expect(field.status, JSON.stringify(field.body)).toBe(400);
    const desk = await api(fx.t.khalid).patch(`/ops/requests/cs_transfer/${trf._id}`, { assigneeUserId: String(fx.u.turki._id) });
    expect(desk.status, JSON.stringify(desk.body)).toBe(200);
    // The meta tells the web who is on the desk, so its picker lists them alone.
    const people = (await api(fx.t.khalid).get('/ops/meta')).body.people as { userId: string; desk: boolean }[];
    expect(people.find((p) => p.userId === String(fx.u.fahad._id))?.desk).toBe(false);
    expect(people.find((p) => p.userId === String(fx.u.turki._id))?.desk).toBe(true);
  });

  it('«الزيارات المجدولة» and the list it opens agree when a visit is cancelled (OPS_REVIEW_PLAN §2.4)', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const visit = (h: number) => api(fx.t.turki).post(`/ops/requests/sales_request/${rental.id}/visits`, { type: 'deliver', scheduledStart: inHours(h), assigneeUserIds: [String(fx.u.fahad._id)] });
    const kept = await visit(2);
    expect(kept.status, JSON.stringify(kept.body)).toBe(201);
    const dropped = await visit(3);
    expect(dropped.status, JSON.stringify(dropped.body)).toBe(201);
    const cancel = await api(fx.t.turki).post(`/ops/visits/${dropped.body._id}/actions`, { action: 'cancel', reason: 'طلب العميل الإلغاء' });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    const d = await api(fx.t.khalid).get('/ops/dashboard');
    const card = d.body.cards.visitsScheduled as { value: number; link: string };
    expect(card.value).toBe(1);
    expect(card.link).toContain('notCancelled=true');
    const list = await api(fx.t.khalid).get(card.link);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(card.value);
    expect(list.body.items.map((v: { _id: string }) => v._id)).toEqual([kept.body._id]);
  });
});
