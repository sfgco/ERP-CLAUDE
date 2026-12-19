import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { auth, testApp } from '../../test/helpers';
import { setup, soldAndInvoiced } from '../../test/salesFixtures';
import { itApi, itSetup } from '../../test/itFixtures';
import { SalesOrder } from '../../modules/sales/quotes.model';
import { FinReceipt } from '../../modules/finance/receipts.model';

/**
 * I2 — the search's remaining prefixes [DECISIONS §45 Q15–Q19; INSIGHTS_PLAN §4.1]: a sales order opens on its quote
 * behind the quote's check, a receipt on its page for Finance, an outage for IT's readers — each with the one answer for
 * «not found» and «not allowed». The guard of numberSearch.test.ts covers every prefix's lookup and check.
 */
const search = (token: string, n: string) => request(testApp()).get('/api/v1/records/by-number').query({ n }).set(auth(token));
const asMissing = (body: { number: string | null; results: unknown[] }) => ({ ...body, number: 'X' });

describe('I2 — a sales order and a receipt', () => {
  it('`SO-` opens the order’s quote for its rep, not for a colleague; `RCT-` opens for Finance, not for Sales', async () => {
    const ctx = await setup();
    const { quote } = await soldAndInvoiced(ctx, { tons: 2, externalNumber: 'PRG-2026-0901', pay: true });
    const order = await SalesOrder.findOne({ quoteId: quote._id }).lean();
    expect(order?.number).toMatch(/^SO-\d{4}-\d{5}$/);
    const mine = await search(ctx.t.reem, order!.number);
    expect(mine.status).toBe(200);
    expect(mine.body.results).toEqual([expect.objectContaining({ type: 'quote', id: String(quote._id), label: order!.number, departmentCode: 'sales' })]);
    const colleague = await search(ctx.t.majed, order!.number);
    expect(asMissing(colleague.body)).toEqual(asMissing((await search(ctx.t.majed, 'SO-2026-99999')).body));

    const receipt = await FinReceipt.findOne().lean();
    expect(receipt?.number).toMatch(/^RCT-\d{4}-\d{5}$/);
    expect((await search(ctx.t.abdulaziz, receipt!.number)).body.results).toEqual([expect.objectContaining({ type: 'fin_receipt', id: String(receipt!._id), departmentCode: 'finance' })]);
    expect((await search(ctx.t.reem, receipt!.number)).body.results).toEqual([]);
  });
});

describe('I2 — an outage', () => {
  it('`OUT-` opens for IT and the executive, not for another department or the system admin', async () => {
    const fx = await itSetup();
    const sys = (await itApi(fx.t.mohammed).post('/it/systems', { nameAr: 'بوابة تجريبية', kindCode: 'platform', critical: true })).body;
    const o = await itApi(fx.t.mohammed).post('/it/outages', { kindCode: 'system', title: 'توقف البوابة', startedAt: new Date(Date.now() - 3600_000).toISOString(), systemIds: [sys._id] });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    for (const who of ['mohammed', 'faisal', 'ceo'] as const)
      expect((await search(fx.t[who], o.body.number)).body.results, who).toEqual([expect.objectContaining({ type: 'it_outage', id: o.body._id, departmentCode: 'it' })]);
    for (const who of ['arwa', 'khalid', 'admin'] as const) expect((await search(fx.t[who], o.body.number)).body.results, who).toEqual([]);
  });
});
