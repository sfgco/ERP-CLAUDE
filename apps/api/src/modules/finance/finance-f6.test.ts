import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { setup, soldAndInvoiced, upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { Attachment } from '../../core/files/model';
import { SalesOrder } from '../sales/quotes.model';
import { Invoice } from './invoices.model';
import { runInvoiceOverdueAlerts } from './invoices.service';
import { FinReceipt } from './receipts.model';
import { adoptEmbeddedPayments } from './receipts.service';

/**
 * Finance F6 — collection: the receipts ledger `RCT`, allocation across one customer's invoices, proof, reversal by
 * another Finance manager, the collection state (Q12), the statement of account and ageing (Q13), the adoption of the
 * phase-0 payments (Q18) and the due-soon notice [FIN §7 أ, §12, §13; DECISIONS §30 Q5, Q6, Q12, Q13, Q18]. Every
 * customer, number and amount here is invented.
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) => request(app()).post(`/api/v1${p}`).set(auth(token)).send(b ?? {}),
});
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const dayOffset = (n: number) => new Date(Date.now() + 3 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
type Ctx = Awaited<ReturnType<typeof setup>>;
const twoInvoices = async (ctx: Ctx) => {
  const a = (await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-A1' })).invoice as { _id: string; totalHalalas: number };
  const b = (await soldAndInvoiced(ctx, { tons: 2, externalNumber: 'PRG-B1' })).invoice as { _id: string; totalHalalas: number };
  return { a, b };
};

describe('Finance F6 — the receipts ledger [FIN §7 أ; DECISIONS §30 Q5, Q6]', () => {
  it('one receipt settles two invoices of one customer; every validation; the invoice keeps a read copy; Sales reads it without the proof', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const { a, b } = await twoInvoices(ctx);
    const proof = await upload(t.shahad, 'transfer.pdf');
    const body = { customerId: ctx.customerId, amountHalalas: a.totalHalalas + 10_000_00, receivedAt: today(), method: 'bank_transfer', reference: 'TRX-9001', proofAttachmentId: proof, allocations: [{ invoiceId: a._id, amountHalalas: a.totalHalalas }, { invoiceId: b._id, amountHalalas: 10_000_00 }] };
    // Who records: the Finance roles only.
    for (const tok of [t.reem, t.mgr, t.ceo, t.lama]) expect((await as(tok).post('/finance/receipts', body)).status).toBe(403);
    // The owner's walk (point 5): the right before the body — a malformed receipt, a reversal or a statement sent by
    // someone outside Finance is 403, never 400 «بيانات غير صالحة».
    for (const tok of [t.reem, t.lama]) {
      expect((await as(tok).post('/finance/receipts', { amountHalalas: 'x' })).status).toBe(403);
      expect((await as(tok).post(`/finance/receipts/${String(new Types.ObjectId())}/reverse`, {})).status).toBe(403);
      expect((await as(tok).post('/finance/statement/send', {})).status).toBe(403);
    }
    expect((await as(t.shahad).post(`/finance/receipts/${String(new Types.ObjectId())}/reverse`, {})).status).toBe(403);
    expect((await as(t.shahad).post('/finance/receipts', { amountHalalas: 'x' })).status).toBe(400);
    // The owner's walk (point 6): the top message says why — allocations that do not add up to the amount.
    const short = await as(t.shahad).post('/finance/receipts', { ...body, amountHalalas: body.amountHalalas + 1 });
    expect(short.body.error.message).toBe('مجموع التوزيع لا يساوي مبلغ السند — يُوزَّع المبلغ كله على فواتير صادرة');
    // Validations: proof, a future day, an unallocated amount, a repeated invoice, another customer, above what remains.
    expect((await as(t.shahad).post('/finance/receipts', { ...body, proofAttachmentId: undefined })).body.error.details[0].path).toBe('proofAttachmentId');
    expect((await as(t.shahad).post('/finance/receipts', { ...body, receivedAt: dayOffset(2) })).status).toBe(400);
    expect((await as(t.shahad).post('/finance/receipts', { ...body, amountHalalas: body.amountHalalas + 1 })).status).toBe(400);
    expect((await as(t.shahad).post('/finance/receipts', { ...body, allocations: [body.allocations[0], body.allocations[0]], amountHalalas: 2 * a.totalHalalas })).status).toBe(400);
    expect((await as(t.shahad).post('/finance/receipts', { ...body, customerId: String(new Types.ObjectId()) })).status).toBe(400);
    const above = await as(t.shahad).post('/finance/receipts', { ...body, amountHalalas: a.totalHalalas + 1, allocations: [{ invoiceId: a._id, amountHalalas: a.totalHalalas + 1 }] });
    expect(above.status).toBe(409);
    expect(above.body.error.details).toMatchObject({ code: 'above_remaining', remainingHalalas: a.totalHalalas });
    expect((await as(t.shahad).post('/finance/receipts', { ...body, accountCode: 'NOPE' })).status).toBe(400);

    const r = await as(t.shahad).post('/finance/receipts', body);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ number: expect.stringMatching(/^RCT-\d{4}-00001$/), kind: 'receipt', kindAr: 'سند قبض', amountHalalas: body.amountHalalas, methodAr: 'تحويل بنكي' });
    expect(r.body.allocations.map((x: { externalNumber: string }) => x.externalNumber)).toEqual(['PRG-A1', 'PRG-B1']);
    const ia = (await as(t.shahad).get(`/finance/invoices/${a._id}`)).body;
    const ib = (await as(t.shahad).get(`/finance/invoices/${b._id}`)).body;
    expect(ia).toMatchObject({ collectionState: 'collected', remainingHalalas: 0 });
    expect(ib).toMatchObject({ collectionState: 'partially_collected', collectedHalalas: 10_000_00, remainingHalalas: b.totalHalalas - 10_000_00 });
    expect(ib.payments[0]).toMatchObject({ receiptNumber: r.body.number, amountHalalas: 10_000_00, proofAttachmentId: proof });
    // Sales: the amount, date, method and receipt number on its own invoice — never the proof, never the ledger.
    const salesView = (await as(t.reem).get(`/finance/invoices/${b._id}`)).body;
    expect(salesView.payments[0].receiptNumber).toBe(r.body.number);
    expect(salesView.payments[0].proofAttachmentId).toBeUndefined();
    expect((await as(t.reem).get('/finance/receipts')).status).toBe(403);
    expect((await as(t.reem).get(`/finance/receipts/${r.body._id}`)).status).toBe(403);
    // The executive reads the ledger; the list's totals are the receipts less reversals.
    const list = await as(t.ceo).get('/finance/receipts');
    expect(list.status).toBe(200);
    expect(list.body.totals).toMatchObject({ receivedHalalas: body.amountHalalas, reversedHalalas: 0, netHalalas: body.amountHalalas });
    expect((await as(t.shahad).get('/finance/receipts?q=PRG-B1')).body.total).toBe(1);
    // The proof belongs to the receipt and is never deleted.
    expect([403, 409]).toContain((await request(app()).delete(`/api/v1/files/${proof}`).set(auth(t.shahad))).status);
    expect((await Attachment.findById(proof).lean())!.deletedAt ?? null).toBeNull();
    // The new-receipt screen: the customer's open invoices only.
    const open = await as(t.shahad).get(`/finance/receipts/open-invoices?customerId=${ctx.customerId}`);
    expect(open.body.items.map((x: { _id: string }) => x._id)).toEqual([b._id]);
    expect((await as(t.shahad).get('/finance/receipts/customers?q=الخليج')).body.items[0]).toMatchObject({ _id: ctx.customerId, remainingHalalas: b.totalHalalas - 10_000_00 });
  });

  it('two receipts for the whole remainder at the same moment → one 201 and one 409; nothing is collected twice', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const { a } = await twoInvoices(ctx);
    const send = async (tok: string) =>
      as(tok).post('/finance/receipts', { customerId: ctx.customerId, amountHalalas: a.totalHalalas, receivedAt: today(), method: 'cash', proofAttachmentId: await upload(tok, 'p.pdf'), allocations: [{ invoiceId: a._id, amountHalalas: a.totalHalalas }] });
    const [x, y] = await Promise.all([send(t.shahad), send(t.abdulaziz)]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    const inv = await Invoice.findById(a._id).lean();
    expect(inv).toMatchObject({ collectedHalalas: a.totalHalalas, remainingHalalas: 0 });
    expect(inv!.payments).toHaveLength(1);
    expect(await FinReceipt.countDocuments({ kind: 'receipt' })).toBe(1);
  });

  it('reversal: never by its recorder nor by a Finance employee; a row of its own, once; the invoice gets its amount back and a closed order reopens', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const { invoice } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-R1' });
    const r = await as(t.shahad).post('/finance/receipts', { customerId: ctx.customerId, amountHalalas: invoice.totalHalalas, receivedAt: today(), method: 'bank_transfer', proofAttachmentId: await upload(t.shahad, 'p.pdf'), allocations: [{ invoiceId: invoice._id, amountHalalas: invoice.totalHalalas }] });
    const orderId = String((await Invoice.findById(invoice._id).lean())!.salesOrderId);
    expect((await SalesOrder.findById(orderId).lean())!.state).toBe('closed');
    // The Finance employee who recorded it, and any non-manager, cannot reverse; a reason is required.
    expect((await as(t.shahad).post(`/finance/receipts/${r.body._id}/reverse`, { reason: 'خطأ في المبلغ' })).status).toBe(403);
    expect((await as(t.reem).post(`/finance/receipts/${r.body._id}/reverse`, { reason: 'خطأ في المبلغ' })).status).toBe(403);
    expect((await as(t.abdulaziz).post(`/finance/receipts/${r.body._id}/reverse`, {})).status).toBe(400);
    expect((await as(t.abdulaziz).get(`/finance/receipts/${r.body._id}`)).body.can.reverse).toBe(true);
    const rev = await as(t.abdulaziz).post(`/finance/receipts/${r.body._id}/reverse`, { reason: 'حوالة مرتجعة من البنك' });
    expect(rev.status, JSON.stringify(rev.body)).toBe(201);
    expect(rev.body).toMatchObject({ kind: 'reversal', kindAr: 'عكس سند قبض', reverses: { number: r.body.number, reason: 'حوالة مرتجعة من البنك' }, amountHalalas: invoice.totalHalalas });
    // The original row is untouched; it names its reversal on read.
    const orig = await as(t.abdulaziz).get(`/finance/receipts/${r.body._id}`);
    expect(orig.body).toMatchObject({ kind: 'receipt', amountHalalas: invoice.totalHalalas, reversedBy: rev.body.number, can: { reverse: false } });
    expect((await as(t.abdulaziz).post(`/finance/receipts/${r.body._id}/reverse`, { reason: 'مرة ثانية' })).status).toBe(409);
    expect((await as(t.abdulaziz).post(`/finance/receipts/${rev.body._id}/reverse`, { reason: 'عكس العكس' })).status).toBe(404);
    const inv = await Invoice.findById(invoice._id).lean();
    expect(inv).toMatchObject({ collectedHalalas: 0, remainingHalalas: invoice.totalHalalas, collectionState: 'due', payments: [] });
    expect((await SalesOrder.findById(orderId).lean())!.state).toBe('invoiced');
    expect(await Notification.exists({ userId: ctx.u.shahad._id, type: 'finance.receipt.reversed' })).toBeTruthy();
    expect((await as(t.ceo).get('/finance/receipts')).body.totals).toMatchObject({ netHalalas: 0 });
    // A Finance manager's own receipt: he cannot reverse it either.
    const own = await as(t.abdulaziz).post('/finance/receipts', { customerId: ctx.customerId, amountHalalas: 100, receivedAt: today(), method: 'cash', proofAttachmentId: await upload(t.abdulaziz, 'p.pdf'), allocations: [{ invoiceId: invoice._id, amountHalalas: 100 }] });
    expect((await as(t.abdulaziz).post(`/finance/receipts/${own.body._id}/reverse`, { reason: 'خطأ' })).status).toBe(403);
  });

  it('issuerMayCollect (Q6): on by default; switched off, whoever recorded the invoice cannot record its receipt', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const { invoice } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-S1' }); // recorded by shahad
    await setSetting('finance.sod', { reviewerMayPay: true, issuerMayCollect: false }, SYSTEM_ACTOR);
    const body = async (tok: string) => ({ customerId: ctx.customerId, amountHalalas: 100, receivedAt: today(), method: 'cash', proofAttachmentId: await upload(tok, 'p.pdf'), allocations: [{ invoiceId: invoice._id, amountHalalas: 100 }] });
    expect((await as(t.shahad).post('/finance/receipts', await body(t.shahad))).status).toBe(403);
    expect((await as(t.abdulaziz).post('/finance/receipts', await body(t.abdulaziz))).status).toBe(201);
    await setSetting('finance.sod', { reviewerMayPay: true }, SYSTEM_ACTOR);
    expect((await as(t.shahad).post('/finance/receipts', await body(t.shahad))).status).toBe(201);
  });
});

describe('Finance F6 — collection state, statement, ageing [FIN §7 أ, §13; DECISIONS §30 Q12, Q13]', () => {
  it('«متأخر» wins over «محصل جزئياً» once the due date has passed and something remains (Q12)', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const { invoice } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-Q12' });
    await Invoice.updateOne({ _id: invoice._id }, { $set: { dueDate: new Date(Date.now() - 2 * 86_400_000) } });
    await as(t.shahad).post('/finance/receipts', { customerId: ctx.customerId, amountHalalas: 100, receivedAt: today(), method: 'cash', proofAttachmentId: await upload(t.shahad, 'p.pdf'), allocations: [{ invoiceId: invoice._id, amountHalalas: 100 }] });
    const inv = (await as(t.reem).get(`/finance/invoices/${invoice._id}`)).body;
    expect(inv).toMatchObject({ collectionState: 'overdue', collectionStateAr: 'متأخر', collectedHalalas: 100 });
    // The daily job keeps it «متأخر».
    await Invoice.updateOne({ _id: invoice._id }, { $set: { collectionState: 'partially_collected', overdueNotifiedAt: null } });
    await runInvoiceOverdueAlerts();
    expect((await Invoice.findById(invoice._id).lean())!.collectionState).toBe('overdue');
  });

  it('the statement: opening balance, debit and credit rows, running and closing balance = invoices − receipts + reversals = what remains; Sales reads its own customer; sending is a draft e-mail', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const { a, b } = await twoInvoices(ctx);
    // An older invoice and its receipt fall before the period: they make the opening balance.
    await Invoice.updateOne({ _id: a._id }, { $set: { issueDateTime: new Date(Date.now() - 40 * 86_400_000) } });
    const r1 = await as(t.shahad).post('/finance/receipts', { customerId: ctx.customerId, amountHalalas: 20_000_00, receivedAt: dayOffset(-35), method: 'bank_transfer', proofAttachmentId: await upload(t.shahad, 'p.pdf'), allocations: [{ invoiceId: a._id, amountHalalas: 20_000_00 }] });
    const r2 = await as(t.shahad).post('/finance/receipts', { customerId: ctx.customerId, amountHalalas: 30_000_00, receivedAt: today(), method: 'bank_transfer', proofAttachmentId: await upload(t.shahad, 'p.pdf'), allocations: [{ invoiceId: b._id, amountHalalas: 30_000_00 }] });
    await as(t.abdulaziz).post(`/finance/receipts/${r2.body._id}/reverse`, { reason: 'حوالة مرتجعة' });
    const all = await as(t.shahad).get(`/finance/statement?customerId=${ctx.customerId}`);
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    expect(all.body.openingHalalas).toBe(0);
    expect(all.body.closingHalalas).toBe(a.totalHalalas + b.totalHalalas - 20_000_00);
    expect(all.body.closingHalalas).toBe(all.body.remainingHalalas);
    expect(all.body.totalDebitHalalas - all.body.totalCreditHalalas).toBe(all.body.closingHalalas);
    expect(all.body.rows.map((x: { type: string }) => x.type).sort()).toEqual(['invoice', 'invoice', 'receipt', 'receipt', 'reversal']);
    expect(all.body.rows.at(-1).balanceHalalas).toBe(all.body.closingHalalas);
    const period = await as(t.shahad).get(`/finance/statement?customerId=${ctx.customerId}&from=${dayOffset(-10)}`);
    expect(period.body.openingHalalas).toBe(a.totalHalalas - 20_000_00);
    expect(period.body.closingHalalas).toBe(all.body.closingHalalas);
    expect(period.body.rows).toHaveLength(3);
    expect(r1.status).toBe(201);
    // Sales reads its own customer's statement; another rep has no invoice of this customer in reach.
    expect((await as(t.reem).get(`/finance/statement?customerId=${ctx.customerId}`)).body.closingHalalas).toBe(all.body.closingHalalas);
    expect((await as(t.majed).get(`/finance/statement?customerId=${ctx.customerId}`)).status).toBe(404);
    expect((await as(t.ceo).get(`/finance/statement?customerId=${ctx.customerId}`)).status).toBe(200);
    const doc = await as(t.shahad).get(`/finance/statement/document?customerId=${ctx.customerId}`);
    expect(doc.text).toContain('كشف حساب عميل');
    expect(doc.text).toContain('الرصيد الختامي');
    // Sending: Finance only; composed as «مسوّدة لم تُرسل».
    expect((await as(t.reem).post('/finance/statement/send', { customerId: ctx.customerId, recipients: ['ap@customer.example'] })).status).toBe(403);
    const sent = await as(t.shahad).post('/finance/statement/send', { customerId: ctx.customerId, recipients: ['ap@customer.example'] });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ emailState: 'draft_unsent', mailto: expect.stringMatching(/^mailto:ap@customer\.example/) });
  });

  it('ageing: totals = what remains; empty buckets show «غير مستحق بعد» and «متأخر»; the owner\'s buckets split the late amounts; by Sales owner; scope as the invoices', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const { a, b } = await twoInvoices(ctx);
    const c = (await soldAndInvoiced(ctx, { tons: 3, externalNumber: 'PRG-C1' })).invoice as { _id: string; totalHalalas: number };
    await Invoice.updateOne({ _id: a._id }, { $set: { dueDate: new Date(Date.now() - 10 * 86_400_000) } });
    await Invoice.updateOne({ _id: b._id }, { $set: { dueDate: new Date(Date.now() - 50 * 86_400_000) } });
    const empty = await as(t.shahad).get('/finance/ageing');
    expect(empty.status, JSON.stringify(empty.body)).toBe(200);
    expect(empty.body).toMatchObject({ bucketsAr: ['متأخر'], bucketsProvisional: true });
    expect(empty.body.totals).toMatchObject({ notDueHalalas: c.totalHalalas, buckets: [a.totalHalalas + b.totalHalalas], totalHalalas: a.totalHalalas + b.totalHalalas + c.totalHalalas, count: 3 });
    const remaining = (await Invoice.find({}).lean()).reduce((s, i) => s + i.remainingHalalas, 0);
    expect(empty.body.totals.totalHalalas).toBe(remaining);
    await setSetting('finance.ageingBucketsDays', [30, 60], SYSTEM_ACTOR);
    const split = await as(t.shahad).get('/finance/ageing?groupBy=owner');
    expect(split.body.bucketsAr).toEqual(['1–30 يوماً', '31–60 يوماً', 'أكثر من 60 يوماً']);
    expect(split.body.totals.buckets).toEqual([a.totalHalalas, b.totalHalalas, 0]);
    expect(split.body.rows[0]).toMatchObject({ labelAr: expect.any(String), count: 3 });
    expect((await as(t.reem).get('/finance/ageing')).body.totals.count).toBe(3);
    expect((await as(t.majed).get('/finance/ageing')).body.totals.count).toBe(0);
    const admin = await makeUser('admin6@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
    expect((await as(await loginAs(admin.email)).get('/finance/ageing')).status).toBe(403);
  });
});

describe('Finance F6 — adoption (Q18) and the due-soon notice (Q12)', () => {
  it('the phase-0 payments inside invoices are adopted once as receipts with their date, method and reference; a row without proof says so; sums are unchanged', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const { a, b } = await twoInvoices(ctx);
    // Two invoices as phase 0 left them: payments inside the invoice, one with a proof, two without.
    const paidAt = new Date(Date.now() - 5 * 86_400_000);
    await Invoice.updateOne({ _id: a._id }, { $set: { collectedHalalas: 30_000, remainingHalalas: a.totalHalalas - 30_000, payments: [{ amountHalalas: 10_000, paidAt, method: 'cash', reference: 'OLD-1' }, { amountHalalas: 20_000, paidAt, method: 'bank_transfer', reference: 'OLD-2', proofAttachmentId: new Types.ObjectId() }] } });
    await Invoice.updateOne({ _id: b._id }, { $set: { collectedHalalas: 5_000, remainingHalalas: b.totalHalalas - 5_000, payments: [{ amountHalalas: 5_000, paidAt, method: 'card' }] } });
    const before = (await Invoice.find({}).lean()).map((i) => [String(i._id), i.collectedHalalas]);
    const list = await as(t.shahad).get('/finance/receipts');
    expect(list.body.total).toBe(3);
    expect(list.body.totals.receivedHalalas).toBe(35_000);
    const rows = await FinReceipt.find({}).sort({ number: 1 }).lean();
    expect(rows.map((r) => r.notes).sort()).toEqual(['سُجِّل قبل دفتر القبض', 'سُجِّل قبل دفتر القبض — بلا إثبات', 'سُجِّل قبل دفتر القبض — بلا إثبات']);
    expect(rows.find((r) => r.reference === 'OLD-1')).toMatchObject({ method: 'cash', receivedAt: new Date(paidAt.getTime() + 3 * 3600_000).toISOString().slice(0, 10) });
    expect((await Invoice.find({}).lean()).map((i) => [String(i._id), i.collectedHalalas])).toEqual(before);
    expect((await Invoice.findById(a._id).lean())!.payments.every((p) => !!p.receiptNumber)).toBe(true);
    // Once only.
    expect(await adoptEmbeddedPayments()).toBe(0);
    expect(await FinReceipt.countDocuments({})).toBe(3);
  });

  it('due-soon: silent while the owner has given no days; with days, Finance and the Sales owner are told once per offset', async () => {
    const ctx = await setup();
    const { invoice } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-D1' });
    await Invoice.updateOne({ _id: invoice._id }, { $set: { dueDate: new Date(Date.now() + 3 * 86_400_000) } });
    await runInvoiceOverdueAlerts();
    expect(await Notification.countDocuments({ type: 'finance.invoice.due_soon' })).toBe(0);
    await setSetting('finance.receivableAlertDays', [5], SYSTEM_ACTOR);
    await runInvoiceOverdueAlerts();
    await runInvoiceOverdueAlerts();
    expect(await Notification.countDocuments({ type: 'finance.invoice.due_soon', userId: ctx.u.reem._id })).toBe(1);
    expect(await Notification.countDocuments({ type: 'finance.invoice.due_soon', userId: ctx.u.shahad._id })).toBe(1);
  });
});
