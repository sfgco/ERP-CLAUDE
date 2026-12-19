import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { User } from '../../core/auth/model';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { loginAs } from '../../test/helpers';
import { MktTicket } from '../marketing/model';
import { SalesRequest, SalesRequestAction } from '../sales/requests.model';
import { OpsContainer, OpsContainerMovement } from '../ops/model';
import { day, inboxAct, prcApi as api, prcSetup, salesAtProcurement, sentRequest, ticketAtProcurement, upload, type PrcFx } from '../../test/prcFixtures';
import { PrcCase, PrcRequest } from './model';
import { PrcOrder, PrcOrderVersion, PrcReceipt } from './orders.model';
import { runSupplyAlerts } from './orders.service';

/**
 * Procurement P3 [PRC §5, §10.4; SAL §6.1; MKT §10.2; OPS §2.3, §4; DECISIONS §31 Q9–Q12, Q17–Q19]: the purchase order
 * issued from what Finance approved, its versions and sends, supply states, receipts, returns and confirmation, the
 * Operations registry fed from the order's container lines, the source workflows following the order, and the alerts.
 */
const paths = (res: { body: { error?: { details?: { path: string }[] } } }) => (res.body.error?.details ?? []).map((d) => d.path).sort();
const addQuote = (token: string, type: string, id: string, body: Record<string, unknown>) => api(token).post(`/procurement/inbox/${type}/${id}/quotes`, body);
const recommend = (token: string, type: string, id: string, body: Record<string, unknown>) => api(token).post(`/procurement/inbox/${type}/${id}/recommendation`, body);
const finStep = (token: string, type: string, id: string, action: string, extra: Record<string, unknown> = {}) => api(token).post(`/finance/cases/${type}/${id}/actions`, { action, ...extra });
const issue = (token: string, type: string, id: string, body: Record<string, unknown>) => api(token).post(`/procurement/inbox/${type}/${id}/order`, body);
const order = (token: string, id: string) => api(token).get(`/procurement/orders/${id}`);
const orderPost = (token: string, id: string, path: string, body: Record<string, unknown> = {}) => api(token).post(`/procurement/orders/${id}/${path}`, body);

async function quoteBody(token: string, supplier: Record<string, unknown>, net: number, extra: Record<string, unknown> = {}) {
  return { supplier, netHalalas: net, vatRateBp: 1500, vatHalalas: Math.round(net * 0.15), totalHalalas: net + Math.round(net * 0.15), deliveryDays: 7, validUntil: day(30), attachmentId: await upload(token), ...extra };
}
/** khalid's twenty cartons, talal the buyer, the paper party's quote (1,150 SAR) approved by aziz. */
async function approvedRequest(fx: PrcFx, extra: Record<string, unknown> = {}) {
  const r = await sentRequest(fx.t.khalid, extra);
  expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'take' })).status).toBe(200);
  const q = await addQuote(fx.t.talal, 'prc_request', r._id, await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 100_000));
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  expect((await recommend(fx.t.talal, 'prc_request', r._id, { quoteId: q.body.quotes[0]._id, reason: 'الوحيد' })).status).toBe(200);
  expect((await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'send_to_finance', values: {} })).status).toBe(200);
  const ok = await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_approve');
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  return r;
}
/** The order body for the twenty cartons: 20 × 50 SAR + 15% = 1,150 SAR — exactly what Finance approved. */
const orderBody = (extra: Record<string, unknown> = {}) => ({
  lines: [{ description: 'أوراق تغليف للحاويات', quantity: 20, unit: 'كرتون', unitPriceHalalas: 5_000 }],
  vatRatePercent: 15,
  expectedDeliveryDate: day(7),
  deliveryPlace: 'مستودع تجريبي',
  ...extra,
});
async function issued(fx: PrcFx, extra: Record<string, unknown> = {}) {
  const r = await approvedRequest(fx);
  const res = await issue(fx.t.nasser, 'prc_request', r._id, orderBody(extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { r, o: res.body as { _id: string; number: string; lines: { _id: string }[] } };
}
const receipt = async (token: string, lines: { lineId: string; received: number; rejected?: number }[], extra: Record<string, unknown> = {}) => ({
  receivedAt: day(0),
  lines: lines.map((l) => ({ rejected: 0, ...l })),
  documentAttachmentIds: [await upload(token)],
  ...extra,
});

describe('Procurement P3 — the purchase order [PRC §5; DECISIONS §31 Q9, Q10]', () => {
  it('no order before Finance approves, above its figure, by anyone but the Procurement manager, or twice; the issued order is the snapshot of version 1', async () => {
    const fx = await prcSetup();
    // Before approval: the draft says so and the order is refused.
    const early = await sentRequest(fx.t.khalid);
    await inboxAct(fx.t.talal, 'prc_request', early._id, { action: 'take' });
    expect((await api(fx.t.nasser).get(`/procurement/inbox/prc_request/${early._id}/order-draft`)).body).toMatchObject({ approved: false, can: false });
    expect((await issue(fx.t.nasser, 'prc_request', early._id, orderBody())).status).toBe(400);
    const r = await approvedRequest(fx);
    const draft = (await api(fx.t.nasser).get(`/procurement/inbox/prc_request/${r._id}/order-draft`)).body;
    expect(draft).toMatchObject({ approved: true, partyId: String(fx.p.paper._id), supplierName: 'مؤسسة ورق تجريبية', amountHalalas: 115_000, registryAllowed: true, can: true, lines: [{ description: 'أوراق تغليف للحاويات', quantity: 20, unit: 'كرتون' }] });
    expect((await api(fx.t.talal).get(`/procurement/inbox/prc_request/${r._id}`)).body.can.issueOrder).toBe(false);
    expect((await api(fx.t.nasser).get(`/procurement/inbox/prc_request/${r._id}`)).body.can.issueOrder).toBe(true);
    // Validation.
    expect(paths(await issue(fx.t.nasser, 'prc_request', r._id, orderBody({ lines: [] })))).toEqual(['lines']);
    expect(paths(await issue(fx.t.nasser, 'prc_request', r._id, orderBody({ expectedDeliveryDate: '2026/12/01' })))).toEqual(['expectedDeliveryDate']);
    expect(paths(await issue(fx.t.nasser, 'prc_request', r._id, orderBody({ deliveryPlace: '' })))).toEqual(['deliveryPlace']);
    expect(paths(await issue(fx.t.nasser, 'prc_request', r._id, orderBody({ lines: [{ description: 'ورق', quantity: 0, unit: 'كرتون', unitPriceHalalas: 5_000 }] })))).toEqual(['lines.0.quantity']);
    expect(paths(await issue(fx.t.nasser, 'prc_request', r._id, orderBody({ lines: [{ description: 'ورق', quantity: 1, unit: 'كرتون', unitPriceHalalas: 5_000, registryType: 'نوع غير معروف' }] })))).toEqual(['lines.0.registryType']);
    expect((await issue(fx.t.nasser, 'prc_request', r._id, { ...orderBody(), price: 1 })).status).toBe(400); // strict
    // Above what Finance approved: refused.
    const above = await issue(fx.t.nasser, 'prc_request', r._id, orderBody({ lines: [{ description: 'ورق', quantity: 21, unit: 'كرتون', unitPriceHalalas: 5_000 }] }));
    expect(above.status).toBe(400);
    expect(paths(above)).toEqual(['lines']);
    // Who: the buyer (staff), the department, Finance and the executive never issue.
    for (const token of [fx.t.talal, fx.t.khalid, fx.t.aziz, fx.t.ceo]) expect((await issue(token, 'prc_request', r._id, orderBody())).status).toBe(403);
    const made = await issue(fx.t.nasser, 'prc_request', r._id, orderBody({ paymentTerms: 'بعد الاستلام' }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const o = made.body;
    expect(o.number).toMatch(/^PO-\d{4}-\d{5}$/);
    expect(o).toMatchObject({ version: 1, sourceNumber: r.number, supplierName: 'مؤسسة ورق تجريبية', totalHalalas: 115_000, netHalalas: 100_000, vatHalalas: 15_000, approvedHalalas: 115_000, supplyState: 'awaiting_supply', displayAr: 'بانتظار التوريد', receivedPercent: 0 });
    expect(o.supplier).toMatchObject({ legalNameAr: 'مؤسسة ورق تجريبية', crNumber: '1010000011' });
    expect(await PrcOrderVersion.countDocuments({ orderId: o._id })).toBe(1);
    // The request follows: «بانتظار التوريد»; the department is told and sees the order on its page.
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('awaiting_supply');
    expect(await Notification.countDocuments({ type: 'procurement.order.issued', userId: fx.u.khalid._id })).toBe(1);
    expect((await api(fx.t.khalid).get(`/procurement/requests/${r._id}`)).body.order).toMatchObject({ number: o.number, supplyState: 'awaiting_supply' });
    expect((await api(fx.t.talal).get(`/procurement/inbox/prc_request/${r._id}`)).body.order).toMatchObject({ number: o.number });
    // One order per source; no route edits or deletes an order.
    expect((await issue(fx.t.nasser, 'prc_request', r._id, orderBody())).status).toBe(400);
    expect((await api(fx.t.nasser).patch(`/procurement/orders/${o._id}`, { totalHalalas: 1 })).status).toBe(404);
    expect((await api(fx.t.nasser).del(`/procurement/orders/${o._id}`)).status).toBe(404);
    expect(await AuditLog.countDocuments({ resource: 'procurement.orders', action: 'create' })).toBe(1);
    // The document: the snapshot, the source's number as «مرجع الطلب», no bank data.
    const doc = await api(fx.t.talal).get(`/procurement/orders/${o._id}/document`);
    expect(doc.status).toBe(200);
    expect(doc.text).toContain(o.number);
    expect(doc.text).toContain(`مرجع الطلب: ${r.number}`);
    expect(doc.text).not.toContain('IBAN');
  });

  it('a supplier that is not a party gets no order (Marketing’s free-text quote); a Sales container sale never orders into the Operations registry', async () => {
    const fx = await prcSetup();
    const ticket = await ticketAtProcurement(fx);
    const viaMarketing = await api(fx.t.talal).post(`/marketing/procurement/${ticket.id}/quotes`, { supplierName: 'مطبعة الشرق التجريبية', amountHalalas: 400_000, attachmentId: await upload(fx.t.talal), deliveryDays: 10 });
    expect(viaMarketing.status).toBe(201);
    expect((await inboxAct(fx.t.talal, 'mkt_ticket', ticket.id, { action: 'send_to_finance', values: {} })).status).toBe(200);
    expect((await finStep(fx.t.aziz, 'mkt_ticket', ticket.id, 'finance_approve')).status).toBe(200);
    const draft = (await api(fx.t.nasser).get(`/procurement/inbox/mkt_ticket/${ticket.id}/order-draft`)).body;
    expect(draft).toMatchObject({ approved: true, partyId: null, can: false, registryAllowed: false });
    const refused = await issue(fx.t.nasser, 'mkt_ticket', ticket.id, orderBody({ lines: [{ description: 'لوحات', quantity: 4, unit: 'لوحة', unitPriceHalalas: 50_000 }] }));
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('سجل الأطراف');
    // Sales: the containers of a sale go to the customer.
    const sale = await salesAtProcurement(fx);
    const q = await addQuote(fx.t.talal, 'sales_request', sale.id, await quoteBody(fx.t.talal, { partyId: String(fx.p.tools._id) }, 900_000));
    await recommend(fx.t.talal, 'sales_request', sale.id, { quoteId: q.body.quotes[0]._id, reason: 'الوحيد' });
    expect((await inboxAct(fx.t.talal, 'sales_request', sale.id, { action: 'procurement_to_finance', values: { notes: 'جاهز' } })).status).toBe(200);
    const approved = await finStep(fx.t.aziz, 'sales_request', sale.id, 'finance_approve');
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect((await api(fx.t.nasser).get(`/procurement/inbox/sales_request/${sale.id}/order-draft`)).body).toMatchObject({ approved: true, partyId: String(fx.p.tools._id), amountHalalas: 1_035_000, registryAllowed: false, containerTypes: [] });
    const registry = await issue(fx.t.nasser, 'sales_request', sale.id, orderBody({ lines: [{ description: 'حاويات 1100 لتر', quantity: 30, unit: 'حاوية', unitPriceHalalas: 30_000, registryType: 'حاويات النفايات' }] }));
    expect(registry.status).toBe(400);
    expect(paths(registry)).toEqual(['lines.0.registryType']);
  });

  it('an amendment is a new version with its reason, never above Finance’s figure, never below what arrived; sends are logged per version', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx);
    const lineId = o.lines[0]._id;
    const amend = (token: string, body: Record<string, unknown>) => orderPost(token, o._id, 'amend', body);
    expect(paths(await amend(fx.t.nasser, { ...orderBody({ lines: [{ lineId, description: 'أوراق تغليف للحاويات', quantity: 20, unit: 'كرتون', unitPriceHalalas: 5_000 }] }) }))).toEqual(['reason']);
    expect((await amend(fx.t.talal, { ...orderBody(), reason: 'تأخير' })).status).toBe(403);
    const above = await amend(fx.t.nasser, { ...orderBody({ lines: [{ lineId, description: 'أوراق تغليف للحاويات', quantity: 20, unit: 'كرتون', unitPriceHalalas: 6_000 }] }), reason: 'رفع السعر' });
    expect(above.status).toBe(400);
    expect(above.body.error.message).toContain('يلزم اعتماد جديد من المالية');
    // A send is logged by Procurement (staff included), marked as sent outside the system.
    expect(paths(await orderPost(fx.t.talal, o._id, 'sends', { channel: 'fax' }))).toEqual(['channel']);
    expect((await orderPost(fx.t.khalid, o._id, 'sends', { channel: 'email' })).status).toBe(403);
    expect((await orderPost(fx.t.talal, o._id, 'sends', { channel: 'email', to: 'المورد' })).status).toBe(200);
    // A first delivery of 8, then the amendment: 10 cartons, a later day.
    expect((await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId, received: 8 }]))).status).toBe(201);
    const below = await amend(fx.t.nasser, { ...orderBody({ lines: [{ lineId, description: 'أوراق تغليف للحاويات', quantity: 5, unit: 'كرتون', unitPriceHalalas: 5_000 }] }), reason: 'تخفيض' });
    expect(paths(below)).toEqual(['lines.0.quantity']);
    const removed = await amend(fx.t.nasser, { ...orderBody({ lines: [{ description: 'بند آخر', quantity: 1, unit: 'قطعة', unitPriceHalalas: 1_000 }] }), reason: 'تغيير' });
    expect(paths(removed)).toEqual(['lines']);
    const ok = await amend(fx.t.nasser, { ...orderBody({ expectedDeliveryDate: day(9), lines: [{ lineId, description: 'أوراق تغليف للحاويات', quantity: 10, unit: 'كرتون', unitPriceHalalas: 5_000 }] }), reason: 'المورد يوفر عشرة فقط' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ version: 2, totalHalalas: 57_500, expectedDeliveryDate: day(9), supplyState: 'partially_received' });
    expect(ok.body.versions.map((v: { version: number; totalHalalas: number; reason: string }) => [v.version, v.totalHalalas, v.reason])).toEqual([
      [1, 115_000, ''],
      [2, 57_500, 'المورد يوفر عشرة فقط'],
    ]);
    expect(ok.body.sends).toMatchObject([{ version: 1, channelAr: 'البريد الإلكتروني' }]);
    // The line keeps its id across versions: the 8 received count against the new 10.
    expect(ok.body.lines).toMatchObject([{ _id: lineId, quantity: 10, accepted: 8, remaining: 2 }]);
    // Lowering to what arrived finishes the order.
    const done = await amend(fx.t.nasser, { ...orderBody({ lines: [{ lineId, description: 'أوراق تغليف للحاويات', quantity: 8, unit: 'كرتون', unitPriceHalalas: 5_000 }] }), reason: 'الاكتفاء بالمستلم' });
    expect(done.body).toMatchObject({ version: 3, supplyState: 'received' });
    expect((await PrcRequest.findById((await PrcOrder.findById(o._id).lean())!.sourceId).lean())!.state).toBe('received');
    expect((await amend(fx.t.nasser, { ...orderBody(), reason: 'بعد الاستلام' })).status).toBe(400);
    expect(await PrcOrderVersion.countDocuments({ orderId: o._id })).toBe(3);
  });
});

describe('Procurement P3 — supply, receipts, returns and confirmation [PRC §5, §10.4; DECISIONS §31 Q11, Q12, Q19]', () => {
  it('supply states follow the receipt rows: in supply, partial, received; a refusal at the door is not received; over-receipt is refused; rows are append-only', async () => {
    const fx = await prcSetup();
    const { r, o } = await issued(fx);
    const lineId = o.lines[0]._id;
    expect((await orderPost(fx.t.khalid, o._id, 'start')).status).toBe(403);
    const started = await orderPost(fx.t.talal, o._id, 'start', { note: 'أكد المورد' });
    expect(started.status).toBe(200);
    expect(started.body.supplyState).toBe('in_supply');
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('in_supply');
    expect((await orderPost(fx.t.talal, o._id, 'start')).status).toBe(400);
    // Validation: the document is required, the day is not in the future, the line belongs to the order.
    expect(paths(await orderPost(fx.t.talal, o._id, 'receipts', { ...(await receipt(fx.t.talal, [{ lineId, received: 5 }])), documentAttachmentIds: [] }))).toEqual(['documentAttachmentIds']);
    expect(paths(await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId, received: 5 }], { receivedAt: day(2) })))).toEqual(['receivedAt']);
    expect(paths(await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId: String(fx.p.paper._id), received: 5 }])))).toEqual(['lines.0.lineId']);
    expect(paths(await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId, received: 5, rejected: 6 }])))).toEqual(['lines.0.rejected']);
    expect(paths(await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId, received: 21 }])))).toEqual(['lines.0.received']);
    // Who: Procurement records; the department, Finance and the executive do not.
    for (const token of [fx.t.khalid, fx.t.aziz, fx.t.ceo]) expect((await orderPost(token, o._id, 'receipts', await receipt(token, [{ lineId, received: 5 }]))).status).toBe(403);
    // 12 arrive, 2 refused at the door: 10 accepted.
    const first = await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId, received: 12, rejected: 2 }], { notes: 'كرتونان تالفان' }));
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body).toMatchObject({ supplyState: 'partially_received', receivedPercent: 50, lines: [{ received: 12, accepted: 10, rejected: 2, returned: 0, net: 10, remaining: 10 }] });
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('partially_received');
    expect(await Notification.countDocuments({ type: 'procurement.receipt.recorded', userId: fx.u.aziz._id })).toBe(1);
    expect(await Notification.countDocuments({ type: 'procurement.receipt.recorded', userId: fx.u.khalid._id })).toBe(1);
    expect(paths(await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId, received: 11 }])))).toEqual(['lines.0.received']);
    // The rest: received.
    const second = await orderPost(fx.t.salem, o._id, 'receipts', await receipt(fx.t.salem, [{ lineId, received: 10 }]));
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ supplyState: 'received', receivedPercent: 100, can: { receive: false } });
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('received');
    expect((await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId, received: 1 }]))).status).toBe(400);
    // Append-only: no route edits or deletes a receipt.
    const rid = second.body.receipts[1]._id;
    expect((await api(fx.t.talal).patch(`/procurement/orders/${o._id}/receipts/${rid}`, { received: 1 })).status).toBe(404);
    expect((await api(fx.t.talal).del(`/procurement/orders/${o._id}/receipts/${rid}`)).status).toBe(404);
    expect(await PrcReceipt.countDocuments({ orderId: o._id })).toBe(2);
    expect(await AuditLog.countDocuments({ resource: 'procurement.receipts' })).toBe(2);
    // The supply page: Procurement and the executive; never the department.
    expect((await api(fx.t.khalid).get('/procurement/supply')).status).toBe(403);
    const list = (await api(fx.t.ceo).get('/procurement/supply?view=received')).body;
    expect(list.items.map((x: { number: string }) => x.number)).toEqual([o.number]);
    expect(list.counts).toMatchObject({ received: 1, open: 0, late: 0 });
  });

  it('a return lowers what is held, needs its reason and document, tells Finance, and moves a received request back to «استلام جزئي»', async () => {
    const fx = await prcSetup();
    const { r, o } = await issued(fx);
    const lineId = o.lines[0]._id;
    await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId, received: 20 }]));
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('received');
    const ret = async (extra: Record<string, unknown>) => ({ returnedAt: day(0), reason: 'defective', lines: [{ lineId, quantity: 3 }], documentAttachmentIds: [await upload(fx.t.talal)], ...extra });
    expect(paths(await orderPost(fx.t.talal, o._id, 'returns', await ret({ reason: 'other' })))).toEqual(['reasonNote']);
    expect(paths(await orderPost(fx.t.talal, o._id, 'returns', await ret({ documentAttachmentIds: [] })))).toEqual(['documentAttachmentIds']);
    expect(paths(await orderPost(fx.t.talal, o._id, 'returns', await ret({ lines: [{ lineId, quantity: 21 }] })))).toEqual(['lines.0.quantity']);
    expect((await orderPost(fx.t.khalid, o._id, 'returns', await ret({}))).status).toBe(403);
    const done = await orderPost(fx.t.talal, o._id, 'returns', await ret({}));
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    expect(done.body).toMatchObject({ supplyState: 'partially_received', lines: [{ accepted: 20, returned: 3, net: 17, remaining: 3 }] });
    expect(done.body.receipts[1]).toMatchObject({ kind: 'return', reasonAr: 'معيب', canConfirm: false });
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('partially_received');
    expect(await Notification.countDocuments({ type: 'procurement.receipt.returned', userId: fx.u.aziz._id })).toBe(1);
    // The replacement arrives: received again.
    const again = await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId, received: 3 }]));
    expect(again.body.supplyState).toBe('received');
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('received');
  });

  it('the requesting department confirms a receipt — never the recorder, never twice; the delegate may; Marketing confirms on its own ticket', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx);
    const lineId = o.lines[0]._id;
    const got = await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId, received: 5 }]));
    const rid = got.body.receipts[0]._id;
    expect(got.body.receipts[0].canConfirm).toBe(false); // talal recorded it
    expect((await order(fx.t.khalid, o._id)).body.receipts[0].canConfirm).toBe(true);
    for (const token of [fx.t.talal, fx.t.nasser, fx.t.aziz]) expect((await orderPost(token, o._id, `receipts/${rid}/confirm`)).status).toBe(403);
    expect((await orderPost(fx.t.hind, o._id, `receipts/${rid}/confirm`)).status).toBe(404); // another department does not see the order
    const ok = await orderPost(fx.t.turki, o._id, `receipts/${rid}/confirm`, { note: 'وصلت سليمة' }); // khalid's named delegate
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.receipts[0].confirmation).toMatchObject({ note: 'وصلت سليمة' });
    expect((await orderPost(fx.t.khalid, o._id, `receipts/${rid}/confirm`)).status).toBe(400);
    expect(await Notification.countDocuments({ type: 'procurement.receipt.confirmed', userId: fx.u.talal._id })).toBe(1);
  });

  it('procurement.buyerMayReceive (on, provisional): off → the buyer of the file cannot record its receipt; another Procurement employee can', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx);
    const lineId = o.lines[0]._id;
    const settings = (await api(fx.t.nasser).get('/procurement/settings')).body.items;
    expect(settings.find((s: { key: string }) => s.key === 'procurement.buyerMayReceive')).toMatchObject({ value: true, provisional: true });
    for (const key of ['procurement.deliveryAlertDays', 'procurement.quoteExpiryAlertDays', 'procurement.receiptTolerancePercent']) expect(settings.find((s: { key: string }) => s.key === key)).toMatchObject({ value: null, provisional: true });
    expect((await api(fx.t.talal).put('/procurement/settings/procurement.buyerMayReceive', { value: false })).status).toBe(403);
    expect((await api(fx.t.nasser).put('/procurement/settings/procurement.buyerMayReceive', { value: false })).status).toBe(200);
    const view = (await order(fx.t.talal, o._id)).body;
    expect(view.can).toMatchObject({ receive: false, receiveBlockedReason: 'لا يسجل المشتري استلام أمره (الفصل بين المهام)' });
    expect((await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId, received: 5 }]))).status).toBe(403);
    expect((await orderPost(fx.t.salem, o._id, 'receipts', await receipt(fx.t.salem, [{ lineId, received: 5 }]))).status).toBe(201);
    // The tolerance: 10% lets 22 cartons be accepted on 20.
    await api(fx.t.nasser).put('/procurement/settings/procurement.receiptTolerancePercent', { value: 10 });
    expect((await orderPost(fx.t.salem, o._id, 'receipts', await receipt(fx.t.salem, [{ lineId, received: 17 }]))).status).toBe(201);
    expect((await orderPost(fx.t.salem, o._id, 'receipts', await receipt(fx.t.salem, [{ lineId, received: 1 }]))).status).toBe(400); // received: the order is closed
  });

  it('cancelling: the Procurement manager, with a reason, before anything arrives — the request and its order together', async () => {
    const fx = await prcSetup();
    const { r, o } = await issued(fx);
    expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'cancel', reason: 'لم يعد مطلوباً' })).status).toBe(403);
    expect((await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'cancel' })).status).toBe(400);
    const ok = await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'cancel', reason: 'لم يعد مطلوباً' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('cancelled');
    expect((await PrcOrder.findById(o._id).lean())!).toMatchObject({ supplyState: 'cancelled', cancelReason: 'لم يعد مطلوباً' });
    expect(await Notification.countDocuments({ type: 'procurement.request.cancelled', userId: fx.u.khalid._id })).toBe(1);
    // After a receipt the order is not cancelled.
    const { r: r2, o: o2 } = await issued(fx);
    await orderPost(fx.t.talal, o2._id, 'receipts', await receipt(fx.t.talal, [{ lineId: o2.lines[0]._id, received: 1 }]));
    expect((await inboxAct(fx.t.nasser, 'prc_request', r2._id, { action: 'cancel', reason: 'تأخر' })).status).toBe(400);
    expect((await PrcOrder.findById(o2._id).lean())!.supplyState).toBe('partially_received');
  });

  it('who reads an order: Procurement, Finance, the executive and the requesting side; another department gets 404', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx);
    for (const token of [fx.t.talal, fx.t.nasser, fx.t.aziz, fx.t.shahad, fx.t.ceo, fx.t.khalid, fx.t.turki]) expect((await order(token, o._id)).status).toBe(200);
    for (const token of [fx.t.hind, fx.t.lama, fx.t.reem, fx.t.omar]) expect((await order(token, o._id)).status).toBe(404);
    const dept = (await order(fx.t.khalid, o._id)).body;
    expect(dept.can).toMatchObject({ send: false, start: false, receive: false, returnGoods: false, amend: false });
    expect(dept.sourceLink).toBe(`/purchase-requests/${(await PrcOrder.findById(o._id).lean())!.sourceId}`);
    expect((await order(fx.t.ceo, o._id)).body.can).toMatchObject({ send: false, start: false, receive: false, amend: false });
    for (const token of [fx.t.ceo, fx.t.aziz]) expect((await orderPost(token, o._id, 'start')).status).toBe(403);
    expect((await order(fx.t.talal, '000000000000000000000000')).status).toBe(404);
  });
});

describe('Procurement P3 — the Operations registry fed from the order [OPS §2.3, §4; DECISIONS §31 Q18]', () => {
  it('container lines arrive through the Operations desk: containers, movements and the receipt in one transaction; a count above the order rolls everything back', async () => {
    const fx = await prcSetup();
    await User.updateOne({ _id: fx.u.omar._id }, { $push: { roles: { role: 'ops_staff' } } });
    const omar = await loginAs(fx.u.omar.email);
    const r = await approvedRequest(fx);
    const types = (await api(fx.t.nasser).get(`/procurement/inbox/prc_request/${r._id}/order-draft`)).body.containerTypes as string[];
    expect(types.length).toBeGreaterThan(0);
    const made = await issue(fx.t.nasser, 'prc_request', r._id, orderBody({ lines: [{ description: 'حاويات ملابس', quantity: 4, unit: 'حاوية', unitPriceHalalas: 20_000, registryType: types[0] }, { description: 'أقفال', quantity: 4, unit: 'قطعة', unitPriceHalalas: 5_000 }] }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const o = made.body;
    const [boxes, locks] = o.lines;
    expect(await Notification.countDocuments({ type: 'procurement.order.issued', userId: fx.u.omar._id })).toBe(1);
    // Procurement records the locks, never the containers.
    expect(paths(await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId: boxes._id, received: 4 }])))).toEqual(['lines.0.lineId']);
    expect((await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId: locks._id, received: 4 }]))).status).toBe(201);
    // The desk sees the order's container line; others do not.
    expect((await api(fx.t.talal).get('/ops/containers/receive/orders')).status).toBe(403);
    const picker = (await api(omar).get('/ops/containers/receive/orders')).body.items;
    expect(picker).toMatchObject([{ orderId: o._id, number: o.number, supplierName: 'مؤسسة ورق تجريبية', lines: [{ lineId: boxes._id, registryType: types[0], quantity: 4, remaining: 4 }] }]);
    // The Operations desk reads the order; another department does not.
    expect((await order(omar, o._id)).status).toBe(200);
    const receive = async (count: number, extra: Record<string, unknown> = {}) => api(omar).post('/ops/containers/receive', { order: { orderId: o._id, lineId: boxes._id }, documentAttachmentId: await upload(omar), typeLabel: types[0], count, receivedAt: day(0), ...extra });
    const before = await OpsContainer.countDocuments({});
    const tooMany = await receive(5);
    expect(tooMany.status).toBe(400);
    expect(paths(tooMany)).toEqual(['count']);
    expect(await OpsContainer.countDocuments({})).toBe(before); // rolled back with the receipt
    expect(await PrcReceipt.countDocuments({ orderId: o._id, via: 'operations' })).toBe(0);
    if (types[1]) expect((await receive(1, { typeLabel: types[1] })).status).toBe(400); // the type is the line's
    const three = await receive(3);
    expect(three.status, JSON.stringify(three.body)).toBe(201);
    expect(three.body.numbers).toHaveLength(3);
    const moves = await OpsContainerMovement.find({ kind: 'received_supplier', 'purchaseOrder.number': o.number }).lean();
    expect(moves).toHaveLength(3);
    expect(moves[0]!.supplier?.name).toBe('مؤسسة ورق تجريبية');
    const row = (await PrcReceipt.findOne({ orderId: o._id, via: 'operations' }).lean())!;
    expect(row.opsContainerIds).toHaveLength(3);
    let view = (await order(fx.t.talal, o._id)).body;
    expect(view).toMatchObject({ supplyState: 'partially_received' });
    expect(view.lines[0]).toMatchObject({ accepted: 3, remaining: 1 });
    expect(await Notification.countDocuments({ type: 'procurement.receipt.recorded', userId: fx.u.talal._id })).toBe(1); // the buyer, told it came through Operations
    expect((await receive(1)).status).toBe(201);
    view = (await order(fx.t.talal, o._id)).body;
    expect(view.supplyState).toBe('received');
    expect((await PrcRequest.findById(r._id).lean())!.state).toBe('received');
    expect((await api(omar).get('/ops/containers/receive/orders')).body.items).toEqual([]);
    // Without an order the desk still receives as before (O3), naming the supplier.
    expect((await api(omar).post('/ops/containers/receive', { supplierName: 'مورد حاويات تجريبي', documentAttachmentId: await upload(omar), typeLabel: types[0], count: 1, receivedAt: day(0) })).status).toBe(201);
  });
});

describe('Procurement P3 — the source workflows follow the order [SAL §6.1; MKT §10.2; plan §4.4]', () => {
  async function saleApproved(fx: PrcFx) {
    const sale = await salesAtProcurement(fx);
    const q = await addQuote(fx.t.talal, 'sales_request', sale.id, await quoteBody(fx.t.talal, { partyId: String(fx.p.tools._id) }, 900_000));
    await recommend(fx.t.talal, 'sales_request', sale.id, { quoteId: q.body.quotes[0]._id, reason: 'الوحيد' });
    await inboxAct(fx.t.talal, 'sales_request', sale.id, { action: 'procurement_to_finance', values: { notes: 'جاهز' } });
    expect((await finStep(fx.t.aziz, 'sales_request', sale.id, 'finance_approve')).status).toBe(200);
    expect((await SalesRequest.findById(sale.id).lean())!.state).toBe('execution_started');
    return sale;
  }

  it('Sales: «قيد المعالجة» on supply, «تم الإنجاز» on the full receipt with its document and day', async () => {
    const fx = await prcSetup();
    const sale = await saleApproved(fx);
    const made = await issue(fx.t.nasser, 'sales_request', sale.id, orderBody({ lines: [{ description: 'حاويات 1100 لتر', quantity: 30, unit: 'حاوية', unitPriceHalalas: 30_000 }] }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const o = made.body;
    expect((await orderPost(fx.t.talal, o._id, 'start')).status).toBe(200);
    expect((await SalesRequest.findById(sale.id).lean())!.state).toBe('execution_in_progress');
    const body = await receipt(fx.t.talal, [{ lineId: o.lines[0]._id, received: 30 }]);
    const got = await orderPost(fx.t.talal, o._id, 'receipts', body);
    expect(got.status, JSON.stringify(got.body)).toBe(201);
    const s = (await SalesRequest.findById(sale.id).lean())!;
    // «تم الإنجاز», then to Operations by itself (Sales R4, DECISIONS §42 Q28): the receipt is the one trigger.
    expect(s.state).toBe('ops_new');
    expect(await SalesRequestAction.exists({ requestId: sale.id, action: 'execution_done' })).toBeTruthy();
    expect(String(s.procurement?.receiptFormAttachmentId)).toBe(body.documentAttachmentIds[0]);
    expect((await PrcCase.findOne({ sourceType: 'sales_request', sourceId: sale.id }).lean())!.phase).toBe('received');
    // The rep reads the order from his request.
    expect((await order(fx.t.reem, o._id)).status).toBe(200);
  });

  it('Sales: «تم الإلغاء» cancels the order with it before anything arrived', async () => {
    const fx = await prcSetup();
    const sale = await saleApproved(fx);
    const o = (await issue(fx.t.nasser, 'sales_request', sale.id, orderBody({ lines: [{ description: 'حاويات 1100 لتر', quantity: 30, unit: 'حاوية', unitPriceHalalas: 30_000 }] }))).body;
    const ok = await inboxAct(fx.t.talal, 'sales_request', sale.id, { action: 'execution_cancel', reason: 'ألغى العميل' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await SalesRequest.findById(sale.id).lean())!.state).toBe('execution_cancelled');
    expect((await PrcOrder.findById(o._id).lean())!).toMatchObject({ supplyState: 'cancelled', cancelReason: 'ألغى العميل' });
  });

  it('Sales: after a receipt the execution is not cancelled — the order is amended to what arrived instead', async () => {
    const fx = await prcSetup();
    const sale = await saleApproved(fx);
    const o = (await issue(fx.t.nasser, 'sales_request', sale.id, orderBody({ lines: [{ description: 'حاويات 1100 لتر', quantity: 30, unit: 'حاوية', unitPriceHalalas: 30_000 }] }))).body;
    expect((await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId: o.lines[0]._id, received: 10 }]))).status).toBe(201);
    expect((await SalesRequest.findById(sale.id).lean())!.state).toBe('execution_in_progress');
    const refused = await inboxAct(fx.t.talal, 'sales_request', sale.id, { action: 'execution_cancel', reason: 'ألغى العميل' });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('استُلم شيء من أمر الشراء');
    expect((await SalesRequest.findById(sale.id).lean())!.state).toBe('execution_in_progress');
    expect((await PrcOrder.findById(o._id).lean())!.supplyState).toBe('partially_received');
  });

  it('Marketing: «قيد التنفيذ» when issued, «قيد المعالجة» on supply, «تم التسليم» on the full receipt; Marketing confirms on its ticket', async () => {
    const fx = await prcSetup();
    const ticket = await ticketAtProcurement(fx);
    const q = await addQuote(fx.t.talal, 'mkt_ticket', ticket.id, await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 300_000));
    const qid = q.body.quotes[0]._id;
    await recommend(fx.t.talal, 'mkt_ticket', ticket.id, { quoteId: qid, reason: 'الأقل' });
    await inboxAct(fx.t.talal, 'mkt_ticket', ticket.id, { action: 'send_to_finance', values: {} });
    expect((await finStep(fx.t.aziz, 'mkt_ticket', ticket.id, 'finance_approve', { values: { quoteId: qid } })).status).toBe(200);
    const made = await issue(fx.t.nasser, 'mkt_ticket', ticket.id, orderBody({ lines: [{ description: 'لوحات إعلانية للمعرض', quantity: 4, unit: 'لوحة', unitPriceHalalas: 75_000 }] }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const o = made.body;
    expect(o.confirmsOnSource).toBe(true);
    expect((await MktTicket.findById(ticket.id).lean())!.state).toBe('executing');
    await orderPost(fx.t.talal, o._id, 'start');
    expect((await MktTicket.findById(ticket.id).lean())!.state).toBe('processing');
    const got = await orderPost(fx.t.talal, o._id, 'receipts', await receipt(fx.t.talal, [{ lineId: o.lines[0]._id, received: 4 }]));
    expect(got.status).toBe(201);
    expect((await MktTicket.findById(ticket.id).lean())!.state).toBe('delivered');
    expect((await orderPost(fx.t.hind, o._id, `receipts/${got.body.receipts[0]._id}/confirm`)).status).toBe(400);
    expect((await api(fx.t.hind).post(`/marketing/procurement/${ticket.id}/receipt`, { note: 'استلمنا' })).status).toBe(200);
  });
});

describe('Procurement P3 — alerts [PRC §5; DECISIONS §31 Q17]', () => {
  it('«متأخر» once per order with no value needed; due-soon and quote-expiry stay silent until their days are set', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx, { expectedDeliveryDate: day(3) });
    await PrcOrder.updateOne({ _id: o._id }, { $set: { expectedDeliveryDate: day(-1) } });
    expect(await runSupplyAlerts()).toEqual({ late: 1, soon: 0, expiring: 0 });
    expect(await runSupplyAlerts()).toEqual({ late: 0, soon: 0, expiring: 0 });
    expect(await Notification.countDocuments({ type: 'procurement.delivery.late', userId: fx.u.talal._id })).toBe(1);
    expect(await Notification.countDocuments({ type: 'procurement.delivery.late', userId: fx.u.nasser._id })).toBe(1);
    expect(await Notification.countDocuments({ type: 'procurement.delivery.late', userId: fx.u.khalid._id })).toBe(1);
    const late = (await api(fx.t.talal).get('/procurement/supply?view=late')).body;
    expect(late.items).toMatchObject([{ number: o.number, late: true, displayAr: 'متأخر', stateAr: 'بانتظار التوريد' }]);
    // Due soon: nothing while empty; once set, one notice to the buyer.
    const { o: o2 } = await issued(fx, { expectedDeliveryDate: day(2) });
    expect((await runSupplyAlerts()).soon).toBe(0);
    await setSetting('procurement.deliveryAlertDays', 3, SYSTEM_ACTOR);
    expect((await runSupplyAlerts()).soon).toBe(1);
    expect((await runSupplyAlerts()).soon).toBe(0);
    expect(await Notification.countDocuments({ type: 'procurement.delivery.due_soon', link: `/procurement/orders/${o2._id}` })).toBe(1);
    // Quotes about to expire on a file still being decided.
    const r3 = await sentRequest(fx.t.khalid);
    await inboxAct(fx.t.talal, 'prc_request', r3._id, { action: 'take' });
    await addQuote(fx.t.talal, 'prc_request', r3._id, await quoteBody(fx.t.talal, { partyId: String(fx.p.paper._id) }, 10_000, { validUntil: day(2) }));
    expect((await runSupplyAlerts()).expiring).toBe(0);
    await setSetting('procurement.quoteExpiryAlertDays', 5, SYSTEM_ACTOR);
    expect((await runSupplyAlerts()).expiring).toBe(1);
    expect((await runSupplyAlerts()).expiring).toBe(0);
    expect(await Notification.countDocuments({ type: 'procurement.quote.expiring', userId: fx.u.talal._id })).toBe(1);
  });
});

describe('Procurement P3 — empty lists [PRC §10.2, §10.4]', () => {
  it('a supply tab with no order and a supplier with no quote answer with empty lists, not an error', async () => {
    const fx = await prcSetup();
    for (const view of ['open', 'late', 'cancelled', 'received']) {
      const res = await api(fx.t.talal).get(`/procurement/supply?view=${view}`);
      expect(res.status, view).toBe(200);
      expect(res.body).toMatchObject({ items: [], total: 0 });
    }
    const s = await api(fx.t.talal).get(`/procurement/suppliers/${String(fx.p.tools._id)}`);
    expect(s.status).toBe(200);
    expect(s.body.quotes).toEqual([]);
  });
});
