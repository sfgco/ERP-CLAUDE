import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { AuditLog } from '../../core/audit/model';
import { Outbox as OutboxEvent } from '../../core/outbox/model';
import { StageLog } from '../../core/workflow/model';
import { riyadhPeriod } from '../../core/kpi/service';
import { buildCards } from './analysis.service';
import { MktEvent, MktExpense, MktTicket } from './model';

const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(app()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(app()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
});

/**
 * Fixtures: Marketing (manager hind, staff lama and noura), Finance (manager fahad, staff shahad), Procurement (salem),
 * an executive, a member of HR, and `mix` — a Marketing manager who also holds the Finance manager role (FIN §12).
 */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const marketing = await makeDepartment('marketing', 'التسويق');
  const finance = await makeDepartment('finance', 'المالية');
  const procurement = await makeDepartment('procurement', 'المشتريات');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const mk = { departmentId: marketing._id };
  const u = {
    hind: await makeUser('hind@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(marketing._id) }], mk),
    lama: await makeUser('lama@eayni.local', [{ role: 'employee' }], mk),
    noura: await makeUser('noura@eayni.local', [{ role: 'employee' }], mk),
    mix: await makeUser('mix@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(marketing._id) }, { role: 'finance_manager' }], mk),
    fahad: await makeUser('fahad@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }], { departmentId: finance._id }),
    shahad: await makeUser('shahad@eayni.local', [{ role: 'employee' }, { role: 'finance_staff' }], { departmentId: finance._id }),
    salem: await makeUser('salem@eayni.local', [{ role: 'employee' }], { departmentId: procurement._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    omar: await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const made = await api(t.hind).post('/marketing/projects', { nameAr: 'تطبيق عيني', platforms: ['Instagram'], segments: ['families'], ownerUserId: String(u.lama._id), startDate: '2026-01-01', plannedBudgetHalalas: 50_000_00 });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return { u, t, projectId: made.body._id as string };
}
type Fx = Awaited<ReturnType<typeof setup>>;
const expense = (fx: Fx, extra: Record<string, unknown> = {}) => ({ projectId: fx.projectId, requestType: 'إعلانات ممولة', purpose: 'حملة إعلانية ممولة على Instagram', amountHalalas: 8_000_00, ...extra });
const act = (token: string, kind: 'expenses' | 'procurement', id: string, body: Record<string, unknown>) => api(token).post(`/marketing/${kind}/${id}/actions`, body);

describe('Marketing M2 — expense requests [MKT §8]', () => {
  it('staff add a request on their project with the reserved number; the manager is told; type comes from the list; a stranger to the project cannot', async () => {
    const fx = await setup();
    const quote = await upload(fx.t.lama, 'quote.pdf');
    const made = await api(fx.t.lama).post('/marketing/expenses', expense(fx, { attachmentIds: [quote] }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.number).toMatch(/^FRQ-\d{4}-\d{5}$/);
    expect(made.body).toMatchObject({ state: 'new', stateAr: 'جديد', holder: 'marketing', requesterName: fx.u.lama.displayNameAr, projectName: 'تطبيق عيني', amountHalalas: 8_000_00 });
    expect(await Notification.exists({ userId: fx.u.hind._id, type: 'marketing.request.review' })).toBeTruthy();
    expect(await AuditLog.exists({ resource: 'marketing.expenses', action: 'create' })).toBeTruthy();
    expect((await api(fx.t.lama).post('/marketing/expenses', expense(fx, { requestType: 'نوع غير معروف' }))).status).toBe(400);
    expect((await api(fx.t.lama).post('/marketing/expenses', { requestType: 'إعلانات ممولة', purpose: 'بلا مشروع', amountHalalas: 100 })).status).toBe(400);
    // noura is not on the project (Q13): she cannot raise a request on it, nor see lama's.
    expect((await api(fx.t.noura).post('/marketing/expenses', expense(fx))).status).toBe(400);
    expect((await api(fx.t.noura).get(`/marketing/expenses/${made.body._id}`)).status).toBe(404);
    expect((await api(fx.t.noura).get('/marketing/expenses')).body.items).toEqual([]);
    expect((await api(fx.t.omar).post('/marketing/expenses', expense(fx))).status).toBe(403);
    expect((await api(fx.t.omar).get('/marketing/expenses')).status).toBe(403);
    // The quote opens for whoever may open the request.
    expect((await api(fx.t.hind).get(`/files/${quote}/url`)).status).toBe(200);
    expect((await api(fx.t.noura).get(`/files/${quote}/url`)).status).toBeGreaterThanOrEqual(403);
  });

  it('the whole cycle on one record and one number: manager sends, Finance completes, approves, pays with proof; every step is logged and announced', async () => {
    const fx = await setup();
    const id = (await api(fx.t.lama).post('/marketing/expenses', expense(fx))).body._id as string;
    const number = (await api(fx.t.lama).get(`/marketing/expenses/${id}`)).body.number as string;
    // Q6: staff do not send; Finance does not see a request that has not been sent.
    expect((await act(fx.t.lama, 'expenses', id, { action: 'submit' })).status).toBe(403);
    expect((await api(fx.t.fahad).get(`/marketing/expenses/${id}`)).status).toBe(404);
    expect((await api(fx.t.fahad).get('/marketing/expenses?view=incoming')).body.items).toEqual([]);
    const sent = await act(fx.t.hind, 'expenses', id, { action: 'submit' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ state: 'at_finance', stateAr: 'بانتظار اعتماد المالية', holder: 'finance' });
    for (const who of [fx.u.fahad, fx.u.shahad]) expect(await Notification.exists({ userId: who._id, type: 'marketing.expense.awaiting_finance' })).toBeTruthy();
    // Finance reads the FIN §5 label of the same state (Q3); Marketing can no longer edit.
    const queue = await api(fx.t.shahad).get('/marketing/expenses?view=incoming');
    expect(queue.body.items).toHaveLength(1);
    expect(queue.body.items[0]).toMatchObject({ number, stateAr: 'تحت المراجعة', marketingStateAr: 'بانتظار اعتماد المالية' });
    // The incoming row names its project; Finance does not list Marketing's projects, so the page never asks (ERP-021).
    expect(queue.body.items[0].projectName).toBeTruthy();
    expect((await api(fx.t.shahad).get('/marketing/projects')).status).toBe(403);
    expect((await api(fx.t.lama).patch(`/marketing/expenses/${id}`, { amountHalalas: 9_000_00 })).status).toBe(400);
    // Finance staff ask for completion (reason required); they cannot approve.
    expect((await act(fx.t.shahad, 'expenses', id, { action: 'finance_return' })).status).toBe(400);
    expect((await act(fx.t.shahad, 'expenses', id, { action: 'finance_approve' })).status).toBe(403);
    expect((await act(fx.t.shahad, 'expenses', id, { action: 'finance_return', reason: 'أرفقوا عرض السعر' })).body).toMatchObject({ state: 'finance_needs_info', stateAr: 'يحتاج استكمال' });
    expect((await api(fx.t.lama).get(`/marketing/expenses/${id}`)).body).toMatchObject({ stateAr: 'يحتاج استكمال بيانات', holder: 'marketing', finance: { completionRequest: 'أرفقوا عرض السعر' } });
    const quote = await upload(fx.t.lama, 'quote.pdf');
    expect((await api(fx.t.lama).patch(`/marketing/expenses/${id}`, { addAttachmentIds: [quote] })).status).toBe(200);
    await act(fx.t.hind, 'expenses', id, { action: 'submit' });
    // Marketing has no path to the financial decision or to the amounts.
    for (const token of [fx.t.hind, fx.t.lama, fx.t.ceo]) expect((await act(token, 'expenses', id, { action: 'finance_approve' })).status).toBe(403);
    expect((await act(fx.t.hind, 'expenses', id, { action: 'submit', approvedAmountHalalas: 1 })).status).toBe(403);
    expect((await act(fx.t.fahad, 'expenses', id, { action: 'finance_approve', approvedAmountHalalas: 9_000_00 })).status).toBe(400);
    const approved = await act(fx.t.fahad, 'expenses', id, { action: 'finance_approve', approvedAmountHalalas: 7_500_00, notes: 'ضمن بند الإعلانات' });
    expect(approved.body).toMatchObject({ state: 'approved', finance: { decision: 'approved', decidedByName: fx.u.fahad.displayNameAr, approvedAmountHalalas: 7_500_00 } });
    // After approval Marketing cannot cancel.
    expect((await act(fx.t.hind, 'expenses', id, { action: 'cancel', reason: 'تغيّرت الخطة' })).status).toBe(400);
    expect((await act(fx.t.shahad, 'expenses', id, { action: 'start_payment' })).body).toMatchObject({ state: 'paying', stateAr: 'بانتظار السداد', marketingStateAr: 'قيد الصرف' });
    // «تم الصرف» needs the payment proof; the paid amount cannot exceed the approved one.
    expect((await act(fx.t.shahad, 'expenses', id, { action: 'mark_paid' })).status).toBe(400);
    const proof = await upload(fx.t.shahad, 'transfer.pdf');
    expect((await act(fx.t.shahad, 'expenses', id, { action: 'mark_paid', paymentProofAttachmentId: proof, paidAmountHalalas: 8_000_00 })).status).toBe(400);
    const paid = await act(fx.t.shahad, 'expenses', id, { action: 'mark_paid', paymentProofAttachmentId: proof });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body).toMatchObject({ number, state: 'paid', holder: 'marketing', finance: { paidAmountHalalas: 7_500_00, paymentProofAttachmentId: proof } });
    // Marketing sees the state, the decision and the proof [MKT §8.2.4].
    const mine = await api(fx.t.lama).get(`/marketing/expenses/${id}`);
    expect(mine.body).toMatchObject({ number, stateAr: 'تم الصرف', actions: [], closed: true, holderAr: '—' });
    expect((await api(fx.t.lama).get(`/files/${proof}/url`)).status).toBe(200);
    expect(mine.body.log.map((l: { type: string }) => l.type)).toEqual(['created', 'submit', 'finance_return', 'updated', 'submit', 'finance_approve', 'start_payment', 'mark_paid']);
    expect(await StageLog.countDocuments({ recordType: 'marketing_expense', recordId: id })).toBe(6);
    expect(await Notification.countDocuments({ userId: fx.u.lama._id, type: 'marketing.expense.updated' })).toBe(4);
    expect(await OutboxEvent.exists({ type: 'marketing.expense.sent_to_finance', aggregateId: id })).toBeTruthy();
    expect(await OutboxEvent.exists({ type: 'marketing.expense.paid', aggregateId: id })).toBeTruthy();
    expect(await MktEvent.countDocuments({ recordType: 'expense', recordId: id })).toBe(8);
  });

  it('rejection needs a reason; cancelling needs one and is the requester’s or the manager’s; FIN §12: nobody decides on his own request', async () => {
    const fx = await setup();
    const a = (await api(fx.t.lama).post('/marketing/expenses', expense(fx))).body._id as string;
    await act(fx.t.hind, 'expenses', a, { action: 'submit' });
    expect((await act(fx.t.fahad, 'expenses', a, { action: 'finance_reject' })).status).toBe(400);
    const rejected = await act(fx.t.fahad, 'expenses', a, { action: 'finance_reject', reason: 'خارج الميزانية' });
    expect(rejected.body).toMatchObject({ state: 'rejected', closed: true, holderAr: '—', finance: { decision: 'rejected', rejectionReason: 'خارج الميزانية' } });
    expect((await api(fx.t.lama).get(`/marketing/expenses/${a}`)).body.finance.rejectionReason).toBe('خارج الميزانية');
    // Cancel: reason required; another staff member cannot; the requester can while it is with Finance.
    const b = (await api(fx.t.lama).post('/marketing/expenses', expense(fx))).body._id as string;
    expect((await act(fx.t.lama, 'expenses', b, { action: 'cancel' })).status).toBe(400);
    await act(fx.t.hind, 'expenses', b, { action: 'submit' });
    expect((await act(fx.t.fahad, 'expenses', b, { action: 'cancel', reason: 'x' })).status).toBe(403);
    expect((await act(fx.t.lama, 'expenses', b, { action: 'cancel', reason: 'أُلغيت الحملة' })).body).toMatchObject({ state: 'cancelled', cancelReason: 'أُلغيت الحملة' });
    // mix raises and sends his own request and holds the Finance manager role: he cannot approve or reject it.
    const c = (await api(fx.t.mix).post('/marketing/expenses', expense(fx))).body._id as string;
    await act(fx.t.mix, 'expenses', c, { action: 'submit' });
    expect((await api(fx.t.mix).get(`/marketing/expenses/${c}`)).body.actions.map((x: { code: string }) => x.code)).not.toContain('finance_approve');
    expect((await act(fx.t.mix, 'expenses', c, { action: 'finance_approve' })).status).toBe(403);
    expect((await act(fx.t.mix, 'expenses', c, { action: 'finance_reject', reason: 'x' })).status).toBe(403);
    expect((await act(fx.t.fahad, 'expenses', c, { action: 'finance_approve' })).status).toBe(200);
    // lama's request sent by mix: mix is the sender, so still not his to decide.
    const d = (await api(fx.t.lama).post('/marketing/expenses', expense(fx))).body._id as string;
    await act(fx.t.mix, 'expenses', d, { action: 'submit' });
    expect((await act(fx.t.mix, 'expenses', d, { action: 'finance_approve' })).status).toBe(403);
  });

  it('monthly report against the budget: filters, list total = report total, spent is only what Finance paid; the spend card and CAC follow', async () => {
    const fx = await setup();
    const period = riyadhPeriod();
    const campaign = await api(fx.t.hind).post('/marketing/campaigns', { projectId: fx.projectId, nameAr: 'حملة الصيف', kind: 'رقمية', startDate: `${period}-01`, endDate: `${period}-28`, ownerUserId: String(fx.u.lama._id) });
    expect(campaign.status, JSON.stringify(campaign.body)).toBe(201);
    const pay = async (body: Record<string, unknown>) => {
      const id = (await api(fx.t.lama).post('/marketing/expenses', expense(fx, body))).body._id as string;
      await act(fx.t.hind, 'expenses', id, { action: 'submit' });
      await act(fx.t.fahad, 'expenses', id, { action: 'finance_approve' });
      await act(fx.t.shahad, 'expenses', id, { action: 'start_payment' });
      const proof = await upload(fx.t.shahad, 'proof.pdf');
      expect((await act(fx.t.shahad, 'expenses', id, { action: 'mark_paid', paymentProofAttachmentId: proof })).status).toBe(200);
      return id;
    };
    await pay({ amountHalalas: 10_000_00, campaignId: campaign.body._id });
    await pay({ amountHalalas: 5_000_00, requestType: 'مطبوعات' });
    // Approved but not paid = committed; new = neither.
    const open = (await api(fx.t.lama).post('/marketing/expenses', expense(fx, { amountHalalas: 2_000_00 }))).body._id as string;
    await act(fx.t.hind, 'expenses', open, { action: 'submit' });
    await act(fx.t.fahad, 'expenses', open, { action: 'finance_approve' });
    await api(fx.t.lama).post('/marketing/expenses', expense(fx, { amountHalalas: 1_000_00 }));
    const report = await api(fx.t.hind).get(`/marketing/expenses/report?period=${period}`);
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    const list = await api(fx.t.hind).get(`/marketing/expenses?period=${period}`);
    expect(report.body.totals.requests).toBe(list.body.total);
    expect(report.body.totals.requestedHalalas).toBe(list.body.totalRequestedHalalas);
    expect(report.body.byProject).toHaveLength(1);
    expect(report.body.byProject[0]).toMatchObject({ plannedBudgetHalalas: 50_000_00, requestedHalalas: 18_000_00, paidToDateHalalas: 15_000_00, paidInFilterHalalas: 15_000_00, committedHalalas: 2_000_00, remainingHalalas: 35_000_00, usedBp: 3000, requests: 4 });
    // Filters of MKT §8.2: campaign, type, state.
    expect((await api(fx.t.hind).get(`/marketing/expenses/report?campaignId=${campaign.body._id}`)).body.totals).toMatchObject({ requests: 1, requestedHalalas: 10_000_00 });
    expect((await api(fx.t.hind).get('/marketing/expenses/report?requestType=مطبوعات')).body.items).toHaveLength(1);
    expect((await api(fx.t.hind).get('/marketing/expenses/report?state=paid')).body.items).toHaveLength(2);
    // Staff: their own projects; a stranger to the project gets an empty report; Finance has no Marketing report.
    expect((await api(fx.t.lama).get('/marketing/expenses/report')).body.totals.requests).toBe(4);
    expect((await api(fx.t.noura).get('/marketing/expenses/report')).body).toMatchObject({ items: [], byProject: [] });
    expect((await api(fx.t.fahad).get('/marketing/expenses/report')).status).toBe(403);
    // Dashboard cards [MKT §4, §13]: spend = paid; CAC needs customers from promotion.
    const scope = { projectIds: null as string[] | null };
    const cards = await buildCards(['spend', 'cac'], period, scope);
    expect(cards.find((c) => c.code === 'spend')).toMatchObject({ actual: 15_000_00 });
    expect(cards.find((c) => c.code === 'cac')?.actual).toBeNull();
    const typed = await api(fx.t.lama).post('/marketing/actuals', { projectId: fx.projectId, period, metricCode: 'promo_customers', value: 60 });
    expect(typed.status, JSON.stringify(typed.body)).toBe(201);
    expect((await buildCards(['cac'], period, scope))[0]).toMatchObject({ actual: 250_00 });
    // Card value = list total: the spend card opens the expenses paid in that month.
    const spendCard = (await api(fx.t.hind).get(`/marketing/dashboard?period=${period}`)).body.cards.find((c: { code: string }) => c.code === 'spend');
    expect(spendCard).toMatchObject({ actual: 15_000_00, pendingSlice: null, link: `/marketing/expenses?paidPeriod=${period}&state=paid` });
    const behind = await api(fx.t.hind).get(`/marketing/expenses?paidPeriod=${period}&state=paid`);
    expect(behind.body).toMatchObject({ total: 2, totalPaidHalalas: spendCard.actual });
    expect((await buildCards(['spend'], period, { projectIds: null, campaignId: campaign.body._id } as never))[0]).toMatchObject({ actual: 10_000_00 });
    // The export report carries the same rows.
    const exported = await api(fx.t.hind).post('/export', { resource: 'marketing.report.expenses_budget', fields: ['number', 'project', 'state', 'amount', 'paid', 'remaining'], filters: { from: period, to: period }, format: 'preview' });
    expect(exported.status, JSON.stringify(exported.body)).toBe(200);
    expect(exported.body.rows).toHaveLength(4);
    expect(exported.body.rows.filter((r: unknown[]) => r[2] === 'تم الصرف')).toHaveLength(2);
  });
});

describe('Marketing M2 — procurement tickets [MKT §10]', () => {
  const ticket = (fx: Fx, extra: Record<string, unknown> = {}) => ({ projectId: fx.projectId, requestType: 'مطبوعات', description: 'رول أب وبروشورات للمعرض', quantity: 200, unit: 'نسخة', specifications: 'مقاس A5 ملوّن', neededBy: '2026-12-20', notes: 'التسليم في المقر', ...extra });

  it('the whole route on one ticket and one number: Marketing raises, Procurement quotes, Finance approves, Procurement executes and delivers, Marketing confirms receipt', async () => {
    const fx = await setup();
    const made = await api(fx.t.lama).post('/marketing/procurement', ticket(fx));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.number).toMatch(/^PRQ-\d{4}-\d{5}$/);
    expect(made.body).toMatchObject({ state: 'new', subjectLabel: 'تطبيق عيني', quantity: 200, neededBy: '2026-12-20' });
    const id = made.body._id as string;
    const number = made.body.number as string;
    expect((await api(fx.t.salem).get(`/marketing/procurement/${id}`)).status).toBe(404);
    expect((await act(fx.t.lama, 'procurement', id, { action: 'submit' })).status).toBe(403);
    expect((await act(fx.t.hind, 'procurement', id, { action: 'submit' })).body).toMatchObject({ state: 'under_review', stateAr: 'قيد المراجعة', holder: 'procurement' });
    expect(await Notification.exists({ userId: fx.u.salem._id, type: 'marketing.procurement.incoming' })).toBeTruthy();
    const incoming = await api(fx.t.salem).get('/marketing/procurement?view=incoming');
    expect(incoming.body.items.map((x: { number: string }) => x.number)).toEqual([number]);
    // The incoming row names its project; Procurement does not list Marketing's projects, so the page never asks (ERP-021).
    expect(incoming.body.items[0].subjectLabel).toBe('تطبيق عيني');
    expect((await api(fx.t.salem).get('/marketing/projects')).status).toBe(403);
    // Quotes: Procurement only [MKT §10.2 صلاحيات قسم التسويق]; a transfer to Finance needs one.
    expect((await act(fx.t.salem, 'procurement', id, { action: 'send_to_finance' })).status).toBe(400);
    const file = await upload(fx.t.hind, 'q.pdf');
    for (const token of [fx.t.hind, fx.t.lama])
      expect((await api(token).post(`/marketing/procurement/${id}/quotes`, { supplierName: 'مورد', amountHalalas: 100, attachmentId: file })).status).toBe(403);
    // Finance has not received the ticket yet.
    expect((await api(fx.t.fahad).post(`/marketing/procurement/${id}/quotes`, { supplierName: 'مورد', amountHalalas: 100, attachmentId: file })).status).toBe(404);
    const q1 = await upload(fx.t.salem, 'q1.pdf');
    const q2 = await upload(fx.t.salem, 'q2.pdf');
    await api(fx.t.salem).post(`/marketing/procurement/${id}/quotes`, { supplierName: 'مطبعة الأولى', amountHalalas: 4_200_00, attachmentId: q1, deliveryDays: 5 });
    const quoted = await api(fx.t.salem).post(`/marketing/procurement/${id}/quotes`, { supplierName: 'مطبعة الثانية', amountHalalas: 3_900_00, attachmentId: q2 });
    expect(quoted.status, JSON.stringify(quoted.body)).toBe(201);
    const [first, second] = quoted.body.quotes as { _id: string }[];
    // Two quotes: Procurement names its recommendation.
    expect((await act(fx.t.salem, 'procurement', id, { action: 'send_to_finance' })).status).toBe(400);
    expect((await act(fx.t.salem, 'procurement', id, { action: 'send_to_finance', quoteId: second._id, notes: 'الأقل سعراً' })).body).toMatchObject({ state: 'at_finance', holder: 'finance' });
    expect(await Notification.exists({ userId: fx.u.fahad._id, type: 'marketing.procurement.awaiting_finance' })).toBeTruthy();
    // Marketing reads the quotes but cannot approve, and can no longer add or change one.
    const seen = await api(fx.t.lama).get(`/marketing/procurement/${id}`);
    expect(seen.body.quotes).toHaveLength(2);
    expect(seen.body.quotes[1]).toMatchObject({ supplierName: 'مطبعة الثانية', recommended: true });
    expect((await api(fx.t.lama).get(`/files/${q2}/url`)).status).toBe(200);
    for (const token of [fx.t.hind, fx.t.lama, fx.t.salem, fx.t.shahad]) expect((await act(token, 'procurement', id, { action: 'finance_approve' })).status).toBe(403);
    // Finance returns it to Procurement with a reason, then approves the other quote.
    expect((await act(fx.t.shahad, 'procurement', id, { action: 'finance_return', reason: 'نحتاج عرضاً ثالثاً' })).body).toMatchObject({ state: 'under_review', finance: { completionRequest: 'نحتاج عرضاً ثالثاً' } });
    await act(fx.t.salem, 'procurement', id, { action: 'send_to_finance', quoteId: second._id });
    const approved = await act(fx.t.fahad, 'procurement', id, { action: 'finance_approve', quoteId: first._id });
    expect(approved.body).toMatchObject({ state: 'approved', holder: 'procurement', finance: { decision: 'approved', approvedAmountHalalas: 4_200_00 } });
    expect(approved.body.quotes[0].approved).toBe(true);
    // «عند الموافقة المالية، يصل إشعار إلى قسم المشتريات للبدء في التنفيذ» [MKT §10.2.4]
    expect(await Notification.exists({ userId: fx.u.salem._id, type: 'marketing.procurement.updated', titleAr: 'تذكرة المشتريات: معتمد' })).toBeTruthy();
    expect((await act(fx.t.hind, 'procurement', id, { action: 'cancel', reason: 'x' })).status).toBe(400);
    expect((await act(fx.t.hind, 'procurement', id, { action: 'start_execution' })).status).toBe(403);
    expect((await act(fx.t.salem, 'procurement', id, { action: 'start_execution' })).body.stateAr).toBe('قيد التنفيذ');
    expect((await act(fx.t.salem, 'procurement', id, { action: 'mark_processing' })).body.stateAr).toBe('قيد المعالجة');
    // Receipt cannot be confirmed before delivery.
    expect((await api(fx.t.lama).post(`/marketing/procurement/${id}/receipt`, {})).status).toBe(400);
    const delivered = await act(fx.t.salem, 'procurement', id, { action: 'deliver', notes: 'سُلّمت في المقر' });
    expect(delivered.body).toMatchObject({ number, state: 'delivered', stateAr: 'تم التسليم', holder: 'marketing', awaitingReceipt: true, closed: false, holderAr: 'التسويق' });
    expect(await Notification.exists({ userId: fx.u.lama._id, type: 'marketing.procurement.delivered' })).toBeTruthy();
    // «تأكيد استلام المواد»: Marketing only, once.
    for (const token of [fx.t.salem, fx.t.fahad]) expect((await api(token).post(`/marketing/procurement/${id}/receipt`, {})).status).toBe(403);
    expect((await api(fx.t.noura).post(`/marketing/procurement/${id}/receipt`, {})).status).toBe(404);
    const received = await api(fx.t.lama).post(`/marketing/procurement/${id}/receipt`, { note: 'الكمية كاملة' });
    expect(received.status, JSON.stringify(received.body)).toBe(200);
    expect(received.body).toMatchObject({ awaitingReceipt: false, closed: true, holderAr: '—', receipt: { confirmedByName: fx.u.lama.displayNameAr, note: 'الكمية كاملة' } });
    expect((await api(fx.t.hind).post(`/marketing/procurement/${id}/receipt`, {})).status).toBe(400);
    expect(received.body.log.map((l: { type: string }) => l.type)).toEqual(['created', 'submit', 'quote_added', 'quote_added', 'send_to_finance', 'finance_return', 'send_to_finance', 'finance_approve', 'start_execution', 'mark_processing', 'deliver', 'receipt_confirmed']);
    expect(await StageLog.countDocuments({ recordType: 'marketing_ticket', recordId: id })).toBe(8);
    for (const type of ['marketing.procurement.created', 'marketing.procurement.sent_to_finance', 'marketing.procurement.finance_decided', 'marketing.procurement.delivered', 'marketing.procurement.received'])
      expect(await OutboxEvent.exists({ type, aggregateId: id }), type).toBeTruthy();
    // The approved quote is committed against the project's budget, not spent.
    expect((await api(fx.t.hind).get('/marketing/expenses/report')).body.byProject[0]).toMatchObject({ committedHalalas: 4_200_00, paidToDateHalalas: 0 });
    expect((await MktTicket.findById(id).lean())?.number).toBe(number);
  });

  it('a ticket may hang on a shared event; rejections need a reason; Marketing cancels before approval only; visibility follows the project', async () => {
    const fx = await setup();
    const start = new Date(Date.now() + 10 * 86_400_000);
    const ev = await api(fx.t.lama).post('/calendar/events', { title: 'معرض البيئة', type: 'event', startAt: start.toISOString(), endAt: new Date(start.getTime() + 3_600_000).toISOString(), shared: true, eventKind: 'معرض' });
    expect(ev.status, JSON.stringify(ev.body)).toBe(201);
    const onEvent = await api(fx.t.noura).post('/marketing/procurement', { eventId: ev.body._id, requestType: 'هدايا دعائية', description: 'هدايا للزوار', quantity: 300, neededBy: '2026-12-01' });
    expect(onEvent.status, JSON.stringify(onEvent.body)).toBe(201);
    expect(onEvent.body).toMatchObject({ subjectLabel: 'معرض البيئة', projectId: null });
    expect((await api(fx.t.lama).post('/marketing/procurement', { requestType: 'مطبوعات', description: 'بلا ربط', quantity: 1, neededBy: '2026-12-01' })).status).toBe(400);
    // An event-only ticket is the requester's and the manager's; a project ticket is seen by the project's people.
    expect((await api(fx.t.lama).get(`/marketing/procurement/${onEvent.body._id}`)).status).toBe(404);
    const onProject = (await api(fx.t.lama).post('/marketing/procurement', ticket(fx))).body._id as string;
    expect((await api(fx.t.noura).get(`/marketing/procurement/${onProject}`)).status).toBe(404);
    expect((await api(fx.t.hind).get('/marketing/procurement')).body.total).toBe(2);
    expect((await api(fx.t.ceo).get('/marketing/procurement')).body.total).toBe(2);
    expect((await api(fx.t.omar).get('/marketing/procurement')).status).toBe(403);
    // Editable while new only.
    expect((await api(fx.t.lama).patch(`/marketing/procurement/${onProject}`, { quantity: 250 })).body.quantity).toBe(250);
    await act(fx.t.hind, 'procurement', onProject, { action: 'submit' });
    expect((await api(fx.t.lama).patch(`/marketing/procurement/${onProject}`, { quantity: 300 })).status).toBe(400);
    expect((await act(fx.t.salem, 'procurement', onProject, { action: 'procurement_reject' })).status).toBe(400);
    expect((await act(fx.t.salem, 'procurement', onProject, { action: 'procurement_reject', reason: 'غير متوفر لدى الموردين' })).body).toMatchObject({ state: 'rejected', procurement: { rejectionReason: 'غير متوفر لدى الموردين' } });
    // Cancel with a reason while under review; Finance rejection with a reason.
    await act(fx.t.hind, 'procurement', onEvent.body._id, { action: 'submit' });
    expect((await act(fx.t.noura, 'procurement', onEvent.body._id, { action: 'cancel' })).status).toBe(400);
    expect((await act(fx.t.noura, 'procurement', onEvent.body._id, { action: 'cancel', reason: 'أُجّل المعرض' })).body).toMatchObject({ state: 'cancelled', cancelReason: 'أُجّل المعرض' });
    const third = (await api(fx.t.hind).post('/marketing/procurement', ticket(fx))).body._id as string;
    await act(fx.t.hind, 'procurement', third, { action: 'submit' });
    const q = await upload(fx.t.salem, 'q.pdf');
    await api(fx.t.salem).post(`/marketing/procurement/${third}/quotes`, { supplierName: 'مورد', amountHalalas: 900_00, attachmentId: q });
    await act(fx.t.salem, 'procurement', third, { action: 'send_to_finance' });
    expect((await act(fx.t.fahad, 'procurement', third, { action: 'finance_reject' })).status).toBe(400);
    expect((await act(fx.t.fahad, 'procurement', third, { action: 'finance_reject', reason: 'لا بند له' })).body).toMatchObject({ state: 'rejected', finance: { rejectionReason: 'لا بند له' } });
    expect(await MktExpense.countDocuments({})).toBe(0);
  });

  it('who sees which queue: Finance sees expenses and tickets that reached it, Procurement sees tickets only; the meta tells the menu', async () => {
    const fx = await setup();
    expect((await api(fx.t.fahad).get('/marketing/requests/meta')).body).toMatchObject({ incomingHolders: ['finance'], marketing: { expenses: false, procurement: false } });
    expect((await api(fx.t.salem).get('/marketing/requests/meta')).body.incomingHolders).toEqual(['procurement']);
    expect((await api(fx.t.lama).get('/marketing/requests/meta')).body).toMatchObject({ incomingHolders: [], marketing: { expenses: true, procurement: true }, can: { createExpense: true, send: false } });
    expect((await api(fx.t.hind).get('/marketing/requests/meta')).body.can.send).toBe(true);
    expect((await api(fx.t.omar).get('/marketing/requests/meta')).body).toMatchObject({ incomingHolders: [], marketing: { expenses: false, procurement: false } });
    const e = (await api(fx.t.lama).post('/marketing/expenses', expense(fx))).body._id as string;
    await act(fx.t.hind, 'expenses', e, { action: 'submit' });
    expect((await api(fx.t.salem).get('/marketing/expenses?view=incoming')).status).toBe(403);
    expect((await api(fx.t.salem).get(`/marketing/expenses/${e}`)).status).toBe(404);
    expect((await api(fx.t.omar).get('/marketing/procurement?view=incoming')).status).toBe(403);
    // A decided expense leaves the Finance queue but stays in its history.
    await act(fx.t.fahad, 'expenses', e, { action: 'finance_reject', reason: 'x' });
    expect((await api(fx.t.fahad).get('/marketing/expenses?view=incoming')).body.items).toEqual([]);
    expect((await api(fx.t.fahad).get('/marketing/expenses?view=incoming&includeHistory=true')).body.items).toHaveLength(1);
    expect((await api(fx.t.fahad).get(`/marketing/expenses/${e}`)).status).toBe(200);
  });
});
