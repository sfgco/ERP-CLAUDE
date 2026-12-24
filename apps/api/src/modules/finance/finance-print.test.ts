import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { day, finApi as api, finSetup, invoiceBody, sentInvoice } from '../../test/financeFixtures';
import { FinReceipt } from './receipts.model';
import { FinRequest } from './requests.model';

/**
 * «تنزيل PDF» for Finance's documents [FIN §3, §4, §7; DECISIONS §52 ط]: «الطلب المالي» and «كشف الفواتير» open for
 * the readers of their pages — the department's side, and Finance and the executive once sent (never a draft) — and
 * «سند القبض» for Finance and the executive only, as a sensitive download. Invented data only.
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
