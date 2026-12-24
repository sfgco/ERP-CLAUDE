import { describe, expect, it } from 'vitest';
import { itApi, itSetup, itTransfer } from './test/itFixtures';
import {
  inboxAct,
  prcApi,
  prcSetup,
  sentRequest,
  ticketAtProcurement,
  upload,
  day as prcDay,
  type PrcFx,
} from './test/prcFixtures';
import { initiativeAtOps, opsApi, opsSetup } from './test/opsFixtures';
import { day as csDay } from './test/csFixtures';
import { SusDestruction, SusInitiative } from './modules/sustainability/model';

/**
 * QA API-1 (owner 2026-12-24 — docs/QA_SWEEP_2026-12.md; DECISIONS §50): «الوارد» of a receiving department reads the
 * record that reached it by its id — read only — while the source department's list of those records stays closed to it
 * (403). Pinned here, account by account, exactly as the owner confirmed them:
 *  - «التقنية» reads a Customer Service transfer to IT [CS §6.7];
 *  - Procurement and Finance read a Marketing procurement ticket, Finance once Procurement sent it [MKT §10; PRC §4];
 *  - Finance staff read a purchase request Procurement sent to Finance [PRC §4; FIN §11];
 *  - the Operations desk reads every initiative and free destruction request, Finance a finished initiative [SUS §6.2,
 *    §9; DECISIONS §26 Q5].
 * For each: 200 on the record, 403 on the list, 403 on a write that is not its own stage; 404 for an unrelated department
 * and for a record that did not reach it.
 */

/** One quote recorded and recommended by Procurement on a file of its inbox. */
async function recommendedQuote(fx: PrcFx, type: string, id: string) {
  const body = {
    supplier: { partyId: String(fx.p.paper._id) },
    netHalalas: 100_000,
    vatRateBp: 1500,
    vatHalalas: 15_000,
    totalHalalas: 115_000,
    deliveryDays: 7,
    validUntil: prcDay(30),
    attachmentId: await upload(fx.t.talal),
  };
  const q = await prcApi(fx.t.talal).post(`/procurement/inbox/${type}/${id}/quotes`, body);
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  const rec = await prcApi(fx.t.talal).post(`/procurement/inbox/${type}/${id}/recommendation`, {
    quoteId: q.body.quotes[0]._id,
    reason: 'الأنسب',
  });
  expect(rec.status, JSON.stringify(rec.body)).toBe(200);
}

describe('QA API-1 — «التقنية» reads the Customer Service transfer that reached it [CS §6.7, §6.12]', () => {
  it('IT: 200 on its transfer, 403 on Customer Service’s list and on a Customer Service step; 404 for another department and for a transfer to Operations', async () => {
    const fx = await itSetup();
    const toIt = await itTransfer(fx);
    // Another conversation's transfer to Operations.
    const customer = await itApi(fx.t.arwa).post('/cs/customers', {
      kind: 'organization',
      nameAr: 'جهة تجريبية للتشغيل',
      phone: '0500000072',
    });
    expect(customer.status, JSON.stringify(customer.body)).toBe(201);
    const conv = await itApi(fx.t.arwa).post('/cs/conversations', {
      customerId: customer.body._id,
      channel: 'whatsapp',
      type: 'complaint',
      subject: 'تأخر الجمع',
      details: 'لم يحضر المندوب',
      priority: 'medium',
    });
    expect(conv.status, JSON.stringify(conv.body)).toBe(201);
    const made = await itApi(fx.t.arwa).post(`/cs/conversations/${conv.body._id}/transfers`, {
      toDepartment: 'ops',
      topic: 'تأخر الجمع',
      priority: 'medium',
      description: 'تحويل إلى التشغيل لا يصل إلى التقنية.',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const toOps = made.body as { _id: string; number: string };
    for (const who of [fx.t.mohammed, fx.t.faisal]) {
      const one = await itApi(who).get(`/cs/transfers/${toIt._id}`);
      expect(one.status, JSON.stringify(one.body)).toBe(200);
      expect(one.body).toMatchObject({ number: toIt.number, toDepartmentCode: 'it' });
      // Customer Service's own list is not theirs; their «الوارد» is.
      expect((await itApi(who).get('/cs/transfers')).status).toBe(403);
      const incoming = await itApi(who).get('/cs/transfers?view=incoming');
      expect(incoming.status).toBe(200);
      expect(incoming.body.items.map((i: { number: string }) => i.number)).toEqual([toIt.number]);
      // Closing and withdrawing are Customer Service's; IT records only its own handling and result.
      expect(
        (
          await itApi(who).post(`/cs/transfers/${toIt._id}/actions`, {
            action: 'withdraw',
            reason: 'ليس من التقنية',
          })
        ).status,
      ).toBe(403);
      // A transfer to another department never reached IT.
      expect((await itApi(who).get(`/cs/transfers/${toOps._id}`)).status).toBe(404);
    }
    // An unrelated department's manager, and Finance (it receives only the transfers to Finance).
    for (const who of [fx.t.khalid, fx.t.shahad]) {
      expect((await itApi(who).get(`/cs/transfers/${toIt._id}`)).status).toBe(404);
      expect((await itApi(who).get('/cs/transfers')).status).toBe(403);
    }
  });
});

describe('QA API-1 — Procurement and Finance read the Marketing procurement ticket that reached them [MKT §10; PRC §4]', () => {
  it('Procurement from submission, Finance once sent to it: 200, 403 on Marketing’s list and on an edit; 404 before it reached Finance and for an unrelated department', async () => {
    const fx = await prcSetup();
    const ticket = await ticketAtProcurement(fx);
    const read = (token: string) => prcApi(token).get(`/marketing/procurement/${ticket.id}`);
    const edit = (token: string) =>
      prcApi(token).patch(`/marketing/procurement/${ticket.id}`, { description: 'تعديل من خارج التسويق' });
    for (const who of [fx.t.talal, fx.t.nasser]) {
      const one = await read(who);
      expect(one.status, JSON.stringify(one.body)).toBe(200);
      expect(one.body.number).toBe(ticket.number);
      expect((await prcApi(who).get('/marketing/procurement')).status).toBe(403);
      expect((await edit(who)).status).toBe(403);
    }
    // Still at Procurement: it has not reached Finance.
    for (const who of [fx.t.shahad, fx.t.aziz]) expect((await read(who)).status).toBe(404);

    await recommendedQuote(fx, 'mkt_ticket', ticket.id);
    const sent = await inboxAct(fx.t.talal, 'mkt_ticket', ticket.id, {
      action: 'send_to_finance',
      values: {},
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    for (const who of [fx.t.shahad, fx.t.aziz]) {
      const one = await read(who);
      expect(one.status, JSON.stringify(one.body)).toBe(200);
      expect(one.body.number).toBe(ticket.number);
      expect((await prcApi(who).get('/marketing/procurement')).status).toBe(403);
      expect((await edit(who)).status).toBe(403);
    }
    // Another department's manager and a Sales rep never read it.
    for (const who of [fx.t.khalid, fx.t.reem]) {
      expect((await read(who)).status).toBe(404);
      expect((await prcApi(who).get('/marketing/procurement')).status).toBe(403);
    }
  });
});

describe('QA API-1 — Finance staff read the purchase request Procurement sent to Finance [PRC §4; FIN §11]', () => {
  it('Finance staff: 404 until it is sent to Finance, then 200; 403 on the requests list and on an edit; 404 for an unrelated department', async () => {
    const fx = await prcSetup();
    const r = await sentRequest(fx.t.khalid);
    const read = (token: string) => prcApi(token).get(`/procurement/requests/${r._id}`);
    expect((await read(fx.t.shahad)).status).toBe(404);
    expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'take' })).status).toBe(200);
    await recommendedQuote(fx, 'prc_request', r._id);
    const sent = await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'send_to_finance', values: {} });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);

    const one = await read(fx.t.shahad);
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(one.body.number).toBe(r.number);
    expect((await prcApi(fx.t.shahad).get('/procurement/requests')).status).toBe(403);
    expect(
      (await prcApi(fx.t.shahad).patch(`/procurement/requests/${r._id}`, { priority: 'low' })).status,
    ).toBe(403);
    // Another department's manager reads his own department's requests, never this one; a Sales rep reads none.
    expect((await read(fx.t.hind)).status).toBe(404);
    expect((await read(fx.t.reem)).status).toBe(404);
    expect((await prcApi(fx.t.reem).get('/procurement/requests')).status).toBe(403);
  });
});

describe('QA API-1 — the Operations desk and Finance read the Sustainability requests that reached them [SUS §6.2, §9; DECISIONS §26 Q5, §28 Q11]', () => {
  it('the desk: 200 on every initiative and destruction request, 403 on the lists and on an edit; Finance: a finished initiative only; 404 for field staff and an unrelated department', async () => {
    const fx = await opsSetup();
    const ini = await initiativeAtOps(fx);
    const des = await opsApi(fx.t.reem).post('/sustainability/destruction', {
      entityId: ini.entityId,
      contact: { name: 'مسؤول تجريبي', mobile: '0500000081' },
      materialCodes: ['paper'],
      estimatedQuantityKg: 300,
      location: 'حي تجريبي — مستودع الجهة',
      region: 'الرياض',
      requestedPickupDate: csDay(3),
    });
    expect(des.status, JSON.stringify(des.body)).toBe(201);
    const records = [
      { path: 'initiatives', id: ini.id, number: ini.number, edit: { notes: 'تعديل من خارج التنمية' } },
      {
        path: 'destruction',
        id: des.body._id as string,
        number: des.body.number as string,
        edit: { notes: 'تعديل من خارج التنمية' },
      },
    ];
    for (const rec of records)
      for (const who of [fx.t.turki, fx.t.khalid]) {
        const one = await opsApi(who).get(`/sustainability/${rec.path}/${rec.id}`);
        expect(one.status, `${rec.path} ${JSON.stringify(one.body)}`).toBe(200);
        expect(one.body.number).toBe(rec.number);
        // Sustainability's list is not theirs; their «الوارد» is.
        expect((await opsApi(who).get(`/sustainability/${rec.path}`)).status).toBe(403);
        const incoming = await opsApi(who).get(`/sustainability/${rec.path}?view=incoming`);
        expect(incoming.status).toBe(200);
        expect(incoming.body.items.map((i: { number: string }) => i.number)).toContain(rec.number);
        expect((await opsApi(who).patch(`/sustainability/${rec.path}/${rec.id}`, rec.edit)).status).toBe(403);
      }
    // Finance: an initiative that is not finished and a destruction request never reached it.
    expect((await opsApi(fx.t.shahad).get(`/sustainability/initiatives/${ini.id}`)).status).toBe(404);
    expect((await opsApi(fx.t.shahad).get(`/sustainability/destruction/${des.body._id}`)).status).toBe(404);
    // A finished initiative reaches Finance for its revenue (the walk itself is in qa-flows-cs.test.ts).
    await SusInitiative.updateOne({ _id: ini.id }, { $set: { state: 'done' } });
    await SusDestruction.updateOne({ _id: des.body._id }, { $set: { state: 'done' } });
    const done = await opsApi(fx.t.shahad).get(`/sustainability/initiatives/${ini.id}`);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.number).toBe(ini.number);
    expect((await opsApi(fx.t.shahad).get('/sustainability/initiatives')).status).toBe(403);
    expect(
      (await opsApi(fx.t.shahad).patch(`/sustainability/initiatives/${ini.id}`, records[0].edit)).status,
    ).toBe(403);
    expect((await opsApi(fx.t.shahad).get(`/sustainability/destruction/${des.body._id}`)).status).toBe(404);
    // Field staff are not the desk; HR and a Sales rep are unrelated.
    for (const who of [fx.t.fahad, fx.t.omar, fx.t.sami])
      for (const rec of records) {
        expect((await opsApi(who).get(`/sustainability/${rec.path}/${rec.id}`)).status, `${rec.path}`).toBe(
          404,
        );
        expect((await opsApi(who).get(`/sustainability/${rec.path}`)).status).toBe(403);
      }
  });
});
