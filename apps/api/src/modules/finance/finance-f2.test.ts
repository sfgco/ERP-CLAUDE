import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { day, finApi as api, finSetup, invoiceBody, makeEmployee, send, sentInvoice, upload, type FinFx } from '../../test/financeFixtures';
import { setup as salesSetup } from '../../test/salesFixtures';
import { AuditLog } from '../../core/audit/model';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { Outbox } from '../../core/outbox/model';
import { setSetting } from '../../core/settings/service';
import { StageLog } from '../../core/workflow/model';
import { PayrollRun } from '../hr/payroll.model';
import { HrRequest } from '../hr/requests.model';
import { matchAuthority } from './authority';
import { FinCase, FinCaseEvent, FinCompletion } from './cases.model';
import { rebuildCases, runReviewLateAlerts, syncCases } from './cases.service';
import { FinRequest } from './requests.model';
import { afterCutoff } from './requests.service';

const paths = (res: { body: { error?: { details?: { path: string }[] } } }) => (res.body.error?.details ?? []).map((d) => d.path).sort();
const file = (token: string, id: string, type = 'fin_request') => api(token).get(`/finance/cases/${type}/${id}`);
const step = (token: string, id: string, action: string, extra: Record<string, unknown> = {}, type = 'fin_request') => api(token).post(`/finance/cases/${type}/${id}/actions`, { action, ...extra });
const figures = (token: string, id: string, body: Record<string, unknown>, type = 'fin_request') => api(token).put(`/finance/cases/${type}/${id}/figures`, body);
const LINE = { expenseTypeCode: 'operational', taxCategory: 'standard', netHalalas: 100_000, vatHalalas: 15_000 };
const codes = (res: { body: { actions: { code: string; blockedAr?: string }[] } }) => res.body.actions.filter((a) => !a.blockedAr).map((a) => a.code);

/** A request reviewed by shahad up to «بانتظار الاعتماد». */
async function awaitingApproval(fx: FinFx, token: string, extra: Record<string, unknown> = {}, lines: Record<string, unknown>[] = [LINE]) {
  const r = await sentInvoice(fx, token, extra);
  expect((await step(fx.t.shahad, r._id, 'start_review')).status).toBe(200);
  const f = await figures(fx.t.shahad, r._id, { lines });
  expect(f.status, JSON.stringify(f.body)).toBe(200);
  const s = await step(fx.t.shahad, r._id, 'submit_for_approval');
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  return r;
}

describe('Finance F2 — review and approval of a department request [FIN §5, §12, §15 steps 3–5; DECISIONS §29 Q3, Q4, Q6]', () => {
  it('the inbox, review, Finance figures, sending to the approver and the approval — one request, one number, one log', async () => {
    const fx = await finSetup();
    const r = await sentInvoice(fx, fx.t.khalid);
    // «صفحة استقبال ومراجعة الفواتير» is for the Finance roles and the executive; a department manager has no inbox.
    expect((await api(fx.t.khalid).get('/finance/inbox')).status).toBe(403);
    expect((await api(fx.t.admin).get('/finance/inbox')).status).toBe(403);
    expect((await file(fx.t.khalid, r._id)).status).toBe(403);
    const list = await api(fx.t.shahad).get('/finance/inbox?queue=review');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ sourceType: 'fin_request', sourceTypeAr: 'طلب مالي من قسم', sourceId: r._id, number: r.number, departmentAr: 'التشغيل', kind: 'payable', finState: 'sent', finStateAr: 'مرسل للمالية', sourceAmountHalalas: 115_000, totalHalalas: null, payeeName: 'مؤسسة ورق تجريبية', supplierInvoiceNumber: 'INV-1001' });
    // «حدود الاعتماد غير محددة» while the authority matrix is empty (Q3).
    expect(list.body.items[0].flags).toEqual(['authority_unset']);
    expect((await api(fx.t.ceo).get('/finance/inbox')).body.total).toBe(1);
    const meta = await api(fx.t.shahad).get('/finance/inbox/meta');
    expect(Object.fromEntries(meta.body.queues.map((q: { queue: string; count: number }) => [q.queue, q.count]))).toEqual({ review: 1, completion: 0, approval: 0, approved: 0, payment: 0, done: 0 });
    expect(meta.body).toMatchObject({ late: 0, reviewTargetSet: false, finance: true, financeManager: false });

    // The file: the department's data read-only, Finance's own panel, the steps open to the caller.
    const opened = await file(fx.t.shahad, r._id);
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    expect(opened.body.facts.find((f: { labelAr: string }) => f.labelAr === 'الإجمالي (حسب الفاتورة)').value).toBe('1150.00 ريال');
    expect(opened.body.attachments).toHaveLength(1);
    expect(codes(opened)).toEqual(['start_review']);
    expect(opened.body).toMatchObject({ figures: null, figuresFrom: 'entered', authority: { role: null, unset: true }, can: { take: true, figures: false }, supplier: { name: 'مؤسسة ورق تجريبية', vatRegistered: true } });
    expect(opened.body.lists.expenseTypes.map((t: { nameAr: string }) => t.nameAr)).toEqual(['تشغيلي', 'إداري', 'تسويقي', 'صيانة', 'رواتب', 'أخرى']);
    // The executive reads the file and has no review step.
    expect(codes(await file(fx.t.ceo, r._id))).toEqual([]);
    // Figures are typed only «تحت المراجعة», and only by Finance.
    expect((await figures(fx.t.shahad, r._id, { lines: [LINE] })).status).toBe(400);
    expect((await step(fx.t.ceo, r._id, 'start_review')).status).toBe(403);
    const started = await step(fx.t.shahad, r._id, 'start_review');
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(started.body).toMatchObject({ finState: 'under_review', finStateAr: 'تحت المراجعة', reviewerName: fx.u.shahad.displayNameAr, can: { figures: true } });
    expect((await figures(fx.t.ceo, r._id, { lines: [LINE] })).status).toBe(403);
    // «تحويل للاعتماد» needs Finance's figures and the classification first.
    const early = await step(fx.t.shahad, r._id, 'submit_for_approval');
    expect(early.status).toBe(400);
    expect(paths(early)).toEqual(['lines']);

    // Each line is checked against the lists and the category's rate.
    const bad = await figures(fx.t.shahad, r._id, { lines: [{ ...LINE, expenseTypeCode: 'no_such' }, { ...LINE, taxCategory: 'zero_rated' }, { ...LINE, vatHalalas: 14_000 }] });
    expect(bad.status).toBe(400);
    expect(paths(bad)).toEqual(['differenceReason', 'lines.0.expenseTypeCode', 'lines.1.vatHalalas', 'lines.2.vatHalalas']);
    // A total that differs from the department's needs a reason, and is flagged for the approver.
    const split = [
      { expenseTypeCode: 'operational', taxCategory: 'standard', netHalalas: 80_000, vatHalalas: 12_000 },
      { expenseTypeCode: 'administrative', taxCategory: 'exempt', netHalalas: 10_000, vatHalalas: 0, vatRecoverable: false },
    ];
    expect(paths(await figures(fx.t.shahad, r._id, { lines: split }))).toEqual(['differenceReason']);
    const differs = await figures(fx.t.shahad, r._id, { lines: split, differenceReason: 'بند غير مورّد' });
    expect(differs.status, JSON.stringify(differs.body)).toBe(200);
    expect(differs.body).toMatchObject({ figures: { netHalalas: 90_000, vatHalalas: 12_000, totalHalalas: 102_000, enteredByName: fx.u.shahad.displayNameAr, differenceReason: 'بند غير مورّد' }, totalHalalas: 102_000, sourceAmountHalalas: 115_000 });
    expect(differs.body.flags).toEqual(expect.arrayContaining(['figures_differ', 'authority_unset']));
    // Corrected to the invoice: the flag goes, the correction is logged, the department's own figures never change.
    const ok = await figures(fx.t.shahad, r._id, { lines: [LINE] });
    expect(ok.body).toMatchObject({ figures: { totalHalalas: 115_000, differenceReason: '' }, lines: [{ expenseTypeCode: 'operational', taxCategory: 'standard', vatRecoverable: true, netHalalas: 100_000, vatHalalas: 15_000 }] });
    expect(ok.body.flags).toEqual(['authority_unset']);
    expect((await FinRequest.findById(r._id).lean())?.claimed).toMatchObject({ netHalalas: 100_000, vatHalalas: 15_000, totalHalalas: 115_000 });
    const c = await FinCase.findOne({ sourceType: 'fin_request', sourceId: r._id }).lean();
    expect((await FinCaseEvent.find({ caseId: c!._id }).sort({ at: 1 }).lean()).map((e) => e.type)).toEqual(['step:start_review', 'figures_entered', 'figures_corrected']);
    expect(await AuditLog.countDocuments({ resource: 'finance.cases', resourceId: String(c!._id) })).toBe(2);

    const submitted = await step(fx.t.shahad, r._id, 'submit_for_approval');
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    expect(submitted.body).toMatchObject({ finState: 'awaiting_approval', finStateAr: 'بانتظار الاعتماد', can: { figures: false } });
    // «تحول الطلب إلى صاحب الصلاحية للاعتماد»: the Finance manager is told; the reviewer and the sender are not.
    expect(await Notification.exists({ userId: fx.u.aziz._id, type: 'finance.request.awaiting_approval', 'data.requestId': r._id })).toBeTruthy();
    for (const who of [fx.u.shahad, fx.u.khalid, fx.u.ceo]) expect(await Notification.exists({ userId: who._id, type: 'finance.request.awaiting_approval' })).toBeFalsy();
    // A Finance employee does not approve; while the matrix is empty the executive does not either (the standing rule).
    expect((await step(fx.t.shahad, r._id, 'approve')).status).toBe(403);
    expect((await step(fx.t.jawaher, r._id, 'approve')).status).toBe(403);
    expect((await step(fx.t.ceo, r._id, 'approve')).status).toBe(403);
    expect((await api(fx.t.aziz).get('/finance/inbox?mine=true')).body.items.map((i: { number: string }) => i.number)).toEqual([r.number]);
    expect((await api(fx.t.shahad).get('/finance/inbox?mine=true')).body.total).toBe(1);
    expect((await api(fx.t.jawaher).get('/finance/inbox?mine=true')).body.total).toBe(0);
    const approved = await step(fx.t.aziz, r._id, 'approve', { note: 'ضمن بند المكتب' });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    // F3: an approved invoice waits for its payment at once [FIN §5].
    expect(approved.body).toMatchObject({ finState: 'awaiting_payment', finStateAr: 'بانتظار السداد', approvedHalalas: 115_000, actions: [] });
    expect(approved.body.approvalSteps).toEqual([expect.objectContaining({ role: 'finance_manager', byName: fx.u.aziz.displayNameAr, decision: 'approved', note: 'ضمن بند المكتب' })]);
    // The department is told and reads Finance's figures read-only; the log is the request's own.
    expect(await Notification.exists({ userId: fx.u.khalid._id, type: 'finance.request.decided', titleAr: 'اعتمدت المالية الطلب المالي' })).toBeTruthy();
    const mine = await api(fx.t.khalid).get(`/finance/requests/${r._id}`);
    expect(mine.body).toMatchObject({ number: r.number, state: 'awaiting_payment', stateAr: 'بانتظار السداد', finance: { totalHalalas: 115_000, approvedHalalas: 115_000 }, can: { edit: false } });
    expect(mine.body.log.filter((l: { kind: string }) => l.kind === 'stage').map((l: { labelAr: string }) => l.labelAr)).toEqual(['إرسال إلى المالية', 'بدء المراجعة', 'تحويل للاعتماد', 'اعتماد', 'تسجيل ضمن المستحقات']);
    // F3: the approval is followed at once by «تسجيل ضمن المستحقات» [FIN §3 step 9] — five stage rows.
    expect(await StageLog.countDocuments({ recordType: 'fin_request', recordId: r._id })).toBe(5);
    expect(await Outbox.exists({ type: 'finance.request.approved', aggregateId: r._id, 'payload.approvedHalalas': 115_000 })).toBeTruthy();
    expect(await AuditLog.exists({ resource: 'finance.requests', resourceId: r._id, action: 'approve' })).toBeTruthy();
    // A decided request is out of the withdrawal window and off the review queue.
    expect((await api(fx.t.khalid).post(`/finance/requests/${r._id}/actions`, { action: 'withdraw', reason: 'خطأ' })).status).toBeGreaterThanOrEqual(400);
    // F3: an approved request is a due at once — it waits in «بانتظار السداد», not in «المعتمدة».
    expect((await api(fx.t.shahad).get('/finance/inbox?queue=payment')).body.total).toBe(1);
    expect((await api(fx.t.shahad).get('/finance/inbox?queue=approved')).body.total).toBe(0);
    expect((await api(fx.t.shahad).get('/finance/inbox?queue=review')).body.total).toBe(0);
    // One file per request, however often the sources are read.
    await syncCases();
    await rebuildCases();
    expect(await FinCase.countDocuments({ sourceType: 'fin_request', sourceId: r._id })).toBe(1);
    expect((await FinCase.findOne({ sourceId: r._id }).lean())?.figures?.totalHalalas).toBe(115_000);
  });

  it('«يحتاج استكمال»: Finance asks, the department (manager or delegate) corrects its own data and answers, the request returns to review', async () => {
    const fx = await finSetup();
    await api(fx.t.khalid).post('/finance/delegates', { userId: String(fx.u.turki._id) });
    const r = await sentInvoice(fx, fx.t.khalid);
    await step(fx.t.shahad, r._id, 'start_review');
    expect(paths(await step(fx.t.shahad, r._id, 'request_completion'))).toEqual(['reason']);
    const asked = await step(fx.t.shahad, r._id, 'request_completion', { reason: 'أرفقوا محضر الاستلام وصححوا تاريخ الاستحقاق' });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    expect(asked.body).toMatchObject({ finState: 'needs_completion', finStateAr: 'يحتاج استكمال', can: { figures: false } });
    expect(asked.body.completions).toEqual([expect.objectContaining({ kind: 'request', text: 'أرفقوا محضر الاستلام وصححوا تاريخ الاستحقاق', byName: fx.u.shahad.displayNameAr })]);
    // «تنبيهات … عند طلب الاستكمال» [FIN §13]: the manager and the delegate.
    for (const who of [fx.u.khalid, fx.u.turki]) expect(await Notification.exists({ userId: who._id, type: 'finance.request.needs_completion', 'data.requestId': r._id })).toBeTruthy();
    expect(await Outbox.exists({ type: 'finance.request.needs_completion', aggregateId: r._id })).toBeTruthy();
    expect((await api(fx.t.shahad).get('/finance/inbox?queue=completion')).body.total).toBe(1);

    // The delegate sees it now (Q5), edits the department's own data and answers; another department cannot.
    const seen = await api(fx.t.turki).get(`/finance/requests/${r._id}`);
    expect(seen.body).toMatchObject({ state: 'needs_completion', side: 'delegate', can: { edit: true, answer: true, send: false } });
    expect(seen.body.completions).toHaveLength(1);
    expect((await api(fx.t.lama).post(`/finance/requests/${r._id}/completion`, { text: 'تم', attachments: [] })).status).toBe(404);
    expect((await api(fx.t.shahad).post(`/finance/requests/${r._id}/completion`, { text: 'تم', attachments: [] })).status).toBe(403);
    expect((await api(fx.t.turki).patch(`/finance/requests/${r._id}`, { dueDate: day(45) })).status).toBe(200);
    // What sending needed is needed again: the invoice file cannot be dropped on the way.
    expect((await api(fx.t.turki).patch(`/finance/requests/${r._id}`, { attachments: [] })).status).toBe(200);
    expect(paths(await api(fx.t.turki).post(`/finance/requests/${r._id}/completion`, { text: 'أُرفق المحضر', attachments: [] }))).toEqual(['attachments']);
    const receipt = await upload(fx.t.turki, 'receipt.pdf');
    const invoice = await upload(fx.t.turki, 'invoice-2.pdf');
    const answered = await api(fx.t.turki).post(`/finance/requests/${r._id}/completion`, { text: 'أُرفق المحضر وصُحح التاريخ', attachments: [{ attachmentId: invoice, kind: 'invoice' }, { attachmentId: receipt, kind: 'receipt_report' }] });
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect(answered.body).toMatchObject({ state: 'under_review', dueDate: day(45), can: { edit: false, answer: false } });
    expect(answered.body.attachments.map((a: { kind: string }) => a.kind)).toEqual(['invoice', 'receipt_report']);
    expect(answered.body.completions.map((c: { kind: string }) => c.kind)).toEqual(['request', 'answer']);
    expect(await FinCompletion.countDocuments({ requestId: r._id })).toBe(2);
    // The reviewer who asked is told; the request is back in her queue with the new data.
    expect(await Notification.exists({ userId: fx.u.shahad._id, type: 'finance.request.completed', 'data.requestId': r._id })).toBeTruthy();
    expect(await Notification.exists({ userId: fx.u.jawaher._id, type: 'finance.request.completed' })).toBeFalsy();
    const back = await file(fx.t.shahad, r._id);
    expect(back.body).toMatchObject({ finState: 'under_review', dueDate: day(45), can: { figures: true } });
    expect(back.body.attachments).toHaveLength(2);
    expect((await api(fx.t.turki).patch(`/finance/requests/${r._id}`, { dueDate: day(50) })).status).toBe(400);
    // The approver may also ask for completion, or send the request back to the reviewer.
    await figures(fx.t.shahad, r._id, { lines: [LINE] });
    await step(fx.t.shahad, r._id, 'submit_for_approval');
    expect(codes(await file(fx.t.aziz, r._id))).toEqual(['request_completion', 'return_to_review', 'approve', 'reject']);
    expect(paths(await step(fx.t.aziz, r._id, 'return_to_review'))).toEqual(['reason']);
    const returned = await step(fx.t.aziz, r._id, 'return_to_review', { reason: 'راجعوا مركز التكلفة' });
    expect(returned.body).toMatchObject({ finState: 'under_review' });
    expect(returned.body.approvalSteps.at(-1)).toMatchObject({ decision: 'returned', note: 'راجعوا مركز التكلفة' });
    expect(await Notification.exists({ userId: fx.u.shahad._id, type: 'finance.request.decided', titleAr: 'أُعيد الطلب المالي إلى المراجعة' })).toBeTruthy();
  });

  it('segregation of duties: nobody decides their own request, the one who entered the figures does not approve them, Finance\'s own requests go to the executive', async () => {
    const fx = await finSetup();
    // Rule 2: aziz reviews and enters the figures himself — he may reject but not approve.
    const r = await sentInvoice(fx, fx.t.khalid);
    await step(fx.t.aziz, r._id, 'start_review');
    expect((await figures(fx.t.aziz, r._id, { lines: [LINE] })).status).toBe(200);
    expect((await step(fx.t.aziz, r._id, 'submit_for_approval')).status).toBe(200);
    const mine = await file(fx.t.aziz, r._id);
    expect(mine.body.actions.find((a: { code: string }) => a.code === 'approve').blockedAr).toMatch(/أدخل أرقام المالية/);
    const self = await step(fx.t.aziz, r._id, 'approve');
    expect(self.status).toBe(403);
    expect(self.body.error.message).toMatch(/من أدخل أرقام المالية لا يعتمدها/);
    // He sends it back; a Finance employee re-enters the figures; now he approves.
    await step(fx.t.aziz, r._id, 'return_to_review', { reason: 'يدخلها موظف آخر' });
    await figures(fx.t.shahad, r._id, { lines: [LINE] });
    await step(fx.t.shahad, r._id, 'submit_for_approval');
    expect((await step(fx.t.aziz, r._id, 'approve')).status).toBe(200);

    // Rule 4: a request of the Finance department itself — raised by aziz as its manager — is decided by the executive.
    const own = await sentInvoice(fx, fx.t.aziz, { supplierInvoiceNumber: 'INV-FIN-1', netHalalas: 200_000, vatHalalas: 30_000, totalHalalas: 230_000 });
    const OWN_LINE = { ...LINE, netHalalas: 200_000, vatHalalas: 30_000 };
    expect((await api(fx.t.shahad).get('/finance/inbox?department=finance')).body.items[0]).toMatchObject({ number: own.number, requiredRoleAr: 'الإدارة التنفيذية' });
    // Rule 1: the requester has no Finance step on it, on any route.
    const seenByOwner = await file(fx.t.aziz, own._id);
    expect(seenByOwner.body.actions).toEqual([]);
    expect(seenByOwner.body.can).toMatchObject({ take: false, figures: false });
    expect((await step(fx.t.aziz, own._id, 'start_review')).status).toBe(403);
    expect((await api(fx.t.aziz).post(`/finance/cases/fin_request/${own._id}/take`)).status).toBe(403);
    await step(fx.t.shahad, own._id, 'start_review');
    expect((await figures(fx.t.aziz, own._id, { lines: [OWN_LINE] })).status).toBe(403);
    await figures(fx.t.shahad, own._id, { lines: [OWN_LINE] });
    const sub = await step(fx.t.shahad, own._id, 'submit_for_approval');
    expect(sub.body.authority).toMatchObject({ role: 'executive', roleAr: 'الإدارة التنفيذية', unset: false });
    expect(await Notification.exists({ userId: fx.u.ceo._id, type: 'finance.request.awaiting_approval', 'data.requestId': own._id })).toBeTruthy();
    expect((await step(fx.t.aziz, own._id, 'approve')).status).toBe(403);
    expect((await step(fx.t.aziz, own._id, 'reject', { reason: 'لا' })).status).toBe(403);
    expect((await api(fx.t.ceo).get('/finance/inbox?mine=true')).body.items.map((i: { number: string }) => i.number)).toEqual([own.number]);
    const byCeo = await step(fx.t.ceo, own._id, 'approve');
    expect(byCeo.status, JSON.stringify(byCeo.body)).toBe(200);
    expect(byCeo.body.approvalSteps.at(-1)).toMatchObject({ role: 'executive', byName: fx.u.ceo.displayNameAr, decision: 'approved' });
    // Another Finance user takes a file; the name on the inbox changes and the take is logged.
    const other = await sentInvoice(fx, fx.t.lama, { supplierInvoiceNumber: 'INV-MK-1', netHalalas: 300_000, vatHalalas: 45_000, totalHalalas: 345_000 });
    const taken = await api(fx.t.jawaher).post(`/finance/cases/fin_request/${other._id}/take`);
    expect(taken.body).toMatchObject({ reviewerName: fx.u.jawaher.displayNameAr, can: { take: false } });
    expect((await api(fx.t.ceo).post(`/finance/cases/fin_request/${other._id}/take`)).status).toBe(403);
  });

  it('the authority matrix: the first row that covers the total names the approver; above the Finance manager\'s ceiling he recommends and the executive approves', async () => {
    const fx = await finSetup();
    // Pure rule first.
    const rows = [
      { kinds: ['mkt_expense' as const], ceilingHalalas: 50_000, role: 'finance_manager' as const },
      { kinds: [], ceilingHalalas: 100_000, role: 'finance_manager' as const },
      { kinds: [], ceilingHalalas: null, role: 'executive' as const },
    ];
    expect(matchAuthority([], 'fin_request', 1)).toMatchObject({ role: null, unset: true });
    expect(matchAuthority(rows, 'fin_request', 100_000)).toMatchObject({ role: 'finance_manager', unset: false });
    expect(matchAuthority(rows, 'fin_request', 100_001)).toMatchObject({ role: 'executive' });
    expect(matchAuthority(rows, 'mkt_expense', 60_000)).toMatchObject({ role: 'finance_manager' });
    expect(matchAuthority(rows, 'fin_request', null)).toMatchObject({ role: null, amountMissing: true });
    expect(matchAuthority(rows.slice(0, 2), 'fin_request', 500_000)).toMatchObject({ role: 'executive' });
    // Payroll runs and final settlements stay with the Finance manager whatever the matrix says (Q3).
    expect(matchAuthority(rows, 'hr_payroll_run', 99_999_999)).toMatchObject({ role: 'finance_manager', unset: false });
    expect(matchAuthority([], 'hr_settlement', 1)).toMatchObject({ role: 'finance_manager', unset: false });
    expect(matchAuthority([], 'fin_request', 1, true)).toMatchObject({ role: 'executive' });

    // Only the executive edits the matrix (F1); with it set, the flag «حدود الاعتماد غير محددة» goes.
    const set = await api(fx.t.ceo).put('/finance/settings/finance.authorityMatrix', { value: rows.slice(1) });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const big = await awaitingApproval(fx, fx.t.khalid);
    const small = await awaitingApproval(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-1002', netHalalas: 50_000, vatHalalas: 7_500, totalHalalas: 57_500 }, [{ ...LINE, netHalalas: 50_000, vatHalalas: 7_500 }]);
    const bigFile = await file(fx.t.aziz, big._id);
    expect(bigFile.body).toMatchObject({ requiredRole: 'executive', requiredRoleAr: 'الإدارة التنفيذية', authority: { role: 'executive', unset: false }, flags: [] });
    // 1,150.00 is above the manager's 1,000.00: he recommends, he does not approve.
    expect(bigFile.body.actions.find((a: { code: string }) => a.code === 'approve').blockedAr).toMatch(/الإدارة التنفيذية/);
    expect(codes(bigFile)).toEqual(['request_completion', 'return_to_review', 'reject', 'recommend']);
    expect((await step(fx.t.aziz, big._id, 'approve')).status).toBe(403);
    expect(paths(await step(fx.t.aziz, big._id, 'recommend'))).toEqual(['reason']);
    expect((await step(fx.t.shahad, big._id, 'recommend', { reason: 'x' })).status).toBe(403);
    const rec = await step(fx.t.aziz, big._id, 'recommend', { reason: 'أوصي بالاعتماد: ضمن الخطة' });
    expect(rec.body.approvalSteps).toEqual([expect.objectContaining({ role: 'finance_manager', decision: 'recommended', note: 'أوصي بالاعتماد: ضمن الخطة' })]);
    expect(rec.body.finState).toBe('awaiting_approval');
    expect(await Notification.countDocuments({ userId: fx.u.ceo._id, type: 'finance.request.awaiting_approval', 'data.number': big.number })).toBe(2);
    const byCeo = await step(fx.t.ceo, big._id, 'approve');
    expect(byCeo.status, JSON.stringify(byCeo.body)).toBe(200);
    expect(byCeo.body.approvalSteps.map((s: { decision: string; role: string }) => `${s.role}:${s.decision}`)).toEqual(['finance_manager:recommended', 'executive:approved']);
    // 575.00 is inside the manager's ceiling: the executive does not decide it, the manager does.
    expect((await file(fx.t.ceo, small._id)).body.actions.find((a: { code: string }) => a.code === 'approve').blockedAr).toMatch(/مدير المالية/);
    expect((await step(fx.t.ceo, small._id, 'approve')).status).toBe(403);
    expect((await step(fx.t.aziz, small._id, 'approve')).status).toBe(200);
    expect((await api(fx.t.aziz).get('/finance/inbox?flag=authority_unset')).body.total).toBe(0);
  });

  it('a rejection needs a reason and frees the invoice number; a proposed supplier must be registered and linked before the approval', async () => {
    const fx = await finSetup();
    const r = await awaitingApproval(fx, fx.t.khalid);
    expect(paths(await step(fx.t.aziz, r._id, 'reject'))).toEqual(['reason']);
    const rejected = await step(fx.t.aziz, r._id, 'reject', { reason: 'الفاتورة لا تخص الجمعية' });
    expect(rejected.body).toMatchObject({ finState: 'rejected', finStateAr: 'مرفوض', approvedHalalas: null, actions: [] });
    expect(await Notification.exists({ userId: fx.u.khalid._id, type: 'finance.request.decided', titleAr: 'رفضت المالية الطلب المالي' })).toBeTruthy();
    expect(await Outbox.exists({ type: 'finance.request.rejected', aggregateId: r._id })).toBeTruthy();
    const log = (await api(fx.t.khalid).get(`/finance/requests/${r._id}`)).body.log;
    expect(log.at(-1)).toMatchObject({ labelAr: 'رفض', toStateAr: 'مرفوض', note: 'الفاتورة لا تخص الجمعية', byName: fx.u.aziz.displayNameAr });
    // «مرفوض» is final for this request; the same invoice may be raised again, corrected.
    expect((await sentInvoice(fx, fx.t.khalid)).state).toBe('sent');

    // A supplier nobody registered (Q9): flagged, reviewed, but not sent for approval until it is a party.
    const made = await api(fx.t.lama).post('/finance/requests', await invoiceBody(fx, fx.t.lama, { supplier: { proposed: { name: 'مطبعة تجريبية جديدة' } }, supplierInvoiceNumber: 'PR-77' }));
    await send(fx.t.lama, made.body._id);
    const id = made.body._id as string;
    expect((await api(fx.t.shahad).get('/finance/inbox?flag=supplier_proposed')).body.items.map((i: { sourceId: string }) => i.sourceId)).toEqual([id]);
    await step(fx.t.shahad, id, 'start_review');
    await figures(fx.t.shahad, id, { lines: [LINE] });
    expect(paths(await step(fx.t.shahad, id, 'submit_for_approval'))).toEqual(['supplierPartyId']);
    // Linking to a customer-only party or an unknown one is refused.
    expect(paths(await figures(fx.t.shahad, id, { lines: [LINE], supplierPartyId: String(fx.p.client._id) }))).toEqual(['supplierPartyId']);
    // The same invoice number already raised on the party it is linked to: the duplicate block holds [FIN §4].
    await sentInvoice(fx, fx.t.khalid, { supplier: { partyId: String(fx.p.fuel._id) }, supplierInvoiceNumber: 'pr 77' });
    const dup = await figures(fx.t.shahad, id, { lines: [LINE], supplierPartyId: String(fx.p.fuel._id) });
    expect(dup.status).toBe(409);
    expect(dup.body.error.details).toMatchObject({ kind: 'duplicate_invoice' });
    const party = await api(fx.t.shahad).post('/parties', { legalNameAr: 'مطبعة تجريبية جديدة', roles: ['supplier'], crNumber: '1010000077' });
    expect(party.status, JSON.stringify(party.body)).toBe(201);
    const linked = await figures(fx.t.shahad, id, { lines: [LINE], supplierPartyId: party.body._id });
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    expect(linked.body).toMatchObject({ payeeName: 'مطبعة تجريبية جديدة', supplier: { partyId: party.body._id, vatRegistered: false } });
    // VAT on an invoice of a supplier with no VAT number in the master: the reviewer is told (Q6).
    expect(linked.body.flags).toEqual(expect.arrayContaining(['vat_on_unregistered_supplier']));
    expect(linked.body.flags).not.toContain('supplier_proposed');
    expect((await api(fx.t.lama).get(`/finance/requests/${id}`)).body.supplier).toMatchObject({ partyId: party.body._id, name: 'مطبعة تجريبية جديدة' });
    expect((await step(fx.t.shahad, id, 'submit_for_approval')).status).toBe(200);
  });

  it('statements move to «تحت المراجعة» and «مكتمل» with their invoices; the overview shows who sent and who did not', async () => {
    const fx = await finSetup();
    const a = await api(fx.t.khalid).post('/finance/requests', await invoiceBody(fx, fx.t.khalid, { invoiceDate: day(0) }));
    const b = await api(fx.t.khalid).post('/finance/requests', await invoiceBody(fx, fx.t.khalid, { invoiceDate: day(0), supplierInvoiceNumber: 'INV-1002', netHalalas: 20_000, vatHalalas: 3_000, totalHalalas: 23_000 }));
    const st = await api(fx.t.khalid).post('/finance/statements', { periodType: 'monthly', date: day(0) });
    expect(st.status, JSON.stringify(st.body)).toBe(201);
    const sent = await api(fx.t.khalid).post(`/finance/statements/${st.body._id}/send`, {});
    expect(sent.body).toMatchObject({ state: 'sent', count: 2, totalHalalas: 138_000 });
    const state = async () => (await api(fx.t.shahad).get(`/finance/statements/${st.body._id}`)).body.stateAr;
    await step(fx.t.shahad, a.body._id, 'start_review');
    expect(await state()).toBe('تحت المراجعة');
    await figures(fx.t.shahad, a.body._id, { lines: [LINE] });
    await step(fx.t.shahad, a.body._id, 'submit_for_approval');
    await step(fx.t.aziz, a.body._id, 'approve');
    expect(await state()).toBe('تحت المراجعة');
    // The other one is withdrawn by the department: every invoice is decided, the statement is complete.
    expect((await api(fx.t.khalid).post(`/finance/requests/${b.body._id}/actions`, { action: 'withdraw', reason: 'مكررة' })).status).toBe(200);
    expect(await state()).toBe('مكتمل');

    const month = day(0).slice(0, 7);
    expect((await api(fx.t.khalid).get(`/finance/statements/overview?month=${month}`)).status).toBe(403);
    const view = await api(fx.t.shahad).get(`/finance/statements/overview?month=${month}`);
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    // Nobody is «لم يرسل» while the owner has not said which departments owe a statement (Q11).
    expect(view.body.ruleSet).toBe(false);
    expect(view.body.items.every((i: { missing: boolean }) => !i.missing)).toBe(true);
    expect(view.body.items.find((i: { departmentAr: string }) => i.departmentAr === 'التشغيل')).toMatchObject({ invoiceCount: 1, totalHalalas: 115_000, statements: [{ number: st.body.number, stateAr: 'مكتمل' }] });
    await api(fx.t.aziz).put('/finance/settings/finance.statementPeriods', { value: { ops: 'monthly', marketing: 'monthly' } });
    const ruled = await api(fx.t.ceo).get(`/finance/statements/overview?month=${month}`);
    expect(ruled.body.ruleSet).toBe(true);
    expect(Object.fromEntries(ruled.body.items.map((i: { departmentAr: string; missing: boolean }) => [i.departmentAr, i.missing]))).toMatchObject({ التشغيل: false, التسويق: true, المالية: false });
  });

  it('the monthly cut-off and the review target count only once the owner gives them (Q12, Q17)', async () => {
    const fx = await finSetup();
    // The rule itself: an invoice of month M is due by the cut-off day of month M+1.
    expect(afterCutoff('2026-10-20', null, '2026-12-25')).toBe(false);
    expect(afterCutoff('2026-10-20', 5, '2026-11-05')).toBe(false);
    expect(afterCutoff('2026-10-20', 5, '2026-11-06')).toBe(true);
    expect(afterCutoff('2026-01-31', 31, '2026-02-28')).toBe(false);
    expect(afterCutoff('2026-01-31', 31, '2026-03-01')).toBe(true);
    expect(afterCutoff(null, 5, '2026-11-06')).toBe(false);
    // Empty: an old invoice is sent like any other.
    const old = { invoiceDate: day(-95), dueDate: day(10) };
    expect((await sentInvoice(fx, fx.t.khalid, old)).state).toBe('sent');
    expect((await api(fx.t.aziz).put('/finance/settings/finance.monthlyCutoffDay', { value: 1 })).status).toBe(200);
    const made = await api(fx.t.khalid).post('/finance/requests', await invoiceBody(fx, fx.t.khalid, { ...old, supplierInvoiceNumber: 'INV-OLD-2', netHalalas: 40_000, vatHalalas: 6_000, totalHalalas: 46_000 }));
    const refused = await send(fx.t.khalid, made.body._id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.details).toMatchObject({ kind: 'after_cutoff' });
    // Accepted with the sender's reason, flagged «بعد موعد الإغلاق» for the reviewer.
    const late = await send(fx.t.khalid, made.body._id, { lateReason: 'وصلت الفاتورة من المورد متأخرة' });
    expect(late.status, JSON.stringify(late.body)).toBe(200);
    expect(late.body).toMatchObject({ state: 'sent', lateReason: 'وصلت الفاتورة من المورد متأخرة' });
    expect(late.body.flags).toContain('after_cutoff');
    expect((await api(fx.t.shahad).get('/finance/inbox?flag=after_cutoff')).body.items.map((i: { sourceId: string }) => i.sourceId)).toEqual([made.body._id]);
    expect((await file(fx.t.shahad, made.body._id)).body.facts.find((f: { labelAr: string }) => f.labelAr === 'سبب التأخر عن موعد الإغلاق').value).toBe('وصلت الفاتورة من المورد متأخرة');

    // Review target: nothing is late and nobody is told while it is empty.
    await FinRequest.updateOne({ _id: made.body._id }, { $set: { sentAt: new Date(Date.now() - 20 * 86_400_000) } });
    expect(await runReviewLateAlerts()).toEqual({ notified: 0 });
    expect((await api(fx.t.shahad).get('/finance/inbox?late=true')).body.total).toBe(0);
    expect((await api(fx.t.aziz).put('/finance/settings/finance.reviewSlaBusinessDays', { value: 2 })).status).toBe(200);
    await rebuildCases();
    const lateList = await api(fx.t.shahad).get('/finance/inbox?late=true');
    expect(lateList.body.items.map((i: { sourceId: string }) => i.sourceId)).toEqual([made.body._id]);
    expect(lateList.body.items[0].flags).toContain('review_late');
    expect((await api(fx.t.shahad).get('/finance/inbox/meta')).body).toMatchObject({ late: 1, reviewTargetSet: true });
    // Told once: the Finance managers.
    expect(await runReviewLateAlerts()).toEqual({ notified: 1 });
    expect(await runReviewLateAlerts()).toEqual({ notified: 0 });
    expect(await Notification.countDocuments({ userId: fx.u.aziz._id, type: 'finance.review.late' })).toBe(1);
  });
});

describe('Finance F2 — the thin stages of other departments through their ports [FIN §11; DECISIONS §29 Q2, plan §11 items 3, 9]', () => {
  const sales = (token: string) => ({
    move: (id: string, transition: string, extra: Record<string, unknown> = {}) => request(testApp()).post(`/api/v1/sales/requests/${id}/transition`).set(auth(token)).send({ transition, ...extra }),
    get: (id: string) => request(testApp()).get(`/api/v1/sales/requests/${id}`).set(auth(token)),
  });

  it('a Sales request at its Finance stage: one file, the Sales number and state, the decision through the port is the Sales transition', async () => {
    const fx = await salesSetup();
    const procurement = await makeDepartment('procurement', 'المشتريات');
    await makeUser('talal@eayni.local', [{ role: 'employee' }], { departmentId: procurement._id });
    const talal = await loginAs('talal@eayni.local');
    const made = await request(testApp()).post('/api/v1/sales/requests').set(auth(fx.t.reem)).send({ type: 'containerSale', customerId: fx.customerId, details: { count: 50, containerType: 'حاوية 1100 لتر', visitCount: 1, materialCodes: ['none'], requestedDeliveryDate: '2026-12-30T09:00:00+03:00' } });
    const id = made.body._id as string;
    for (const s of ['start_quote', 'send_quote', 'customer_approve', 'send_to_procurement']) expect((await sales(fx.t.reem).move(id, s)).status, s).toBe(200);
    // Not with Finance yet: no file.
    expect((await api(fx.t.shahad).get('/finance/inbox')).body.total).toBe(0);
    expect((await sales(talal).move(id, 'procurement_to_finance', { payload: { supplierName: 'مصنع حاويات تجريبي' } })).status).toBe(200);
    const list = await api(fx.t.shahad).get('/finance/inbox');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ sourceType: 'sales_request', sourceTypeAr: 'طلب مبيعات', sourceId: id, number: made.body.number, departmentAr: 'المبيعات', kind: 'approval_only', kindAr: 'اعتماد فقط', stateAr: 'بانتظار اعتماد المالية', finState: 'under_review', finStateAr: 'تحت المراجعة' });
    const opened = await file(fx.t.shahad, id, 'sales_request');
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    expect(opened.body.sourceLink).toBe(`/sales/requests/${id}`);
    expect(opened.body.facts.find((f: { labelAr: string }) => f.labelAr === 'المورد المقترح').value).toBe('مصنع حاويات تجريبي');
    // Staff return it for completion; only the Finance manager decides (DECISIONS §20 Q3) — the same rule on both pages.
    expect(codes(opened)).toEqual(['finance_request_info']);
    expect(codes(await file(fx.t.abdulaziz, id, 'sales_request'))).toEqual(['finance_approve', 'finance_reject', 'finance_request_info']);
    expect((await step(fx.t.shahad, id, 'finance_approve', {}, 'sales_request')).status).toBe(403);
    expect((await step(fx.t.shahad, id, 'send_to_operations', {}, 'sales_request')).status).toBe(403);
    const info = await step(fx.t.shahad, id, 'finance_request_info', { reason: 'أرفقوا عرض المورد' }, 'sales_request');
    expect(info.status, JSON.stringify(info.body)).toBe(200);
    expect(info.body).toMatchObject({ stateAr: 'يحتاج استكمال بيانات', finState: 'needs_completion', actions: [] });
    expect((await sales(fx.t.reem).get(id)).body).toMatchObject({ state: 'finance_needs_info', holder: 'sales', finance: { infoRequest: 'أرفقوا عرض المورد' } });
    expect((await sales(fx.t.reem).move(id, 'finance_resubmit')).status).toBe(200);
    // §11 item 4: the reviewer may type the purchase amount on Finance's file before the decision.
    const typed = await figures(fx.t.shahad, id, { lines: [{ ...LINE, netHalalas: 2_000_000, vatHalalas: 300_000 }] }, 'sales_request');
    expect(typed.status, JSON.stringify(typed.body)).toBe(200);
    expect(typed.body).toMatchObject({ totalHalalas: 2_300_000, sourceAmountHalalas: null });
    const approved = await step(fx.t.abdulaziz, id, 'finance_approve', { values: { notes: 'ضمن الميزانية' } }, 'sales_request');
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ finState: 'approved', finStateAr: 'معتمد', actions: [] });
    expect(approved.body.approvalSteps).toEqual([expect.objectContaining({ role: 'finance_manager', byName: fx.u.abdulaziz.displayNameAr, decision: 'approved' })]);
    // The Sales record moved by its own workflow, once: its state, its stage log, its decision record.
    const after = await sales(fx.t.reem).get(id);
    expect(after.body).toMatchObject({ state: 'execution_started', holder: 'procurement', finance: { decision: 'approved', notes: 'ضمن الميزانية' } });
    expect(await StageLog.countDocuments({ recordType: 'sales_request', recordId: id, transition: 'finance_approve' })).toBe(1);
    expect(await Notification.exists({ userId: fx.u.reem._id, type: 'sales.request.finance_decided' })).toBeTruthy();
    await rebuildCases();
    expect(await FinCase.countDocuments({ sourceType: 'sales_request' })).toBe(1);
    const c = await FinCase.findOne({ sourceType: 'sales_request', sourceId: id }).lean();
    expect(c).toMatchObject({ number: made.body.number, finState: 'approved', approvedByUserId: fx.u.abdulaziz._id });
    expect(c?.figures?.totalHalalas).toBe(2_300_000);

    // With a matrix that names the executive for this amount, the manager is refused on the Sales page too, and the
    // executive decides in his seat through the inbox.
    const second = await request(testApp()).post('/api/v1/sales/requests').set(auth(fx.t.reem)).send({ type: 'containerSale', customerId: fx.customerId, details: { count: 5, containerType: 'حاوية 240 لتر', visitCount: 1, materialCodes: ['none'], requestedDeliveryDate: '2026-12-30T09:00:00+03:00' } });
    const id2 = second.body._id as string;
    for (const s of ['start_quote', 'send_quote', 'customer_approve', 'send_to_procurement']) await sales(fx.t.reem).move(id2, s);
    await sales(talal).move(id2, 'procurement_to_finance', { payload: { supplierName: 'مصنع حاويات تجريبي' } });
    await setSetting('finance.authorityMatrix', [{ kinds: [], ceilingHalalas: 100_000, role: 'finance_manager' }, { kinds: [], ceilingHalalas: null, role: 'executive' }], SYSTEM_ACTOR);
    // No amount on the file yet: the matrix cannot be read.
    const noAmount = await sales(fx.t.abdulaziz).move(id2, 'finance_approve');
    expect(noAmount.status).toBe(400);
    expect(noAmount.body.error.message).toMatch(/أدخل أرقام المالية/);
    await figures(fx.t.shahad, id2, { lines: [{ ...LINE, netHalalas: 500_000, vatHalalas: 75_000 }] }, 'sales_request');
    expect((await sales(fx.t.abdulaziz).move(id2, 'finance_approve')).status).toBe(403);
    expect((await step(fx.t.abdulaziz, id2, 'finance_approve', {}, 'sales_request')).status).toBe(403);
    const byCeo = await step(fx.t.ceo, id2, 'finance_approve', {}, 'sales_request');
    expect(byCeo.status, JSON.stringify(byCeo.body)).toBe(200);
    expect(byCeo.body.approvalSteps.at(-1)).toMatchObject({ role: 'executive', byName: fx.u.ceo.displayNameAr, decision: 'approved' });
    expect((await sales(fx.t.reem).get(id2)).body.state).toBe('execution_started');
  });

  it('a Marketing expense and a procurement ticket: Marketing\'s records and numbers, Finance decides through the inbox under the same rules', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const [marketing, finance, procurement] = await Promise.all([makeDepartment('marketing', 'التسويق'), makeDepartment('finance', 'المالية'), makeDepartment('procurement', 'المشتريات')]);
    const mk = { departmentId: marketing._id };
    const u = {
      hind: await makeUser('hind@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(marketing._id) }], mk),
      lama: await makeUser('lama@eayni.local', [{ role: 'employee' }], mk),
      aziz: await makeUser('aziz@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }], { departmentId: finance._id }),
      shahad: await makeUser('shahad@eayni.local', [{ role: 'employee' }, { role: 'finance_staff' }], { departmentId: finance._id }),
      salem: await makeUser('salem@eayni.local', [{ role: 'employee' }], { departmentId: procurement._id }),
      ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    };
    const t = {} as Record<keyof typeof u, string>;
    for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
    const project = await api(t.hind).post('/marketing/projects', { nameAr: 'تطبيق عيني', platforms: ['Instagram'], segments: ['families'], ownerUserId: String(u.lama._id), startDate: '2026-01-01', plannedBudgetHalalas: 50_000_00 });
    expect(project.status, JSON.stringify(project.body)).toBe(201);
    const mkt = (token: string, kind: 'expenses' | 'procurement', id: string, body: Record<string, unknown>) => api(token).post(`/marketing/${kind}/${id}/actions`, body);

    const exp = await api(t.lama).post('/marketing/expenses', { projectId: project.body._id, requestType: 'إعلانات ممولة', purpose: 'حملة إعلانية ممولة', amountHalalas: 8_000_00 });
    expect(exp.status, JSON.stringify(exp.body)).toBe(201);
    const id = exp.body._id as string;
    // A request Marketing has not sent is not Finance's yet.
    expect((await api(t.shahad).get('/finance/inbox')).body.total).toBe(0);
    expect((await mkt(t.hind, 'expenses', id, { action: 'submit' })).status).toBe(200);
    const row = (await api(t.shahad).get('/finance/inbox?source=mkt_expense')).body.items[0];
    expect(row).toMatchObject({ sourceType: 'mkt_expense', sourceTypeAr: 'مصروف تسويقي', number: exp.body.number, departmentAr: 'التسويق', kind: 'payable', stateAr: 'بانتظار اعتماد المالية', finState: 'under_review', sourceAmountHalalas: 8_000_00 });
    expect(row.number).toMatch(/^FRQ-/);
    expect(codes(await file(t.shahad, id, 'mkt_expense'))).toEqual(['finance_return']);
    const returned = await step(t.shahad, id, 'finance_return', { reason: 'أرفقوا عرض السعر' }, 'mkt_expense');
    expect(returned.body).toMatchObject({ finState: 'needs_completion', stateAr: 'يحتاج استكمال بيانات' });
    expect((await api(t.lama).get(`/marketing/expenses/${id}`)).body).toMatchObject({ state: 'finance_needs_info', finance: { completionRequest: 'أرفقوا عرض السعر' } });
    await mkt(t.hind, 'expenses', id, { action: 'submit' });
    // The approved amount cannot exceed the requested one — Marketing's own rule, through the port.
    expect((await step(t.aziz, id, 'finance_approve', { values: { approvedAmountHalalas: 9_000_00 } }, 'mkt_expense')).status).toBe(400);
    const approved = await step(t.aziz, id, 'finance_approve', { values: { approvedAmountHalalas: 7_500_00, notes: 'ضمن بند الإعلانات' } }, 'mkt_expense');
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ finState: 'awaiting_payment', approvedHalalas: 7_500_00, stateAr: 'معتمد' });
    expect((await api(t.lama).get(`/marketing/expenses/${id}`)).body).toMatchObject({ number: exp.body.number, state: 'approved', finance: { decision: 'approved', decidedByName: u.aziz.displayNameAr, approvedAmountHalalas: 7_500_00 } });
    expect(await StageLog.countDocuments({ recordType: 'marketing_expense', recordId: id, transition: 'finance_approve' })).toBe(1);
    expect(await FinCase.countDocuments({ sourceType: 'mkt_expense', sourceId: id })).toBe(1);

    // The matrix on Marketing's own page: above the manager's ceiling he is refused there too; the executive decides.
    await setSetting('finance.authorityMatrix', [{ kinds: ['mkt_expense'], ceilingHalalas: 5_000_00, role: 'finance_manager' }, { kinds: ['mkt_expense'], ceilingHalalas: null, role: 'executive' }], SYSTEM_ACTOR);
    const big = await api(t.lama).post('/marketing/expenses', { projectId: project.body._id, requestType: 'إعلانات ممولة', purpose: 'حملة كبيرة', amountHalalas: 20_000_00 });
    await mkt(t.hind, 'expenses', big.body._id, { action: 'submit' });
    expect((await mkt(t.aziz, 'expenses', big.body._id, { action: 'finance_approve' })).status).toBe(403);
    // …unless what he approves is inside his ceiling.
    const bigFile = await file(t.ceo, big.body._id, 'mkt_expense');
    expect(bigFile.body).toMatchObject({ requiredRole: 'executive', flags: [] });
    expect(codes(bigFile)).toEqual(['finance_approve', 'finance_reject']);
    const byCeo = await step(t.ceo, big.body._id, 'finance_approve', {}, 'mkt_expense');
    expect(byCeo.status, JSON.stringify(byCeo.body)).toBe(200);
    expect((await api(t.lama).get(`/marketing/expenses/${big.body._id}`)).body).toMatchObject({ state: 'approved', finance: { decidedByName: u.ceo.displayNameAr } });
    await setSetting('finance.authorityMatrix', [], SYSTEM_ACTOR);

    // The procurement ticket: Finance approves one of Procurement's quotes; nothing is paid here.
    const ticket = await api(t.lama).post('/marketing/procurement', { projectId: project.body._id, requestType: 'مطبوعات', description: 'رول أب للمعرض', quantity: 4, neededBy: day(20) });
    expect(ticket.status, JSON.stringify(ticket.body)).toBe(201);
    const tid = ticket.body._id as string;
    await mkt(t.hind, 'procurement', tid, { action: 'submit' });
    const q1 = await api(t.salem).post(`/marketing/procurement/${tid}/quotes`, { supplierName: 'مطبعة تجريبية أ', amountHalalas: 1_200_00, attachmentId: await upload(t.salem, 'q1.pdf') });
    expect(q1.status, JSON.stringify(q1.body)).toBe(201);
    await api(t.salem).post(`/marketing/procurement/${tid}/quotes`, { supplierName: 'مطبعة تجريبية ب', amountHalalas: 1_500_00, attachmentId: await upload(t.salem, 'q2.pdf') });
    const quotes = (await api(t.salem).get(`/marketing/procurement/${tid}`)).body.quotes as { _id: string; amountHalalas: number }[];
    expect((await mkt(t.salem, 'procurement', tid, { action: 'send_to_finance', quoteId: quotes[0]._id })).status).toBe(200);
    const trow = (await api(t.shahad).get('/finance/inbox?source=mkt_ticket')).body.items[0];
    expect(trow).toMatchObject({ number: ticket.body.number, kind: 'approval_only', finState: 'under_review', sourceAmountHalalas: 1_200_00, payeeName: 'مطبعة تجريبية أ' });
    expect(trow.number).toMatch(/^PRQ-/);
    const tfile = await file(t.aziz, tid, 'mkt_ticket');
    expect(tfile.body).toMatchObject({ figuresFrom: 'source', can: { figures: false } });
    expect(tfile.body.actions.find((a: { code: string }) => a.code === 'finance_approve').fields[0]).toMatchObject({ key: 'quoteId', kind: 'select', required: true });
    expect(paths(await step(t.aziz, tid, 'finance_approve', {}, 'mkt_ticket'))).toEqual(['values.quoteId']);
    const tApproved = await step(t.aziz, tid, 'finance_approve', { values: { quoteId: quotes[1]._id } }, 'mkt_ticket');
    expect(tApproved.status, JSON.stringify(tApproved.body)).toBe(200);
    expect(tApproved.body).toMatchObject({ finState: 'approved', approvedHalalas: 1_500_00, payeeName: 'مطبعة تجريبية ب' });
    expect((await api(t.lama).get(`/marketing/procurement/${tid}`)).body).toMatchObject({ state: 'approved', finance: { decision: 'approved', approvedAmountHalalas: 1_500_00 } });
  });

  it('payroll runs and salary advances: HR\'s records and totals; payroll is for the Finance roles only; Customer Service transfers follow the Finance roles', async () => {
    const fx = await finSetup();
    const now = new Date();
    const run = await PayrollRun.create({ number: 'PAY-2026-00001', period: '2026-11', state: 'at_finance', stateEnteredAt: now, preparedBy: fx.u.huda._id, submittedBy: fx.u.huda._id, approvedBy: fx.u.huda._id, approvedAt: now, totals: { employeeCount: 12, grossHalalas: 9_000_000, deductionsHalalas: 1_000_000, netHalalas: 8_000_000 } });
    const rid = String(run._id);
    const list = await api(fx.t.shahad).get('/finance/inbox?source=hr_payroll_run');
    expect(list.body.items[0]).toMatchObject({ sourceType: 'hr_payroll_run', sourceTypeAr: 'مسير رواتب', number: 'PAY-2026-00001', title: 'مسير رواتب 2026-11', kind: 'payable', stateAr: 'بانتظار اعتماد المالية', finState: 'under_review', sourceAmountHalalas: 8_000_000, totalHalalas: 8_000_000, payeeName: '12 موظف' });
    // Payroll stays with the Finance manager whatever the matrix says; the flag «غير محددة» does not apply to it.
    expect(list.body.items[0]).toMatchObject({ requiredRole: 'finance_manager', flags: [] });
    // «الرواتب … تظهر للمصرح لهم فقط» [FIN §13]: the executive's inbox does not list it and cannot open it.
    expect((await api(fx.t.ceo).get('/finance/inbox')).body.total).toBe(0);
    expect((await file(fx.t.ceo, rid, 'hr_payroll_run')).status).toBe(404);
    const opened = await file(fx.t.shahad, rid, 'hr_payroll_run');
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    expect(opened.body).toMatchObject({ figuresFrom: 'source', can: { figures: false }, sourceLink: `/finance/payroll/${rid}` });
    expect(opened.body.facts.find((f: { labelAr: string }) => f.labelAr === 'صافي المسير').value).toBe('80000.00 ريال');
    expect(await AuditLog.exists({ resource: 'hr.payroll', resourceId: rid, action: 'view', sensitive: true })).toBeTruthy();
    expect((await figures(fx.t.shahad, rid, { lines: [LINE] }, 'hr_payroll_run')).status).toBe(400);
    expect(codes(opened)).toEqual(['finance_return']);
    expect((await step(fx.t.shahad, rid, 'finance_approve', {}, 'hr_payroll_run')).status).toBe(403);
    expect((await step(fx.t.shahad, rid, 'record_payment', {}, 'hr_payroll_run')).status).toBe(403);
    const approved = await step(fx.t.aziz, rid, 'finance_approve', {}, 'hr_payroll_run');
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    // «معتمد» in HR's words is «بانتظار السداد» for Finance (DECISIONS §25 Q3 — one table).
    expect(approved.body).toMatchObject({ stateAr: 'معتمد', finState: 'awaiting_payment', finStateAr: 'بانتظار السداد', approvedHalalas: 8_000_000 });
    expect((await PayrollRun.findById(rid).lean())?.finance).toMatchObject({ decision: 'approved', by: fx.u.aziz._id });
    expect(await StageLog.countDocuments({ recordType: 'hr_payroll_run', recordId: rid, transition: 'finance_approve' })).toBe(1);
    expect((await api(fx.t.shahad).get('/finance/inbox?queue=payment')).body.total).toBe(1);

    // A salary advance waiting «بانتظار الاعتماد النهائي» on its HRQ number: the Finance manager or the executive.
    const emp = await makeEmployee(fx.u.turki, fx.dept.ops._id, 1);
    const adv = await HrRequest.create({ number: 'HRQ-2026-00077', type: 'advance', employeeId: emp._id, requesterUserId: fx.u.turki._id, departmentId: fx.dept.ops._id, details: { amountHalalas: 300_000, reason: 'ظرف طارئ', instalments: 3 }, route: { viaManager: true, finalApprover: 'hr_then_finance' }, state: 'awaiting_final', stateEnteredAt: now, pendingWith: 'finance', handoff: { department: 'finance', since: now, status: 'waiting' } });
    const aid = String(adv._id);
    const arow = (await api(fx.t.ceo).get('/finance/inbox')).body.items;
    expect(arow).toHaveLength(1);
    // The executive may decide an advance but reads no pay amount on the list (FIN §13).
    expect(arow[0]).toMatchObject({ sourceType: 'hr_advance', number: 'HRQ-2026-00077', finState: 'awaiting_approval', sourceAmountHalalas: null, totalHalalas: null });
    expect((await api(fx.t.shahad).get('/finance/inbox?source=hr_advance')).body.items[0]).toMatchObject({ sourceAmountHalalas: 300_000, totalHalalas: 300_000 });
    expect(codes(await file(fx.t.shahad, aid, 'hr_advance'))).toEqual([]);
    expect(codes(await file(fx.t.aziz, aid, 'hr_advance'))).toEqual(['approve', 'reject']);
    expect(paths(await step(fx.t.aziz, aid, 'reject', {}, 'hr_advance'))).toEqual(['reason']);
    const rejected = await step(fx.t.aziz, aid, 'reject', { reason: 'تجاوز الحد المتاح' }, 'hr_advance');
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(rejected.body).toMatchObject({ finState: 'rejected', stateAr: 'مرفوض' });
    expect((await HrRequest.findById(aid).lean())?.decision).toMatchObject({ outcome: 'rejected', reason: 'تجاوز الحد المتاح' });

    // §11 item 9: transfers to «المالية» are received by the Finance roles, not by membership of the department.
    await makeDepartment('cs', 'خدمة العملاء');
    const member = await makeUser('member@eayni.local', [{ role: 'employee' }], { departmentId: fx.dept.finance._id });
    const memberToken = await loginAs(member.email);
    const inc = await api(memberToken).get('/cs/transfers?view=incoming');
    expect(inc.status, JSON.stringify(inc.body)).toBe(403);
    expect((await api(fx.t.shahad).get('/cs/transfers?view=incoming')).status).toBe(200);
    expect((await api(memberToken).get('/finance/inbox')).status).toBe(403);
  });
});
