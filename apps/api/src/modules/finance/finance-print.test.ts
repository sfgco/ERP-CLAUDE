import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FIN_REQUEST_STATE_AR, type FinRequestState } from '@eayni/shared';
import { AuditLog } from '../../core/audit/model';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Party } from '../../core/parties/model';
import { setSetting } from '../../core/settings/service';
import {
  day,
  finApi as api,
  finSetup,
  invoiceBody,
  makeEmployee,
  sentInvoice,
  upload,
} from '../../test/financeFixtures';
import { inboxAct, prcSetup, sentRequest, upload as prcUpload } from '../../test/prcFixtures';
import { PayrollRun } from '../hr/payroll.model';
import { HrRequest } from '../hr/requests.model';
import { CASE_EVENT_AR, DECISION_AR, reviewSheetRibbon } from './print';
import { FinReceipt } from './receipts.model';
import { FinRequest } from './requests.model';

/**
 * «تنزيل PDF» for Finance's documents [FIN §3, §4, §5, §7, §11; DECISIONS §52 ط]: «الطلب المالي» and «كشف الفواتير» open
 * for the readers of their pages — the department's side, and Finance and the executive once sent (never a draft) —,
 * «سند القبض» for Finance and the executive only, as a sensitive download, and «ورقة مراجعة المالية» for the readers of
 * the review page, under the source's own number. Invented data only.
 */
const print = (token: string, kind: string, id: string) => api(token).get(`/print/${kind}/${id}`);

describe('«الطلب المالي» as a PDF [FIN §3; DECISIONS §52 ط]', () => {
  it('the department, Finance and the executive print a sent request; another department, HR and the admin cannot', async () => {
    const fx = await finSetup();
    const sent = await sentInvoice(fx, fx.t.khalid);
    for (const who of ['khalid', 'shahad', 'aziz', 'ceo'] as const) {
      const res = await print(fx.t[who], 'finance.request', sent._id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('طلب مالي');
      expect(res.text).toContain(sent.number);
      expect(res.text).toContain('1,150.00');
      expect(res.text).toContain('ورق طباعة وأحبار للمكتب');
    }
    for (const who of ['lama', 'admin', 'huda', 'turki'] as const)
      expect((await print(fx.t[who], 'finance.request', sent._id)).status, who).toBe(404);
    // Sent and in review: no ribbon, the approval line. Rejected (set here directly): its state on top, no approval line.
    const open = await print(fx.t.khalid, 'finance.request', sent._id);
    expect(open.text).not.toContain('class="ribbon"');
    expect(open.text).toContain('<div>الاعتماد</div>');
    await FinRequest.updateOne({ _id: sent._id }, { $set: { state: 'rejected' } });
    const rejected = await print(fx.t.khalid, 'finance.request', sent._id);
    expect(rejected.text).toContain('<div class="ribbon">');
    expect(rejected.text).not.toContain('<div>الاعتماد</div>');
  });

  it('a draft stays with its department', async () => {
    const fx = await finSetup();
    const draft = await api(fx.t.khalid).post('/finance/requests', await invoiceBody(fx, fx.t.khalid));
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    expect((await print(fx.t.khalid, 'finance.request', draft.body._id)).status).toBe(200);
    for (const who of ['shahad', 'ceo'] as const)
      expect((await print(fx.t[who], 'finance.request', draft.body._id)).status, who).toBe(404);
  });
});

describe('«كشف الفواتير» as a PDF [FIN §4; DECISIONS §52 ط]', () => {
  it('its department prints the draft with the computed count and total; Finance only once sent; another department never', async () => {
    const fx = await finSetup();
    const inPeriod = day(-3);
    await sentInvoice(fx, fx.t.khalid, { invoiceDate: inPeriod });
    const made = await api(fx.t.khalid).post('/finance/statements', {
      periodType: 'monthly',
      date: inPeriod,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = String(made.body._id);
    const res = await print(fx.t.khalid, 'finance.statement', id);
    expect(res.status, res.text).toBe(200);
    expect(res.text).toContain('كشف الفواتير');
    expect(res.text).toContain(String(made.body.number));
    expect(res.text).toContain('INV-1001');
    for (const who of ['shahad', 'lama', 'admin'] as const)
      expect((await print(fx.t[who], 'finance.statement', id)).status, who).toBe(404);
  });
});

describe('«سند القبض» as a PDF [FIN §7; DECISIONS §52 ط]', () => {
  it('Finance and the executive print it, audited as sensitive; a department manager and the admin are refused', async () => {
    const fx = await finSetup();
    const r = await FinReceipt.create({
      number: 'RCT-2026-99001',
      kind: 'receipt',
      payerName: 'عميل تجريبي للمبيعات',
      amountHalalas: 57_500,
      receivedAt: day(-1),
      method: 'bank_transfer',
      reference: 'TRX-TEST-1',
      byName: 'موظف مالية تجريبي',
      at: new Date(),
    });
    const id = String(r._id);
    for (const who of ['shahad', 'aziz', 'ceo'] as const) {
      const res = await print(fx.t[who], 'finance.receipt', id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('سند قبض');
      expect(res.text).toContain('RCT-2026-99001');
      expect(res.text).toContain('575.00');
    }
    for (const who of ['khalid', 'admin', 'huda'] as const)
      expect((await print(fx.t[who], 'finance.receipt', id)).status, who).toBe(403);
    const audits = await AuditLog.find({
      action: 'download',
      resource: 'finance.receipts',
      resourceId: id,
    }).lean();
    expect(audits).toHaveLength(3);
    expect(audits.every((a) => a.sensitive)).toBe(true);
  });
});

// ---- «ورقة مراجعة المالية» — the review page `/finance/review/:sourceType/:id` [FIN §5, §11, §12; DECISIONS §52 ط] ----
const reviewPage = (token: string, type: string, id: string) =>
  api(token).get(`/finance/cases/${type}/${id}`);
const sheet = (token: string, type: string, id: string) => print(token, 'finance.case', `${type}:${id}`);
const step = (token: string, type: string, id: string, action: string, extra: Record<string, unknown> = {}) =>
  api(token).post(`/finance/cases/${type}/${id}/actions`, { action, ...extra });
const payFull = async (token: string, type: string, id: string, amountHalalas: number, reference: string) =>
  api(token).post(`/finance/cases/${type}/${id}/payments`, {
    amountHalalas,
    paidAt: day(0),
    method: 'bank_transfer',
    reference,
    proofAttachmentId: await upload(token, 'transfer.pdf'),
  });
const LINE = {
  expenseTypeCode: 'operational',
  taxCategory: 'standard',
  netHalalas: 100_000,
  vatHalalas: 15_000,
};

describe('«ورقة مراجعة المالية» as a PDF [FIN §5, §11, §12; DECISIONS §52 ط]', () => {
  it("a department request: the review page's readers print it under the source's own number; the others get the page's own refusal; audited as sensitive; the values are escaped and the bank details never print", async () => {
    const fx = await finSetup();
    // Bank details are not on the review page, so they are not on its sheet (invented values).
    await Party.updateOne(
      { _id: fx.p.paper._id },
      {
        $set: {
          bank: { bankName: 'مصرف تجريبي للاختبار', accountName: 'حساب اختبار الطباعة', ibanLast4: '0000' },
        },
      },
    );
    const r = await sentInvoice(fx, fx.t.khalid, { description: 'ورق طباعة <script>alert(1)</script>' });
    for (const who of ['shahad', 'aziz', 'ceo'] as const) {
      expect((await reviewPage(fx.t[who], 'fin_request', r._id)).status, who).toBe(200);
      const res = await sheet(fx.t[who], 'fin_request', r._id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('ورقة مراجعة المالية');
      // The same number as the source [FIN §11 «قاعدة أساسية»], its type and department in Arabic.
      expect(res.text).toContain(`<p class="code">${r.number}</p>`);
      expect(res.text).toContain('<td>طلب مالي من قسم</td>');
      expect(res.text).toContain('<td>التشغيل</td>');
      // The department's figures as the page shows them, and its total from halalas.
      expect(res.text).toContain('1150.00 ريال');
      expect(res.text).toContain('<th>الإجمالي حسب القسم</th><td>1,150.00 ر.س</td>');
      expect(res.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(res.text).not.toContain('<script>');
      expect(res.text).not.toContain('مصرف تجريبي للاختبار');
      expect(res.text).not.toContain('حساب اختبار الطباعة');
      // «مرسل للمالية» is not final: the ribbon; the signature lines are roles, never a person.
      expect(res.text).toContain('<div class="ribbon">مرسل للمالية</div>');
      expect(res.text).toContain('<div>مراجع المالية</div>');
      expect(res.text).toContain('<div>المعتمد</div>');
    }
    // Whoever the review page refuses, the sheet refuses with the same status, and nothing of the file is shown.
    for (const who of ['khalid', 'lama', 'dana', 'admin', 'huda'] as const) {
      const page = await reviewPage(fx.t[who], 'fin_request', r._id);
      expect(page.status, who).toBe(403);
      const res = await sheet(fx.t[who], 'fin_request', r._id);
      expect(res.status, who).toBe(page.status);
      expect(res.text).not.toContain(r.number);
    }
    // An unknown source type is the page's 404; an id without its source type is not a file.
    const unknown = await reviewPage(fx.t.shahad, 'no_such', r._id);
    expect(unknown.status).toBe(404);
    expect((await sheet(fx.t.shahad, 'no_such', r._id)).status).toBe(unknown.status);
    expect((await print(fx.t.shahad, 'finance.case', r._id)).status).toBe(404);
    // One «download» entry per print, on Finance's file, marked sensitive.
    const caseId = String((await reviewPage(fx.t.shahad, 'fin_request', r._id)).body._id);
    const audits = await AuditLog.find({
      action: 'download',
      resource: 'finance.cases',
      resourceId: caseId,
    }).lean();
    expect(audits).toHaveLength(3);
    expect(audits.every((a) => a.sensitive && (a.meta as { print?: string }).print === 'finance.case')).toBe(
      true,
    );
  });

  it("a department request through review, approval and payment: Finance's figures, classification and approval line print; the ribbon follows the state until it is paid", async () => {
    const fx = await finSetup();
    const r = await sentInvoice(fx, fx.t.khalid);
    expect((await step(fx.t.shahad, 'fin_request', r._id, 'start_review')).status).toBe(200);
    const typed = await api(fx.t.shahad).put(`/finance/cases/fin_request/${r._id}/figures`, {
      lines: [LINE],
    });
    expect(typed.status, JSON.stringify(typed.body)).toBe(200);
    const review = await sheet(fx.t.ceo, 'fin_request', r._id);
    expect(review.text).toContain('<div class="ribbon">تحت المراجعة</div>');
    expect(review.text).toContain(`<th>المراجع</th><td>${fx.u.shahad.displayNameAr}</td>`);
    expect(review.text).toContain('<td>تشغيلي</td><td>خاضع للنسبة الأساسية</td>');
    expect(review.text).toContain('<th>المبلغ قبل الضريبة</th><td>1,000.00 ر.س</td>');
    expect(review.text).toContain('<th>قيمة الضريبة</th><td>150.00 ر.س</td>');
    expect(review.text).toContain('<th>الإجمالي حسب المالية</th><td>1,150.00 ر.س</td>');
    expect(review.text).toContain('<td>إدخال أرقام المالية</td>');
    expect((await step(fx.t.shahad, 'fin_request', r._id, 'submit_for_approval')).status).toBe(200);
    expect((await step(fx.t.aziz, 'fin_request', r._id, 'approve')).status).toBe(200);
    // Approved and not yet paid: still not final on a payable file.
    const approved = await sheet(fx.t.ceo, 'fin_request', r._id);
    expect(approved.text).toContain('<div class="ribbon">بانتظار السداد</div>');
    expect(approved.text).toContain(`<td>اعتماد</td><td>${fx.u.aziz.displayNameAr}</td>`);
    expect(approved.text).toContain('<th>المبلغ المعتمد</th><td>1,150.00 ر.س</td>');
    expect(approved.text).toContain('<th>حالة الدفع</th><td>غير مدفوع</td>');
    // The approver's line names the role that approved; a payable file adds the payment's own line [FIN §12].
    expect(approved.text).toContain('<div>المعتمد (مدير المالية)</div>');
    expect(approved.text).toContain('<div>منفّذ الصرف — المالية</div>');
    const paid = await payFull(fx.t.shahad, 'fin_request', r._id, 115_000, 'TRF-PRINT-1');
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    const done = await sheet(fx.t.ceo, 'fin_request', r._id);
    expect(done.status, done.text).toBe(200);
    expect(done.text).not.toContain('class="ribbon"');
    expect(done.text).toContain(`<td>${paid.body.payment.number}</td><td>1,150.00 ر.س</td>`);
    expect(done.text).toContain('TRF-PRINT-1');
    expect(done.text).toContain('<th>حالة الدفع</th><td>مدفوع</td>');
  });

  it("a Marketing expense at its Finance stage: its own number and Marketing's amount; Marketing's own people get the page's 403; approved → paid", async () => {
    const fx = await finSetup();
    const project = await api(fx.t.lama).post('/marketing/projects', {
      nameAr: 'مشروع تجريبي للطباعة',
      platforms: ['Instagram'],
      segments: ['families'],
      ownerUserId: String(fx.u.dana._id),
      startDate: '2026-01-01',
      plannedBudgetHalalas: 50_000_00,
    });
    expect(project.status, JSON.stringify(project.body)).toBe(201);
    const exp = await api(fx.t.dana).post('/marketing/expenses', {
      projectId: project.body._id,
      requestType: 'إعلانات ممولة',
      purpose: 'حملة إعلانية ممولة',
      amountHalalas: 8_000_00,
    });
    expect(exp.status, JSON.stringify(exp.body)).toBe(201);
    const id = String(exp.body._id);
    expect(
      (await api(fx.t.lama).post(`/marketing/expenses/${id}/actions`, { action: 'submit' })).status,
    ).toBe(200);
    for (const who of ['shahad', 'aziz', 'ceo'] as const) {
      expect((await reviewPage(fx.t[who], 'mkt_expense', id)).status, who).toBe(200);
      const res = await sheet(fx.t[who], 'mkt_expense', id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain(`<p class="code">${exp.body.number}</p>`);
      expect(res.text).toContain('<td>مصروف تسويقي</td>');
      expect(res.text).toContain('<td>التسويق</td>');
      expect(res.text).toContain('<td>حملة إعلانية ممولة</td>');
      expect(res.text).toContain('<th>الإجمالي حسب القسم</th><td>8,000.00 ر.س</td>');
      expect(res.text).toContain('<div class="ribbon">تحت المراجعة</div>');
    }
    for (const who of ['lama', 'dana', 'khalid', 'admin'] as const) {
      const page = await reviewPage(fx.t[who], 'mkt_expense', id);
      expect(page.status, who).toBe(403);
      expect((await sheet(fx.t[who], 'mkt_expense', id)).status, who).toBe(page.status);
    }
    const approved = await step(fx.t.aziz, 'mkt_expense', id, 'finance_approve', {
      values: { approvedAmountHalalas: 7_500_00 },
    });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const due = await sheet(fx.t.ceo, 'mkt_expense', id);
    expect(due.text).toContain('<div class="ribbon">بانتظار السداد</div>');
    expect(due.text).toContain('<th>المبلغ المعتمد</th><td>7,500.00 ر.س</td>');
    expect(due.text).toContain(`<td>اعتماد</td><td>${fx.u.aziz.displayNameAr}</td>`);
    const paid = await payFull(fx.t.shahad, 'mkt_expense', id, 7_500_00, 'TRF-PRINT-2');
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    const done = await sheet(fx.t.ceo, 'mkt_expense', id);
    expect(done.text).not.toContain('class="ribbon"');
    expect(done.text).toContain('TRF-PRINT-2');
  });

  it("a payroll run prints for the Finance roles only: the executive gets the page's own 404 and none of its amounts", async () => {
    const fx = await finSetup();
    const now = new Date();
    const run = await PayrollRun.create({
      number: 'PAY-2026-00001',
      period: '2026-11',
      state: 'at_finance',
      stateEnteredAt: now,
      preparedBy: fx.u.huda._id,
      submittedBy: fx.u.huda._id,
      approvedBy: fx.u.huda._id,
      approvedAt: now,
      totals: {
        employeeCount: 12,
        grossHalalas: 9_000_000,
        deductionsHalalas: 1_000_000,
        netHalalas: 8_000_000,
      },
    });
    const rid = String(run._id);
    const ok = await sheet(fx.t.shahad, 'hr_payroll_run', rid);
    expect(ok.status, ok.text).toBe(200);
    expect(ok.text).toContain('<p class="code">PAY-2026-00001</p>');
    expect(ok.text).toContain('<td>مسير رواتب</td>');
    expect(ok.text).toContain('80000.00 ريال');
    expect(ok.text).toContain('أرقام هذا السجل من القسم المصدر ولا تُدخلها المالية.');
    expect(ok.text).toContain('80,000.00 ر.س');
    const page = await reviewPage(fx.t.ceo, 'hr_payroll_run', rid);
    expect(page.status).toBe(404);
    const refused = await sheet(fx.t.ceo, 'hr_payroll_run', rid);
    expect(refused.status).toBe(page.status);
    for (const hidden of ['PAY-2026-00001', '80000.00', '80,000.00', '90000.00'])
      expect(refused.text).not.toContain(hidden);
    for (const who of ['khalid', 'huda', 'admin'] as const) {
      const p = await reviewPage(fx.t[who], 'hr_payroll_run', rid);
      expect(p.status, who).toBe(403);
      expect((await sheet(fx.t[who], 'hr_payroll_run', rid)).status, who).toBe(p.status);
    }
    const audit = await AuditLog.findOne({
      action: 'download',
      resource: 'finance.cases',
      'meta.print': 'finance.case',
    }).lean();
    expect(audit?.sensitive).toBe(true);
  });

  it('the ribbon: the open states, «معتمد» on a payable file, a rejection and a cancellation say their state; «مدفوع», «مغلق» and an approval-only file approved are final', () => {
    const ribbon = (finState: FinRequestState, kind: 'payable' | 'approval_only') =>
      reviewSheetRibbon({ finState, finStateAr: FIN_REQUEST_STATE_AR[finState], kind });
    for (const s of [
      'sent',
      'under_review',
      'needs_completion',
      'awaiting_approval',
      'awaiting_payment',
      'rejected',
      'cancelled',
    ] as const) {
      expect(ribbon(s, 'payable'), s).toBe(FIN_REQUEST_STATE_AR[s]);
      expect(ribbon(s, 'approval_only'), s).toBe(FIN_REQUEST_STATE_AR[s]);
    }
    expect(ribbon('approved', 'payable')).toBe('معتمد');
    expect(ribbon('approved', 'approval_only')).toBeNull();
    for (const s of ['paid', 'closed'] as const) {
      expect(ribbon(s, 'payable'), s).toBeNull();
      expect(ribbon(s, 'approval_only'), s).toBeNull();
    }
  });
});

describe('«ورقة مراجعة المالية» — states, sources and labels [FIN §5, §12, §13; DECISIONS §52 ط]', () => {
  it("the labels of Finance's log and of the approval line are the review page's own words", () => {
    const web = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('../../../../web/src/locales/ar/common.json', import.meta.url)),
        'utf8',
      ),
    ) as { fin: { review: { events: Record<string, string>; decisions: Record<string, string> } } };
    expect(CASE_EVENT_AR).toEqual(web.fin.review.events);
    expect(DECISION_AR).toEqual(web.fin.review.decisions);
  });

  it('an id with an empty part is not a file (404)', async () => {
    const fx = await finSetup();
    const r = await sentInvoice(fx, fx.t.khalid);
    for (const id of ['fin_request:', `:${r._id}`, ':'])
      expect((await print(fx.t.shahad, 'finance.case', id)).status, id).toBe(404);
  });

  it('a rejected request says «مرفوض» on top, with the rejection and its role; no payment line', async () => {
    const fx = await finSetup();
    const r = await sentInvoice(fx, fx.t.khalid);
    expect((await step(fx.t.shahad, 'fin_request', r._id, 'start_review')).status).toBe(200);
    const typed = await api(fx.t.shahad).put(`/finance/cases/fin_request/${r._id}/figures`, {
      lines: [LINE],
    });
    expect(typed.status, JSON.stringify(typed.body)).toBe(200);
    expect((await step(fx.t.shahad, 'fin_request', r._id, 'submit_for_approval')).status).toBe(200);
    const rejected = await step(fx.t.aziz, 'fin_request', r._id, 'reject', {
      reason: 'الفاتورة لا تخص الجمعية',
    });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    const res = await sheet(fx.t.ceo, 'fin_request', r._id);
    expect(res.status, res.text).toBe(200);
    expect(res.text).toContain('<div class="ribbon">مرفوض</div>');
    expect(res.text).toContain(
      `<td>رفض</td><td>${fx.u.aziz.displayNameAr}</td><td>الفاتورة لا تخص الجمعية</td>`,
    );
    expect(res.text).toContain('<div>المعتمد (مدير المالية)</div>');
    expect(res.text).not.toContain('منفّذ الصرف');
  });

  it('an approval-only purchase request, once approved, is final: no ribbon, no payment line, and the approver keeps the role that approved when the matrix changes later', async () => {
    const fx = await prcSetup();
    const r = await sentRequest(fx.t.khalid);
    expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'take' })).status).toBe(200);
    const q = await api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/quotes`, {
      supplier: { partyId: String(fx.p.paper._id) },
      netHalalas: 100_000,
      vatRateBp: 1500,
      vatHalalas: 15_000,
      totalHalalas: 115_000,
      deliveryDays: 7,
      validUntil: day(30),
      attachmentId: await prcUpload(fx.t.talal),
    });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    const rec = await api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/recommendation`, {
      quoteId: q.body.quotes[0]._id,
      reason: 'العرض الوحيد (تجريبي)',
    });
    expect(rec.status, JSON.stringify(rec.body)).toBe(200);
    expect(
      (await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'send_to_finance', values: {} })).status,
    ).toBe(200);
    const open = await sheet(fx.t.ceo, 'prc_request', r._id);
    expect(open.status, open.text).toBe(200);
    expect(open.text).toContain(`<p class="code">${r.number}</p>`);
    expect(open.text).toContain('<td>طلب شراء</td>');
    expect(open.text).toContain('<td>اعتماد فقط</td>');
    expect(open.text).toContain('<div class="ribbon">');
    const approved = await step(fx.t.aziz, 'prc_request', r._id, 'finance_approve');
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.finState).toBe('approved');
    // The matrix names the executive from now on: the approved sheet still names the role that approved it.
    await setSetting(
      'finance.authorityMatrix',
      [{ kinds: ['prc_request'], ceilingHalalas: null, role: 'executive' }],
      SYSTEM_ACTOR,
    );
    expect((await reviewPage(fx.t.ceo, 'prc_request', r._id)).body.authority.roleAr).toBe(
      'الإدارة التنفيذية',
    );
    const done = await sheet(fx.t.ceo, 'prc_request', r._id);
    expect(done.status, done.text).toBe(200);
    expect(done.text).not.toContain('class="ribbon"');
    expect(done.text).toContain(`<td>اعتماد</td><td>${fx.u.aziz.displayNameAr}</td>`);
    expect(done.text).toContain('<div>المعتمد (مدير المالية)</div>');
    expect(done.text).not.toContain('<div>المعتمد (الإدارة التنفيذية)</div>');
    expect(done.text).not.toContain('منفّذ الصرف');
  });

  it("a salary advance: the executive's sheet holds what his page shows — no amount of Finance's and no payment rows; Finance's holds them", async () => {
    const fx = await finSetup();
    const now = new Date();
    const emp = await makeEmployee(fx.u.turki, fx.dept.ops._id, 1);
    const adv = await HrRequest.create({
      number: 'HRQ-2026-00077',
      type: 'advance',
      employeeId: emp._id,
      requesterUserId: fx.u.turki._id,
      departmentId: fx.dept.ops._id,
      details: { amountHalalas: 300_000, reason: 'ظرف طارئ', instalments: 3 },
      route: { viaManager: true, finalApprover: 'hr_then_finance' },
      state: 'awaiting_final',
      stateEnteredAt: now,
      pendingWith: 'finance',
      handoff: { department: 'finance', since: now, status: 'waiting' },
    });
    const aid = String(adv._id);
    const approved = await step(fx.t.aziz, 'hr_advance', aid, 'approve');
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.finState).toBe('awaiting_payment');
    const paid = await payFull(fx.t.shahad, 'hr_advance', aid, 100_000, 'TRF-PRINT-ADV');
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    const pmt = String(paid.body.payment.number);

    const page = await reviewPage(fx.t.ceo, 'hr_advance', aid);
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({
      approvedHalalas: null,
      paidHalalas: null,
      ledger: { payments: [], paymentState: null },
    });
    const exec = await sheet(fx.t.ceo, 'hr_advance', aid);
    expect(exec.status, exec.text).toBe(200);
    expect(exec.text).toContain('<p class="code">HRQ-2026-00077</p>');
    expect(exec.text).toContain('<td>سلفة موظف</td>');
    expect(exec.text).toContain(`<td>اعتماد</td><td>${fx.u.aziz.displayNameAr}</td>`);
    for (const hidden of [pmt, 'TRF-PRINT-ADV', '<h3>المدفوعات</h3>', '3,000.00 ر.س', '1,000.00 ر.س'])
      expect(exec.text, hidden).not.toContain(hidden);

    const fin = await sheet(fx.t.shahad, 'hr_advance', aid);
    expect(fin.status, fin.text).toBe(200);
    expect(fin.text).toContain('<h3>المدفوعات</h3>');
    expect(fin.text).toContain(`<td>${pmt}</td><td>1,000.00 ر.س</td>`);
    expect(fin.text).toContain('<th>المبلغ المعتمد</th><td>3,000.00 ر.س</td>');
  });
});
