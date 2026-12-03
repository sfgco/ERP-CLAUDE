import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { setup, soldAndInvoiced, upload } from '../../test/salesFixtures';
import { Notification } from '../../core/notifications/model';
import { Party } from '../../core/parties/model';
import { normalizeArabic } from '@eayni/shared';
import { SalesRequest } from '../sales/requests.model';
import { SusEntity, SusGrant, SusInitiative, SusRevenue } from '../sustainability/model';
import { revenueAwaitingInvoice } from '../sustainability/financePort';
import { FinCase } from './cases.model';
import { Invoice } from './invoices.model';
import { FinReceipt } from './receipts.model';
import { receivedOn } from './receipts.service';

/**
 * Finance F7 — credit and debit notes, the customer's credit and its refund, scrap money both ways, money without an
 * invoice (grants, donations, initiative revenue) and the revenue register [FIN §7 أ, ب, §11, §12; DECISIONS §30 Q6–Q9].
 * Every customer, number and amount here is invented.
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) => request(app()).post(`/api/v1${p}`).set(auth(token)).send(b ?? {}),
  put: (p: string, b?: object) => request(app()).put(`/api/v1${p}`).set(auth(token)).send(b ?? {}),
});
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const due = () => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
type Ctx = Awaited<ReturnType<typeof setup>>;
/** Issued with the program's PDF, required at issue since the owner's walk (F5, point 3). */
const issue = async (tok: string, id: string, externalNumber: string) => as(tok).post(`/finance/invoices/${id}/issue`, { externalNumber, issueDateTime: new Date(Date.now() - 30_000).toISOString(), dueDate: due(), pdfAttachmentId: await upload(tok, `${externalNumber}.pdf`) });
const receipt = async (ctx: Ctx, tok: string, invoiceId: string, amountHalalas: number) =>
  as(tok).post('/finance/receipts', { customerId: ctx.customerId, amountHalalas, receivedAt: today(), method: 'bank_transfer', proofAttachmentId: await upload(tok, 'p.pdf'), allocations: [{ invoiceId, amountHalalas }] });
/** A third Finance user: the one who pays a refund asked by shahad and approved by abdulaziz (FIN §12). */
const jawaher = async () => {
  await makeUser('jawaher@eayni.local', [{ role: 'employee' }, { role: 'finance_staff' }]);
  return loginAs('jawaher@eayni.local');
};
const LINE = { expenseTypeCode: 'operational', taxCategory: 'standard' };

describe('Finance F7 — credit and debit notes [FIN §7 ب; DECISIONS §30 Q6, Q7]', () => {
  it('a credit note: prepared by Finance, approved by a manager who did not prepare it, issued with the program number; it lowers what remains, never below zero; the excess is the customer credit', async () => {
    const ctx = await setup();
    const { t, u } = ctx;
    const { invoice: a } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-A1' }); // 69,000.00
    const { invoice: b } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-B1' });
    expect((await receipt(ctx, t.abdulaziz, a._id, 20_000_00)).status).toBe(201);
    const half = { docType: 'credit_note', reason: 'خصم على الكمية', lines: [{ descriptionAr: 'كرتون', unit: 'ton', quantity: 0.5, unitPriceHalalas: 60_000_00 }] };
    // Who: Finance only; validations: a reason, an issued invoice, never a note on a note.
    for (const tok of [t.reem, t.mgr, t.ceo, t.lama]) expect((await as(tok).post(`/finance/invoices/${a._id}/notes`, half)).status).toBe(403);
    expect((await as(t.shahad).post(`/finance/invoices/${a._id}/notes`, { ...half, reason: 'خ' })).status).toBe(400);
    expect((await as(t.shahad).post(`/finance/invoices/${new Types.ObjectId()}/notes`, half)).status).toBe(404);
    const n1 = await as(t.shahad).post(`/finance/invoices/${a._id}/notes`, half);
    expect(n1.status, JSON.stringify(n1.body)).toBe(201);
    expect(n1.body).toMatchObject({ status: 'draft', docType: 'credit_note', originalNumber: a.number, originalExternalNumber: 'PRG-A1', noteReason: 'خصم على الكمية', totalHalalas: 34_500_00, can: { issue: false } });
    expect(await Notification.exists({ userId: u.abdulaziz._id, type: 'finance.note.awaiting_approval' })).toBeTruthy();
    // Not issued before a manager's approval; staff do not approve; the preparer never approves.
    expect((await issue(t.shahad, n1.body._id, 'PRG-CN1')).body.error.details).toMatchObject({ code: 'note_not_approved' });
    expect((await as(t.shahad).post(`/finance/invoices/${n1.body._id}/other-decision`, { decision: 'approve' })).status).toBe(403);
    const own = await as(t.abdulaziz).post(`/finance/invoices/${a._id}/notes`, half);
    expect((await as(t.abdulaziz).post(`/finance/invoices/${own.body._id}/other-decision`, { decision: 'approve' })).status).toBe(403);
    expect((await as(t.abdulaziz).get(`/finance/invoices/${n1.body._id}`)).body.can.decideOther).toBe(true);
    expect((await as(t.abdulaziz).post(`/finance/invoices/${n1.body._id}/other-decision`, { decision: 'approve' })).status).toBe(200);
    expect(await Notification.exists({ userId: u.shahad._id, type: 'finance.note.decided' })).toBeTruthy();
    const i1 = await issue(t.shahad, n1.body._id, 'PRG-CN1');
    expect(i1.status, JSON.stringify(i1.body)).toBe(200);
    expect(i1.body).toMatchObject({ number: expect.stringMatching(/^CRN-\d{4}-00001$/), status: 'issued', remainingHalalas: 0, creditAvailableHalalas: 0 });
    // The original: 69,000 − 20,000 collected − 34,500 credited = 14,500 left; a credit is not cash.
    const after1 = (await as(t.shahad).get(`/finance/invoices/${a._id}`)).body;
    expect(after1).toMatchObject({ collectedHalalas: 20_000_00, remainingHalalas: 14_500_00, collectionState: 'partially_collected', can: { note: true } });
    expect(after1.adjustments[0]).toMatchObject({ type: 'credit_note', amountHalalas: 34_500_00 });
    expect(after1.notesOnInvoice.map((x: { docType: string }) => x.docType).sort()).toEqual(['credit_note', 'credit_note']);
    // A receipt never lands on a credit note.
    expect((await receipt(ctx, t.shahad, n1.body._id, 100)).status).toBe(400);

    // Never above the original after the earlier notes: 69,000 − 34,500 leaves 34,500 for every later credit note.
    const whole = await as(t.shahad).post(`/finance/invoices/${a._id}/notes`, { docType: 'credit_note', reason: 'إلغاء الفاتورة' });
    expect(whole.body.totalHalalas).toBe(69_000_00);
    await as(t.abdulaziz).post(`/finance/invoices/${whole.body._id}/other-decision`, { decision: 'approve' });
    const tooMuch = await issue(t.shahad, whole.body._id, 'PRG-CN2');
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.details).toMatchObject({ code: 'credit_above_original', roomHalalas: 34_500_00 });
    // The second half: 14,500 lowers what remained to zero, the other 20,000 becomes the customer's credit.
    const n2 = await as(t.shahad).post(`/finance/invoices/${a._id}/notes`, half);
    await as(t.abdulaziz).post(`/finance/invoices/${n2.body._id}/other-decision`, { decision: 'approve' });
    const i2 = await issue(t.shahad, n2.body._id, 'PRG-CN3');
    expect(i2.body).toMatchObject({ number: expect.stringMatching(/^CRN-\d{4}-00002$/), creditAvailableHalalas: 20_000_00, can: { applyCredit: true, refund: true } });
    expect(await Invoice.findById(a._id).lean()).toMatchObject({ remainingHalalas: 0, collectionState: 'collected' });
    // The statement: invoices debit, receipts and credit notes credit; the customer's credit shown apart.
    const st = (await as(t.shahad).get(`/finance/statement?customerId=${ctx.customerId}`)).body;
    expect(st.rows.filter((r: { type: string }) => r.type === 'credit_note')).toHaveLength(2);
    expect(st).toMatchObject({ customerCreditHalalas: 20_000_00, remainingHalalas: b.totalHalalas, closingHalalas: b.totalHalalas - 20_000_00 });

    // The credit set against invoice B: never above the credit nor above what B has left.
    expect((await as(t.reem).post(`/finance/invoices/${n2.body._id}/apply-credit`, { invoiceId: b._id, amountHalalas: 5_000_00 })).status).toBe(403);
    expect((await as(t.shahad).post(`/finance/invoices/${n2.body._id}/apply-credit`, { invoiceId: b._id, amountHalalas: 20_000_01 })).body.error.details).toMatchObject({ code: 'above_credit' });
    expect((await as(t.shahad).post(`/finance/invoices/${n1.body._id}/apply-credit`, { invoiceId: b._id, amountHalalas: 100 })).status).toBe(409);
    const applied = await as(t.shahad).post(`/finance/invoices/${n2.body._id}/apply-credit`, { invoiceId: b._id, amountHalalas: 5_000_00 });
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    expect(applied.body).toMatchObject({ creditAvailableHalalas: 15_000_00, creditApplications: [{ externalNumber: 'PRG-B1', amountHalalas: 5_000_00 }] });
    expect(await Invoice.findById(b._id).lean()).toMatchObject({ collectedHalalas: 0, remainingHalalas: b.totalHalalas - 5_000_00, collectionState: 'partially_collected' });
  });

  it('the refund of a customer credit: a Finance file approved by another manager and paid from the payments ledger by a third Finance user', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const pay3 = await jawaher();
    const { invoice: a } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-F1', pay: true }); // collected in full
    const n = await as(t.shahad).post(`/finance/invoices/${a._id}/notes`, { docType: 'credit_note', reason: 'مرتجع كامل' });
    await as(t.abdulaziz).post(`/finance/invoices/${n.body._id}/other-decision`, { decision: 'approve' });
    const issued = await issue(t.shahad, n.body._id, 'PRG-CN9');
    expect(issued.body.creditAvailableHalalas).toBe(a.totalHalalas);
    expect((await as(t.reem).post(`/finance/invoices/${n.body._id}/refund`, { amountHalalas: 100 })).status).toBe(403);
    expect((await as(t.shahad).post(`/finance/invoices/${n.body._id}/refund`, { amountHalalas: a.totalHalalas + 1 })).status).toBe(409);
    const asked = await as(t.shahad).post(`/finance/invoices/${n.body._id}/refund`, { amountHalalas: a.totalHalalas, note: 'العميل أعاد البضاعة' });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(asked.body).toMatchObject({ creditAvailableHalalas: 0, refund: { requestedHalalas: a.totalHalalas } });
    expect((await as(t.shahad).post(`/finance/invoices/${n.body._id}/refund`, { amountHalalas: 1 })).status).toBe(409);
    // One Finance file, the note's number, payable, its amount read from the note.
    const file = await as(t.abdulaziz).get(`/finance/cases/customer_refund/${n.body._id}`);
    expect(file.status, JSON.stringify(file.body)).toBe(200);
    expect(file.body).toMatchObject({ number: issued.body.number, kind: 'payable', figuresFrom: 'source' });
    // Who asked never approves; the approver never pays.
    expect((await as(t.shahad).post(`/finance/cases/customer_refund/${n.body._id}/actions`, { action: 'approve' })).status).toBe(403);
    const ok = await as(t.abdulaziz).post(`/finance/cases/customer_refund/${n.body._id}/actions`, { action: 'approve' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const payBody = async (tok: string) => ({ amountHalalas: a.totalHalalas, paidAt: today(), method: 'bank_transfer', proofAttachmentId: await upload(tok, 'refund.pdf') });
    expect((await as(t.abdulaziz).post(`/finance/cases/customer_refund/${n.body._id}/payments`, await payBody(t.abdulaziz))).status).toBe(403);
    expect((await as(t.shahad).post(`/finance/cases/customer_refund/${n.body._id}/payments`, await payBody(t.shahad))).status).toBe(403);
    const paid = await as(pay3).post(`/finance/cases/customer_refund/${n.body._id}/payments`, await payBody(pay3));
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect(await Invoice.findById(n.body._id).lean()).toMatchObject({ refund: { paidHalalas: a.totalHalalas, decision: 'approved' } });
    // The statement: the refund is money out to the customer (debit); the account is settled.
    const st = (await as(t.shahad).get(`/finance/statement?customerId=${ctx.customerId}`)).body;
    expect(st.rows.find((r: { type: string }) => r.type === 'refund')).toMatchObject({ debitHalalas: a.totalHalalas });
    expect(st).toMatchObject({ closingHalalas: 0, customerCreditHalalas: 0 });
  });

  it('a rejected refund gives the credit back to the customer', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const { invoice: a } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-G1', pay: true });
    const n = await as(t.shahad).post(`/finance/invoices/${a._id}/notes`, { docType: 'credit_note', reason: 'خطأ في السعر', lines: [{ descriptionAr: 'كرتون', unit: 'ton', quantity: 1, unitPriceHalalas: 10_000_00 }] });
    await as(t.abdulaziz).post(`/finance/invoices/${n.body._id}/other-decision`, { decision: 'approve' });
    await issue(t.shahad, n.body._id, 'PRG-CN7');
    await as(t.shahad).post(`/finance/invoices/${n.body._id}/refund`, { amountHalalas: 11_500_00 });
    expect((await as(t.abdulaziz).post(`/finance/cases/customer_refund/${n.body._id}/actions`, { action: 'reject' })).status).toBe(400);
    expect((await as(t.abdulaziz).post(`/finance/cases/customer_refund/${n.body._id}/actions`, { action: 'reject', reason: 'يُخصم من الفاتورة القادمة' })).status).toBe(200);
    expect(await Invoice.findById(n.body._id).lean()).toMatchObject({ creditAvailableHalalas: 11_500_00, refund: { decision: 'rejected' } });
  });

  it('a debit note: lines required, approved, numbered DBN and collected by a receipt like an invoice', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const { invoice: a } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-D1' });
    expect((await as(t.shahad).post(`/finance/invoices/${a._id}/notes`, { docType: 'debit_note', reason: 'فرق وزن' })).status).toBe(400);
    const d = await as(t.shahad).post(`/finance/invoices/${a._id}/notes`, { docType: 'debit_note', reason: 'فرق وزن', lines: [{ descriptionAr: 'فرق وزن كرتون', unit: 'ton', quantity: 0.1, unitPriceHalalas: 60_000_00 }] });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    await as(t.abdulaziz).post(`/finance/invoices/${d.body._id}/other-decision`, { decision: 'approve' });
    const issued = await issue(t.shahad, d.body._id, 'PRG-DN1');
    expect(issued.body).toMatchObject({ number: expect.stringMatching(/^DBN-\d{4}-00001$/), totalHalalas: 6_900_00, remainingHalalas: 6_900_00, collectionState: 'due' });
    expect((await as(t.shahad).get(`/finance/receipts/open-invoices?customerId=${ctx.customerId}`)).body.items.map((x: { _id: string }) => x._id)).toContain(d.body._id);
    expect((await receipt(ctx, t.abdulaziz, d.body._id, 6_900_00)).status).toBe(201);
    expect(await Invoice.findById(d.body._id).lean()).toMatchObject({ remainingHalalas: 0, collectionState: 'collected' });
    // The original is untouched by a debit note.
    expect(await Invoice.findById(a._id).lean()).toMatchObject({ remainingHalalas: a.totalHalalas });
  });
});

/** A scrap request Operations has collected (the steps before are Sales S2 and Operations O1–O2). */
async function collectedScrap(ctx: Ctx, direction: 'buy' | 'sell') {
  const made = await as(ctx.t.reem).post('/sales/requests', { type: 'scrap', customerId: ctx.customerId, details: { materialType: 'حديد', estimatedQuantityKg: 3000 } });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  await SalesRequest.updateOne({ _id: made.body._id }, { $set: { state: 'collected', holder: 'sales', 'details.agreedPriceHalalas': 85_000_00, 'scrap.agreedPriceHalalas': 85_000_00, 'scrap.actualWeightKg': 2500, 'scrap.direction': direction, 'scrap.transferStatus': 'not_transferred' } });
  return made.body as { _id: string; number: string };
}

describe("Finance F7 — the owner's walk: notes have a list, credit is shown as settled [FIN §7 ب, §12; DECISIONS §30 Q7]", () => {
  it('«الإشعارات الدائنة والمدينة»: every note in its state, filters by type and state, the original; note drafts under «المسودات»; «بانتظار اعتمادك» lists the notes; credit settled on the list, the file, the statement and the register', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const { invoice: a } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-W1' }); // 69,000.00
    const { invoice: b } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-W2' });
    const half = { docType: 'credit_note', reason: 'خصم على الكمية', lines: [{ descriptionAr: 'كرتون', unit: 'ton', quantity: 0.5, unitPriceHalalas: 60_000_00 }] };
    const decide = (id: string, decision: 'approve' | 'reject') => as(t.abdulaziz).post(`/finance/invoices/${id}/other-decision`, { decision, note: decision === 'reject' ? 'غير مبرر' : undefined });
    // One note in every state: awaiting, approved, rejected, issued, discarded.
    const awaiting = (await as(t.shahad).post(`/finance/invoices/${a._id}/notes`, half)).body;
    const approved = (await as(t.shahad).post(`/finance/invoices/${b._id}/notes`, { docType: 'debit_note', reason: 'فرق وزن', lines: [{ descriptionAr: 'فرق وزن', unit: 'ton', quantity: 0.1, unitPriceHalalas: 60_000_00 }] })).body;
    expect((await decide(approved._id, 'approve')).status).toBe(200);
    const rejected = (await as(t.shahad).post(`/finance/invoices/${a._id}/notes`, { ...half, reason: 'خصم مكرر' })).body;
    expect((await decide(rejected._id, 'reject')).status).toBe(200);
    const issued = (await as(t.shahad).post(`/finance/invoices/${a._id}/notes`, half)).body;
    await decide(issued._id, 'approve');
    expect((await issue(t.shahad, issued._id, 'PRG-WCN1')).status).toBe(200);
    const discarded = (await as(t.shahad).post(`/finance/invoices/${b._id}/notes`, { docType: 'credit_note', reason: 'أُعدّ خطأً' })).body;
    expect((await as(t.shahad).post(`/finance/invoices/${discarded._id}/discard`, { reason: 'مكرر' })).status).toBe(200);

    // The tab: every note with its state and its original; filters by type and by state.
    const all = (await as(t.shahad).get('/finance/invoices?docType=note')).body.items as { _id: string; noteState: string; noteStateAr: string; originalExternalNumber: string; originalInvoiceId: string }[];
    expect(all.map((n) => n.noteState).sort()).toEqual(['approved', 'awaiting', 'discarded', 'issued', 'rejected']);
    expect(all.find((n) => n._id === awaiting._id)).toMatchObject({ noteStateAr: 'مسودة بانتظار الاعتماد', originalExternalNumber: 'PRG-W1', originalInvoiceId: a._id });
    for (const [state, id] of [['awaiting', awaiting._id], ['approved', approved._id], ['rejected', rejected._id], ['issued', issued._id], ['discarded', discarded._id]])
      expect((await as(t.shahad).get(`/finance/invoices?docType=note&noteState=${state}`)).body.items.map((n: { _id: string }) => n._id), state).toEqual([id]);
    expect((await as(t.shahad).get('/finance/invoices?docType=note&noteState=draft')).body.total).toBe(3);
    expect((await as(t.shahad).get('/finance/invoices?docType=debit_note')).body.items.map((n: { _id: string }) => n._id)).toEqual([approved._id]);
    expect((await as(t.shahad).get('/finance/invoices?docType=credit_note&noteState=awaiting')).body.items.map((n: { _id: string }) => n._id)).toEqual([awaiting._id]);
    // Sales reads the issued note only; the invoice list stays invoices; Finance's drafts tab holds the note drafts.
    expect((await as(t.reem).get('/finance/invoices?docType=note&noteState=awaiting')).body.items.map((n: { _id: string }) => n._id)).toEqual([issued._id]);
    expect((await as(t.shahad).get('/finance/invoices')).body.items.every((r: { docType?: string }) => (r.docType ?? 'invoice') === 'invoice')).toBe(true);
    expect((await as(t.shahad).get('/finance/invoices?status=draft')).body.items.map((r: { _id: string }) => r._id).sort()).toEqual([awaiting._id, approved._id, rejected._id].sort());
    expect((await as(t.shahad).get('/finance/invoices?status=discarded')).body.items.map((r: { _id: string }) => r._id)).toEqual([discarded._id]);

    // «بانتظار اعتمادك»: the note waiting for a Finance manager, on its original; never in a Finance employee's inbox.
    const approvals = (await as(t.abdulaziz).get('/finance/inbox/meta')).body.invoiceApprovals as { _id: string; kind: string; original: string; reason: string }[];
    expect(approvals).toEqual([expect.objectContaining({ _id: awaiting._id, kind: 'credit_note', original: 'PRG-W1', reason: 'خصم على الكمية' })]);
    expect((await as(t.shahad).get('/finance/inbox/meta')).body.invoiceApprovals).toEqual([]);

    // Credit settled: 34,500 by the credit note, then 5,000 of another customer credit — total = collected + credit + remaining.
    const row = (await as(t.shahad).get('/finance/invoices?q=PRG-W1')).body.items[0];
    expect(row).toMatchObject({ collectedHalalas: 0, creditSettledHalalas: 34_500_00, remainingHalalas: 34_500_00, collectionState: 'partially_collected' });
    const file = (await as(t.reem).get(`/finance/invoices/${a._id}`)).body;
    expect(file.creditSettledHalalas).toBe(34_500_00);
    expect(file.totalHalalas).toBe(file.collectedHalalas + file.creditSettledHalalas + file.remainingHalalas);
    expect((await as(t.shahad).get(`/finance/invoices/${a._id}/document`)).text).toContain('المسوّى بإشعار دائن');
    const st = (await as(t.shahad).get(`/finance/statement?customerId=${ctx.customerId}`)).body;
    expect(st.rows.find((r: { id: string }) => r.id === a._id)).toMatchObject({ creditSettledHalalas: 34_500_00, creditNotes: [expect.stringMatching(/^CRN-/)] });
    expect(st.creditSettledHalalas).toBe(34_500_00);
    const reg = await as(t.shahad).post('/export', { resource: 'fin.invoices.register', fields: ['externalNumber', 'collected', 'creditSettled', 'creditNotes', 'remaining'], filters: {}, format: 'preview' });
    expect(reg.status, JSON.stringify(reg.body)).toBe(200);
    const regRow = (reg.body.rows as Record<string, unknown>[]).find((r) => JSON.stringify(r).includes('PRG-W1'));
    expect(JSON.stringify(regRow)).toContain('34500');
    expect(JSON.stringify(regRow)).toMatch(/CRN-\d{4}-\d{5}/);
  });

  it('a non-Finance user posting «سند قبض آخر» gets 403 before the body is read (walk point 5)', async () => {
    const { t } = await setup();
    for (const tok of [t.reem, t.lama]) expect((await as(tok).post('/finance/receipts/other', { target: 'nope' })).status).toBe(403);
    expect((await as(t.shahad).post('/finance/receipts/other', { target: 'nope' })).status).toBe(400);
  });
});

describe('Finance F7 — scrap money both ways; only Finance types the amount [SAL §5.6; OPS §2.2; DECISIONS §30 Q8]', () => {
  it('selling scrap: a row of «جاهز للفوترة», an invoice of the actual weight at the agreed price, once; full collection moves the request to «تم التحويل», a reversal moves it back', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const scr = await collectedScrap(ctx, 'sell');
    expect((await as(t.mgr).post(`/sales/requests/${scr._id}/transition`, { transition: 'record_transfer', payload: { transferredHalalas: 85_000_00 } })).status).toBe(403);
    expect((await as(t.reem).post(`/sales/requests/${scr._id}/transition`, { transition: 'send_to_finance' })).status).toBe(400);
    const ready = await as(t.shahad).get('/finance/invoices/ready?kind=scrap');
    expect(ready.body.items).toHaveLength(1);
    expect(ready.body.items[0]).toMatchObject({ kind: 'scrap', number: scr.number, amountHalalas: 85_000_00, customerName: 'شركة الخليج للتغليف' });
    const draft = await as(t.shahad).post('/finance/invoices/drafts', { source: 'scrap', salesRequestId: scr._id });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    expect(draft.body).toMatchObject({ source: 'scrap', sourceNumber: scr.number, serviceType: 'scrap', lines: [{ unit: 'ton', quantity: 2.5, unitPriceHalalas: 34_000_00, lineTotalHalalas: 85_000_00 }] });
    const inv = await issue(t.shahad, draft.body._id, 'PRG-SC1');
    expect(inv.status, JSON.stringify(inv.body)).toBe(200);
    expect(await SalesRequest.findById(scr._id).lean()).toMatchObject({ state: 'collected', scrap: { invoiceNumber: inv.body.number } });
    expect((await as(t.shahad).get('/finance/invoices/ready?kind=scrap')).body.items).toHaveLength(0);
    expect((await as(t.shahad).post('/finance/invoices/drafts', { source: 'scrap', salesRequestId: scr._id })).status).toBe(409);
    // A part collected: still «تم الاستلام»; the rest: «تم التحويل» with Finance's figures as the read copy.
    expect((await receipt(ctx, t.abdulaziz, inv.body._id, 50_000_00)).status).toBe(201);
    expect((await SalesRequest.findById(scr._id).lean())!.state).toBe('collected');
    const last = await receipt(ctx, t.abdulaziz, inv.body._id, inv.body.totalHalalas - 50_000_00);
    expect(await SalesRequest.findById(scr._id).lean()).toMatchObject({ state: 'transferred', scrap: { transferStatus: 'transferred', transferredHalalas: inv.body.totalHalalas } });
    const seen = await as(t.reem).get(`/sales/requests/${scr._id}`);
    expect(seen.body.scrap).toMatchObject({ direction: 'sell', transferStatus: 'transferred' });
    // A reversal by a manager who did not record it.
    const rev = await makeUser('nora@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }]);
    const nora = await loginAs(rev.email);
    expect((await as(nora).post(`/finance/receipts/${last.body._id}/reverse`, { reason: 'حوالة مرتجعة' })).status).toBe(201);
    expect(await SalesRequest.findById(scr._id).lean()).toMatchObject({ state: 'collected', scrap: { transferStatus: 'not_transferred' } });
  });

  it('buying scrap: Sales sends it to Finance; Finance types the amount, approves and pays it; the payment moves the request; a Sales manager never types it', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const scr = await collectedScrap(ctx, 'buy');
    expect((await as(t.mgr).post(`/sales/requests/${scr._id}/transition`, { transition: 'record_transfer', payload: { transferredHalalas: 85_000_00 } })).status).toBe(403);
    const sent = await as(t.reem).post(`/sales/requests/${scr._id}/transition`, { transition: 'send_to_finance' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ state: 'at_finance', holder: 'finance' });
    const file = await as(t.abdulaziz).get(`/finance/cases/sales_request/${scr._id}`);
    expect(file.body).toMatchObject({ kind: 'payable', payeeName: 'شركة الخليج للتغليف' });
    expect(file.body.facts.find((f: { labelAr: string }) => f.labelAr === 'اتجاه السكراب').value).toContain('شراء');
    // No amount typed by Finance yet: approval is refused with the reason.
    const blocked = file.body.actions.find((a: { code: string }) => a.code === 'finance_approve');
    expect(blocked.blockedAr).toContain('أدخل مبلغ المالية');
    expect((await as(t.abdulaziz).post(`/finance/cases/sales_request/${scr._id}/actions`, { action: 'finance_approve' })).status).toBe(400);
    const typed = await as(t.shahad).put(`/finance/cases/sales_request/${scr._id}/figures`, { lines: [{ ...LINE, netHalalas: 85_000_00, vatHalalas: 12_750_00 }] });
    expect(typed.status, JSON.stringify(typed.body)).toBe(200);
    const ok = await as(t.abdulaziz).post(`/finance/cases/sales_request/${scr._id}/actions`, { action: 'finance_approve' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await SalesRequest.findById(scr._id).lean()).toMatchObject({ state: 'transfer_approved', holder: 'finance' });
    const payBody = async (tok: string) => ({ amountHalalas: 97_750_00, paidAt: today(), method: 'bank_transfer', proofAttachmentId: await upload(tok, 'scrap.pdf') });
    expect((await as(t.abdulaziz).post(`/finance/cases/sales_request/${scr._id}/payments`, await payBody(t.abdulaziz))).status).toBe(403);
    const paid = await as(t.shahad).post(`/finance/cases/sales_request/${scr._id}/payments`, await payBody(t.shahad));
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect(await SalesRequest.findById(scr._id).lean()).toMatchObject({ state: 'transferred', holder: 'sales', scrap: { transferStatus: 'transferred', transferredHalalas: 97_750_00 } });
    expect(await Notification.exists({ userId: ctx.u.reem._id, type: 'sales.scrap.transfer' })).toBeTruthy();
    // The payment reversed (by a Finance manager who neither approved nor paid it): the request waits for its payment again.
    const nora = await makeUser('nora@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }]);
    const rev = await as(await loginAs(nora.email)).post(`/finance/payments/${paid.body.payment._id}/reverse`, { reason: 'تحويل مرتجع' });
    expect(rev.status, JSON.stringify(rev.body)).toBe(201);
    expect(await SalesRequest.findById(scr._id).lean()).toMatchObject({ state: 'transfer_approved', scrap: { transferStatus: 'not_transferred' } });
    expect(await FinCase.countDocuments({ sourceType: 'sales_request' })).toBe(1);
  });
});

async function sustainabilityTargets(ctx: Ctx) {
  const party = await Party.create({ legalNameAr: 'صندوق دعم تجريبي', normalizedName: normalizeArabic('صندوق دعم تجريبي'), roles: ['customer'] });
  const entity = await SusEntity.create({ partyId: party._id, sector: 'nonprofit', region: 'الرياض' });
  const grant = await SusGrant.create({ number: 'GRT-2026-00001', funderEntityId: entity._id, programName: 'برنامج منح تجريبي', ownerUserId: ctx.u.lama._id, requesterUserId: ctx.u.lama._id, state: 'accepted', awardedHalalas: 50_000_00 });
  const pending = await SusGrant.create({ number: 'GRT-2026-00002', funderEntityId: entity._id, programName: 'منحة قيد الدراسة', ownerUserId: ctx.u.lama._id, requesterUserId: ctx.u.lama._id, state: 'submitted' });
  const initiativeId = new Types.ObjectId();
  await SusInitiative.collection.insertOne({ _id: initiativeId, number: 'INI-2026-00001', nameAr: 'مبادرة حي تجريبية', entityId: entity._id, receivedKg: 1200 });
  const revenue = await SusRevenue.create({ initiativeId, initiativeNumber: 'INI-2026-00001', amountHalalas: 10_000_00, basis: 'بيع مواد مستلمة', state: 'approved', enteredByUserId: ctx.u.abdulaziz._id, enteredAt: new Date(), decidedAt: new Date() });
  return { party, grant, pending, initiativeId, revenue };
}

describe('Finance F7 — money without an invoice and the revenue register [FIN §7 أ, §11; DECISIONS §30 Q9]', () => {
  it('grants (never above the award), donations (named or «متبرع غير مسمى») and initiative revenue (never invoiced afterwards); reversal; the register reads them all', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const s = await sustainabilityTargets(ctx);
    const base = async (tok: string, extra: Record<string, unknown>) => ({ amountHalalas: 30_000_00, receivedAt: today(), method: 'bank_transfer', proofAttachmentId: await upload(tok, 'p.pdf'), ...extra });
    for (const tok of [t.reem, t.lama, t.ceo]) expect((await as(tok).post('/finance/receipts/other', await base(t.shahad, { target: 'grant', grantId: String(s.grant._id) }))).status).toBe(403);
    // Grant: accepted only, never above what the award letter left.
    expect((await as(t.shahad).post('/finance/receipts/other', await base(t.shahad, { target: 'grant' }))).status).toBe(400);
    expect((await as(t.shahad).post('/finance/receipts/other', await base(t.shahad, { target: 'grant', grantId: String(s.pending._id) }))).status).toBe(400);
    const targets = await as(t.shahad).get('/finance/receipts/other-targets');
    expect(targets.body.grants.map((g: { number: string }) => g.number)).toEqual(['GRT-2026-00001']);
    expect(targets.body.revenue).toHaveLength(1);
    const g1 = await as(t.shahad).post('/finance/receipts/other', await base(t.shahad, { target: 'grant', grantId: String(s.grant._id) }));
    expect(g1.status, JSON.stringify(g1.body)).toBe(201);
    expect(g1.body).toMatchObject({ number: expect.stringMatching(/^RCT-/), payerName: 'صندوق دعم تجريبي', allocations: [{ targetType: 'grant', number: 'GRT-2026-00001' }] });
    const over = await as(t.shahad).post('/finance/receipts/other', await base(t.shahad, { target: 'grant', grantId: String(s.grant._id) }));
    expect(over.status).toBe(409);
    expect(over.body.error.details).toMatchObject({ code: 'above_awarded', remainingHalalas: 20_000_00 });
    expect((await receivedOn('grant', [String(s.grant._id)])).get(String(s.grant._id))).toBe(30_000_00);
    // Donation: a party of the master, a typed name, or «متبرع غير مسمى»; a purpose is required.
    expect((await as(t.shahad).post('/finance/receipts/other', await base(t.shahad, { target: 'donation' }))).status).toBe(400);
    expect((await as(t.shahad).post('/finance/receipts/other', await base(t.shahad, { target: 'donation', purpose: 'دعم التوعية', donorPartyId: String(new Types.ObjectId()) }))).status).toBe(400);
    const d1 = await as(t.shahad).post('/finance/receipts/other', await base(t.shahad, { target: 'donation', purpose: 'دعم التوعية', amountHalalas: 1_000_00, initiativeId: String(s.initiativeId) }));
    expect(d1.status, JSON.stringify(d1.body)).toBe(201);
    expect(d1.body).toMatchObject({ payerName: 'متبرع غير مسمى', donation: { purpose: 'دعم التوعية', initiativeLabel: 'INI-2026-00001 — مبادرة حي تجريبية' }, allocations: [{ targetType: 'donation', targetId: d1.body._id }] });
    const d2 = await as(t.shahad).post('/finance/receipts/other', await base(t.shahad, { target: 'donation', purpose: 'تبرع عام', amountHalalas: 2_000_00, donorPartyId: String(s.party._id) }));
    expect(d2.body.payerName).toBe('صندوق دعم تجريبي');
    // Initiative revenue collected without an invoice: never above it, then gone from «جاهز للفوترة».
    expect((await as(t.shahad).post('/finance/receipts/other', await base(t.shahad, { target: 'initiative', initiativeRevenueId: String(s.revenue._id), amountHalalas: 10_000_01 }))).status).toBe(409);
    const r1 = await as(t.shahad).post('/finance/receipts/other', await base(t.shahad, { target: 'initiative', initiativeRevenueId: String(s.revenue._id), amountHalalas: 10_000_00 }));
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    expect((await SusRevenue.findById(s.revenue._id).lean())!.receivedHalalas).toBe(10_000_00);
    expect(await revenueAwaitingInvoice()).toHaveLength(0);
    expect((await as(t.shahad).post('/finance/invoices/drafts', { source: 'initiative', initiativeRevenueId: String(s.revenue._id) })).status).toBe(404);
    // A reversal gives the revenue its amount back.
    expect((await as(t.abdulaziz).post(`/finance/receipts/${r1.body._id}/reverse`, { reason: 'إيداع خاطئ' })).status).toBe(201);
    expect((await SusRevenue.findById(s.revenue._id).lean())!.receivedHalalas).toBe(0);

    // The register: invoices and notes with the other money; a reversed receipt counts zero.
    const { invoice } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-R1' });
    for (const tok of [t.reem, t.mgr, t.lama]) expect((await as(tok).get('/finance/revenue')).status).toBe(403);
    const reg = await as(t.ceo).get('/finance/revenue');
    expect(reg.status, JSON.stringify(reg.body)).toBe(200);
    // F8 (Q4): the totals are before VAT; VAT beside them.
    expect(reg.body.totals).toMatchObject({ invoicedHalalas: invoice.subtotalHalalas, creditedHalalas: 0, otherHalalas: 33_000_00, netHalalas: invoice.subtotalHalalas + 33_000_00, vatHalalas: invoice.vatTotalHalalas });
    const row = reg.body.items.find((x: { kind: string }) => x.kind === 'invoice');
    expect(row).toMatchObject({ externalNumber: 'PRG-R1', customerName: expect.any(String), customerNumber: expect.stringMatching(/^CUS-/), serviceAr: expect.any(String), remainingHalalas: invoice.totalHalalas });
    expect((await as(t.shahad).get('/finance/revenue?kind=grant')).body.items).toHaveLength(1);
    expect((await as(t.shahad).get('/finance/revenue?kind=initiative')).body.items[0]).toMatchObject({ reversed: true, totalHalalas: 0 });
    expect(await FinReceipt.countDocuments({ 'allocations.targetType': { $in: ['grant', 'donation', 'initiative'] } })).toBe(5);
  });
});
