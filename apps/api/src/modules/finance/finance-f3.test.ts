import { describe, expect, it } from 'vitest';
import { day, finApi as api, finSetup, makeEmployee, send, sentInvoice, upload, type FinFx } from '../../test/financeFixtures';
import { AuditLog } from '../../core/audit/model';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { Outbox } from '../../core/outbox/model';
import { setSetting } from '../../core/settings/service';
import { StageLog } from '../../core/workflow/model';
import { Offboarding } from '../hr/offboarding.model';
import { PayrollRun } from '../hr/payroll.model';
import { FinCase } from './cases.model';
import { syncCases } from './cases.service';
import { runCustodyAlerts } from './custody.service';
import { ledgerFinState } from './ledger';
import { FinCustody, FinCustodyEvent, FinPayment } from './payments.model';
import { runDueAlerts } from './payments.service';
import type { NotificationType } from '@eayni/shared';

/**
 * Finance F3 — payments, the expense register, dues and custody [FIN §6, §12, §13, §15 step 6; DECISIONS §29 Q4, Q8,
 * Q13, Q15, Q17]. Every supplier, amount and reference here is invented.
 */
const paths = (res: { body: { error?: { details?: { path: string }[] } } }) => (res.body.error?.details ?? []).map((d) => d.path).sort();
const file = (token: string, id: string, type = 'fin_request') => api(token).get(`/finance/cases/${type}/${id}`);
const step = (token: string, id: string, action: string, extra: Record<string, unknown> = {}, type = 'fin_request') => api(token).post(`/finance/cases/${type}/${id}/actions`, { action, ...extra });
const figures = (token: string, id: string, body: Record<string, unknown>, type = 'fin_request') => api(token).put(`/finance/cases/${type}/${id}/figures`, body);
const LINE = { expenseTypeCode: 'operational', taxCategory: 'standard', netHalalas: 100_000, vatHalalas: 15_000 };
const pay = async (token: string, id: string, body: Record<string, unknown> = {}, type = 'fin_request') =>
  api(token).post(`/finance/cases/${type}/${id}/payments`, { amountHalalas: 115_000, paidAt: day(0), method: 'bank_transfer', reference: 'TRF-TEST-1', ...('proofAttachmentId' in body ? {} : { proofAttachmentId: await upload(token, 'transfer.pdf') }), ...body });

/** A department request reviewed by shahad and approved by aziz: «بانتظار السداد», 1,150.00 approved. */
async function approvedInvoice(fx: FinFx, token: string, extra: Record<string, unknown> = {}, lines: Record<string, unknown>[] = [LINE]) {
  const r = await sentInvoice(fx, token, extra);
  await step(fx.t.shahad, r._id, 'start_review');
  const f = await figures(fx.t.shahad, r._id, { lines, ...(extra.differenceReason ? { differenceReason: extra.differenceReason } : {}) });
  expect(f.status, JSON.stringify(f.body)).toBe(200);
  await step(fx.t.shahad, r._id, 'submit_for_approval');
  const a = await step(fx.t.aziz, r._id, 'approve');
  expect(a.status, JSON.stringify(a.body)).toBe(200);
  return r;
}

describe('Finance F3 — the payments ledger on a department request [FIN §5, §6 ب, §12, §15 step 6; DECISIONS §29 Q4, Q8]', () => {
  it('approved → «بانتظار السداد» → partial payments → «مدفوع»; never beyond the approved amount; the approver never pays; a reversal never edits a row; «مغلق» refuses changes', async () => {
    const fx = await finSetup();
    const r = await approvedInvoice(fx, fx.t.khalid);
    const id = r._id;
    expect((await api(fx.t.khalid).get(`/finance/requests/${id}`)).body).toMatchObject({ state: 'awaiting_payment', stateAr: 'بانتظار السداد', finance: { approvedHalalas: 115_000, paidHalalas: 0, paymentState: 'unpaid', payments: [] } });
    const opened = await file(fx.t.shahad, id);
    expect(opened.body).toMatchObject({ finState: 'awaiting_payment', paidHalalas: 0, remainingHalalas: 115_000, ledger: { payments: [], paymentState: 'unpaid', canPay: true, proofRequired: true, payBlockedAr: '' } });
    // Segregation [FIN §12 — Q4 rule 3]: the approver never records the payment; nor the department, nor the executive.
    expect((await file(fx.t.aziz, id)).body.ledger).toMatchObject({ canPay: false, payBlockedAr: 'من اعتمد الطلب لا يسجل سداده (فصل المهام)' });
    expect((await pay(fx.t.aziz, id)).status).toBe(403);
    expect((await pay(fx.t.khalid, id)).status).toBe(403);
    expect((await pay(fx.t.ceo, id)).status).toBe(403);
    // «إثبات الدفع» for every payment (Q8); the date is the actual one; the paying account is one of Finance's labels.
    expect(paths(await pay(fx.t.shahad, id, { proofAttachmentId: undefined }))).toEqual(['proofAttachmentId']);
    expect(paths(await pay(fx.t.shahad, id, { paidAt: day(2) }))).toEqual(['paidAt']);
    expect(paths(await pay(fx.t.shahad, id, { payingAccountCode: 'main' }))).toEqual(['payingAccountCode']);
    expect(paths(await pay(fx.t.shahad, id, { amountHalalas: 115_001 }))).toEqual(['amountHalalas']);
    expect((await pay(fx.t.shahad, id, { method: 'cheque' })).status).toBe(400);
    // The refusal says its reason — in the headline and on the field — never a generic «بيانات السداد غير مكتملة».
    const over = await pay(fx.t.shahad, id, { amountHalalas: 115_001 });
    expect(over.status).toBe(400);
    expect(over.body.error).toMatchObject({ message: 'المبلغ أكبر من المتبقي على الطلب (1,150.00 ر.س)', details: [{ path: 'amountHalalas', message: 'المبلغ أكبر من المتبقي على الطلب (1,150.00 ر.س)' }] });
    const future = await pay(fx.t.shahad, id, { paidAt: day(1) });
    expect(future.status).toBe(400);
    expect(future.body.error).toMatchObject({ message: 'تاريخ السداد في المستقبل', details: [{ path: 'paidAt', message: 'تاريخ السداد في المستقبل' }] });
    // Two things wrong at once: both reasons, each on its own field.
    const both = await pay(fx.t.shahad, id, { amountHalalas: 200_000, paidAt: day(3) });
    expect(both.body.error.message).toBe('تاريخ السداد في المستقبل؛ المبلغ أكبر من المتبقي على الطلب (1,150.00 ر.س)');
    expect(paths(both)).toEqual(['amountHalalas', 'paidAt']);
    expect((await pay(fx.t.shahad, id, { proofAttachmentId: undefined })).body.error.message).toBe('إثبات الدفع مطلوب');
    await setSetting('finance.payingAccounts', [{ code: 'main', labelAr: 'الحساب الجاري الرئيسي', active: true }], SYSTEM_ACTOR);
    expect(await FinPayment.countDocuments()).toBe(0);

    // A partial payment is its own numbered row; the request stays «بانتظار السداد».
    const proof1 = await upload(fx.t.shahad, 'transfer-1.pdf');
    const p1 = await pay(fx.t.shahad, id, { amountHalalas: 50_000, payingAccountCode: 'main', proofAttachmentId: proof1, note: 'دفعة أولى' });
    expect(p1.status, JSON.stringify(p1.body)).toBe(201);
    expect(p1.body).toMatchObject({ paidHalalas: 50_000, remainingHalalas: 65_000, full: false, payment: { kind: 'payment', amountHalalas: 50_000, methodAr: 'تحويل بنكي', payingAccountAr: 'الحساب الجاري الرئيسي', sourceNumber: r.number, byName: fx.u.shahad.displayNameAr, proofAttachmentId: proof1 } });
    expect(p1.body.payment.number).toMatch(/^PMT-\d{4}-\d{5}$/);
    const mid = await api(fx.t.khalid).get(`/finance/requests/${id}`);
    expect(mid.body).toMatchObject({ state: 'awaiting_payment', finance: { paidHalalas: 50_000, paymentState: 'partially_paid' } });
    // The department reads amounts and dates; the proof stays with Finance and the executive [FIN §13].
    expect(mid.body.finance.payments).toEqual([{ number: p1.body.payment.number, kind: 'payment', amountHalalas: 50_000, paidAt: day(0), methodAr: 'تحويل بنكي', reversed: false, reversesNumber: '' }]);
    expect((await api(fx.t.khalid).get(`/files/${proof1}/url`)).status).toBeGreaterThanOrEqual(403);
    expect((await api(fx.t.ceo).get(`/files/${proof1}/url`)).status).toBe(200);

    // Two people paying what is left at the same moment: one row is written, the other is refused (409).
    const [proofA, proofB] = [await upload(fx.t.shahad, 'a.pdf'), await upload(fx.t.jawaher, 'b.pdf')];
    const race = await Promise.all([pay(fx.t.shahad, id, { amountHalalas: 65_000, proofAttachmentId: proofA }), pay(fx.t.jawaher, id, { amountHalalas: 65_000, proofAttachmentId: proofB })]);
    expect(race.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(await FinPayment.countDocuments({ sourceId: id })).toBe(2);
    const paid = await file(fx.t.shahad, id);
    expect(paid.body).toMatchObject({ finState: 'paid', finStateAr: 'مدفوع', paidHalalas: 115_000, remainingHalalas: 0, ledger: { paymentState: 'paid', canPay: false } });
    expect((await pay(fx.t.shahad, id, { amountHalalas: 1 })).status).toBe(409);
    expect((await api(fx.t.khalid).get(`/finance/requests/${id}`)).body).toMatchObject({ state: 'paid', stateAr: 'مدفوع' });
    // The department is told once the request is fully paid [FIN §15 step 6].
    expect(await Notification.countDocuments({ userId: fx.u.khalid._id, type: 'finance.request.paid' })).toBe(1);
    expect(await Outbox.countDocuments({ type: 'finance.payment.recorded' })).toBe(2);
    expect(await Outbox.countDocuments({ type: 'finance.request.paid', aggregateId: id })).toBe(1);
    expect(await AuditLog.countDocuments({ resource: 'finance.payments', action: 'create' })).toBe(2);
    expect((await StageLog.find({ recordType: 'fin_request', recordId: id }).sort({ at: 1 }).lean()).map((s) => s.transition).slice(-3)).toEqual(['approve', 'await_payment', 'mark_paid']);

    // A reversal is a new row that names the payment and says why; the payment's own row is never touched.
    const first = await FinPayment.findOne({ number: p1.body.payment.number }).lean();
    expect((await api(fx.t.aziz).post(`/finance/payments/${first!._id}/reverse`, { reason: 'حُوّل إلى حساب خاطئ' })).status).toBe(403);
    expect((await api(fx.t.shahad).post(`/finance/payments/${first!._id}/reverse`, {})).status).toBe(400);
    const rev = await api(fx.t.shahad).post(`/finance/payments/${first!._id}/reverse`, { reason: 'حُوّل إلى حساب خاطئ' });
    expect(rev.status, JSON.stringify(rev.body)).toBe(201);
    expect(rev.body.payment).toMatchObject({ kind: 'reversal', amountHalalas: 50_000, reverses: { number: first!.number, reason: 'حُوّل إلى حساب خاطئ' } });
    expect(await FinPayment.findById(first!._id).lean()).toEqual(first);
    expect((await api(fx.t.shahad).post(`/finance/payments/${first!._id}/reverse`, { reason: 'مرة ثانية' })).status).toBe(409);
    expect((await api(fx.t.shahad).post(`/finance/payments/${rev.body.payment._id}/reverse`, { reason: 'عكس العكس' })).status).toBe(400);
    const reopened = await file(fx.t.shahad, id);
    expect(reopened.body).toMatchObject({ finState: 'awaiting_payment', paidHalalas: 65_000, remainingHalalas: 50_000 });
    expect(reopened.body.ledger.payments.map((p: { kind: string; reversedBy: string | null }) => [p.kind, !!p.reversedBy])).toEqual([['payment', true], ['payment', false], ['reversal', false]]);
    expect((await api(fx.t.khalid).get(`/finance/requests/${id}`)).body.state).toBe('awaiting_payment');

    // The ledger: every row, newest first; searched by supplier, invoice number or department [FIN §6 ب].
    expect((await api(fx.t.khalid).get('/finance/payments')).status).toBe(403);
    const ledger = await api(fx.t.shahad).get('/finance/payments?q=INV-1001');
    expect(ledger.body).toMatchObject({ total: 3, totals: { paidHalalas: 115_000, reversedHalalas: 50_000, netHalalas: 65_000 } });
    expect((await api(fx.t.shahad).get('/finance/payments?q=ورق')).body.total).toBe(3);
    expect((await api(fx.t.shahad).get('/finance/payments?department=marketing')).body.total).toBe(0);
    expect((await api(fx.t.ceo).get('/finance/payments?department=ops')).body.total).toBe(3);

    // Paid again in full, then «إغلاق وأرشفة»: from then on nothing on the request changes.
    expect((await step(fx.t.shahad, id, 'close')).status).toBe(403);
    const p3 = await pay(fx.t.jawaher, id, { amountHalalas: 50_000, method: 'cash' });
    expect(p3.status, JSON.stringify(p3.body)).toBe(201);
    expect(p3.body).toMatchObject({ full: true, payment: { methodAr: 'نقدي' } });
    const closed = await step(fx.t.shahad, id, 'close');
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body).toMatchObject({ finState: 'closed', finStateAr: 'مغلق', actions: [], ledger: { canPay: false, canReverse: false } });
    expect(closed.body.closedAt).toBeTruthy();
    expect((await pay(fx.t.shahad, id, { amountHalalas: 1 })).status).toBe(400);
    expect((await api(fx.t.shahad).post(`/finance/payments/${p3.body.payment._id}/reverse`, { reason: 'بعد الإغلاق' })).status).toBe(400);
    expect((await figures(fx.t.shahad, id, { lines: [LINE] })).status).toBe(400);
    expect((await api(fx.t.khalid).patch(`/finance/requests/${id}`, { notes: 'تعديل بعد الإغلاق' })).status).toBe(400);
    expect((await api(fx.t.khalid).post('/comments', { recordType: 'fin_request', recordId: id, body: 'تعليق بعد الإغلاق' })).status).toBeGreaterThanOrEqual(400);
    expect((await api(fx.t.khalid).get(`/finance/requests/${id}`)).body).toMatchObject({ state: 'closed', stateAr: 'مغلق', finance: { paidHalalas: 115_000, paymentState: 'paid' } });
    expect(await FinPayment.countDocuments({ sourceId: id })).toBe(4);
  });

  it('the FIN §5 state a payable file shows is the ledger\'s word once it is approved', () => {
    expect(ledgerFinState('approved', 'payable', 1000, 0)).toBe('awaiting_payment');
    expect(ledgerFinState('awaiting_payment', 'payable', 1000, 999)).toBe('awaiting_payment');
    expect(ledgerFinState('approved', 'payable', 1000, 1000)).toBe('paid');
    // A source that still says «تم الصرف» after its payment was reversed is owed again.
    expect(ledgerFinState('paid', 'payable', 1000, 0)).toBe('awaiting_payment');
    // Before the decision, after closing, and on approval-only files the source's own state stands.
    expect(ledgerFinState('under_review', 'payable', null, 0)).toBe('under_review');
    expect(ledgerFinState('closed', 'payable', 1000, 0)).toBe('closed');
    expect(ledgerFinState('approved', 'approval_only', 1000, 0)).toBe('approved');
  });
});

describe('Finance F3 — one ledger for every source [FIN §11, §12; MKT §8.2; HR §3.6.7, §3.10; DECISIONS §29 Q4, Q8]', () => {
  it('a Marketing expense: paid from Finance\'s file or from Marketing\'s page, it is one ledger row either way; the approver gets 403 on both doors', async () => {
    const fx = await finSetup();
    const mkt = (token: string, id: string, body: Record<string, unknown>) => api(token).post(`/marketing/expenses/${id}/actions`, body);
    const project = await api(fx.t.lama).post('/marketing/projects', { nameAr: 'تطبيق عيني', platforms: ['Instagram'], segments: ['families'], ownerUserId: String(fx.u.dana._id), startDate: '2026-01-01', plannedBudgetHalalas: 50_000_00 });
    expect(project.status, JSON.stringify(project.body)).toBe(201);
    const exp = await api(fx.t.dana).post('/marketing/expenses', { projectId: project.body._id, requestType: 'إعلانات ممولة', purpose: 'حملة إعلانية ممولة', amountHalalas: 8_000_00 });
    expect(exp.status, JSON.stringify(exp.body)).toBe(201);
    const id = exp.body._id as string;
    await mkt(fx.t.lama, id, { action: 'submit' });
    // Nothing is paid before it is approved.
    expect((await pay(fx.t.shahad, id, { amountHalalas: 1_000_00 }, 'mkt_expense')).status).toBe(400);
    expect((await step(fx.t.aziz, id, 'finance_approve', { values: { approvedAmountHalalas: 7_500_00 } }, 'mkt_expense')).status).toBe(200);
    expect((await file(fx.t.shahad, id, 'mkt_expense')).body).toMatchObject({ finState: 'awaiting_payment', approvedHalalas: 7_500_00, remainingHalalas: 7_500_00, ledger: { canPay: true } });

    // From Finance's file: a first part. Marketing's own record moves to «قيد الصرف» and reads the paid amount.
    expect((await pay(fx.t.aziz, id, { amountHalalas: 2_500_00 }, 'mkt_expense')).status).toBe(403);
    const proof1 = await upload(fx.t.shahad, 'part-1.pdf');
    const p1 = await pay(fx.t.shahad, id, { amountHalalas: 2_500_00, proofAttachmentId: proof1 }, 'mkt_expense');
    expect(p1.status, JSON.stringify(p1.body)).toBe(201);
    expect((await api(fx.t.dana).get(`/marketing/expenses/${id}`)).body).toMatchObject({ state: 'paying', marketingStateAr: 'قيد الصرف', finance: { paidAmountHalalas: 2_500_00 } });
    // Marketing reads the proof on its own expense, as before [MKT §8.2.4].
    expect((await api(fx.t.dana).get(`/files/${proof1}/url`)).status).toBe(200);

    // From Marketing's page: «تم الصرف» pays what is left through the same ledger, by the same rules.
    const proof2 = await upload(fx.t.aziz, 'part-2.pdf');
    expect((await mkt(fx.t.aziz, id, { action: 'mark_paid', paymentProofAttachmentId: proof2 })).status).toBe(403);
    expect((await mkt(fx.t.shahad, id, { action: 'mark_paid' })).status).toBe(400);
    const proof3 = await upload(fx.t.shahad, 'part-3.pdf');
    const done = await mkt(fx.t.shahad, id, { action: 'mark_paid', paymentProofAttachmentId: proof3 });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({ state: 'paid', finance: { paidAmountHalalas: 7_500_00, paymentProofAttachmentId: proof3 } });
    const rows = await FinPayment.find({ sourceType: 'mkt_expense', sourceId: id }).sort({ at: 1 }).lean();
    expect(rows.map((p) => [p.kind, p.amountHalalas, p.sourceNumber])).toEqual([['payment', 2_500_00, exp.body.number], ['payment', 5_000_00, exp.body.number]]);
    expect((await file(fx.t.shahad, id, 'mkt_expense')).body).toMatchObject({ finState: 'paid', stateAr: 'تم الصرف', paidHalalas: 7_500_00, remainingHalalas: 0 });
    expect(await StageLog.countDocuments({ recordType: 'marketing_expense', recordId: id, transition: { $in: ['start_payment', 'mark_paid'] } })).toBe(2);

    // A reversal: Marketing's history stays as it happened, its paid amount follows the ledger, and Finance owes again.
    const rev = await api(fx.t.shahad).post(`/finance/payments/${String(rows[1]._id)}/reverse`, { reason: 'المبلغ حُوّل مرتين من البنك' });
    expect(rev.status, JSON.stringify(rev.body)).toBe(201);
    expect((await api(fx.t.dana).get(`/marketing/expenses/${id}`)).body).toMatchObject({ state: 'paid', finance: { paidAmountHalalas: 2_500_00 } });
    expect((await file(fx.t.shahad, id, 'mkt_expense')).body).toMatchObject({ finState: 'awaiting_payment', paidHalalas: 2_500_00, remainingHalalas: 5_000_00 });
    const dues = await api(fx.t.shahad).get('/finance/payables');
    expect(dues.body.items.map((x: { number: string; remainingHalalas: number }) => [x.number, x.remainingHalalas])).toEqual([[exp.body.number, 5_000_00]]);
    const again = await pay(fx.t.jawaher, id, { amountHalalas: 5_000_00 }, 'mkt_expense');
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect((await api(fx.t.dana).get(`/marketing/expenses/${id}`)).body).toMatchObject({ state: 'paid', finance: { paidAmountHalalas: 7_500_00 } });
    expect((await api(fx.t.shahad).get('/finance/payables')).body.total).toBe(0);
  });

  it('a payroll run and a final settlement: «تسجيل الصرف» on their own pages writes the ledger; a payment recorded before the ledger existed is adopted once', async () => {
    const fx = await finSetup();
    const now = new Date();
    const run = await PayrollRun.create({ number: 'PAY-2026-00001', period: '2026-11', state: 'at_finance', stateEnteredAt: now, preparedBy: fx.u.huda._id, submittedBy: fx.u.huda._id, approvedBy: fx.u.huda._id, approvedAt: now, totals: { employeeCount: 12, grossHalalas: 9_000_000, deductionsHalalas: 1_000_000, netHalalas: 8_000_000 } });
    const rid = String(run._id);
    const payRun = (token: string, body: Record<string, unknown>) => api(token).post(`/finance/payroll/${rid}/transition`, { transition: 'record_payment', ...body });
    expect((await step(fx.t.aziz, rid, 'finance_approve', {}, 'hr_payroll_run')).status).toBe(200);
    // The approver never pays — on Finance's file and on the payroll page alike; the proof is required (Q8).
    expect((await pay(fx.t.aziz, rid, { amountHalalas: 8_000_000 }, 'hr_payroll_run')).status).toBe(403);
    expect((await payRun(fx.t.aziz, { paidAt: now.toISOString(), paymentRef: 'WPS-TEST-11' })).status).toBe(403);
    expect((await payRun(fx.t.shahad, { paidAt: now.toISOString(), paymentRef: 'WPS-TEST-11' })).status).toBe(400);
    expect((await PayrollRun.findById(rid).lean())?.state).toBe('finance_approved');
    const proof = await upload(fx.t.shahad, 'wps.pdf');
    const paid = await payRun(fx.t.shahad, { paidAt: now.toISOString(), paymentRef: 'WPS-TEST-11', proofAttachmentId: proof });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body.state).toBe('paid');
    const row = await FinPayment.findOne({ sourceType: 'hr_payroll_run', sourceId: rid }).lean();
    expect(row).toMatchObject({ kind: 'payment', amountHalalas: 8_000_000, sourceNumber: 'PAY-2026-00001', method: 'bank_transfer', reference: 'WPS-TEST-11', adopted: false });
    expect((await PayrollRun.findById(rid).lean())?.finance).toMatchObject({ paymentRef: 'WPS-TEST-11', paidBy: fx.u.shahad._id });
    expect(await Outbox.countDocuments({ type: 'hr.payroll.paid' })).toBe(1);
    expect((await file(fx.t.shahad, rid, 'hr_payroll_run')).body).toMatchObject({ finState: 'paid', paidHalalas: 8_000_000, ledger: { paymentState: 'paid' } });
    // «الرواتب … تظهر للمصرح لهم فقط» [FIN §13]: the executive's ledger and register do not list payroll.
    expect((await api(fx.t.ceo).get('/finance/payments')).body.total).toBe(0);
    expect((await api(fx.t.ceo).get('/finance/expenses')).body.total).toBe(0);
    expect((await api(fx.t.shahad).get('/finance/payments?source=hr_payroll_run')).body.total).toBe(1);

    // A final settlement reaches Finance approved by HR; its payment page is a door into the ledger too.
    const emp = await makeEmployee(fx.u.omar, fx.dept.ops._id, 3);
    const off = await Offboarding.create({ number: 'EOS-2026-00001', employeeId: emp._id, departmentId: fx.dept.ops._id, reason: 'resignation', lastWorkingDay: day(-10), state: 'approved', stateEnteredAt: now, requestedBy: fx.u.huda._id, initiatedBy: 'employer', settlement: { state: 'at_finance', netHalalas: 1_200_000, earningsHalalas: 1_300_000, deductionsHalalas: 100_000, computedBy: fx.u.huda._id, approvedBy: fx.u.huda._id, approvedAt: now, sentToFinanceAt: now, lines: [] } } as never);
    const oid = String((off as unknown as { _id: unknown })._id);
    expect((await api(fx.t.huda).post(`/finance/settlements/${oid}/pay`, { action: 'record_payment', paidAt: day(0), paymentRef: 'TRF-EOS-1' })).status).toBe(403);
    expect((await api(fx.t.shahad).post(`/finance/settlements/${oid}/pay`, { action: 'record_payment', paidAt: day(0), paymentRef: 'TRF-EOS-1' })).status).toBe(400);
    const settled = await api(fx.t.shahad).post(`/finance/settlements/${oid}/pay`, { action: 'record_payment', paidAt: day(0), paymentRef: 'TRF-EOS-1', proofAttachmentId: await upload(fx.t.shahad, 'eos.pdf') });
    expect(settled.status, JSON.stringify(settled.body)).toBe(200);
    expect(settled.body.settlement.state).toBe('paid');
    expect(await FinPayment.findOne({ sourceType: 'hr_settlement', sourceId: oid }).lean()).toMatchObject({ amountHalalas: 1_200_000, sourceNumber: 'EOS-2026-00001', reference: 'TRF-EOS-1' });
    expect((await pay(fx.t.shahad, oid, { amountHalalas: 1 }, 'hr_settlement')).status).toBe(409);

    // A run paid on its own page before the ledger existed: adopted as one row, once, with no method.
    const old = await PayrollRun.create({ number: 'PAY-2026-00000', period: '2026-10', state: 'paid', stateEnteredAt: now, preparedBy: fx.u.huda._id, approvedBy: fx.u.huda._id, approvedAt: now, totals: { employeeCount: 10, netHalalas: 7_000_000 }, finance: { decision: 'approved', by: fx.u.aziz._id, at: now, paidAt: new Date(now.getTime() - 5 * 86_400_000), paidBy: fx.u.shahad._id, paymentRef: 'WPS-TEST-10' } });
    await syncCases();
    await syncCases();
    const adopted = await FinPayment.find({ sourceId: String(old._id) }).lean();
    expect(adopted).toHaveLength(1);
    expect(adopted[0]).toMatchObject({ adopted: true, amountHalalas: 7_000_000, method: '', reference: 'WPS-TEST-10', paidAt: day(-5) });
    expect(await FinCase.findOne({ sourceId: String(old._id) }).lean()).toMatchObject({ paidHalalas: 7_000_000, finState: 'paid' });
  });
});

describe('Finance F3 — the expense register, the dues and their alerts [FIN §6, §13; DECISIONS §29 Q15, Q17]', () => {
  it('the register lists what was approved under its request\'s own number and its totals are the sum of its rows; dues, overdue and due-soon; each alert fires once and is silent on an empty rule', async () => {
    const fx = await finSetup();
    const a = await approvedInvoice(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-A', dueDate: day(-2), invoiceDate: day(-30) });
    const b = await approvedInvoice(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-B', dueDate: day(5), netHalalas: 200_000, vatHalalas: 30_000, totalHalalas: 230_000 }, [{ ...LINE, expenseTypeCode: 'maintenance', netHalalas: 200_000, vatHalalas: 30_000 }]);
    const c = await approvedInvoice(fx, fx.t.lama, { supplierInvoiceNumber: 'INV-C', supplier: { partyId: String(fx.p.fuel._id) }, dueDate: day(60), netHalalas: 40_000, vatRateBp: 0, vatHalalas: 0, totalHalalas: 40_000 }, [{ expenseTypeCode: 'marketing', taxCategory: 'out_of_scope', netHalalas: 40_000, vatHalalas: 0 }]);
    // Sent but not approved: not an expense yet.
    await sentInvoice(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-D', netHalalas: 70_000, vatHalalas: 10_500, totalHalalas: 80_500 });
    expect((await pay(fx.t.shahad, b._id, { amountHalalas: 100_000 })).status).toBe(201);
    expect((await pay(fx.t.shahad, c._id, { amountHalalas: 40_000 })).status).toBe(201);

    for (const path of ['/finance/expenses', '/finance/payables']) {
      expect((await api(fx.t.khalid).get(path)).status).toBe(403);
      expect((await api(fx.t.admin).get(path)).status).toBe(403);
    }
    const reg = await api(fx.t.shahad).get('/finance/expenses');
    expect(reg.status, JSON.stringify(reg.body)).toBe(200);
    type Row = { number: string; approvedHalalas: number; paidHalalas: number; remainingHalalas: number; paymentState: string; expenseTypes: string[]; departmentAr: string; payeeName: string; methods: string[]; overdue: boolean };
    const items = reg.body.items as Row[];
    // «رقم المصروف» is the request's own number (Q15).
    expect(items.map((x) => x.number).sort()).toEqual([a.number, b.number, c.number].sort());
    const sum = (k: 'approvedHalalas' | 'paidHalalas' | 'remainingHalalas', rows = items) => rows.reduce((s, x) => s + x[k], 0);
    expect(reg.body.totals).toEqual({ count: 3, approvedHalalas: sum('approvedHalalas'), paidHalalas: sum('paidHalalas'), remainingHalalas: sum('remainingHalalas') });
    expect(reg.body.totals).toMatchObject({ approvedHalalas: 385_000, paidHalalas: 140_000, remainingHalalas: 245_000 });
    const byNumber = Object.fromEntries(items.map((x) => [x.number, x]));
    expect(byNumber[a.number]).toMatchObject({ paymentState: 'unpaid', expenseTypes: ['تشغيلي'], departmentAr: 'التشغيل', payeeName: 'مؤسسة ورق تجريبية', methods: [], overdue: true });
    expect(byNumber[b.number]).toMatchObject({ paymentState: 'partially_paid', expenseTypes: ['صيانة'], methods: ['تحويل بنكي'], overdue: false });
    expect(byNumber[c.number]).toMatchObject({ paymentState: 'paid', expenseTypes: ['تسويقي'], departmentAr: 'التسويق', payeeName: 'شركة وقود تجريبية' });
    // Every filter keeps the rule: the totals are the sum of the rows the filter lists.
    for (const q of ['paymentState=unpaid', 'paymentState=partially_paid', 'paymentState=paid', 'department=ops', 'expenseType=maintenance', `partyId=${String(fx.p.fuel._id)}`, 'q=INV-B', 'q=وقود']) {
      const res = await api(fx.t.shahad).get(`/finance/expenses?${q}`);
      expect(res.status, q).toBe(200);
      expect(res.body.totals, q).toEqual({ count: res.body.items.length, approvedHalalas: sum('approvedHalalas', res.body.items), paidHalalas: sum('paidHalalas', res.body.items), remainingHalalas: sum('remainingHalalas', res.body.items) });
    }
    expect((await api(fx.t.shahad).get('/finance/expenses?department=ops')).body.total).toBe(2);
    expect((await api(fx.t.shahad).get('/finance/expenses?paymentState=paid')).body.items[0].number).toBe(c.number);
    expect((await api(fx.t.ceo).get('/finance/expenses')).body.total).toBe(3);

    // «المستحقات»: what is approved and not fully paid — the nearest due date first.
    const dues = await api(fx.t.shahad).get('/finance/payables');
    expect(dues.body.items.map((x: Row) => x.number)).toEqual([a.number, b.number]);
    expect(dues.body).toMatchObject({ totals: { count: 2, approvedHalalas: 345_000, paidHalalas: 100_000, remainingHalalas: 245_000 }, cards: { all: { count: 2, remainingHalalas: 245_000 }, overdue: { count: 1, remainingHalalas: 115_000 }, dueSoon: { count: 0 } }, dueSoonDays: null });
    expect((await api(fx.t.shahad).get('/finance/payables?view=overdue')).body.items.map((x: Row) => x.number)).toEqual([a.number]);
    // «تستحق قريباً» has no list while the alert days are empty (Q17).
    expect((await api(fx.t.shahad).get('/finance/payables?view=due_soon')).body.total).toBe(0);

    // After the due date: one notice, once — it needs no rule. Before it: silent while the alert days are empty.
    const count = (type: NotificationType) => Notification.countDocuments({ userId: fx.u.shahad._id, type });
    expect(await runDueAlerts()).toEqual({ dueSoon: 0, overdue: 1 });
    expect(await runDueAlerts()).toEqual({ dueSoon: 0, overdue: 0 });
    expect(await count('finance.payable.overdue')).toBe(1);
    expect(await count('finance.payable.due_soon')).toBe(0);
    await setSetting('finance.dueAlertDaysBefore', [7, 3], SYSTEM_ACTOR);
    expect((await api(fx.t.shahad).get('/finance/payables?view=due_soon')).body.items.map((x: Row) => x.number)).toEqual([b.number]);
    expect((await api(fx.t.shahad).get('/finance/payables')).body).toMatchObject({ dueSoonDays: 7, cards: { dueSoon: { count: 1, remainingHalalas: 130_000 } } });
    expect(await runDueAlerts()).toEqual({ dueSoon: 1, overdue: 0 });
    expect(await runDueAlerts()).toEqual({ dueSoon: 0, overdue: 0 });
    expect(await count('finance.payable.due_soon')).toBe(1);
    // The 3-day offset is told when its day comes, once.
    const later = new Date(Date.now() + 3 * 86_400_000);
    expect(await runDueAlerts(later)).toMatchObject({ dueSoon: 1 });
    expect(await runDueAlerts(later)).toMatchObject({ dueSoon: 0 });
    // Paid in full: no longer owed, no longer alerted.
    expect((await pay(fx.t.shahad, a._id)).status).toBe(201);
    expect((await api(fx.t.shahad).get('/finance/payables?view=overdue')).body.total).toBe(0);
  });
});

describe('Finance F3 — «عهدة»: money in an employee\'s hand is not yet an expense [FIN §3, §11; DECISIONS §29 Q13]', () => {
  it('opens when its request is paid, goes down by the invoices «تُسدَّد من العهدة» when Finance approves them and by what is handed back; ceiling and deadline are silent while empty', async () => {
    const fx = await finSetup();
    const holder = await makeEmployee(fx.u.turki, fx.dept.ops._id, 1);
    const CUSTODY_LINE = { expenseTypeCode: 'operational', taxCategory: 'out_of_scope', netHalalas: 200_000, vatHalalas: 0 };
    const raise = async () => {
      const made = await api(fx.t.khalid).post('/finance/requests', { typeCode: 'custody', payeeEmployeeId: String(holder._id), dueDate: day(5), description: 'عهدة نقدية لمشتريات الموقع', netHalalas: 200_000, vatHalalas: 0, totalHalalas: 200_000 });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const sent = await send(fx.t.khalid, made.body._id);
      expect(sent.status, JSON.stringify(sent.body)).toBe(200);
      await step(fx.t.shahad, made.body._id, 'start_review');
      expect((await figures(fx.t.shahad, made.body._id, { lines: [CUSTODY_LINE] })).status).toBe(200);
      await step(fx.t.shahad, made.body._id, 'submit_for_approval');
      return sent.body as { _id: string; number: string };
    };
    const cu = await raise();
    expect((await step(fx.t.aziz, cu._id, 'approve')).status).toBe(200);
    // Approved, not yet paid: no custody yet, and nothing to settle an invoice from.
    expect(await FinCustody.countDocuments()).toBe(0);
    expect((await api(fx.t.khalid).get(`/finance/requests/custodies?departmentId=${String(fx.dept.ops._id)}`)).body).toEqual([]);
    expect((await pay(fx.t.shahad, cu._id, { amountHalalas: 200_000, method: 'cash' })).status).toBe(201);
    const custody = await FinCustody.findOne({ requestId: cu._id }).lean();
    expect(custody).toMatchObject({ number: cu.number, holderName: 'موظف تجريبي 1', amountHalalas: 200_000, settledHalalas: 0, returnedHalalas: 0, state: 'open', dueAt: null });
    const cid = String(custody!._id);
    // A custody is not an expense: the register does not count the cash handed over.
    expect((await api(fx.t.shahad).get('/finance/expenses')).body).toMatchObject({ total: 0, totals: { approvedHalalas: 0 } });
    expect((await api(fx.t.khalid).get(`/finance/requests/${cu._id}`)).body).toMatchObject({ state: 'paid', openedCustody: { _id: cid, number: cu.number, balanceHalalas: 200_000, state: 'open' } });
    // The department reads its own custodies; another department's manager does not.
    const mine = await api(fx.t.khalid).get('/finance/custodies');
    expect(mine.body).toMatchObject({ total: 1, totals: { amountHalalas: 200_000, balanceHalalas: 200_000 }, deadlineSet: false, ceilingHalalas: null });
    expect(mine.body.items[0]).toMatchObject({ number: cu.number, holderName: 'موظف تجريبي 1', balanceHalalas: 200_000, stateAr: 'مفتوحة', overdue: false });
    expect((await api(fx.t.lama).get('/finance/custodies')).body.total).toBe(0);
    expect((await api(fx.t.lama).get(`/finance/custodies/${cid}`)).status).toBe(404);
    expect((await api(fx.t.turki).get('/finance/custodies')).status).toBe(403);
    expect((await api(fx.t.khalid).get(`/finance/requests/custodies?departmentId=${String(fx.dept.ops._id)}`)).body).toEqual([{ _id: cid, number: cu.number, holderName: 'موظف تجريبي 1', balanceHalalas: 200_000 }]);

    // An invoice the employee paid from the custody: marked on the request; no payment is made for it.
    expect(paths(await api(fx.t.lama).post('/finance/requests', { typeCode: 'supplier_invoice', custodyId: cid }))).toEqual(['custodyId']);
    expect((await api(fx.t.khalid).post('/finance/requests', { typeCode: 'custody', custodyId: cid })).status).toBe(400);
    const inv = await sentInvoice(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-CU-1', custodyId: cid });
    await step(fx.t.shahad, inv._id, 'start_review');
    const opened = await file(fx.t.shahad, inv._id);
    expect(opened.body.flags).toContain('from_custody');
    expect(opened.body.facts.find((f: { labelAr: string }) => f.labelAr === 'تُسدَّد من العهدة').value).toBe(`${cu.number} — موظف تجريبي 1`);
    await figures(fx.t.shahad, inv._id, { lines: [LINE] });
    await step(fx.t.shahad, inv._id, 'submit_for_approval');
    const approved = await step(fx.t.aziz, inv._id, 'approve');
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ finState: 'paid', approvedHalalas: 115_000, paidHalalas: 115_000, remainingHalalas: 0, ledger: { payments: [], paymentState: 'paid', canPay: false, custody: { number: cu.number, settledHalalas: 115_000 } } });
    expect(await FinPayment.countDocuments({ sourceId: inv._id })).toBe(0);
    expect((await pay(fx.t.shahad, inv._id, { amountHalalas: 1 })).status).toBe(409);
    expect(await FinCustody.findById(cid).lean()).toMatchObject({ settledHalalas: 115_000, state: 'open' });
    expect((await api(fx.t.khalid).get(`/finance/requests/${inv._id}`)).body).toMatchObject({ state: 'paid', custody: { number: cu.number, balanceHalalas: 85_000 }, finance: { paidHalalas: 115_000, paymentState: 'paid', payments: [] } });
    // Now it is an expense — under its own number, settled from the custody.
    const reg = await api(fx.t.shahad).get('/finance/expenses');
    expect(reg.body.items).toHaveLength(1);
    expect(reg.body.items[0]).toMatchObject({ number: inv.number, approvedHalalas: 115_000, paidHalalas: 115_000, paymentState: 'paid', fromCustody: cu.number });

    // The balance does not cover a second invoice: Finance cannot approve it against the custody.
    const inv2 = await sentInvoice(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-CU-2', custodyId: cid, netHalalas: 120_000, vatHalalas: 18_000, totalHalalas: 138_000 });
    await step(fx.t.shahad, inv2._id, 'start_review');
    await figures(fx.t.shahad, inv2._id, { lines: [{ ...LINE, netHalalas: 120_000, vatHalalas: 18_000 }] });
    await step(fx.t.shahad, inv2._id, 'submit_for_approval');
    expect((await step(fx.t.aziz, inv2._id, 'approve')).status).toBe(400);
    expect((await file(fx.t.shahad, inv2._id)).body.finState).toBe('awaiting_approval');
    // The money was spent from: the payment that handed it over can no longer be reversed.
    const handed = await FinPayment.findOne({ sourceId: cu._id }).lean();
    expect((await api(fx.t.shahad).post(`/finance/payments/${String(handed!._id)}/reverse`, { reason: 'خطأ' })).status).toBe(400);
    expect(await FinPayment.countDocuments({ sourceId: cu._id })).toBe(1);

    // «إرجاع المتبقي»: recorded by Finance with its proof; the custody is settled when nothing is left.
    const back = (token: string, body: Record<string, unknown>) => api(token).post(`/finance/custodies/${cid}/return`, { amountHalalas: 85_000, returnedAt: day(0), ...body });
    expect((await back(fx.t.khalid, { proofAttachmentId: await upload(fx.t.khalid, 'r.pdf') })).status).toBe(403);
    expect(paths(await back(fx.t.shahad, {}))).toEqual(['proofAttachmentId']);
    expect(paths(await back(fx.t.shahad, { amountHalalas: 85_001, proofAttachmentId: await upload(fx.t.shahad, 'r.pdf') }))).toEqual(['amountHalalas']);
    const returned = await back(fx.t.shahad, { proofAttachmentId: await upload(fx.t.shahad, 'r.pdf'), note: 'أعاد المتبقي نقداً' });
    expect(returned.status, JSON.stringify(returned.body)).toBe(200);
    expect(returned.body).toMatchObject({ balanceHalalas: 0, returnedHalalas: 85_000, state: 'settled', stateAr: 'مسوّاة', can: { return: false } });
    expect(returned.body.events.map((e: { type: string; amountHalalas: number }) => [e.type, e.amountHalalas])).toEqual([['opened', 200_000], ['settled_by_request', 115_000], ['returned', 85_000]]);
    expect(await FinCustodyEvent.countDocuments({ custodyId: cid })).toBe(3);
    expect((await api(fx.t.khalid).get(`/finance/requests/custodies?departmentId=${String(fx.dept.ops._id)}`)).body).toEqual([]);

    // The ceiling and the deadline are the owner's: nothing is refused or late until they have a value (Q13).
    expect(await runCustodyAlerts(new Date(Date.now() + 400 * 86_400_000))).toEqual({ notified: 0 });
    await setSetting('finance.custodyCeilingHalalas', 150_000, SYSTEM_ACTOR);
    await setSetting('finance.custodySettleWithinDays', 30, SYSTEM_ACTOR);
    const cu2 = await raise();
    expect((await step(fx.t.aziz, cu2._id, 'approve')).status).toBe(400);
    await setSetting('finance.custodyCeilingHalalas', 500_000, SYSTEM_ACTOR);
    expect((await step(fx.t.aziz, cu2._id, 'approve')).status).toBe(200);
    expect((await pay(fx.t.shahad, cu2._id, { amountHalalas: 200_000, method: 'cash' })).status).toBe(201);
    const second = await FinCustody.findOne({ requestId: cu2._id }).lean();
    expect(second?.dueAt).toBeTruthy();
    expect(await runCustodyAlerts()).toEqual({ notified: 0 });
    const past = new Date(Date.now() + 31 * 86_400_000);
    expect(await runCustodyAlerts(past)).toEqual({ notified: 1 });
    expect(await runCustodyAlerts(past)).toEqual({ notified: 0 });
    expect(await Notification.countDocuments({ userId: fx.u.khalid._id, type: 'finance.custody.overdue' })).toBe(1);
    // Untouched, the hand-over can still be reversed: the custody goes with it.
    const handed2 = await FinPayment.findOne({ sourceId: cu2._id }).lean();
    expect((await api(fx.t.shahad).post(`/finance/payments/${String(handed2!._id)}/reverse`, { reason: 'سُجّلت الدفعة على الموظف الخطأ' })).status).toBe(201);
    expect(await FinCustody.findById(second!._id).lean()).toMatchObject({ amountHalalas: 0, state: 'settled' });
  });
});
