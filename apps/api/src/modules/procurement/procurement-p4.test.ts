import { describe, expect, it } from 'vitest';
import { FIN_REQUEST_STATES, PRC_INVOICE_OF_FIN, PRC_INVOICE_STATE_AR } from '@eayni/shared';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { day, inboxAct, prcApi as api, prcSetup, sentRequest, upload, type PrcFx } from '../../test/prcFixtures';
import { FinCase } from '../finance/cases.model';
import { FinPayment } from '../finance/payments.model';
import { FinRequest } from '../finance/requests.model';
import { PrcSupplierEvaluation } from './evaluations.model';

/**
 * Procurement P4 [PRC §3, §6, §10.5; FIN §3, §6, §11, §12, §13; DECISIONS §31 Q13–Q16, Q24]: the supplier invoice raised
 * to Finance from its purchase order — a FIN §3 request, never a second record — the match, «دفعة مقدمة للمورد», the
 * completion answered by Procurement, a department's invoice linked to its order, and the supplier evaluation.
 * Every supplier, amount and number here is invented.
 */
const paths = (res: { body: { error?: { details?: { path: string }[] } } }) => (res.body.error?.details ?? []).map((d) => d.path).sort();
const finStep = (token: string, type: string, id: string, action: string, extra: Record<string, unknown> = {}) => api(token).post(`/finance/cases/${type}/${id}/actions`, { action, ...extra });
const LINE = { expenseTypeCode: 'operational', taxCategory: 'standard', netHalalas: 100_000, vatHalalas: 15_000 };
const figures = (token: string, id: string) => api(token).put(`/finance/cases/fin_request/${id}/figures`, { lines: [LINE] });
const pay = async (token: string, id: string, body: Record<string, unknown> = {}) =>
  api(token).post(`/finance/cases/fin_request/${id}/payments`, { amountHalalas: 115_000, paidAt: day(0), method: 'bank_transfer', reference: 'TRF-P4-1', proofAttachmentId: await upload(token, 'transfer.pdf'), ...body });
const invoicing = (token: string, orderId: string) => api(token).get(`/procurement/orders/${orderId}/invoicing`);

/** khalid's twenty cartons approved by aziz, the order issued by nasser: 20 × 50 SAR + 15% = 1,150 SAR. */
async function issued(fx: PrcFx) {
  const r = await sentRequest(fx.t.khalid);
  expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'take' })).status).toBe(200);
  const q = await api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/quotes`, { supplier: { partyId: String(fx.p.paper._id) }, netHalalas: 100_000, vatRateBp: 1500, vatHalalas: 15_000, totalHalalas: 115_000, deliveryDays: 7, validUntil: day(30), attachmentId: await upload(fx.t.talal) });
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  expect((await api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/recommendation`, { quoteId: q.body.quotes[0]._id, reason: 'الوحيد' })).status).toBe(200);
  expect((await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'send_to_finance', values: {} })).status).toBe(200);
  expect((await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_approve')).status).toBe(200);
  const o = await api(fx.t.nasser).post(`/procurement/inbox/prc_request/${r._id}/order`, {
    lines: [{ description: 'أوراق تغليف للحاويات', quantity: 20, unit: 'كرتون', unitPriceHalalas: 5_000 }],
    vatRatePercent: 15,
    expectedDeliveryDate: day(7),
    deliveryPlace: 'مستودع تجريبي',
  });
  expect(o.status, JSON.stringify(o.body)).toBe(201);
  return { r, o: o.body as { _id: string; number: string; lines: { _id: string }[] } };
}
async function received(fx: PrcFx, o: { _id: string; lines: { _id: string }[] }, n = 20) {
  const res = await api(fx.t.talal).post(`/procurement/orders/${o._id}/receipts`, { receivedAt: day(0), lines: [{ lineId: o.lines[0]._id, received: n, rejected: 0 }], documentAttachmentIds: [await upload(fx.t.talal, 'receipt.pdf')] });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (await api(fx.t.talal).get(`/procurement/orders/${o._id}`)).body.receipts.filter((x: { kind: string }) => x.kind === 'receipt').at(-1)._id as string;
}
const invoiceBody = async (token: string, extra: Record<string, unknown> = {}) => ({
  supplierInvoiceNumber: 'INV-P4-001',
  invoiceDate: day(0),
  dueDate: day(30),
  netHalalas: 100_000,
  vatRateBp: 1500,
  vatHalalas: 15_000,
  totalHalalas: 115_000,
  invoiceAttachmentId: await upload(token, 'invoice.pdf'),
  receiptIds: [],
  ...extra,
});
async function approvedAtFinance(fx: PrcFx, requestId: string) {
  expect((await finStep(fx.t.shahad, 'fin_request', requestId, 'start_review')).status).toBe(200);
  const f = await figures(fx.t.shahad, requestId);
  expect(f.status, JSON.stringify(f.body)).toBe(200);
  expect((await finStep(fx.t.shahad, 'fin_request', requestId, 'submit_for_approval')).status).toBe(200);
  const a = await finStep(fx.t.aziz, 'fin_request', requestId, 'approve');
  expect(a.status, JSON.stringify(a.body)).toBe(200);
}
const fact = (facts: { labelAr: string; value: string }[], label: string) => facts.find((f) => f.labelAr === label)?.value;

describe('Procurement P4 — supplier invoices to Finance [PRC §6, §10.5; FIN §3, §11; DECISIONS §31 Q13–Q15]', () => {
  it('PRC §6’s five words cover every Finance state', () => {
    for (const s of FIN_REQUEST_STATES) expect(PRC_INVOICE_STATE_AR[PRC_INVOICE_OF_FIN[s]]).toBeTruthy();
    expect(PRC_INVOICE_OF_FIN).toMatchObject({ draft: 'new', sent: 'under_review', under_review: 'under_review', awaiting_approval: 'under_review', approved: 'approved', awaiting_payment: 'approved', rejected: 'rejected', paid: 'paid', closed: 'paid' });
  });

  it('the hand-over form: PRC §6’s fields validated; staff prepare, the manager sends; the request is Finance’s FIN §3 «فاتورة مورد» for the department, never a second record; the invoice number stays blocked', async () => {
    const fx = await prcSetup();
    const { r, o } = await issued(fx);
    const receiptId = await received(fx, o);
    const before = (await invoicing(fx.t.talal, o._id)).body;
    expect(before).toMatchObject({ match: { state: 'none', matched: true, orderedHalalas: 115_000, acceptedHalalas: 115_000, invoicedHalalas: 0, labelAr: 'لا فاتورة على الأمر بعد' }, invoices: [], can: { raise: true, link: false, send: false } });
    expect((await invoicing(fx.t.nasser, o._id)).body.can).toMatchObject({ raise: true, link: true, send: true });
    expect((await api(fx.t.talal).get('/procurement/invoices?view=to_invoice')).body.orders.map((x: { number: string }) => x.number)).toEqual([o.number]);
    // Validation.
    const raise = async (token: string, extra: Record<string, unknown> = {}) => api(token).post(`/procurement/orders/${o._id}/invoices`, await invoiceBody(token, { receiptIds: [receiptId], ...extra }));
    expect(paths(await raise(fx.t.talal, { supplierInvoiceNumber: '' }))).toEqual(['supplierInvoiceNumber']);
    expect(paths(await raise(fx.t.talal, { totalHalalas: 115_001 }))).toEqual(['totalHalalas']);
    expect(paths(await raise(fx.t.talal, { dueDate: day(-1) }))).toEqual(['dueDate']);
    expect(paths(await raise(fx.t.talal, { invoiceDate: '2026/12/01' }))).toEqual(['invoiceDate']);
    expect(paths(await raise(fx.t.talal, { receiptIds: [] }))).toEqual(['receiptIds']);
    expect(paths(await raise(fx.t.talal, { receiptIds: [o._id] }))).toEqual(['receiptIds']);
    expect((await raise(fx.t.talal, { amountHalalas: 1 })).status).toBe(400); // strict
    // Who: the department, Finance and the executive never raise; a stranger does not see the order.
    for (const token of [fx.t.khalid, fx.t.aziz, fx.t.shahad, fx.t.ceo]) expect((await raise(token)).status).toBe(403);
    expect((await raise(fx.t.reem)).status).toBe(404);
    const made = await raise(fx.t.talal, { notes: 'الفاتورة الأصلية مع المندوب' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.raised.number).toMatch(/^FRQ-\d{4}-\d{5}$/);
    const id = made.body.raised.id as string;
    const d = (await FinRequest.findById(id).lean())!;
    expect(d).toMatchObject({ state: 'draft', typeCode: 'supplier_invoice', supplierInvoiceNumber: 'INV-P4-001', invoiceDate: day(0), claimed: { totalHalalas: 115_000 }, purchaseRef: { orderNumber: o.number, sourceNumber: r.number, raised: true, notes: 'الفاتورة الأصلية مع المندوب' } });
    expect(String(d.departmentId)).toBe(String(fx.dept.ops._id));
    expect(String(d.supplier?.partyId)).toBe(String(fx.p.paper._id));
    expect(d.attachments.map((a) => a.kind)).toEqual(['invoice']);
    expect(await AuditLog.countDocuments({ resource: 'finance.requests', action: 'create', resourceId: id })).toBe(1);
    // The department reads its purchase through Procurement; the request itself is not on its Finance list.
    expect((await api(fx.t.khalid).get(`/finance/requests/${id}`)).status).toBe(404);
    expect((await api(fx.t.khalid).get('/finance/requests')).body.items.map((x: { _id: string }) => x._id)).not.toContain(id);
    expect((await invoicing(fx.t.khalid, o._id)).body.invoices).toMatchObject([{ number: made.body.raised.number, prcStateAr: 'جديدة', invoiceAttachmentId: null }]);
    // Sending is the Procurement manager's; Finance's rules stand — the same number for the same supplier is blocked.
    expect((await api(fx.t.talal).post(`/procurement/invoices/${id}/send`, {})).status).toBe(403);
    expect((await api(fx.t.khalid).post(`/finance/requests/${id}/actions`, { action: 'send' })).status).toBe(404);
    expect((await raise(fx.t.talal)).status).toBe(409);
    const sent = await api(fx.t.nasser).post(`/procurement/invoices/${id}/send`, {});
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.match).toMatchObject({ matched: true, invoicedHalalas: 115_000, labelAr: 'مطابق' });
    expect(sent.body.invoices[0]).toMatchObject({ state: 'sent', prcStateAr: 'بانتظار المراجعة', matchedAtSend: true, receiptSeqs: [1] });
    expect((await FinRequest.findById(id).lean())!.dupKey).toBe(`p:${String(fx.p.paper._id)}|INVP4001`);
    expect(await Notification.countDocuments({ type: 'finance.request.received', userId: { $in: [fx.u.aziz._id, fx.u.shahad._id] }, 'data.number': made.body.raised.number })).toBe(2);
    expect((await api(fx.t.nasser).post(`/procurement/invoices/${id}/send`, {})).status).toBe(400);
    expect((await raise(fx.t.talal)).status).toBe(409);
    expect((await api(fx.t.talal).get('/procurement/invoices?view=to_invoice')).body.orders).toEqual([]);
    expect((await api(fx.t.talal).get('/procurement/invoices?view=under_review')).body.invoices.map((x: { number: string }) => x.number)).toEqual([made.body.raised.number]);
    // Finance's page shows the order and the match; something was accepted, so the payment is an ordinary one.
    const file = (await api(fx.t.shahad).get(`/finance/cases/fin_request/${id}`)).body;
    expect(fact(file.facts, 'أمر الشراء')).toBe(`${o.number} — ${r.number}`);
    expect(fact(file.facts, 'المطابقة')).toBe('مطابق');
    expect(fact(file.facts, 'محضر الاستلام')).toContain('#1');
    expect(fact(file.facts, 'ملاحظات المشتريات')).toBe('الفاتورة الأصلية مع المندوب');
    expect(file.flags).not.toContain('purchase_unmatched');
    const receiptFile = file.attachments.find((a: { labelAr: string }) => a.labelAr === 'محضر الاستلام #1');
    expect(receiptFile).toBeTruthy();
    expect((await api(fx.t.shahad).get(`/files/${receiptFile.attachmentId}`)).status).toBe(200);
    await approvedAtFinance(fx, id);
    expect((await api(fx.t.shahad).get(`/finance/cases/fin_request/${id}`)).body.ledger).toMatchObject({ canPay: true, advanceRequired: false });
    const paid = await pay(fx.t.shahad, id);
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect((await FinPayment.findOne({ sourceId: id }).lean())!.advance?.reason).toBeFalsy();
    const after = (await invoicing(fx.t.nasser, o._id)).body;
    expect(after.invoices[0]).toMatchObject({ prcStateAr: 'تم الصرف', paidHalalas: 115_000 });
    expect(after.advance).toBeNull();
    // «تم الصرف» reaches Procurement on its own page; the department is not asked about Procurement's invoice.
    expect(await Notification.countDocuments({ type: 'finance.request.paid', userId: { $in: [fx.u.talal._id, fx.u.nasser._id] }, link: '/procurement/invoices' })).toBe(2);
    expect(await Notification.countDocuments({ type: 'finance.request.paid', userId: fx.u.khalid._id })).toBe(0);
  });

  it('the match: an invoice that does not match leaves only with Procurement’s reason; Finance sees the differences, the receipts and the reason', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx);
    const receiptId = await received(fx, o, 10);
    const body = await invoiceBody(fx.t.talal, { receiptIds: [receiptId] });
    const refused = await api(fx.t.talal).post(`/procurement/orders/${o._id}/invoices`, body);
    expect(refused.status).toBe(400);
    expect(paths(refused)).toEqual(['unmatchedReason']);
    expect(refused.body.error.message).toContain('قيمة الفواتير أعلى من قيمة المقبول بـ 575.00');
    const made = await api(fx.t.talal).post(`/procurement/orders/${o._id}/invoices`, { ...body, unmatchedReason: 'فاتورة الأمر كاملاً باتفاق مع المورد، والباقي يصل الأسبوع القادم' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.raised.id as string;
    expect((await api(fx.t.nasser).post(`/procurement/invoices/${id}/send`, {})).status).toBe(200);
    const d = (await FinRequest.findById(id).lean())!;
    expect(d.purchaseRef).toMatchObject({ matchedAtSend: false, unmatchedReason: 'فاتورة الأمر كاملاً باتفاق مع المورد، والباقي يصل الأسبوع القادم' });
    expect(d.purchaseRef?.differencesAtSend?.length).toBeGreaterThan(0);
    expect((await api(fx.t.shahad).get(`/finance/cases/fin_request/${id}`)).body.flags).toContain('purchase_unmatched');
    const file = (await api(fx.t.shahad).get(`/finance/cases/fin_request/${id}`)).body;
    expect(fact(file.facts, 'المطابقة')).toMatch(/^غير مطابق — /);
    expect(fact(file.facts, 'قيمة المقبول من الأمر')).toContain('575.00');
    expect(fact(file.facts, 'سبب المشتريات لعدم المطابقة')).toContain('باتفاق مع المورد');
    expect((await api(fx.t.talal).get('/procurement/invoices?view=under_review')).body.invoices[0]).toMatchObject({ matchedAtSend: false });
    // The rest arrives: the match on the order turns «مطابق» — what Finance reads is always the live match.
    await received(fx, o, 10);
    expect((await invoicing(fx.t.talal, o._id)).body.match).toMatchObject({ matched: true, acceptedHalalas: 115_000, invoicedHalalas: 115_000 });
    expect(fact((await api(fx.t.shahad).get(`/finance/cases/fin_request/${id}`)).body.facts, 'المطابقة')).toBe('مطابق');
  });

  it('a payment before anything was accepted is refused unless Finance records «دفعة مقدمة للمورد» with its reason; it is matched later against the receipts', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx);
    // No receipt yet: the invoice is unmatched by nature and leaves with Procurement's reason.
    const made = await api(fx.t.talal).post(`/procurement/orders/${o._id}/invoices`, await invoiceBody(fx.t.talal, { unmatchedReason: 'المورد يشترط الدفع قبل التوريد' }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.raised.id as string;
    expect((await api(fx.t.nasser).post(`/procurement/invoices/${id}/send`, {})).status).toBe(200);
    await approvedAtFinance(fx, id);
    const file = (await api(fx.t.shahad).get(`/finance/cases/fin_request/${id}`)).body;
    expect(file.ledger).toMatchObject({ canPay: true, advanceRequired: true });
    expect(fact(file.facts, 'قبل السداد')).toContain('دفعة مقدمة للمورد');
    const refused = await pay(fx.t.shahad, id);
    expect(refused.status).toBe(400);
    expect(paths(refused)).toEqual(['advanceReason']);
    expect(await FinPayment.countDocuments({ sourceId: id })).toBe(0);
    const ok = await pay(fx.t.shahad, id, { advanceReason: 'شرط المورد في العرض: الدفع مقدماً' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.payment.advanceReason).toBe('شرط المورد في العرض: الدفع مقدماً');
    expect((await FinPayment.findOne({ sourceId: id, kind: 'payment' }).lean())!.advance?.reason).toBe('شرط المورد في العرض: الدفع مقدماً');
    expect((await FinCase.findOne({ sourceId: id }).lean())!.flags).toContain('supplier_advance');
    const paidFile = (await api(fx.t.shahad).get(`/finance/cases/fin_request/${id}`)).body;
    expect(fact(paidFile.facts, 'دفعة مقدمة للمورد')).toContain('1150.00');
    expect(fact(paidFile.facts, 'تغطية الدفعة المقدمة')).toContain('بانتظار الاستلام');
    // On the order: «دفعة مقدمة للمورد», not covered until goods are accepted.
    const box = (await invoicing(fx.t.nasser, o._id)).body;
    expect(box.advance).toMatchObject({ labelAr: 'دفعة مقدمة للمورد', paidHalalas: 115_000, covered: false, uncoveredHalalas: 115_000 });
    expect(box.invoices[0]).toMatchObject({ prcStateAr: 'تم الصرف', payments: [{ advanceAr: 'دفعة مقدمة للمورد', reversed: false }] });
    await received(fx, o);
    const covered = (await invoicing(fx.t.nasser, o._id)).body;
    expect(covered.advance).toMatchObject({ covered: true, uncoveredHalalas: 0 });
    expect(covered.match.matched).toBe(true);
    expect(fact((await api(fx.t.shahad).get(`/finance/cases/fin_request/${id}`)).body.facts, 'تغطية الدفعة المقدمة')).toBe('غطّاها الاستلام');
  });

  it('Finance asks for completion: Procurement answers on the same request — never the department, never Finance itself', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx);
    const receiptId = await received(fx, o);
    const made = await api(fx.t.talal).post(`/procurement/orders/${o._id}/invoices`, await invoiceBody(fx.t.talal, { receiptIds: [receiptId] }));
    const id = made.body.raised.id as string;
    await api(fx.t.nasser).post(`/procurement/invoices/${id}/send`, {});
    expect((await finStep(fx.t.shahad, 'fin_request', id, 'start_review')).status).toBe(200);
    expect((await finStep(fx.t.shahad, 'fin_request', id, 'request_completion', { reason: 'أرفقوا نسخة واضحة من الفاتورة' })).status).toBe(200);
    expect(await Notification.countDocuments({ type: 'finance.request.needs_completion', userId: { $in: [fx.u.talal._id, fx.u.nasser._id] }, link: '/procurement/invoices' })).toBe(2);
    expect(await Notification.countDocuments({ type: 'finance.request.needs_completion', userId: fx.u.khalid._id })).toBe(0);
    expect((await invoicing(fx.t.talal, o._id)).body.invoices[0]).toMatchObject({ prcState: 'needs_completion', completionAsk: 'أرفقوا نسخة واضحة من الفاتورة' });
    expect((await api(fx.t.talal).get('/procurement/invoices?view=needs_completion')).body.invoices).toHaveLength(1);
    expect((await api(fx.t.khalid).post(`/finance/requests/${id}/completion`, { text: 'تم' })).status).toBe(404);
    for (const token of [fx.t.khalid, fx.t.shahad]) expect((await api(token).post(`/procurement/invoices/${id}/answer`, { text: 'تم' })).status).toBe(403);
    const answered = await api(fx.t.talal).post(`/procurement/invoices/${id}/answer`, { text: 'أُرفقت نسخة واضحة', attachments: [{ attachmentId: await upload(fx.t.talal, 'clear.pdf'), kind: 'invoice' }] });
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect((await FinRequest.findById(id).lean())!.state).toBe('under_review');
    expect(await Notification.countDocuments({ type: 'finance.request.completed', userId: fx.u.shahad._id })).toBe(1);
  });

  it('a draft is removed only before it is sent; a department’s own supplier invoice is linked to the order — same supplier only, no amount copied, once', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx);
    const receiptId = await received(fx, o);
    const draft = await api(fx.t.talal).post(`/procurement/orders/${o._id}/invoices`, await invoiceBody(fx.t.talal, { receiptIds: [receiptId], supplierInvoiceNumber: 'INV-P4-DRAFT' }));
    expect((await api(fx.t.khalid).del(`/procurement/invoices/${draft.body.raised.id}`)).status).toBe(403);
    expect((await api(fx.t.talal).del(`/procurement/invoices/${draft.body.raised.id}`)).status).toBe(200);
    expect((await FinRequest.findById(draft.body.raised.id).lean())!.deletedAt).toBeTruthy();
    // khalid raised his own «فاتورة مورد» to Finance before Procurement did.
    const own = async (partyId: string, number: string) => {
      const made = await api(fx.t.khalid).post('/finance/requests', { typeCode: 'supplier_invoice', supplier: { partyId }, supplierInvoiceNumber: number, invoiceDate: day(-1), dueDate: day(20), description: 'أوراق تغليف', netHalalas: 100_000, vatRateBp: 1500, vatHalalas: 15_000, totalHalalas: 115_000, attachments: [{ attachmentId: await upload(fx.t.khalid), kind: 'invoice' }], priority: 'normal' });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      return made.body as { _id: string; number: string };
    };
    const mine = await own(String(fx.p.paper._id), 'INV-DEPT-1');
    const other = await own(String(fx.p.tools._id), 'INV-DEPT-2');
    const link = (token: string, requestNumber: string, extra: Record<string, unknown> = {}) => api(token).post(`/procurement/orders/${o._id}/invoices/link`, { requestNumber, receiptIds: [receiptId], ...extra });
    expect(paths(await link(fx.t.nasser, mine.number))).toEqual(['requestNumber']); // still a draft
    expect((await api(fx.t.khalid).post(`/finance/requests/${mine._id}/actions`, { action: 'send' })).status).toBe(200);
    expect((await api(fx.t.khalid).post(`/finance/requests/${other._id}/actions`, { action: 'send' })).status).toBe(200);
    expect((await link(fx.t.talal, mine.number)).status).toBe(403);
    expect(paths(await link(fx.t.nasser, other.number))).toEqual(['requestNumber']);
    expect(paths(await link(fx.t.nasser, 'FRQ-2026-99999'))).toEqual(['requestNumber']);
    const ok = await link(fx.t.nasser, mine.number);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.invoices).toMatchObject([{ number: mine.number, raised: false, matchedAtSend: true }]);
    const d = (await FinRequest.findById(mine._id).lean())!;
    expect(d.claimed).toMatchObject({ netHalalas: 100_000, vatHalalas: 15_000, totalHalalas: 115_000 });
    expect(d.purchaseRef).toMatchObject({ orderNumber: o.number, raised: false });
    expect(d.state).toBe('sent');
    expect((await link(fx.t.nasser, mine.number)).status).toBe(409);
    // Still the department's request: it reads it and answers for it.
    expect((await api(fx.t.khalid).get(`/finance/requests/${mine._id}`)).status).toBe(200);
    expect(fact((await api(fx.t.shahad).get(`/finance/cases/fin_request/${mine._id}`)).body.facts, 'مصدر الفاتورة')).toBe('رفعها القسم ورُبطت بأمر الشراء');
  });
});

describe('Procurement P4 — the supplier evaluation and the order-required amount [PRC §3; DECISIONS §31 Q16, Q24]', () => {
  it('the Procurement manager rates a finished order once on the criteria; «توصية بإيقاف التعامل» tells the Finance manager; the supplier page shows computed facts, no score', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx);
    const rate = (token: string, body: Record<string, unknown>) => api(token).post(`/procurement/orders/${o._id}/evaluation`, body);
    const good = { ratings: [{ criterion: 'الالتزام بالموعد', score: 4 }, { criterion: 'الجودة والمطابقة', score: 2 }], note: 'وصلت كاملة', recommendStop: false };
    expect((await rate(fx.t.nasser, good)).status).toBe(400); // not received yet
    expect((await invoicing(fx.t.nasser, o._id)).body.evaluation).toMatchObject({ can: false, done: null, criteria: ['الالتزام بالموعد', 'الجودة والمطابقة', 'السعر', 'التجاوب'] });
    await received(fx, o);
    expect((await invoicing(fx.t.nasser, o._id)).body.evaluation.can).toBe(true);
    for (const token of [fx.t.talal, fx.t.khalid, fx.t.aziz]) expect((await rate(token, good)).status).toBe(403);
    expect(paths(await rate(fx.t.nasser, { ratings: [{ criterion: 'الشكل', score: 3 }] }))).toEqual(['ratings.0.criterion']);
    expect(paths(await rate(fx.t.nasser, { ratings: [{ criterion: 'السعر', score: 6 }] }))).toEqual(['ratings.0.score']);
    expect(paths(await rate(fx.t.nasser, { ratings: [] }))).toEqual(['ratings']);
    expect(paths(await rate(fx.t.nasser, { ...good, recommendStop: true }))).toEqual(['stopReason']);
    const made = await rate(fx.t.nasser, { ...good, recommendStop: true, stopReason: 'تكرر الخلل في الجودة' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ can: false, done: { recommendStop: true, stopReason: 'تكرر الخلل في الجودة', ratings: good.ratings } });
    expect((await rate(fx.t.nasser, good)).status).toBe(409);
    expect(await PrcSupplierEvaluation.countDocuments({ orderId: o._id })).toBe(1);
    expect(await Notification.countDocuments({ type: 'procurement.supplier.stop_recommended', userId: fx.u.aziz._id, link: `/finance/parties/${String(fx.p.paper._id)}` })).toBe(1);
    expect(await AuditLog.countDocuments({ resource: 'procurement.evaluations', action: 'create' })).toBe(1);
    // The supplier page: facts and the rating — the party's status is untouched (Finance's).
    const s = (await api(fx.t.talal).get(`/procurement/suppliers/${String(fx.p.paper._id)}`)).body;
    expect(s.facts).toMatchObject({ quotes: 1, recommended: 1, orders: 1, received: 1, onTime: 1, lateReceived: 0, lateOpen: 0, withReturns: 0, withRejections: 0, avgQuotedDays: 7, avgActualDays: 0, evaluated: 1, stopRecommendations: 1 });
    expect(s.evaluations).toMatchObject([{ orderNumber: o.number, recommendStop: true }]);
    expect(s.party.status).toBe('active');
    expect(s.facts).not.toHaveProperty('score');
  });

  it('`procurement.orderRequiredAboveHalalas` empty marks nothing; set, Finance’s review marks a supplier invoice above it with no order «بدون أمر شراء»', async () => {
    const fx = await prcSetup();
    const made = await api(fx.t.khalid).post('/finance/requests', { typeCode: 'supplier_invoice', supplier: { partyId: String(fx.p.paper._id) }, supplierInvoiceNumber: 'INV-NO-PO', invoiceDate: day(-1), dueDate: day(20), description: 'شراء مباشر', netHalalas: 100_000, vatRateBp: 1500, vatHalalas: 15_000, totalHalalas: 115_000, attachments: [{ attachmentId: await upload(fx.t.khalid), kind: 'invoice' }], priority: 'normal' });
    expect((await api(fx.t.khalid).post(`/finance/requests/${made.body._id}/actions`, { action: 'send' })).status).toBe(200);
    const flags = async () => (await api(fx.t.shahad).get(`/finance/cases/fin_request/${made.body._id}`)).body.flags as string[];
    expect(await flags()).not.toContain('no_purchase_order');
    expect((await api(fx.t.talal).put('/procurement/settings/procurement.orderRequiredAboveHalalas', { value: 100_000 })).status).toBe(403);
    expect((await api(fx.t.nasser).put('/procurement/settings/procurement.orderRequiredAboveHalalas', { value: 100_000 })).status).toBe(200);
    expect(await flags()).toContain('no_purchase_order');
    expect((await api(fx.t.nasser).put('/procurement/settings/procurement.orderRequiredAboveHalalas', { value: 200_000 })).status).toBe(200);
    expect(await flags()).not.toContain('no_purchase_order');
    expect((await api(fx.t.nasser).put('/procurement/settings/procurement.matchToleranceHalalas', { value: -1 })).status).toBe(400);
    expect((await api(fx.t.nasser).put('/procurement/settings/procurement.evaluationCriteria', { value: ['الالتزام بالموعد', 'السعر'] })).status).toBe(200);
  });
});

describe('Procurement walk 2026-12-06 — a partial delivery invoiced exactly is «مطابق للمستلم — أمر الشراء مفتوح» [PRC §6; owner point 1]', () => {
  it('10 of 20 accepted and invoiced exactly 10: no reason asked; Procurement and Finance show the same words; the rest turns it «مطابق»', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx);
    const receiptId = await received(fx, o, 10);
    // 10 × 50 SAR + 15% = 575 SAR — exactly what was accepted.
    const made = await api(fx.t.talal).post(`/procurement/orders/${o._id}/invoices`, await invoiceBody(fx.t.talal, { netHalalas: 50_000, vatHalalas: 7_500, totalHalalas: 57_500, receiptIds: [receiptId] }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body.raised.id as string;
    expect((await invoicing(fx.t.talal, o._id)).body.match).toMatchObject({ state: 'matched_open', matched: true, differences: [], labelAr: 'مطابق للمستلم — أمر الشراء مفتوح', acceptedHalalas: 57_500, invoicedHalalas: 57_500 });
    expect((await api(fx.t.nasser).post(`/procurement/invoices/${id}/send`, {})).status).toBe(200);
    expect((await FinRequest.findById(id).lean())!.purchaseRef).toMatchObject({ matchedAtSend: true, matchStateAtSend: 'matched_open', unmatchedReason: '', differencesAtSend: [] });
    const file = (await api(fx.t.shahad).get(`/finance/cases/fin_request/${id}`)).body;
    expect(fact(file.facts, 'المطابقة')).toBe('مطابق للمستلم — أمر الشراء مفتوح');
    expect(file.flags).not.toContain('purchase_unmatched');
    expect((await api(fx.t.talal).get('/procurement/invoices?view=under_review')).body.invoices[0]).toMatchObject({ matchStateAtSend: 'matched_open', matchAtSendAr: 'مطابق للمستلم — أمر الشراء مفتوح' });
    // A second delivery not invoiced yet keeps it open; its invoice closes the match.
    const second = await received(fx, o, 10);
    expect((await invoicing(fx.t.talal, o._id)).body.match).toMatchObject({ state: 'matched_open', acceptedHalalas: 115_000, invoicedHalalas: 57_500 });
    const rest = await api(fx.t.talal).post(`/procurement/orders/${o._id}/invoices`, await invoiceBody(fx.t.talal, { supplierInvoiceNumber: 'INV-P4-002', netHalalas: 50_000, vatHalalas: 7_500, totalHalalas: 57_500, receiptIds: [second] }));
    expect(rest.status, JSON.stringify(rest.body)).toBe(201);
    expect((await invoicing(fx.t.talal, o._id)).body.match).toMatchObject({ state: 'matched', labelAr: 'مطابق' });
    expect(fact((await api(fx.t.shahad).get(`/finance/cases/fin_request/${id}`)).body.facts, 'المطابقة')).toBe('مطابق');
  });

  it('«غير مطابق» with a required reason stays when invoices exceed the accepted value, prices or VAT differ from the order, or returned quantities are invoiced', async () => {
    const fx = await prcSetup();
    const { o } = await issued(fx);
    const receiptId = await received(fx, o, 10);
    const tryRaise = async (extra: Record<string, unknown>) => api(fx.t.talal).post(`/procurement/orders/${o._id}/invoices`, await invoiceBody(fx.t.talal, { receiptIds: [receiptId], ...extra }));
    // Above the accepted value (10 at 60 SAR).
    const above = await tryRaise({ netHalalas: 60_000, vatHalalas: 9_000, totalHalalas: 69_000 });
    expect(above.status).toBe(400);
    expect(paths(above)).toEqual(['unmatchedReason']);
    expect(above.body.error.message).toContain('قيمة الفواتير أعلى من قيمة المقبول بـ 115.00');
    // Below the receipt it names (10 at 40 SAR): the prices differ from the order.
    const cheaper = await tryRaise({ netHalalas: 40_000, vatHalalas: 6_000, totalHalalas: 46_000 });
    expect(paths(cheaper)).toEqual(['unmatchedReason']);
    expect(cheaper.body.error.message).toContain('أسعار الفواتير تختلف عن أمر الشراء: 460.00 ر.س مقابل 575.00 ر.س');
    // The order's value but no VAT.
    const noVat = await tryRaise({ netHalalas: 50_000, vatRateBp: 0, vatHalalas: 0, totalHalalas: 50_000 });
    expect(paths(noVat)).toEqual(['unmatchedReason']);
    expect(noVat.body.error.message).toContain('نسبة الضريبة في الفاتورة 0% وفي أمر الشراء 15%');
    expect((await tryRaise({ vatRateBp: -1 })).body.error.message).toBe('نسبة الضريبة لا تكون سالبة');
    // Three returned, the ten invoiced.
    const ret = await api(fx.t.talal).post(`/procurement/orders/${o._id}/returns`, { returnedAt: day(0), reason: 'defective', lines: [{ lineId: o.lines[0]._id, quantity: 3 }], documentAttachmentIds: [await upload(fx.t.talal)] });
    expect(ret.status, JSON.stringify(ret.body)).toBe(201);
    const returned = await tryRaise({ netHalalas: 50_000, vatHalalas: 7_500, totalHalalas: 57_500 });
    expect(paths(returned)).toEqual(['unmatchedReason']);
    expect(returned.body.error.message).toContain('فواتير تشمل كميات مرتجعة: أُرجع 3 كرتون من أوراق تغليف للحاويات');
    // The seven held, invoiced exactly: open, no reason.
    const seven = await tryRaise({ netHalalas: 35_000, vatHalalas: 5_250, totalHalalas: 40_250 });
    expect(seven.status, JSON.stringify(seven.body)).toBe(201);
    expect((await invoicing(fx.t.talal, o._id)).body.match).toMatchObject({ state: 'matched_open', differences: [] });
  });
});
