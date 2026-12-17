import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { auth, testApp } from '../../test/helpers';
import { setup, soldAndInvoiced } from '../../test/salesFixtures';
import type { AuthedRequest } from '../../core/http/context';
import { collectedInvoiceFacts, invoiceFacts, revenueFacts } from './invoices.service';

/**
 * The invoices list keeps the caller's scope whatever he filters by [SAL §7.3, §15; FIN §7, §12].
 *
 * A Sales representative reads the invoices of his own sales. `GET /finance/invoices?ownerUserId=` used to write the
 * asked id onto the key his scope uses, so a colleague's id in the address listed that colleague's invoices. The
 * filter is now added beside the scope. Every customer, number and amount here is invented.
 *
 * The world: reem sold 2 tons (120,000.00 before VAT, `PRG-R1`, collected) and majed 3 tons (180,000.00, `PRG-M1`).
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) =>
    request(app())
      .post(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
});
type Row = { _id: string; externalNumber: string; salesOrderId: string };

const REEM = 120_000_00;
const MAJED = 180_000_00;

async function world() {
  const ctx = await setup();
  const { t, u } = ctx;
  const customer = await as(t.majed).post('/crm/customers', {
    nameAr: 'مصنع تجريبي للورق',
    source: 'field_visits',
    phone: '0500000001',
  });
  expect(customer.status, JSON.stringify(customer.body)).toBe(201);
  const reemInvoice = (await soldAndInvoiced(ctx, { tons: 2, externalNumber: 'PRG-R1', pay: true }))
    .invoice as Row;
  // The fixture sells as `t.reem` for `ctx.customerId`: majed's sale is the same walk with his token and his customer.
  const majedInvoice = (
    await soldAndInvoiced(
      { ...ctx, t: { ...t, reem: t.majed }, customerId: customer.body._id as string },
      { tons: 3, externalNumber: 'PRG-M1' },
    )
  ).invoice as Row;
  return { ctx, t, u, reemId: String(u.reem._id), majedId: String(u.majed._id), reemInvoice, majedInvoice };
}

/** The program numbers of the invoices a caller is listed, sorted; the total must be the rows he gets. */
async function numbers(token: string, query = ''): Promise<string[]> {
  const res = await as(token).get(`/finance/invoices${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body.total, query).toBe(res.body.items.length);
  return (res.body.items as Row[]).map((r) => r.externalNumber).sort();
}

describe('Finance — the invoices list keeps the caller’s scope beside any filter [SAL §7.3, §15; FIN §7, §12]', () => {
  it('a representative lists his own invoices, and a colleague’s id in the address gives him nothing', async () => {
    const { t, reemId, majedId } = await world();
    expect(await numbers(t.reem)).toEqual(['PRG-R1']);
    expect(await numbers(t.majed)).toEqual(['PRG-M1']);

    // The leak: before the fix each of these listed the colleague's invoice.
    expect(await numbers(t.reem, `?ownerUserId=${majedId}`)).toEqual([]);
    expect(await numbers(t.majed, `?ownerUserId=${reemId}`)).toEqual([]);
    // His own id is a filter like any other.
    expect(await numbers(t.reem, `?ownerUserId=${reemId}`)).toEqual(['PRG-R1']);
    expect(await numbers(t.majed, `?ownerUserId=${majedId}`)).toEqual(['PRG-M1']);
  });

  it('the scope holds with every other filter beside the employee, and the search does not cross it', async () => {
    const { t, reemId, majedId, reemInvoice, majedInvoice } = await world();
    const others = [
      '&unpaid=true',
      '&docType=invoice',
      '&collectionState=due',
      '&q=PRG-M1',
      `&salesOrderId=${majedInvoice.salesOrderId}`,
    ];
    for (const extra of others)
      expect(await numbers(t.reem, `?ownerUserId=${majedId}${extra}`), extra).toEqual([]);
    expect(await numbers(t.reem, '?q=PRG-M1')).toEqual([]);
    expect(await numbers(t.reem, '?q=PRG-R1')).toEqual(['PRG-R1']);
    // The employee and the search are two conditions of one filter: neither replaces the other.
    expect(await numbers(t.reem, `?ownerUserId=${reemId}&q=PRG-R1`)).toEqual(['PRG-R1']);
    expect(await numbers(t.reem, `?ownerUserId=${reemId}&q=PRG-M1`)).toEqual([]);
    expect(await numbers(t.mgr, `?ownerUserId=${majedId}&q=PRG-R1`)).toEqual([]);

    // The file of a colleague's invoice stays closed, as before.
    expect((await as(t.reem).get(`/finance/invoices/${majedInvoice._id}`)).status).toBe(404);
    expect((await as(t.reem).get(`/finance/invoices/${reemInvoice._id}`)).status).toBe(200);
  });

  it('the Sales manager, Finance and the executive still filter by employee', async () => {
    const { t, reemId, majedId } = await world();
    for (const token of [t.mgr, t.shahad, t.abdulaziz, t.ceo]) {
      expect(await numbers(token)).toEqual(['PRG-M1', 'PRG-R1']);
      expect(await numbers(token, `?ownerUserId=${reemId}`)).toEqual(['PRG-R1']);
      expect(await numbers(token, `?ownerUserId=${majedId}`)).toEqual(['PRG-M1']);
      expect(await numbers(token, `?ownerUserId=${majedId}&q=PRG-M1`)).toEqual(['PRG-M1']);
    }
    // Nobody outside Sales, Finance and the executive reads the register at all.
    expect((await as(t.lama).get(`/finance/invoices?ownerUserId=${reemId}`)).status).toBe(403);
  });

  it('the facts Sales reads through the same filter keep the scope too: invoices, revenue, collected invoices', async () => {
    const { u, reemId, majedId } = await world();
    // What the Sales KPIs and dashboard call (golden rule 5): the caller's `finance.invoices` scope, and an employee.
    const own = { scope: 'own', departmentIds: [] as string[] };
    const reem = { auth: { user: u.reem, roleCodes: ['employee'] } } as unknown as AuthedRequest;
    const from = new Date(Date.now() - 86_400_000);
    const to = new Date(Date.now() + 86_400_000);

    expect((await invoiceFacts(reem, own, { ownerUserId: majedId })).map((r) => r.externalNumber)).toEqual(
      [],
    );
    expect((await invoiceFacts(reem, own, { ownerUserId: reemId })).map((r) => r.externalNumber)).toEqual([
      'PRG-R1',
    ]);

    expect(await revenueFacts(reem, own, { ownerUserId: majedId })).toMatchObject({
      count: 0,
      revenueHalalas: 0,
    });
    expect(await revenueFacts(reem, own, { ownerUserId: reemId })).toMatchObject({
      count: 1,
      revenueHalalas: REEM,
    });
    expect(await revenueFacts(reem, own, {})).toMatchObject({ count: 1, revenueHalalas: REEM });

    expect(await collectedInvoiceFacts(reem, own, from, to, { ownerUserId: majedId })).toHaveLength(0);
    expect(await collectedInvoiceFacts(reem, own, from, to, { ownerUserId: reemId })).toHaveLength(1);

    // A reader of everything gets the employee he asks for, and the two together when he asks for none.
    const all = { scope: 'all', departmentIds: [] as string[] };
    const finance = {
      auth: { user: u.shahad, roleCodes: ['employee', 'finance_staff'] },
    } as unknown as AuthedRequest;
    expect(await revenueFacts(finance, all, { ownerUserId: majedId })).toMatchObject({
      count: 1,
      revenueHalalas: MAJED,
    });
    expect(await revenueFacts(finance, all, {})).toMatchObject({ count: 2, revenueHalalas: REEM + MAJED });
  });
});
