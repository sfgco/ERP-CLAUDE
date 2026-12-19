import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { auth, makeUser, loginAs, testApp } from '../../test/helpers';
import { setup, upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Party } from '../../core/parties/model';
import { Notification } from '../../core/notifications/model';
import { AuditLog } from '../../core/audit/model';
import { EmailMessage } from '../../core/email/model';
import { SALES_REQUEST_STATE_AR, normalizeArabic } from '@eayni/shared';
import { SalesOrder } from '../sales/quotes.model';
import { SalesRequest } from '../sales/requests.model';
import { SalesContract } from '../sales/contracts.model';
import { OpsJob } from '../ops/model';
import { Material, WeightReceipt } from '../ops/weights/model';
import { SusEntity, SusInitiative, SusRevenue } from '../sustainability/model';
import { Invoice } from './invoices.model';

/**
 * Finance F5 — the invoice register in Finance: drafts on the one record, «جاهز للفوترة», issuing with the program's
 * number, the internal copy, sending, the seller profile and one revenue function [FIN §7 ب, §10; DECISIONS §30 Q1–Q4,
 * Q10, Q11]. Every customer, number and amount here is invented.
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) => request(app()).post(`/api/v1${p}`).set(auth(token)).send(b ?? {}),
  patch: (p: string, b?: object) => request(app()).patch(`/api/v1${p}`).set(auth(token)).send(b ?? {}),
  put: (p: string, b?: object) => request(app()).put(`/api/v1${p}`).set(auth(token)).send(b ?? {}),
});
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const inDays = (n: number) => new Date(Date.now() + 3 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
type Ctx = Awaited<ReturnType<typeof setup>>;

/** Quote → sent → accepted → an approved order of `tons` of cardboard at 600.00 a ton (+15%). */
async function order(ctx: Ctx, tons: number) {
  const { t, customerId, cardboardId } = ctx;
  await setSetting('sales.discountLimitBp', { rep: 500, manager: 1500 }, SYSTEM_ACTOR);
  const q = (await as(t.reem).post('/sales/quotes', { customerId, lines: [{ itemId: cardboardId, quantity: tons }] })).body;
  await as(t.reem).post(`/sales/quotes/${q._id}/submit`);
  await as(t.reem).post(`/sales/quotes/${q._id}/send`, { to: ['buyer@customer.example'] });
  const accepted = await as(t.reem).post(`/sales/quotes/${q._id}/respond`, { response: 'accepted', signedFileAttachmentId: await upload(t.reem, 'signed.pdf') });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
  return (await as(t.reem).get(`/sales/quotes/orders/${accepted.body.salesOrder._id}`)).body as { _id: string; number: string; totalHalalas: number; subtotalHalalas: number };
}
const draftFromOrder = (token: string, salesOrderId: string, extra: Record<string, unknown> = {}) => as(token).post('/finance/invoices/drafts', { source: 'order', salesOrderId, ...extra });
/** Issues with the program's PDF unless `extra` says otherwise (`pdfAttachmentId: undefined` issues without one). */
const issue = async (token: string, id: string, externalNumber: string, extra: Record<string, unknown> = {}) =>
  as(token).post(`/finance/invoices/${id}/issue`, { externalNumber, issueDateTime: new Date(Date.now() - 60_000).toISOString(), dueDate: inDays(30), ...('pdfAttachmentId' in extra ? {} : { pdfAttachmentId: await upload(token, 'program.pdf') }), ...extra });

/** A finished operations job on a Sales request, with 1,250 kg of cardboard and 300 kg of a material with no price item. */
async function finishedJob(ctx: Ctx, orderId: string) {
  const req = await SalesRequest.create({ number: 'SCR-2026-90001', type: 'containerSale', workflowType: 'containerSale', customerId: ctx.customerId, title: 'طلب تجريبي', ownerUserId: ctx.u.reem._id, departmentId: ctx.depts.sales, state: 'closed_success', stateEnteredAt: new Date() });
  await SalesOrder.updateOne({ _id: orderId }, { $set: { requestId: req._id } });
  await Material.create([{ code: 'cardboard', nameAr: 'كرتون', salesPriceItemId: ctx.cardboardId }, { code: 'plastic', nameAr: 'بلاستيك' }]);
  const job = await OpsJob.create({ sourceType: 'sales_request', sourceId: req._id, number: req.number, departmentCode: 'sales', referredAt: new Date(), beneficiary: { name: 'شركة الخليج للتغليف', customerId: ctx.customerId }, serviceAr: 'بيع حاويات', state: 'closed_success', stateAr: SALES_REQUEST_STATE_AR.closed_success, phase: 'completed', financeNotifiedAt: new Date() });
  await WeightReceipt.create({ number: 'WGT-2026-90001', receivedOn: today(), period: today().slice(0, 7), sourceType: 'sales_request', sourceId: req._id, lines: [{ materialCode: 'cardboard', weightKg: 1250 }, { materialCode: 'plastic', weightKg: 300 }], totalKg: 1550, byUserId: ctx.u.shahad._id });
  return { job, request: req };
}

describe('Finance F5 — the prepared invoice on the one record [FIN §7 ب; DECISIONS §30 Q1, Q2]', () => {
  it('a draft has no number and no ZATCA sequence; issuing gives the next number; a discarded draft keeps none and leaves no gap', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const o1 = await order(ctx, 1);
    const o2 = await order(ctx, 2);
    // Who prepares: the Finance roles only — Sales, the executive and anyone else get 403.
    for (const tok of [t.reem, t.mgr, t.ceo, t.lama]) expect((await draftFromOrder(tok, o1._id)).status).toBe(403);
    const d1 = await draftFromOrder(t.shahad, o1._id, { supplyDate: today() });
    expect(d1.status, JSON.stringify(d1.body)).toBe(201);
    expect(d1.body).toMatchObject({ status: 'draft', statusAr: 'مسودة فاتورة', source: 'order', sourceNumber: o1.number, totalHalalas: o1.totalHalalas });
    expect(d1.body.number).toBeUndefined();
    expect(d1.body.zatca?.sequence).toBeUndefined();
    expect(d1.body.lines[0]).toMatchObject({ unit: 'ton', unitAr: 'طن', quantity: 1 });
    // A draft is Finance's working paper: Sales and the executive do not see it, in the list or by its id.
    expect((await as(t.reem).get(`/finance/invoices/${d1.body._id}`)).status).toBe(404);
    expect((await as(t.ceo).get(`/finance/invoices/${d1.body._id}`)).status).toBe(404);
    expect((await as(t.ceo).get('/finance/invoices?status=draft')).body.total).toBe(0);
    expect((await as(t.shahad).get('/finance/invoices?status=draft')).body.total).toBe(1);
    expect((await as(t.shahad).get('/finance/invoices')).body.total).toBe(0);

    // Discarding needs a reason; a discarded draft is kept, numberless, and can no longer be issued or edited.
    const d2 = await draftFromOrder(t.shahad, o2._id);
    expect((await as(t.shahad).post(`/finance/invoices/${d2.body._id}/discard`, {})).status).toBe(400);
    expect((await as(t.reem).post(`/finance/invoices/${d2.body._id}/discard`, { reason: 'مكررة' })).status).toBe(403);
    const gone = await as(t.shahad).post(`/finance/invoices/${d2.body._id}/discard`, { reason: 'أُعدّت على الأمر الخطأ' });
    expect(gone.status).toBe(200);
    expect(gone.body).toMatchObject({ status: 'discarded', statusAr: 'مسودة مستبعدة', discarded: { reason: 'أُعدّت على الأمر الخطأ' } });
    expect(gone.body.number).toBeUndefined();
    expect((await issue(t.shahad, d2.body._id, 'PRG-0002')).status).toBe(409);
    expect((await as(t.shahad).patch(`/finance/invoices/${d2.body._id}`, { notes: 'x' })).status).toBe(409);

    // Issue: Sales cannot; Finance records the program's number, the number and sequence are given now.
    expect((await issue(t.reem, d1.body._id, 'PRG-0001')).status).toBe(403);
    expect((await as(t.shahad).post(`/finance/invoices/${d1.body._id}/issue`, { externalNumber: 'PRG-0001', dueDate: inDays(30) })).status).toBe(400);
    const i1 = await issue(t.shahad, d1.body._id, 'PRG-0001');
    expect(i1.status, JSON.stringify(i1.body)).toBe(200);
    expect(i1.body).toMatchObject({ status: 'issued', number: expect.stringMatching(/^INV-\d{4}-00001$/), externalNumber: 'PRG-0001', issuerAr: 'البرنامج المحاسبي', collectionState: 'due' });
    expect(i1.body.zatca).toMatchObject({ sequence: 1, state: 'pending' });
    expect(i1.body.history.map((h: { type: string }) => h.type)).toEqual(['prepared', 'issued']);
    // An issued invoice is never edited, discarded or issued again.
    expect((await as(t.shahad).patch(`/finance/invoices/${d1.body._id}`, { notes: 'x' })).status).toBe(409);
    expect((await as(t.shahad).post(`/finance/invoices/${d1.body._id}/discard`, { reason: 'خطأ' })).status).toBe(409);
    expect((await issue(t.shahad, d1.body._id, 'PRG-0009')).status).toBe(409);
    // The order is invoiced through the same conditional write as before.
    expect((await as(t.reem).get(`/sales/quotes/orders/${o1._id}`)).body).toMatchObject({ state: 'invoiced', invoicedHalalas: o1.totalHalalas });
    // Sales reads its own issued invoice.
    expect((await as(t.reem).get(`/finance/invoices/${d1.body._id}`)).status).toBe(200);
    expect((await as(t.reem).get(`/finance/invoices/${d1.body._id}`)).body.history).toEqual([]);

    // The next issued invoice takes the next number — the discarded draft took none.
    const d3 = await draftFromOrder(t.shahad, o2._id);
    expect((await issue(t.shahad, d3.body._id, 'PRG-0001')).status).toBe(409); // the program's number is unique
    const i3 = await issue(t.shahad, d3.body._id, 'PRG-0003');
    expect(i3.body.number).toMatch(/-00002$/);
    expect(i3.body.zatca.sequence).toBe(2);
  });

  it('two drafts on the same remainder: the first issue claims it, the second issue is 409; a total above the remainder is 409', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const o = await order(ctx, 2);
    const a = await draftFromOrder(t.shahad, o._id);
    const b = await draftFromOrder(t.abdulaziz, o._id);
    expect((await issue(t.shahad, a.body._id, 'PRG-A')).status).toBe(200);
    const second = await issue(t.abdulaziz, b.body._id, 'PRG-B');
    expect(second.status).toBe(409);
    expect(second.body.error.details.code).toBe('order_invoicing_conflict');
    expect((await Invoice.findById(b.body._id))!.status).toBe('draft');
    // Half the order in a first invoice, then a draft for more than what is left.
    const o2 = await order(ctx, 2);
    const half = await draftFromOrder(t.shahad, o2._id, { lines: [{ descriptionAr: 'كرتون — الدفعة الأولى', unit: 'ton', quantity: 1, unitPriceHalalas: 60_000_00, itemId: ctx.cardboardId }] });
    expect(half.body.prefilled.totalHalalas).toBe(o2.totalHalalas);
    // The lines differ from what the order prefilled: the reason is required at issue.
    expect((await issue(t.shahad, half.body._id, 'PRG-H1')).status).toBe(400);
    expect((await issue(t.shahad, half.body._id, 'PRG-H1', { differenceReason: 'الدفعة الأولى' })).body.difference).toMatchObject({ reason: 'الدفعة الأولى' });
    const tooMuch = await draftFromOrder(t.shahad, o2._id, { lines: [{ descriptionAr: 'كرتون', unit: 'ton', quantity: 1.5, unitPriceHalalas: 60_000_00 }] });
    expect(tooMuch.body.lines[0]).toMatchObject({ quantity: 1.5, lineTotalHalalas: 90_000_00 });
    const r = await issue(t.shahad, tooMuch.body._id, 'PRG-H2', { differenceReason: 'تجربة' });
    expect(r.status).toBe(409);
    expect(r.body.error.details.remainingHalalas).toBe(69_000_00);
  });

  it('every line carries a unit: a line without one is refused on the draft, on the one-call registration and at issue', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const o = await order(ctx, 1);
    const noUnit = await draftFromOrder(t.shahad, o._id, { lines: [{ descriptionAr: 'كرتون', quantity: 1, unitPriceHalalas: 60_000_00 }] });
    expect(noUnit.status).toBe(400);
    expect(JSON.stringify(noUnit.body)).toContain('الوحدة مطلوبة');
    expect((await draftFromOrder(t.shahad, o._id, { lines: [{ descriptionAr: 'كرتون', unit: 'bag', quantity: 1, unitPriceHalalas: 1 }] })).status).toBe(400);
    expect((await draftFromOrder(t.shahad, o._id, { lines: [{ descriptionAr: 'كرتون', unit: 'ton', quantity: 1.2345, unitPriceHalalas: 1 }] })).status).toBe(400);
    const d = await draftFromOrder(t.shahad, o._id);
    expect((await as(t.shahad).patch(`/finance/invoices/${d.body._id}`, { lines: [{ descriptionAr: 'كرتون', quantity: 1, unitPriceHalalas: 1 }] })).status).toBe(400);
    // A line that lost its unit (an older record) is caught at issue.
    await Invoice.updateOne({ _id: d.body._id }, { $unset: { 'lines.0.unit': 1 } });
    const at = await issue(t.shahad, d.body._id, 'PRG-U1');
    expect(at.status).toBe(400);
    expect(at.body.error.details[0].path).toBe('lines.0.unit');
    // The one-call registration (Sales tests, seed) obeys the same rule.
    const one = await as(t.shahad).post('/finance/invoices', { salesOrderId: o._id, externalNumber: 'PRG-U2', issueDateTime: new Date().toISOString(), dueDate: inDays(30), lines: [{ descriptionAr: 'كرتون', quantity: 1, unitPriceHalalas: 60_000_00 }], differenceReason: 'x' });
    expect(one.status).toBe(400);
  });
});

describe('Finance F5 — «جاهز للفوترة» [FIN §7; DECISIONS §30 Q3]', () => {
  it('orders, contracts, finished operations jobs and initiative revenue are rows; Sales marks «طلب فوترة»; nobody outside Finance reads the queue', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const o = await order(ctx, 2);
    const { job } = await finishedJob(ctx, o._id);
    // A contract with one done entry (quantities recorded) and one planned entry.
    const contract = await SalesContract.create({ number: 'CNT-2026-90001', customerId: ctx.customerId, ownerUserId: ctx.u.reem._id, departmentId: ctx.depts.sales, startDate: new Date(), endDate: new Date(Date.now() + 365 * 86_400_000), items: [{ itemId: ctx.cardboardId, descriptionAr: 'فرز كرتون', unit: 'visit', agreedPriceHalalas: 50_000 }], schedule: [{ plannedAt: new Date(Date.now() - 86_400_000), kind: 'pickup', status: 'done', doneAt: new Date(Date.now() - 86_400_000) }, { plannedAt: new Date(Date.now() + 86_400_000), kind: 'pickup' }], state: 'active' });
    // Approved initiative revenue for an entity whose party is also a CRM customer-less party.
    const party = await Party.create({ legalNameAr: 'جمعية سكنية تجريبية', normalizedName: normalizeArabic('جمعية سكنية تجريبية'), roles: ['customer'] });
    const entity = await SusEntity.create({ partyId: party._id, sector: 'residential', region: 'الرياض' });
    const ini = await SusInitiative.create({ number: 'INI-2026-90001', departmentId: ctx.depts.sales, entityId: entity._id, contact: { name: 'منسق', mobile: '0500000000' }, region: 'الرياض', requesterUserId: ctx.u.reem._id, nameAr: 'مبادرة الحي', visitDate: today(), state: 'done', stateEnteredAt: new Date(), holder: 'sustainability', receivedKg: 800 });
    const rev = await SusRevenue.create({ initiativeId: ini._id, initiativeNumber: ini.number, amountHalalas: 40_000, basis: 'حسب الوزن', state: 'approved', enteredByUserId: ctx.u.shahad._id, enteredAt: new Date(), decidedByUserId: ctx.u.abdulaziz._id, decidedAt: new Date() });

    for (const tok of [t.reem, t.mgr, t.ceo]) expect((await as(tok).get('/finance/invoices/ready')).status).toBe(403);
    const q = await as(t.shahad).get('/finance/invoices/ready');
    expect(q.status, JSON.stringify(q.body)).toBe(200);
    const byKind = (k: string) => q.body.items.filter((r: { kind: string }) => r.kind === k);
    expect(byKind('order')).toHaveLength(1);
    // The job is on the order's request: it enriches the order row (no row of its own).
    expect(byKind('order')[0]).toMatchObject({ number: o.number, amountHalalas: o.totalHalalas, opsJob: { id: String(job._id), totalKg: 1550 } });
    expect(byKind('ops')).toHaveLength(0);
    expect(byKind('contract')[0]).toMatchObject({ number: contract.number, detailAr: '1 موعد منفَّذ' });
    expect(byKind('initiative')[0]).toMatchObject({ id: String(rev._id), number: 'INI-2026-90001', customerName: 'جمعية سكنية تجريبية', amountHalalas: 40_000 });

    // «طلب فوترة»: the owner marks the order — Finance is told, the row moves to the top; another rep cannot.
    expect((await as(t.majed).post(`/sales/quotes/orders/${o._id}/billing-request`, {})).status).toBe(404);
    // The owner's walk (point 5): outside Sales the answer is 403 before the body is read, whatever it holds.
    for (const tok of [t.shahad, t.lama]) expect((await as(tok).post(`/sales/quotes/orders/${o._id}/billing-request`, { note: 1 })).status).toBe(403);
    expect((await as(t.shahad).post(`/sales/contracts/${String(new Types.ObjectId())}/billing-request`, { note: 1 })).status).toBe(403);
    const mark = await as(t.reem).post(`/sales/quotes/orders/${o._id}/billing-request`, { note: 'سُلّمت الحاويات' });
    expect(mark.status, JSON.stringify(mark.body)).toBe(200);
    expect(await Notification.exists({ userId: ctx.u.shahad._id, type: 'finance.invoice.billing_requested' })).toBeTruthy();
    expect((await as(t.reem).post(`/sales/contracts/${contract._id}/billing-request`, {})).status).toBe(200);
    const q2 = await as(t.shahad).get('/finance/invoices/ready');
    expect(q2.body.items[0].billingRequest).toBeTruthy();
    expect(q2.body.items.filter((r: { billingRequest: unknown }) => r.billingRequest)).toHaveLength(2);
    expect((await as(t.shahad).get('/finance/invoices/ready?kind=initiative')).body.total).toBe(1);

    // The order is invoiced by weight: the job's 1,250 kg of cardboard become 1.25 t; the plastic has no price item.
    const d = await draftFromOrder(t.shahad, o._id, { opsJobId: String(job._id) });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(d.body.lines[0]).toMatchObject({ unit: 'ton', quantity: 1.25, lineTotalHalalas: 75_000_00, opsJobId: String(job._id) });
    expect(d.body.unmatchedMaterials).toEqual([expect.objectContaining({ materialCode: 'plastic', kg: 300, salesPriceItemId: null })]);
    expect(d.body.prefilled.totalHalalas).toBe(86_250_00);
    // The row shows the open draft.
    expect((await as(t.shahad).get('/finance/invoices/ready?kind=order')).body.items[0].draftIds).toEqual([d.body._id]);
    const i = await issue(t.shahad, d.body._id, 'PRG-W1');
    expect(i.status, JSON.stringify(i.body)).toBe(200);
    // The weights are invoiced once: a second draft on the same job is refused, before and at issue.
    expect((await draftFromOrder(t.shahad, o._id, { opsJobId: String(job._id) })).status).toBe(409);
    // The contract and the initiative row; the order row stays while part of the order is un-invoiced.
    const dc = await as(t.shahad).post('/finance/invoices/drafts', { source: 'contract', contractId: String(contract._id), scheduleEntryIds: [String(contract.schedule[0]._id)] });
    expect(dc.status, JSON.stringify(dc.body)).toBe(201);
    expect(dc.body.lines[0]).toMatchObject({ unit: 'visit', quantity: 1 });
    expect((await as(t.shahad).post('/finance/invoices/drafts', { source: 'contract', contractId: String(contract._id), scheduleEntryIds: [String(contract.schedule[0]._id)], opsJobId: String(job._id) })).status).toBe(400);
    const dc2 = await as(t.shahad).post('/finance/invoices/drafts', { source: 'contract', contractId: String(contract._id), scheduleEntryIds: [String(contract.schedule[0]._id)] });
    expect((await issue(t.shahad, dc.body._id, 'PRG-C1')).status).toBe(200);
    expect((await issue(t.shahad, dc2.body._id, 'PRG-C2')).status).toBe(409);
    const di = await as(t.shahad).post('/finance/invoices/drafts', { source: 'initiative', initiativeRevenueId: String(rev._id) });
    expect(di.status, JSON.stringify(di.body)).toBe(201);
    expect(di.body).toMatchObject({ source: 'initiative', sourceRef: { type: 'initiative', number: 'INI-2026-90001' }, customer: { legalNameAr: 'جمعية سكنية تجريبية' }, totalHalalas: 46_000 });
    expect((await issue(t.shahad, di.body._id, 'PRG-I1')).status).toBe(200);
    expect((await SusRevenue.findById(rev._id))!.invoiceNumber).toMatch(/^PRG-I1 \(INV-/);
    expect((await as(t.shahad).post('/finance/invoices/drafts', { source: 'initiative', initiativeRevenueId: String(rev._id) })).status).toBe(409);
    const after = await as(t.shahad).get('/finance/invoices/ready');
    expect(after.body.counts).toMatchObject({ contract: 0, initiative: 0, ops: 0, order: 1 });
  });

  it('a finished job with no order or contract is its own row and opens a «أخرى» draft with its weights; «أخرى» needs a reason and the Finance manager, never its preparer', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const req = await SalesRequest.create({ number: 'SRT-2026-90002', type: 'sortingContract', workflowType: 'sortingContract', customerId: ctx.customerId, title: 'فرز تجريبي', ownerUserId: ctx.u.reem._id, departmentId: ctx.depts.sales, state: 'closed_success', stateEnteredAt: new Date() });
    await Material.create({ code: 'cardboard', nameAr: 'كرتون', salesPriceItemId: ctx.cardboardId });
    const job = await OpsJob.create({ sourceType: 'sales_request', sourceId: req._id, number: req.number, departmentCode: 'sales', referredAt: new Date(), beneficiary: { name: 'شركة الخليج للتغليف', customerId: ctx.customerId }, serviceAr: 'عقد فرز', state: 'closed_success', stateAr: SALES_REQUEST_STATE_AR.closed_success, phase: 'completed', financeNotifiedAt: new Date() });
    await WeightReceipt.create({ number: 'WGT-2026-90002', receivedOn: today(), period: today().slice(0, 7), sourceType: 'sales_request', sourceId: req._id, lines: [{ materialCode: 'cardboard', weightKg: 900 }], totalKg: 900, byUserId: ctx.u.shahad._id });
    const q = await as(t.shahad).get('/finance/invoices/ready?kind=ops');
    expect(q.body.items[0]).toMatchObject({ kind: 'ops', id: String(job._id), number: 'SRT-2026-90002', customerName: 'شركة الخليج للتغليف' });
    // «أخرى» without a reason, without a customer, without lines → 400.
    expect((await as(t.shahad).post('/finance/invoices/drafts', { source: 'other', customerId: ctx.customerId, lines: [{ descriptionAr: 'خدمة', unit: 'piece', quantity: 1, unitPriceHalalas: 100 }] })).status).toBe(400);
    expect((await as(t.shahad).post('/finance/invoices/drafts', { source: 'other', otherReason: 'خدمة لمرة واحدة', lines: [{ descriptionAr: 'خدمة', unit: 'piece', quantity: 1, unitPriceHalalas: 100 }] })).status).toBe(400);
    expect((await as(t.shahad).post('/finance/invoices/drafts', { source: 'other', otherReason: 'خدمة لمرة واحدة', customerId: ctx.customerId })).status).toBe(400);
    const d = await as(t.shahad).post('/finance/invoices/drafts', { source: 'other', otherReason: 'فرز منفَّذ بلا عقد مسجل', opsJobId: String(job._id) });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    expect(d.body).toMatchObject({ source: 'other', customerId: ctx.customerId, lines: [{ unit: 'kg', quantity: 900, unitPriceHalalas: 0, itemId: ctx.cardboardId }] });
    expect(d.body.can).toMatchObject({ issue: false, decideOther: false });
    expect(await Notification.exists({ userId: ctx.u.abdulaziz._id, type: 'finance.invoice.other_awaiting_approval' })).toBeTruthy();
    // The owner's walk (point 1): it waits in the Finance manager's inbox, «بانتظار اعتمادك» — not in the preparer's.
    const inbox = (await as(t.abdulaziz).get('/finance/inbox/meta')).body.invoiceApprovals;
    expect(inbox).toEqual([expect.objectContaining({ _id: d.body._id, kind: 'other', customerName: 'شركة الخليج للتغليف', reason: 'فرز منفَّذ بلا عقد مسجل', link: `/finance/invoices/${d.body._id}` })]);
    expect((await as(t.shahad).get('/finance/inbox/meta')).body.invoiceApprovals).toEqual([]);
    // Finance types the price; issuing before the manager approves is 409.
    expect((await as(t.shahad).patch(`/finance/invoices/${d.body._id}`, { lines: [{ descriptionAr: 'كرتون مفرز', unit: 'kg', quantity: 900, unitPriceHalalas: 50, itemId: ctx.cardboardId, opsJobId: String(job._id) }] })).status).toBe(200);
    expect((await issue(t.shahad, d.body._id, 'PRG-O1')).body.error.details.code).toBe('other_not_approved');
    // The Finance employee cannot approve; the manager rejects without a reason → 400; approves → issue.
    expect((await as(t.shahad).post(`/finance/invoices/${d.body._id}/other-decision`, { decision: 'approve' })).status).toBe(403);
    expect((await as(t.reem).post(`/finance/invoices/${d.body._id}/other-decision`, { decision: 'approve' })).status).toBe(403);
    expect((await as(t.abdulaziz).post(`/finance/invoices/${d.body._id}/other-decision`, { decision: 'reject' })).status).toBe(400);
    expect((await as(t.abdulaziz).post(`/finance/invoices/${d.body._id}/other-decision`, { decision: 'approve' })).status).toBe(200);
    expect(await Notification.exists({ userId: ctx.u.shahad._id, type: 'finance.invoice.other_decided' })).toBeTruthy();
    // Editing the lines after approval asks the manager again.
    expect((await as(t.shahad).patch(`/finance/invoices/${d.body._id}`, { lines: [{ descriptionAr: 'كرتون مفرز', unit: 'kg', quantity: 900, unitPriceHalalas: 60, opsJobId: String(job._id) }] })).body.otherApproval).toBeUndefined();
    expect((await as(t.abdulaziz).post(`/finance/invoices/${d.body._id}/other-decision`, { decision: 'approve' })).status).toBe(200);
    const i = await issue(t.shahad, d.body._id, 'PRG-O1');
    expect(i.status, JSON.stringify(i.body)).toBe(200);
    expect(i.body.totalHalalas).toBe(62_100);
    expect((await as(t.abdulaziz).get('/finance/inbox/meta')).body.invoiceApprovals).toEqual([]);
    expect((await as(t.shahad).get('/finance/invoices/ready?kind=ops')).body.total).toBe(0);
    // The manager's own «أخرى» draft: nobody may approve it but another Finance manager.
    const own = await as(t.abdulaziz).post('/finance/invoices/drafts', { source: 'other', otherReason: 'خدمة لمرة واحدة', customerId: ctx.customerId, lines: [{ descriptionAr: 'خدمة', unit: 'piece', quantity: 1, unitPriceHalalas: 100 }] });
    expect((await as(t.abdulaziz).post(`/finance/invoices/${own.body._id}/other-decision`, { decision: 'approve' })).status).toBe(403);
    expect((await as(t.abdulaziz).get('/finance/inbox/meta')).body.invoiceApprovals).toEqual([]);
  });
});

describe('Finance F5 — the internal copy, sending, the seller profile and the register [FIN §7 ب; DECISIONS §30 Q10, Q11]', () => {
  it('the print is an internal copy with units and per-line rates; sending needs the program PDF and is a draft e-mail until confirmed; the seller profile is frozen at issue', async () => {
    const ctx = await setup();
    const { t } = ctx;
    // The seller profile: the Finance manager only, empty until entered.
    const staffEdit = await as(t.shahad).put('/finance/settings/finance.sellerProfile', { value: { legalNameAr: 'x' } });
    expect(staffEdit.status).toBe(403);
    expect((await as(t.abdulaziz).put('/finance/settings/finance.sellerProfile', { value: { vatNumber: '123' } })).status).toBe(400);
    expect((await as(t.abdulaziz).put('/finance/settings/finance.sellerProfile', { value: { legalNameAr: 'جمعية تجريبية', vatNumber: '399999999900003', nationalAddress: 'عنوان تجريبي' } })).status).toBe(200);
    const o = await order(ctx, 1);
    const d = await draftFromOrder(t.shahad, o._id);
    const draftDoc = await as(t.shahad).get(`/finance/invoices/${d.body._id}/document`);
    expect(draftDoc.text).toContain('مسودة فاتورة — ليست فاتورة ولا تُرسل للعميل');
    const pdf = await upload(t.shahad, 'program-invoice.pdf');
    const i = await issue(t.shahad, d.body._id, 'PRG-S1', { pdfAttachmentId: pdf });
    expect(i.body.seller).toMatchObject({ legalNameAr: 'جمعية تجريبية', vatNumber: '399999999900003' });
    // A later edit of the profile leaves the issued invoice as it was recorded.
    await as(t.abdulaziz).put('/finance/settings/finance.sellerProfile', { value: { legalNameAr: 'اسم آخر' } });
    expect((await Invoice.findById(d.body._id))!.seller?.legalNameAr).toBe('جمعية تجريبية');
    const doc = await as(t.reem).get(`/finance/invoices/${d.body._id}/document`);
    expect(doc.status).toBe(200);
    expect(doc.text).toContain('نسخة داخلية — الفاتورة الأصلية صادرة من البرنامج المحاسبي');
    expect(doc.text).toContain('<td>طن</td>');
    expect(doc.text).toContain('<td>15%</td>');
    expect(doc.text).not.toContain('(15%)');
    expect(doc.text).toContain('Tax Invoice');
    expect(doc.text).toContain('جمعية تجريبية');

    // Sending: Finance — and since R6 the customer's Sales owner and the Sales manager (DECISIONS §42 Q18, finance-r6.test.ts);
    // the executive and other departments are refused. The program's PDF is what the customer receives.
    for (const tok of [t.ceo, t.lama]) expect((await as(tok).post(`/finance/invoices/${d.body._id}/send`, { to: ['ap@customer.example'] })).status).toBe(403);
    expect((await as(t.shahad).post(`/finance/invoices/${d.body._id}/send`, { to: ['not-an-email'] })).status).toBe(400);
    const sent = await as(t.shahad).post(`/finance/invoices/${d.body._id}/send`, { to: ['ap@customer.example'], note: 'مع الشكر' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.emailState).toBe('draft_unsent');
    expect(sent.body.mailto).toMatch(/^mailto:ap@customer\.example\?subject=/);
    expect(sent.body.sendLog).toHaveLength(1);
    const mail = await EmailMessage.findById(sent.body.emailMessageId).lean();
    expect(mail).toMatchObject({ recordType: 'invoice', state: 'draft_unsent' });
    expect(mail!.attachmentIds.map(String)).toEqual([pdf]);
    // An invoice recorded without the program's PDF cannot be sent yet.
    const o2 = await order(ctx, 1);
    const d2 = await draftFromOrder(t.shahad, o2._id);
    await setSetting('finance.invoicePdfRequired', false, SYSTEM_ACTOR); // the executive switched the rule off
    await issue(t.shahad, d2.body._id, 'PRG-S2', { pdfAttachmentId: undefined });
    await setSetting('finance.invoicePdfRequired', true, SYSTEM_ACTOR);
    expect((await as(t.shahad).post(`/finance/invoices/${d2.body._id}/send`, { to: ['ap@customer.example'] })).status).toBe(400);
    // A draft cannot be sent.
    const o3 = await order(ctx, 1);
    const d3 = await draftFromOrder(t.shahad, o3._id);
    expect((await as(t.shahad).post(`/finance/invoices/${d3.body._id}/send`, { to: ['ap@customer.example'] })).status).toBe(404);

    // «سجل الفواتير الصادرة» on the export builder: Finance only, issued records by default.
    const fields = ['number', 'externalNumber', 'status', 'customer', 'subtotal', 'vat', 'total', 'collectionState'];
    expect((await as(t.reem).post('/export', { resource: 'fin.invoices.register', fields, filters: {}, format: 'preview' })).status).toBe(403);
    const reg = await as(t.shahad).post('/export', { resource: 'fin.invoices.register', fields, filters: {}, format: 'preview' });
    expect(reg.status, JSON.stringify(reg.body)).toBe(200);
    expect(JSON.stringify(reg.body)).toContain('PRG-S1');
    expect(JSON.stringify(reg.body)).not.toContain('مسودة فاتورة');
    const drafts = await as(t.shahad).post('/export', { resource: 'fin.invoices.register', fields, filters: { status: 'draft' }, format: 'preview' });
    expect(JSON.stringify(drafts.body)).toContain('مسودة فاتورة');
  });
});

describe('Finance F5 — one revenue function [FIN §2, §7; SAL §11; DECISIONS §30 Q4]', () => {
  it('«إجمالي الإيرادات» is the register before VAT and equals the Sales revenue KPI; drafts count nowhere', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const o1 = await order(ctx, 1);
    const o2 = await order(ctx, 2);
    const a = await draftFromOrder(t.shahad, o1._id);
    await issue(t.shahad, a.body._id, 'PRG-R1');
    await draftFromOrder(t.shahad, o2._id); // a draft: not revenue
    const dash = await as(t.shahad).get(`/finance/dashboard?from=${today()}&to=${today()}`);
    expect(dash.status, JSON.stringify(dash.body)).toBe(200);
    const card = dash.body.cards.find((c: { code: string }) => c.code === 'revenue');
    expect(card).toMatchObject({ count: 1, amountHalalas: o1.subtotalHalalas });
    expect(card.amountHalalas).toBe(60_000_00); // before VAT
    // F8: the card opens the revenue register on the invoices line (DECISIONS §30 Q15).
    expect(card.link).toMatch(/^\/finance\/revenue\?.*side=invoiced/);
    const kpi = await as(t.mgr).get(`/sales/management/kpi?period=${today().slice(0, 7)}`);
    const by = Object.fromEntries(kpi.body.kpis.map((k: { code: string }) => [k.code, k]));
    expect(by['sales.revenue'].actual).toBe(card.amountHalalas);
    // Customer Service's «آخر فاتورة» never shows a draft.
    const { lastInvoiceForShare } = await import('./share');
    expect((await lastInvoiceForShare(ctx.customerId))?.externalNumber).toBe('PRG-R1');
  });

  it('a new user with no Finance role and the system admin read nothing of the register', async () => {
    const ctx = await setup();
    const admin = await makeUser('admin2@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
    const tok = await loginAs(admin.email);
    expect((await as(tok).get('/finance/invoices')).status).toBe(403);
    expect((await as(tok).get('/finance/invoices/ready')).status).toBe(403);
    expect((await as(tok).post('/finance/invoices/drafts', { source: 'order', salesOrderId: (await order(ctx, 1))._id })).status).toBe(403);
  });
});

describe('Finance F5 — the owner\'s walk: the program\'s PDF and the reason a form is refused [FIN §7 ب; DECISIONS §30 Q1]', () => {
  it('the PDF is required at issue while «finance.invoicePdfRequired» is on; an invoice issued without it is «بلا ملف البرنامج», listed by a filter, and takes its file later, once, audited', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const o = await order(ctx, 1);
    const d = await draftFromOrder(t.shahad, o._id);
    // On by default: no PDF → 400 naming the field; the one-call registration is held to the same rule.
    const refused = await issue(t.shahad, d.body._id, 'PRG-P1', { pdfAttachmentId: undefined });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('ملف الفاتورة من البرنامج المحاسبي مطلوب');
    expect(refused.body.error.details).toEqual([{ path: 'pdfAttachmentId', message: 'ملف الفاتورة من البرنامج مطلوب' }]);
    const o2 = await order(ctx, 1);
    expect((await as(t.shahad).post('/finance/invoices', { salesOrderId: o2._id, externalNumber: 'PRG-P9', issueDateTime: new Date(Date.now() - 60_000).toISOString(), dueDate: inDays(30) })).status).toBe(400);
    // Only the executive switches it off (a control, like the payment proof); Finance's own users cannot.
    expect((await as(t.abdulaziz).put('/finance/settings/finance.invoicePdfRequired', { value: false })).status).toBe(403);
    expect((await as(t.ceo).put('/finance/settings/finance.invoicePdfRequired', { value: false })).status).toBe(200);
    const bare = await issue(t.shahad, d.body._id, 'PRG-P1', { pdfAttachmentId: undefined });
    expect(bare.status, JSON.stringify(bare.body)).toBe(200);
    expect(bare.body).toMatchObject({ missingPdf: true, can: { send: false, attachPdf: true } });
    await setSetting('finance.invoicePdfRequired', true, SYSTEM_ACTOR);
    const withPdf = await draftFromOrder(t.shahad, o2._id);
    expect((await issue(t.shahad, withPdf.body._id, 'PRG-P2')).body).toMatchObject({ missingPdf: false, can: { attachPdf: false } });
    // The filter «بلا ملف البرنامج»: this one only.
    const missing = await as(t.shahad).get('/finance/invoices?missingPdf=true');
    expect(missing.body.items.map((i: { externalNumber: string; missingPdf: boolean }) => [i.externalNumber, i.missingPdf])).toEqual([['PRG-P1', true]]);
    // Attached later: Finance only, once, a history row and an audit entry; then it can be sent.
    const file = await upload(t.shahad, 'program-late.pdf');
    expect((await as(t.reem).post(`/finance/invoices/${d.body._id}/pdf`, { pdfAttachmentId: file })).status).toBe(403);
    expect((await as(t.shahad).post(`/finance/invoices/${d.body._id}/pdf`, {})).status).toBe(400);
    const attached = await as(t.shahad).post(`/finance/invoices/${d.body._id}/pdf`, { pdfAttachmentId: file });
    expect(attached.status, JSON.stringify(attached.body)).toBe(200);
    expect(attached.body).toMatchObject({ missingPdf: false, can: { send: true, attachPdf: false } });
    expect(attached.body.history.at(-1)).toMatchObject({ type: 'pdf_attached', note: 'PRG-P1' });
    expect(await AuditLog.exists({ resource: 'finance.invoices', resourceId: d.body._id, 'after.pdfAttachmentId': file })).toBeTruthy();
    const again = await as(t.abdulaziz).post(`/finance/invoices/${d.body._id}/pdf`, { pdfAttachmentId: await upload(t.abdulaziz, 'other.pdf') });
    expect(again.status).toBe(409);
    expect(again.body.error.details).toMatchObject({ code: 'pdf_already_attached' });
    expect((await as(t.shahad).get('/finance/invoices?missingPdf=true')).body.total).toBe(0);
  });

  it('a refused form says why in its headline: a line without a unit names the field and the line', async () => {
    const ctx = await setup();
    const res = await as(ctx.t.shahad).post('/finance/invoices/drafts', { source: 'other', otherReason: 'خدمة لمرة واحدة', customerId: ctx.customerId, lines: [{ descriptionAr: 'خدمة', quantity: 1, unitPriceHalalas: 100 }] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'validation_error', message: 'الوحدة مطلوبة (البند 1)' });
    expect(res.body.error.details[0]).toMatchObject({ path: 'lines.0.unit', message: 'الوحدة مطلوبة' });
  });
});
