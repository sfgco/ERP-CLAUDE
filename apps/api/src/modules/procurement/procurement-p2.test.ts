import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { FIN_PRIORITIES, normalizeArabic } from '@eayni/shared';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { StageLog } from '../../core/workflow/model';
import { Party } from '../../core/parties/model';
import { User } from '../../core/auth/model';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { loginAs } from '../../test/helpers';
import { MktTicket } from '../marketing/model';
import { SalesRequest } from '../sales/requests.model';
import { FinCase } from '../finance/cases.model';
import { day, inboxAct, prcApi as api, prcSetup, salesAtProcurement, sentRequest, ticketAtProcurement, upload, type PrcFx } from '../../test/prcFixtures';
import { PRC_TO_FIN_PRIORITY } from './financePort';
import { PrcCase, PrcRequest } from './model';
import { PrcQuote, PrcRfq, PrcSupplierRequest } from './quotes.model';

const paths = (res: { body: { error?: { details?: { path: string }[] } } }) => (res.body.error?.details ?? []).map((d) => d.path).sort();
const quotesOf = (token: string, type: string, id: string) => api(token).get(`/procurement/inbox/${type}/${id}/quotes`);
const addQuote = (token: string, type: string, id: string, body: Record<string, unknown>) => api(token).post(`/procurement/inbox/${type}/${id}/quotes`, body);
const recommend = (token: string, type: string, id: string, body: Record<string, unknown>) => api(token).post(`/procurement/inbox/${type}/${id}/recommendation`, body);
const finStep = (token: string, type: string, id: string, action: string, extra: Record<string, unknown> = {}) => api(token).post(`/finance/cases/${type}/${id}/actions`, { action, ...extra });

/** A quote body: net + 15% VAT = total, the supplier's file attached. */
async function quoteBody(token: string, supplier: Record<string, unknown>, net: number, extra: Record<string, unknown> = {}) {
  return { supplier, netHalalas: net, vatRateBp: 1500, vatHalalas: Math.round(net * 0.15), totalHalalas: net + Math.round(net * 0.15), deliveryDays: 7, validUntil: day(30), attachmentId: await upload(token), ...extra };
}
/** khalid's request taken by talal: «قيد المراجعة», talal is the buyer. */
async function inReview(fx: PrcFx, extra: Record<string, unknown> = {}) {
  const r = await sentRequest(fx.t.khalid, extra);
  expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'take' })).status).toBe(200);
  return r;
}
/** Two quotes by talal on a request, the paper party recommended; nasser sends it to Finance. */
async function atFinance(fx: PrcFx) {
  const r = await inReview(fx);
  const a = await addQuote(fx.t.talal, 'prc_request', r._id, await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 100_000));
  expect(a.status, JSON.stringify(a.body)).toBe(201);
  const b = await addQuote(fx.t.talal, 'prc_request', r._id, await quoteBody(fx.t.talal, { partyId: String(fx.p.tools._id) }, 120_000, { deliveryDays: 3 }));
  expect(b.status).toBe(201);
  const [qa, qb] = b.body.quotes;
  expect((await recommend(fx.t.talal, 'prc_request', r._id, { quoteId: qa._id, reason: 'الأقل سعراً' })).status).toBe(200);
  const sent = await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'send_to_finance', values: { notes: 'العرض الأقل' } });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return { r, qa: qa as { _id: string }, qb: qb as { _id: string } };
}

describe('Procurement P2 — quotes, RFQs and the comparison [PRC §3, §10.2; DECISIONS §31 Q5, Q10, Q23]', () => {
  it('every quote field is validated; no route edits or deletes a quote; only Procurement adds them, and only while it holds the file', async () => {
    const fx = await prcSetup();
    const r = await inReview(fx);
    const add = (token: string, body: Record<string, unknown>) => addQuote(token, 'prc_request', r._id, body);
    const ok = await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 50_000);
    expect(paths(await add(fx.t.talal, { ...ok, totalHalalas: 1 }))).toEqual(['totalHalalas']);
    expect(paths(await add(fx.t.talal, { ...ok, netHalalas: -1 }))).toEqual(expect.arrayContaining(['netHalalas']));
    expect(paths(await add(fx.t.talal, { ...ok, attachmentId: undefined }))).toEqual(['attachmentId']);
    expect(paths(await add(fx.t.talal, { ...ok, deliveryDays: 2.5 }))).toEqual(['deliveryDays']);
    expect(paths(await add(fx.t.talal, { ...ok, validUntil: '2026/12/01' }))).toEqual(['validUntil']);
    expect(paths(await add(fx.t.talal, { ...ok, validUntil: day(-1) }))).toEqual(['validUntil']);
    expect(paths(await add(fx.t.talal, { ...ok, supplier: { proposed: { name: 'مورد', crNumber: '12' } } }))).toEqual(['supplier.proposed.crNumber']);
    expect(paths(await add(fx.t.talal, { ...ok, supplier: { proposed: { name: 'مورد', vatNumber: '123' } } }))).toEqual(['supplier.proposed.vatNumber']);
    expect(paths(await add(fx.t.talal, { ...ok, contact: { phone: 'abc' } }))).toEqual(['contact.phone']);
    expect(paths(await add(fx.t.talal, { ...ok, supplier: { partyId: String(new Types.ObjectId()) } }))).toEqual(['supplier']);
    // A customer party is not a supplier.
    const customer = await Party.create({ legalNameAr: 'عميل تجريبي', normalizedName: normalizeArabic('عميل تجريبي'), roles: ['customer'] });
    expect(paths(await add(fx.t.talal, { ...ok, supplier: { partyId: String(customer._id) } }))).toEqual(['supplier']);
    expect(paths(await add(fx.t.talal, { ...ok, rfqId: String(new Types.ObjectId()) }))).toEqual(['rfqId']);
    expect((await add(fx.t.talal, { ...ok, price: 1 })).status).toBe(400); // strict
    // Who: the department manager, the executive and Finance never add a quote; nasser may.
    expect((await add(fx.t.khalid, ok)).status).toBe(403); // Procurement's pages are not the department's
    expect((await add(fx.t.ceo, ok)).status).toBe(403);
    expect((await add(fx.t.aziz, ok)).status).toBe(403);
    const added = await add(fx.t.talal, ok);
    expect(added.status).toBe(201);
    const q = added.body.quotes[0];
    expect(q).toMatchObject({ supplierName: 'مؤسسة ورق تجريبية', totalHalalas: 57_500, netHalalas: 50_000, vatHalalas: 7_500, active: true, lowest: true, proposed: false });
    // Append-only: no update or delete route exists.
    expect((await api(fx.t.talal).patch(`/procurement/inbox/prc_request/${r._id}/quotes/${q._id}`, { totalHalalas: 1 })).status).toBe(404);
    expect((await api(fx.t.talal).del(`/procurement/inbox/prc_request/${r._id}/quotes/${q._id}`)).status).toBe(404);
    // A correction is a new row; the old one stays, marked replaced; a replaced quote cannot be corrected twice.
    const fixed = await add(fx.t.talal, { ...(await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 48_000)), supersedesId: q._id });
    expect(fixed.status).toBe(201);
    expect(fixed.body.quotes.map((x: { active: boolean; totalHalalas: number }) => [x.active, x.totalHalalas])).toEqual([
      [false, 57_500],
      [true, 55_200],
    ]);
    expect((await add(fx.t.talal, { ...(await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 47_000)), supersedesId: q._id })).status).toBe(409);
    expect(await PrcQuote.countDocuments({ sourceId: r._id })).toBe(2);
    expect(await AuditLog.countDocuments({ resource: 'procurement.quotes' })).toBe(2);
    // While the request is «جديد» (nobody took it) quotes wait; a requester never adds quotes to his own request.
    const fresh = await sentRequest(fx.t.khalid);
    expect((await addQuote(fx.t.talal, 'prc_request', fresh._id, ok)).status).toBe(400);
    const own = await sentRequest(fx.t.nasser);
    await inboxAct(fx.t.talal, 'prc_request', own._id, { action: 'take' });
    expect((await addQuote(fx.t.nasser, 'prc_request', own._id, await quoteBody(fx.t.nasser, { partyId: String(fx.p.paper._id) }, 1000))).status).toBe(403);
  });

  it('the quotes rule: empty → one quote is enough and the file says so; with rows → fewer quotes need «مبرر الاستثناء»; the direct-purchase ceiling asks for one', async () => {
    const fx = await prcSetup();
    const r = await inReview(fx);
    const one = await addQuote(fx.t.talal, 'prc_request', r._id, await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 100_000));
    expect(one.body.rule).toMatchObject({ set: false, minQuotes: null, labelAr: 'قاعدة عدد العروض غير محددة', count: 1, short: false });
    const qid = one.body.quotes[0]._id;
    expect(paths(await recommend(fx.t.talal, 'prc_request', r._id, { quoteId: qid }))).toEqual(['reason']);
    expect((await recommend(fx.t.talal, 'prc_request', r._id, { quoteId: qid, reason: 'العرض الوحيد' })).status).toBe(200);
    // The owner gives rows: from 1,000 SAR three quotes.
    await api(fx.t.nasser).put('/procurement/settings/procurement.quoteRules', { value: [{ fromHalalas: 0, minQuotes: 1 }, { fromHalalas: 100_000, minQuotes: 3 }] });
    const tab = (await quotesOf(fx.t.talal, 'prc_request', r._id)).body;
    expect(tab.rule).toMatchObject({ set: true, minQuotes: 3, count: 1, short: true });
    const refused = await recommend(fx.t.talal, 'prc_request', r._id, { quoteId: qid, reason: 'العرض الوحيد' });
    expect(refused.status).toBe(400);
    expect(paths(refused)).toEqual(['justification']);
    const justified = await recommend(fx.t.talal, 'prc_request', r._id, { quoteId: qid, reason: 'العرض الوحيد', justification: 'مورد وحيد للصنف' });
    expect(justified.status).toBe(200);
    expect(justified.body.recommendation).toMatchObject({ justification: 'مورد وحيد للصنف', supplierName: 'مؤسسة ورق تجريبية' });
    // Under the direct-purchase ceiling one quote is enough.
    await api(fx.t.nasser).put('/procurement/settings/procurement.directPurchaseCeilingHalalas', { value: 200_000 });
    expect((await quotesOf(fx.t.talal, 'prc_request', r._id)).body.rule).toMatchObject({ minQuotes: 1, short: false });
    // Only the Procurement manager edits the rules; employees and the executive read them.
    expect((await api(fx.t.talal).put('/procurement/settings/procurement.quoteRules', { value: [] })).status).toBe(403);
    expect((await api(fx.t.nasser).put('/procurement/settings/procurement.quoteRules', { value: [{ fromHalalas: 0, minQuotes: 0 }] })).status).toBe(400);
    const settings = (await api(fx.t.ceo).get('/procurement/settings')).body.items.map((i: { key: string; provisional: boolean }) => [i.key, i.provisional]);
    expect(settings).toEqual(expect.arrayContaining([['procurement.quoteRules', true], ['procurement.directPurchaseCeilingHalalas', true]]));
  });

  it('requests for quotations: the invited suppliers, a reply date and an append-only send log marked «أُرسلت خارج النظام»', async () => {
    const fx = await prcSetup();
    const r = await inReview(fx);
    const rfqs = (token: string, body: Record<string, unknown>) => api(token).post(`/procurement/inbox/prc_request/${r._id}/rfqs`, body);
    expect(paths(await rfqs(fx.t.talal, { suppliers: [], specification: 'أوراق تغليف' }))).toEqual(['suppliers']);
    expect(paths(await rfqs(fx.t.talal, { suppliers: [{ partyId: String(fx.p.paper._id) }], specification: 'أ' }))).toEqual(['specification']);
    expect((await rfqs(fx.t.khalid, { suppliers: [{ partyId: String(fx.p.paper._id) }], specification: 'أوراق تغليف' })).status).toBe(403);
    const made = await rfqs(fx.t.talal, { suppliers: [{ partyId: String(fx.p.paper._id) }, { proposed: { name: 'مصنع كرتون مقترح' } }], specification: 'أوراق تغليف 20 كرتون', replyBy: day(5) });
    expect(made.status).toBe(201);
    const rfq = made.body.rfqs[0];
    expect(rfq).toMatchObject({ label: `${r.number}/1`, suppliers: [{ name: 'مؤسسة ورق تجريبية', proposed: false }, { name: 'مصنع كرتون مقترح', proposed: true }], sends: [] });
    const send = (body: Record<string, unknown>) => api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/rfqs/${rfq._id}/sends`, body);
    expect(paths(await send({ channel: 'fax' }))).toEqual(['channel']);
    expect(paths(await send({ channel: 'email', suppliers: [5] }))).toEqual(['suppliers']);
    const sent = await send({ channel: 'email', suppliers: [0], to: 'المسؤول عن المبيعات' });
    expect(sent.body.rfqs[0].sends).toMatchObject([{ channel: 'email', channelAr: 'البريد الإلكتروني', suppliers: [0] }]);
    await send({ channel: 'whatsapp', suppliers: [1] });
    expect((await PrcRfq.findById(rfq._id).lean())!.sends).toHaveLength(2);
    // A quote names the RFQ it answers.
    const q = await addQuote(fx.t.talal, 'prc_request', r._id, await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 10_000, { rfqId: rfq._id }));
    expect(q.body.quotes[0].rfqId).toBe(rfq._id);
  });

  it('adoption: Marketing’s ticket quotes keep their id and amount, Sales quote files become quotes with no amount — once, inventing nothing', async () => {
    const fx = await prcSetup();
    const ticket = await ticketAtProcurement(fx);
    // A quote recorded on the ticket before this module (written straight on the ticket, as M2 did).
    const legacyFile = await upload(fx.t.talal);
    const legacyId = new Types.ObjectId();
    await MktTicket.updateOne({ _id: ticket.id }, { $push: { quotes: { _id: legacyId, supplierName: 'مطبعة قديمة', amountHalalas: 330_000, attachmentId: legacyFile, deliveryDays: 9, notes: '', addedByUserId: fx.u.talal._id, addedByName: 'talal', at: new Date() } } });
    const first = (await quotesOf(fx.t.talal, 'mkt_ticket', ticket.id)).body;
    expect(first.quotes).toMatchObject([{ _id: String(legacyId), supplierName: 'مطبعة قديمة', totalHalalas: 330_000, netHalalas: null, adopted: { from: 'mkt_ticket' }, noAmount: false, proposed: true }]);
    await quotesOf(fx.t.salem, 'mkt_ticket', ticket.id);
    expect(await PrcQuote.countDocuments({ sourceType: 'mkt_ticket', sourceId: ticket.id })).toBe(1);
    // A Sales request whose quote files were attached on the Sales page before this module.
    const sale = await salesAtProcurement(fx);
    const salesFile = await upload(fx.t.talal);
    await SalesRequest.updateOne({ _id: sale.id }, { $set: { 'procurement.supplierName': 'مورد حاويات قديم', 'procurement.supplierQuoteAttachmentIds': [salesFile] } });
    const sales = (await quotesOf(fx.t.talal, 'sales_request', sale.id)).body;
    expect(sales.quotes).toMatchObject([{ supplierName: 'مورد حاويات قديم', totalHalalas: null, noAmount: true, adopted: { from: 'sales_request' } }]);
    await quotesOf(fx.t.talal, 'sales_request', sale.id);
    expect(await PrcQuote.countDocuments({ sourceType: 'sales_request', sourceId: sale.id })).toBe(1);
    // A quote with no amount cannot be recommended; Procurement enters it again with its value.
    const refused = await recommend(fx.t.talal, 'sales_request', sale.id, { quoteId: sales.quotes[0]._id, reason: 'الوحيد' });
    expect(refused.status).toBe(400);
    expect(paths(refused)).toEqual(['quoteId']);
  });

  it('Marketing’s own «إضافة عرض سعر» writes through Procurement’s store; a quote from Procurement’s page is listed on the ticket; the inbox sends the recommended one', async () => {
    const fx = await prcSetup();
    const ticket = await ticketAtProcurement(fx);
    const viaMarketing = await api(fx.t.talal).post(`/marketing/procurement/${ticket.id}/quotes`, { supplierName: 'مطبعة الشرق التجريبية', amountHalalas: 400_000, attachmentId: await upload(fx.t.talal), deliveryDays: 10 });
    expect(viaMarketing.status, JSON.stringify(viaMarketing.body)).toBe(201);
    const mktQuoteId = viaMarketing.body.quotes[0]._id;
    expect(await PrcQuote.findById(mktQuoteId).lean()).toMatchObject({ sourceType: 'mkt_ticket', supplierName: 'مطبعة الشرق التجريبية', totalHalalas: 400_000 });
    const viaPrc = await addQuote(fx.t.talal, 'mkt_ticket', ticket.id, await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 300_000));
    expect(viaPrc.status).toBe(201);
    const prcQuote = viaPrc.body.quotes.find((q: { supplierName: string }) => q.supplierName === 'مؤسسة ورق تجريبية');
    const onTicket = (await MktTicket.findById(ticket.id).lean())!.quotes.map((q) => [String(q._id), q.supplierName, q.amountHalalas]);
    expect(onTicket).toEqual([
      [mktQuoteId, 'مطبعة الشرق التجريبية', 400_000],
      [prcQuote._id, 'مؤسسة ورق تجريبية', 345_000],
    ]);
    // The recommendation picks the quote Marketing's own workflow then sends.
    expect((await recommend(fx.t.talal, 'mkt_ticket', ticket.id, { quoteId: prcQuote._id, reason: 'الأقل' })).status).toBe(200);
    const sent = await inboxAct(fx.t.talal, 'mkt_ticket', ticket.id, { action: 'send_to_finance', values: {} });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const t = (await MktTicket.findById(ticket.id).lean())!;
    expect(t.state).toBe('at_finance');
    expect(String(t.procurement?.recommendedQuoteId)).toBe(prcQuote._id);
    // Finance approves the same quote id through its inbox.
    const approved = await finStep(fx.t.aziz, 'mkt_ticket', ticket.id, 'finance_approve', { values: { quoteId: prcQuote._id } });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect((await quotesOf(fx.t.talal, 'mkt_ticket', ticket.id)).body.quotes.find((q: { _id: string }) => q._id === prcQuote._id)).toMatchObject({ approved: true, recommended: true });
  });

  it('the Sales hand-over through the inbox carries the recommended quote: supplier, files and the amount Finance reads', async () => {
    const fx = await prcSetup();
    const sale = await salesAtProcurement(fx);
    const q = await addQuote(fx.t.talal, 'sales_request', sale.id, await quoteBody(fx.t.talal, { partyId: String(fx.p.tools._id) }, 900_000));
    expect((await recommend(fx.t.talal, 'sales_request', sale.id, { quoteId: q.body.quotes[0]._id, reason: 'الوحيد' })).status).toBe(200);
    const file = (await api(fx.t.talal).get(`/procurement/inbox/sales_request/${sale.id}`)).body;
    const handOver = file.actions.find((a: { code: string }) => a.code === 'procurement_to_finance');
    expect(handOver.fields.map((f: { key: string }) => f.key)).toEqual(['notes']);
    expect((await inboxAct(fx.t.talal, 'sales_request', sale.id, { action: 'procurement_to_finance', values: { notes: 'جاهز' } })).status).toBe(200);
    const s = (await SalesRequest.findById(sale.id).lean())!;
    expect(s.state).toBe('at_finance');
    expect(String(s.procurement?.supplierPartyId)).toBe(String(fx.p.tools._id));
    expect(s.procurement?.supplierName).toBe('شركة عدد تجريبية');
    expect(s.procurement?.supplierQuoteAttachmentIds?.map(String)).toEqual([q.body.quotes[0].attachmentId]);
    const row = (await api(fx.t.aziz).get('/finance/inbox?source=sales_request')).body.items.find((x: { sourceId: string }) => x.sourceId === sale.id);
    expect(row.sourceAmountHalalas ?? row.amountHalalas).toBe(1_035_000);
  });
});

describe('Procurement P2 — the hand-over to Finance and Finance’s decision [PRC §4, §10.3; FIN §11, §12; DECISIONS §31 Q7, Q8]', () => {
  it('a recommendation is needed; staff prepare, the Procurement manager sends; Finance reads one approval-only file under the request’s number', async () => {
    const fx = await prcSetup();
    const r = await inReview(fx);
    const file = async (token: string) => (await api(token).get(`/procurement/inbox/prc_request/${r._id}`)).body;
    expect((await file(fx.t.talal)).actions.map((a: { code: string }) => a.code)).not.toContain('send_to_finance');
    expect((await file(fx.t.nasser)).actions.map((a: { code: string }) => a.code)).toContain('send_to_finance');
    expect((await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'send_to_finance', values: {} })).status).toBe(400); // no recommendation yet
    const q = await addQuote(fx.t.talal, 'prc_request', r._id, await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 100_000));
    await recommend(fx.t.talal, 'prc_request', r._id, { quoteId: q.body.quotes[0]._id, reason: 'الوحيد' });
    expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'send_to_finance', values: {} })).status).toBe(403);
    const sent = await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'send_to_finance', values: { notes: 'عرض واحد' } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ state: 'at_finance', stateAr: 'بانتظار اعتماد المالية', phase: 'at_finance' });
    expect(await StageLog.countDocuments({ recordType: 'prc_request', recordId: r._id, toState: 'at_finance' })).toBe(1);
    // Finance: one file, kind approval_only, the request's number and the recommended total; told on arrival.
    const row = (await api(fx.t.shahad).get('/finance/inbox?source=prc_request')).body.items[0];
    expect(row).toMatchObject({ number: r.number, kind: 'approval_only' });
    // ERP-011: the request's «متوسط» reaches Finance as «عادي», a code of Finance's own table.
    expect(row.priority).toBe('normal');
    expect(Object.values(PRC_TO_FIN_PRIORITY).every((p) => (FIN_PRIORITIES as readonly string[]).includes(p))).toBe(true);
    expect(row.sourceAmountHalalas ?? row.amountHalalas).toBe(115_000);
    expect(await Notification.countDocuments({ type: 'procurement.request.sent_to_finance', userId: fx.u.aziz._id })).toBe(1);
    const fin = (await api(fx.t.aziz).get(`/finance/cases/prc_request/${r._id}`)).body;
    expect(fin.facts.map((f: { labelAr: string }) => f.labelAr)).toEqual(expect.arrayContaining(['العرض الموصى به', 'سبب التوصية', 'عدد العروض', 'القسم مقدم الطلب']));
    // The department reads the comparison without editing it; Finance reads the request's files.
    const dept = (await api(fx.t.khalid).get(`/procurement/requests/${r._id}`)).body;
    expect(dept.comparison).toMatchObject([{ supplierName: 'مؤسسة ورق تجريبية', totalHalalas: 115_000, recommended: true }]);
    expect((await api(fx.t.khalid).get(`/procurement/inbox/prc_request/${r._id}/quotes`)).status).toBe(403);
    // While at Finance nothing is added; the department may still withdraw.
    expect((await addQuote(fx.t.talal, 'prc_request', r._id, await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 1))).status).toBe(400);
  });

  it('no Procurement user approves: 403 on every door; the Finance manager approves the recommended quote or another one with a reason', async () => {
    const fx = await prcSetup();
    const { r, qa, qb } = await atFinance(fx);
    for (const token of [fx.t.talal, fx.t.nasser]) {
      expect((await inboxAct(token, 'prc_request', r._id, { action: 'finance_approve', values: {} })).status).toBe(403);
      expect((await finStep(token, 'prc_request', r._id, 'finance_approve')).status).toBe(403);
    }
    expect((await finStep(fx.t.khalid, 'prc_request', r._id, 'finance_approve')).status).toBe(403);
    expect((await finStep(fx.t.shahad, 'prc_request', r._id, 'finance_approve')).status).toBe(403); // a Finance employee reviews, the manager approves
    // Another quote than the recommended one needs Finance's reason.
    expect(paths(await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_approve', { values: { quoteId: qb._id } }))).toEqual(['otherQuoteReason']);
    const approved = await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_approve', { values: { quoteId: qb._id, otherQuoteReason: 'التوريد أسرع' } });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const d = (await PrcRequest.findById(r._id).lean())!;
    expect(d.state).toBe('approved');
    expect(d.finance).toMatchObject({ decision: 'approved', approvedHalalas: 138_000, supplierName: 'شركة عدد تجريبية' });
    expect(String(d.finance?.approvedQuoteId)).toBe(qb._id);
    expect(String(d.finance?.partyId)).toBe(String(fx.p.tools._id));
    expect((await quotesOf(fx.t.talal, 'prc_request', r._id)).body.quotes.find((q: { _id: string }) => q._id === qb._id)).toMatchObject({ approved: true });
    // The department and the buyer are told; the Finance file shows the decision.
    expect(await Notification.countDocuments({ type: 'procurement.request.finance_decided', userId: fx.u.khalid._id })).toBe(1);
    expect(await Notification.countDocuments({ type: 'procurement.request.finance_decided', userId: fx.u.talal._id })).toBe(1);
    expect((await FinCase.findOne({ sourceType: 'prc_request', sourceId: r._id }).lean())!.finState).toBe('approved');
    expect(qa).toBeTruthy();
  });

  it('the authority matrix: above a ceiling the executive decides; the requester, the sender and whoever entered quotes never decide (assertFinanceStep)', async () => {
    const fx = await prcSetup();
    await setSetting('finance.authorityMatrix', [{ kinds: ['prc_request'], ceilingHalalas: 50_000, role: 'finance_manager' }], SYSTEM_ACTOR);
    const { r } = await atFinance(fx);
    const refused = await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_approve');
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toContain('الإدارة التنفيذية');
    expect((await finStep(fx.t.ceo, 'prc_request', r._id, 'finance_approve')).status).toBe(200);
    // salem holds a Finance role too: after entering a quote he cannot decide the file.
    await setSetting('finance.authorityMatrix', [], SYSTEM_ACTOR);
    await User.updateOne({ _id: fx.u.salem._id }, { $push: { roles: { role: 'finance_manager' } } });
    const salem = await loginAs(fx.u.salem.email);
    const r2 = await inReview(fx);
    const q = await addQuote(fx.t.salem, 'prc_request', r2._id, await quoteBody(fx.t.salem, { partyId: String(fx.p.paper._id) }, 1000));
    expect(q.status).toBe(201);
    await recommend(fx.t.talal, 'prc_request', r2._id, { quoteId: q.body.quotes[0]._id, reason: 'الوحيد' });
    await inboxAct(fx.t.nasser, 'prc_request', r2._id, { action: 'send_to_finance', values: {} });
    const blocked = await finStep(salem, 'prc_request', r2._id, 'finance_approve');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.message).toContain('فصل المهام');
  });

  it('Finance returns the request to Procurement (not to the department), which completes and sends it again; a rejection needs a reason', async () => {
    const fx = await prcSetup();
    const { r } = await atFinance(fx);
    expect(paths(await finStep(fx.t.shahad, 'prc_request', r._id, 'finance_return'))).toEqual(['reason']);
    expect((await finStep(fx.t.shahad, 'prc_request', r._id, 'finance_return', { reason: 'أرفقوا عرضاً ثالثاً' })).status).toBe(200);
    const d = (await PrcRequest.findById(r._id).lean())!;
    expect(d).toMatchObject({ state: 'needs_info', completion: { askedBy: 'finance', reason: 'أرفقوا عرضاً ثالثاً' } });
    // The department has no «الرد على طلب الاستكمال» — the question is Procurement's.
    expect((await api(fx.t.khalid).get(`/procurement/requests/${r._id}`)).body.actions.map((a: { code: string }) => a.code)).toEqual(['withdraw']);
    expect(await Notification.countDocuments({ type: 'procurement.request.finance_returned', userId: fx.u.talal._id })).toBe(1);
    const toFinance = (await api(fx.t.talal).get('/procurement/to-finance?view=returned')).body;
    expect(toFinance.items.map((x: { number: string }) => x.number)).toEqual([r.number]);
    // Quotes may be added again; the manager sends it back.
    expect((await addQuote(fx.t.talal, 'prc_request', r._id, await quoteBody(fx.t.talal, { proposed: { name: 'مورد ثالث' } }, 130_000))).status).toBe(201);
    expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'resubmit', values: {} })).status).toBe(403);
    expect((await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'resubmit', values: {} })).status).toBe(200);
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('at_finance');
    expect(paths(await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_reject'))).toEqual(['reason']);
    expect((await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_reject', { reason: 'لا توجد ميزانية' })).status).toBe(200);
    expect((await PrcRequest.findById(r._id).lean())!).toMatchObject({ state: 'rejected', finance: { decision: 'rejected', rejectionReason: 'لا توجد ميزانية' } });
    expect((await api(fx.t.talal).get('/procurement/to-finance?view=decided')).body.items).toHaveLength(1);
  });

  it('a proposed supplier must become a party before approval: «طلب إضافة مورد», Finance adds the party, the quotes link by themselves', async () => {
    const fx = await prcSetup();
    const r = await inReview(fx);
    const q = await addQuote(fx.t.talal, 'prc_request', r._id, await quoteBody(fx.t.talal, { proposed: { name: 'مؤسسة الأكياس الجديدة' } }, 80_000));
    await recommend(fx.t.talal, 'prc_request', r._id, { quoteId: q.body.quotes[0]._id, reason: 'الوحيد' });
    await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'send_to_finance', values: {} });
    expect((await api(fx.t.aziz).get('/finance/inbox?source=prc_request')).body.items[0].flags).toContain('supplier_proposed');
    const refused = await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_approve');
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('طلب إضافة مورد');
    // Procurement asks; only Finance decides.
    const asked = await api(fx.t.talal).post('/procurement/supplier-requests', { name: 'مؤسسة الأكياس الجديدة', crNumber: '1010000099' });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect((await api(fx.t.talal).post('/procurement/supplier-requests', { name: 'مؤسسة الأكياس الجديدة' })).status).toBe(409); // one pending per name
    expect((await api(fx.t.talal).post('/procurement/supplier-requests', { name: 'مورد بسجل مستخدم', crNumber: '1010000011' })).status).toBe(409); // a party has that number
    expect((await api(fx.t.khalid).post('/procurement/supplier-requests', { name: 'مورد' })).status).toBe(403);
    expect(await Notification.countDocuments({ type: 'procurement.supplier.requested', userId: fx.u.shahad._id })).toBe(1);
    expect((await api(fx.t.talal).post(`/procurement/supplier-requests/${asked.body._id}/decision`, { decision: 'rejected', reason: 'لا' })).status).toBe(403);
    const party = await Party.create({ legalNameAr: 'مؤسسة الأكياس الجديدة', normalizedName: normalizeArabic('مؤسسة الأكياس الجديدة'), roles: ['supplier'], crNumber: '1010000099' });
    expect((await api(fx.t.shahad).post(`/procurement/supplier-requests/${asked.body._id}/decision`, { decision: 'added', partyId: String(party._id) })).status).toBe(200);
    expect((await PrcSupplierRequest.findById(asked.body._id).lean())!.state).toBe('added');
    expect(await Notification.countDocuments({ type: 'procurement.supplier.decided', userId: fx.u.talal._id })).toBe(1);
    // The quote now resolves to the party — nothing was edited on it.
    const tab = (await quotesOf(fx.t.talal, 'prc_request', r._id)).body;
    expect(tab.quotes[0]).toMatchObject({ partyId: String(party._id), proposed: false });
    expect((await PrcQuote.findById(tab.quotes[0]._id).lean())!.supplier.partyId).toBeNull();
    expect((await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_approve')).status).toBe(200);
    expect(String((await PrcRequest.findById(r._id).lean())!.finance?.partyId)).toBe(String(party._id));
  });
});

describe('Procurement P2 — suppliers seen from Procurement [PRC §3; DECISIONS §31 Q8, §29 Q9]', () => {
  it('the list and the page: identity only, never bank data; Procurement keeps its own profile; departments see nothing', async () => {
    const fx = await prcSetup();
    await Party.updateOne({ _id: fx.p.paper._id }, { $set: { bank: { bankName: 'بنك تجريبي للاختبار', accountName: 'حساب', ibanEnc: 'x', ibanLast4: '7319' } } });
    const list = await api(fx.t.talal).get('/procurement/suppliers');
    expect(list.status).toBe(200);
    expect(list.body.items.map((s: { legalNameAr: string }) => s.legalNameAr).sort()).toEqual(['شركة عدد تجريبية', 'مؤسسة ورق تجريبية']);
    expect((await api(fx.t.aziz).get('/procurement/suppliers')).status).toBe(200);
    expect((await api(fx.t.ceo).get('/procurement/suppliers')).status).toBe(200);
    expect((await api(fx.t.khalid).get('/procurement/suppliers')).status).toBe(403);
    const page = (await api(fx.t.talal).get(`/procurement/suppliers/${fx.p.paper._id}`)).body;
    for (const token of [fx.t.talal, fx.t.aziz]) {
      const body = JSON.stringify((await api(token).get(`/procurement/suppliers/${fx.p.paper._id}`)).body);
      for (const secret of ['bank', 'iban', '7319', 'بنك تجريبي للاختبار']) expect(body).not.toContain(secret);
    }
    expect(page.party.legalNameAr).toBe('مؤسسة ورق تجريبية');
    const put = (token: string, body: Record<string, unknown>) => api(token).put(`/procurement/suppliers/${fx.p.paper._id}/profile`, body);
    expect(paths(await put(fx.t.talal, { supplies: ['furniture'] }))).toEqual(['supplies']);
    expect(paths(await put(fx.t.talal, { contacts: [{ email: 'not-an-email' }] }))).toEqual(['contacts.0.email']);
    expect((await put(fx.t.ceo, { supplies: ['supplies'] })).status).toBe(403);
    expect((await put(fx.t.aziz, { supplies: ['supplies'] })).status).toBe(403);
    const saved = await put(fx.t.talal, { supplies: ['supplies'], contacts: [{ name: 'مسؤول المبيعات', role: 'مبيعات' }], deliveryNotes: 'يورد خلال أسبوع' });
    expect(saved.status).toBe(200);
    expect(saved.body.profile).toMatchObject({ supplies: [{ code: 'supplies', nameAr: 'مواد تشغيلية' }], deliveryNotes: 'يورد خلال أسبوع' });
    expect((await api(fx.t.talal).get('/procurement/suppliers?supplies=supplies')).body.items.map((s: { legalNameAr: string }) => s.legalNameAr)).toEqual(['مؤسسة ورق تجريبية']);
    expect(await AuditLog.countDocuments({ resource: 'procurement.suppliers' })).toBe(1);
  });

  it('«صفحة تحويل الطلبات للمالية»: ready, waiting, returned and decided over the three sources, each once', async () => {
    const fx = await prcSetup();
    const ready = await inReview(fx);
    const q = await addQuote(fx.t.talal, 'prc_request', ready._id, await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 1000));
    await recommend(fx.t.talal, 'prc_request', ready._id, { quoteId: q.body.quotes[0]._id, reason: 'الوحيد' });
    const { r: waiting } = await atFinance(fx);
    const view = async (v: string) => (await api(fx.t.talal).get(`/procurement/to-finance?view=${v}`)).body;
    expect((await view('ready')).items.map((x: { number: string }) => x.number)).toEqual([ready.number]);
    expect((await view('waiting')).items.map((x: { number: string }) => x.number)).toEqual([waiting.number]);
    expect((await view('ready')).counts).toMatchObject({ ready: 1, waiting: 1, returned: 0, decided: 0 });
    expect((await view('ready')).items[0].recommendation).toMatchObject({ supplierName: 'مؤسسة ورق تجريبية', totalHalalas: 1150 });
    expect((await api(fx.t.khalid).get('/procurement/to-finance?view=ready')).status).toBe(403);
    expect((await api(fx.t.ceo).get('/procurement/to-finance?view=ready')).status).toBe(200);
    expect(await PrcCase.countDocuments({ sourceType: 'prc_request' })).toBe(2);
  });
});
