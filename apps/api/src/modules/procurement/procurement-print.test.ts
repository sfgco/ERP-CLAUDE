import { describe, expect, it } from 'vitest';
import { PrcRequest } from './model';
import { day, inboxAct, prcApi as api, prcSetup, sentRequest, upload } from '../../test/prcFixtures';

/**
 * «تنزيل PDF» for Procurement's documents [PRC §2–§4; DECISIONS §52 ط]: «طلب الشراء» for its department (the manager
 * and his delegate) and Procurement, with the comparison the department reads; another department gets 404 — and
 * «مقارنة عروض الأسعار والتوصية» for Procurement, never the requesting department (403, as the quotes tab). Invented data.
 */
const print = (token: string, kind: string, id: string) => api(token).get(`/print/${kind}/${id}`);

describe('Procurement documents as PDF [PRC §2, §3; DECISIONS §52 ط]', () => {
  it('the request for its department and Procurement; the comparison for Procurement only', async () => {
    const fx = await prcSetup();
    const r = await sentRequest(fx.t.khalid);
    expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'take' })).status).toBe(200);
    const quote = await api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/quotes`, {
      supplier: { partyId: String(fx.p.paper._id) },
      netHalalas: 100_000,
      vatRateBp: 1500,
      vatHalalas: 15_000,
      totalHalalas: 115_000,
      deliveryDays: 7,
      validUntil: day(30),
      attachmentId: await upload(fx.t.talal),
    });
    expect(quote.status, JSON.stringify(quote.body)).toBe(201);
    const rec = await api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/recommendation`, {
      quoteId: quote.body.quotes[0]._id,
      reason: 'العرض الأقل سعراً (تجريبي)',
    });
    expect(rec.status, JSON.stringify(rec.body)).toBe(200);

    for (const who of ['khalid', 'turki', 'talal'] as const) {
      const res = await print(fx.t[who], 'procurement.request', r._id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('طلب شراء');
      expect(res.text).toContain(r.number);
      expect(res.text).toContain('أوراق تغليف للحاويات');
    }
    for (const who of ['hind', 'lama'] as const)
      expect((await print(fx.t[who], 'procurement.request', r._id)).status, who).toBe(404);
    expect((await print(fx.t.khalid, 'procurement.request', r._id)).text).not.toContain('class="ribbon"');
    // Cancelled (set here directly): its state on top, no Procurement signature line.
    await PrcRequest.updateOne({ _id: r._id }, { $set: { state: 'cancelled' } });
    const cancelled = await print(fx.t.khalid, 'procurement.request', r._id);
    expect(cancelled.text).toContain('<div class="ribbon">');
    expect(cancelled.text).not.toContain('<div>المشتريات</div>');

    const cmp = await print(fx.t.talal, 'procurement.quotes', `prc_request:${r._id}`);
    expect(cmp.status, cmp.text).toBe(200);
    expect(cmp.text).toContain('مقارنة عروض الأسعار');
    expect(cmp.text).toContain('1,150.00');
    expect(cmp.text).toContain('العرض الأقل سعراً (تجريبي)');
    expect((await print(fx.t.khalid, 'procurement.quotes', `prc_request:${r._id}`)).status).toBe(403);
    expect((await print(fx.t.talal, 'procurement.quotes', 'nonsense')).status).toBe(404);
  });
});
