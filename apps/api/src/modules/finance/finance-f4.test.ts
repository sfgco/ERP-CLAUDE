import { describe, expect, it } from 'vitest';
import { FIN_DASHBOARD_CARDS, FIN_DASHBOARD_CARD_AR, FIN_REPORTS, FIN_REVENUE_REPORTS } from '@eayni/shared';
import { day, finApi as api, finSetup, sentInvoice, upload, type FinFx } from '../../test/financeFixtures';
import { AuditLog } from '../../core/audit/model';
import { DocumentRecord } from '../../core/documents/model';
import { Attachment } from '../../core/files/model';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { setSetting } from '../../core/settings/service';
import { PayrollRun } from '../hr/payroll.model';
import { FinCase } from './cases.model';
import { FinLedgerExport, FinLedgerExportLine } from './ledgerExport.model';
import { EXPENSE_COLUMNS, PAYMENT_COLUMNS } from './ledgerExport.service';
import { FinPayment } from './payments.model';
import { FinRequest, FinStatement } from './requests.model';
import { spentFacts } from './share';

/**
 * Finance F4 — the dashboard, the reports, the archive and the export file for the accounting program [FIN §2, §9,
 * §12, §13, §14; DECISIONS §29 Q1, Q16, Q18, Q19]. Every supplier, amount and reference here is invented.
 */
const step = (token: string, id: string, action: string, extra: Record<string, unknown> = {}, type = 'fin_request') => api(token).post(`/finance/cases/${type}/${id}/actions`, { action, ...extra });
const figures = (token: string, id: string, body: Record<string, unknown>) => api(token).put(`/finance/cases/fin_request/${id}/figures`, body);
const LINE = { expenseTypeCode: 'operational', taxCategory: 'standard', netHalalas: 100_000, vatHalalas: 15_000 };
const pay = async (token: string, id: string, amountHalalas: number, extra: Record<string, unknown> = {}) =>
  api(token).post(`/finance/cases/fin_request/${id}/payments`, { amountHalalas, paidAt: day(0), method: 'bank_transfer', reference: 'TRF-TEST-4', proofAttachmentId: await upload(token, 'transfer.pdf'), ...extra });
async function approvedInvoice(fx: FinFx, token: string, extra: Record<string, unknown> = {}, lines: Record<string, unknown>[] = [LINE]) {
  const r = await sentInvoice(fx, token, extra);
  await step(fx.t.shahad, r._id, 'start_review');
  const f = await figures(fx.t.shahad, r._id, { lines });
  expect(f.status, JSON.stringify(f.body)).toBe(200);
  await step(fx.t.shahad, r._id, 'submit_for_approval');
  const a = await step(fx.t.aziz, r._id, 'approve');
  expect(a.status, JSON.stringify(a.body)).toBe(200);
  return r;
}
const report = (token: string, resource: string, filters: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
  const fields = REPORT_FIELDS[resource];
  return api(token).post('/export', { resource: `fin.report.${resource}`, fields, filters, format: 'preview', ...extra });
};
const REPORT_FIELDS: Record<string, string[]> = {
  expenses: ['number', 'department', 'expenseType', 'payee', 'project', 'net', 'vat', 'total', 'paymentState'],
  incoming: ['number', 'department', 'payee', 'supplierInvoiceNumber', 'claimed', 'approved', 'state'],
  payments: ['number', 'kind', 'sourceNumber', 'amount', 'approved', 'remaining'],
  vat: ['taxCategory', 'recoverable', 'lines', 'net', 'vat'],
  suppliers: ['supplier', 'count', 'approved', 'paid', 'remaining'],
  departments: ['department', 'count', 'approved', 'paid', 'remaining'],
  projects: ['project', 'count', 'approved', 'paid', 'remaining'],
  monthly: ['period', 'received', 'approvedCount', 'net', 'vat', 'approved', 'paid', 'revenue', 'collected'],
  annual: ['period', 'received', 'approvedCount', 'approved', 'paid'],
};
/**
 * Operations: A (1,150.00, overdue, unpaid), B (2,300.00 maintenance, 1,000.00 paid) and D (sent, not approved).
 * Marketing: C (400.00 out of scope, paid in full). A payroll run approved by Finance (80,000.00) — HR's source.
 */
async function world() {
  const fx = await finSetup();
  const a = await approvedInvoice(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-A', dueDate: day(-2), invoiceDate: day(-30) });
  const b = await approvedInvoice(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-B', dueDate: day(5), netHalalas: 200_000, vatHalalas: 30_000, totalHalalas: 230_000 }, [{ ...LINE, expenseTypeCode: 'maintenance', netHalalas: 200_000, vatHalalas: 30_000 }]);
  const c = await approvedInvoice(fx, fx.t.lama, { supplierInvoiceNumber: 'INV-C', supplier: { partyId: String(fx.p.fuel._id) }, dueDate: day(60), netHalalas: 40_000, vatRateBp: 0, vatHalalas: 0, totalHalalas: 40_000 }, [{ expenseTypeCode: 'marketing', taxCategory: 'out_of_scope', netHalalas: 40_000, vatHalalas: 0 }]);
  const d = await sentInvoice(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-D', netHalalas: 70_000, vatHalalas: 10_500, totalHalalas: 80_500 });
  expect((await pay(fx.t.shahad, b._id, 100_000)).status).toBe(201);
  expect((await pay(fx.t.shahad, c._id, 40_000)).status).toBe(201);
  const now = new Date();
  const run = await PayrollRun.create({ number: 'PAY-2026-00001', period: '2026-11', state: 'at_finance', stateEnteredAt: now, preparedBy: fx.u.huda._id, submittedBy: fx.u.huda._id, approvedBy: fx.u.huda._id, approvedAt: now, totals: { employeeCount: 12, grossHalalas: 9_000_000, deductionsHalalas: 1_000_000, netHalalas: 8_000_000 } });
  expect((await step(fx.t.aziz, String(run._id), 'finance_approve', {}, 'hr_payroll_run')).status).toBe(200);
  return { fx, a, b, c, d, run };
}

describe('Finance F4 — «لوحة التحكم المالية» [FIN §2, §12, §14.1; DECISIONS §29 Q18]', () => {
  it('the ten cards of §2 verbatim; every number is the total of the list it opens, for the role that looks; a department manager sees only their own department', async () => {
    const { fx } = await world();
    // Who reads it: the Finance roles, the executive, a department manager — nobody else.
    expect((await api(fx.t.turki).get('/finance/dashboard')).status).toBe(403);
    expect((await api(fx.t.admin).get('/finance/dashboard')).status).toBe(403);
    expect((await api(fx.t.shahad).get(`/finance/dashboard?from=${day(0)}&to=${day(-1)}`)).status).toBe(400);

    /** The API list behind a card's link, and the count and amount that list itself reports. */
    const behind = async (token: string, link: string): Promise<{ count: number; body: Record<string, never> }> => {
      const res = await api(token).get(link.replace(/^\/sales\/invoices/, '/finance/invoices'));
      expect(res.status, `${link} ${JSON.stringify(res.body)}`).toBe(200);
      return { count: res.body.total, body: res.body };
    };
    for (const who of ['shahad', 'aziz', 'ceo'] as const) {
      const token = fx.t[who];
      const dash = await api(token).get(`/finance/dashboard?from=${day(-40)}&to=${day(0)}`);
      expect(dash.status, JSON.stringify(dash.body)).toBe(200);
      expect(dash.body).toMatchObject({ side: 'finance', from: day(-40), to: day(0) });
      const cards = dash.body.cards as { code: string; labelAr: string; count: number | null; amountHalalas: number | null; link: string | null; parts?: { labelAr: string; count: number | null; amountHalalas: number | null; link: string | null }[] }[];
      expect(cards.map((c) => c.code)).toEqual([...FIN_DASHBOARD_CARDS]);
      expect(cards.map((c) => c.labelAr)).toEqual(['الفواتير الواردة', 'بانتظار المراجعة', 'الفواتير الناقصة', 'الفواتير المعتمدة', 'بانتظار السداد', 'الفواتير المدفوعة', 'إجمالي الإيرادات', 'إجمالي المصروفات', 'المستحقات', 'التقارير']);
      const card = (code: string) => cards.find((c) => c.code === code)!;
      for (const code of ['incoming', 'review', 'incomplete']) expect((await behind(token, card(code).link!)).count, `${who} ${code}`).toBe(card(code).count);
      for (const code of ['approved', 'expenses', 'paid']) {
        const list = await behind(token, card(code).link!);
        const totals = (list.body as unknown as { totals: { count: number; approvedHalalas: number; paidHalalas: number } }).totals;
        expect(totals.count, `${who} ${code}`).toBe(card(code).count);
        if (code === 'expenses') expect(totals.approvedHalalas).toBe(card(code).amountHalalas);
        if (code === 'paid') expect(totals.paidHalalas).toBe(card(code).amountHalalas);
      }
      const dues = await behind(token, card('awaiting_payment').link!);
      expect((dues.body as unknown as { totals: { count: number; remainingHalalas: number } }).totals).toMatchObject({ count: card('awaiting_payment').count, remainingHalalas: card('awaiting_payment').amountHalalas });
      const [suppliers, overdue] = card('dues').parts!;
      expect(suppliers).toMatchObject({ labelAr: 'للموردين', count: card('awaiting_payment').count, amountHalalas: card('awaiting_payment').amountHalalas });
      expect((await behind(token, overdue.link!)).count).toBe(overdue.count);
      expect(card('reports').link).toBe(`/finance/reports?from=${day(-40)}&to=${day(0)}`);
    }
    // The numbers themselves. Finance: A, B, C and the payroll run; the executive never reads payroll (FIN §13).
    const cardsOf = async (token: string, query = '') => Object.fromEntries(((await api(token).get(`/finance/dashboard${query}`)).body.cards as { code: string; count: number | null; amountHalalas: number | null }[]).map((c) => [c.code, [c.count, c.amountHalalas]]));
    const fin = await cardsOf(fx.t.shahad);
    expect(fin).toMatchObject({ incoming: [5, null], review: [1, null], incomplete: [0, null], approved: [4, null], expenses: [4, 115_000 + 230_000 + 40_000 + 8_000_000], paid: [1, 40_000], awaiting_payment: [3, 115_000 + 130_000 + 8_000_000] });
    const exec = await cardsOf(fx.t.ceo);
    expect(exec).toMatchObject({ approved: [3, null], expenses: [3, 385_000], paid: [1, 40_000], awaiting_payment: [2, 245_000] });
    // «حسب القسم»: one department's own figures.
    expect(await cardsOf(fx.t.shahad, '?department=marketing')).toMatchObject({ incoming: [1, null], review: [0, null], expenses: [1, 40_000], paid: [1, 40_000], awaiting_payment: [0, 0] });
    // The period applies to what arrived and what was approved; nothing was approved before yesterday.
    expect(await cardsOf(fx.t.shahad, `?from=${day(-40)}&to=${day(-1)}`)).toMatchObject({ incoming: [0, null], expenses: [0, 0], awaiting_payment: [3, 115_000 + 130_000 + 8_000_000] });
    const overdueCard = ((await api(fx.t.shahad).get('/finance/dashboard')).body.cards as { code: string; parts?: { count: number; amountHalalas: number }[] }[]).find((c) => c.code === 'dues')!.parts![1];
    expect(overdueCard).toMatchObject({ count: 1, amountHalalas: 115_000 });

    // A department manager: their own requests by state — each the total of «الطلبات المالية» under that state — and
    // what was approved and paid for the department; never another department's, never a Finance card.
    const ops = await api(fx.t.khalid).get('/finance/dashboard');
    expect(ops.status, JSON.stringify(ops.body)).toBe(200);
    expect(ops.body).toMatchObject({ side: 'department', finance: false, departments: [{ code: 'ops', nameAr: 'التشغيل' }] });
    const mine = ops.body.cards as { code: string; labelAr: string; count: number; amountHalalas: number | null; link: string | null; parts?: { amountHalalas: number }[] }[];
    expect(mine.map((c) => [c.code, c.labelAr, c.count])).toEqual([['state:sent', 'مرسل للمالية', 1], ['state:awaiting_payment', 'بانتظار السداد', 2], ['expenses', 'المعتمد لقسمك في الفترة', 2]]);
    for (const c of mine.filter((x) => x.link)) expect((await api(fx.t.khalid).get(c.link!.replace('/financial-requests', '/finance/requests'))).body.total).toBe(c.count);
    expect(mine.at(-1)).toMatchObject({ amountHalalas: 345_000, parts: [{ amountHalalas: 100_000 }, { amountHalalas: 245_000 }] });
    const mkt = (await api(fx.t.lama).get('/finance/dashboard')).body.cards as { code: string; count: number; amountHalalas: number | null }[];
    expect(mkt.map((c) => [c.code, c.count, c.amountHalalas])).toEqual([['state:paid', 1, null], ['expenses', 1, 40_000]]);
    expect(Object.keys(FIN_DASHBOARD_CARD_AR)).toHaveLength(10);
  });
});

describe('Finance F4 — «التقارير المالية» on the export builder [FIN §9, §12, §13, §14.8]', () => {
  it('nine reports named as the spec names them; filters by date, department, project and supplier; a department manager\'s report holds only their department; the executive never reads payroll; every export is audited', async () => {
    const { fx, a, b, c } = await world();
    const names = async (token: string) => ((await api(token).get('/export/resources')).body.items as { resource: string; labelAr: string }[]).filter((r) => r.resource.startsWith('fin.report.')).map((r) => r.labelAr);
    const spec = ['تقرير المصروفات', 'تقرير الفواتير الواردة', 'تقرير المدفوعات', 'تقرير ضريبة القيمة المضافة', 'تقرير الموردين', 'تقرير الأقسام', 'تقرير المشاريع', 'التقرير الشهري', 'التقرير السنوي'];
    expect(FIN_REPORTS.map((r) => r.labelAr)).toEqual(spec);
    // F8 [DECISIONS §30 Q15]: Finance and the executive also read the revenue side; a department manager outside Sales does not.
    const revenueSide = FIN_REVENUE_REPORTS.filter((r) => r.resource.startsWith('fin.report.')).map((r) => r.labelAr);
    for (const who of ['shahad', 'aziz', 'ceo'] as const) expect((await names(fx.t[who])).sort(), who).toEqual([...spec, ...revenueSide].sort());
    expect((await names(fx.t.khalid)).sort()).toEqual([...spec].sort());
    // An employee with no department to manage has no Finance report; nor the system admin (FIN §12).
    expect((await report(fx.t.turki, 'expenses')).status).toBe(403);
    expect((await report(fx.t.admin, 'expenses')).status).toBe(403);
    expect((await report(fx.t.shahad, 'expenses', { from: day(0), to: day(-1) })).status).toBe(400);
    expect((await report(fx.t.shahad, 'expenses', { region: 'x' })).status).toBe(400);

    // «تقرير المصروفات»: one row per classified line; payroll has no lines — one row, for Finance only.
    const rows = async (token: string, resource: string, filters: Record<string, unknown> = {}) => {
      const res = await report(token, resource, filters);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body.rows as unknown[][];
    };
    const all = await rows(fx.t.shahad, 'expenses');
    expect(all.map((r) => r[0]).sort()).toEqual([a.number, b.number, c.number, 'PAY-2026-00001'].sort());
    expect(all.find((r) => r[0] === b.number)).toEqual([b.number, 'التشغيل', 'صيانة', 'مؤسسة ورق تجريبية', '', 2000, 300, 2300, 'مدفوع جزئياً']);
    expect(all.find((r) => r[0] === c.number)).toEqual([c.number, 'التسويق', 'تسويقي', 'شركة وقود تجريبية', '', 400, 0, 400, 'مدفوع']);
    expect((await rows(fx.t.ceo, 'expenses')).map((r) => r[0]).sort()).toEqual([a.number, b.number, c.number].sort());
    // A department manager: their department only — whatever filter they send.
    expect((await rows(fx.t.khalid, 'expenses')).map((r) => r[0]).sort()).toEqual([a.number, b.number].sort());
    expect(await rows(fx.t.khalid, 'expenses', { department: 'marketing' })).toEqual([]);
    expect((await rows(fx.t.lama, 'expenses')).map((r) => r[0])).toEqual([c.number]);
    expect((await rows(fx.t.khalid, 'departments')).map((r) => r[0])).toEqual(['التشغيل']);
    // The filters of §9.
    expect((await rows(fx.t.shahad, 'expenses', { department: 'ops' })).length).toBe(2);
    expect((await rows(fx.t.shahad, 'expenses', { supplier: 'وقود' })).map((r) => r[0])).toEqual([c.number]);
    expect(await rows(fx.t.shahad, 'expenses', { from: day(-40), to: day(-1) })).toEqual([]);
    expect((await rows(fx.t.shahad, 'expenses', { from: day(0), to: day(0) })).length).toBe(4);

    // «تقرير الفواتير الواردة»: everything that reached Finance, in any state.
    const incoming = await rows(fx.t.shahad, 'incoming', { department: 'ops' });
    expect(incoming.map((r) => [r[3], r[4], r[5], r[6]])).toEqual([['INV-A', 1150, 1150, 'بانتظار السداد'], ['INV-B', 2300, 2300, 'بانتظار السداد'], ['INV-D', 805, '', 'مرسل للمالية']]);
    // «تقرير المدفوعات — ما تم دفعه والمتبقي».
    const paid = await rows(fx.t.shahad, 'payments');
    expect(paid.map((r) => r.slice(1))).toEqual([['سداد', b.number, 1000, 2300, 1300], ['سداد', c.number, 400, 400, 0]]);
    expect((await rows(fx.t.khalid, 'payments')).map((r) => r[2])).toEqual([b.number]);
    // «تقرير ضريبة القيمة المضافة — حسب التصنيف».
    expect(await rows(fx.t.shahad, 'vat')).toEqual([['خارج نطاق الضريبة', 'نعم', 1, 400, 0], ['خاضع للنسبة الأساسية', 'نعم', 2, 3000, 450]]);
    // «تقرير الموردين — إجمالي التعاملات والمبالغ المستحقة لكل مورد»; an employee payee is not a supplier.
    expect(await rows(fx.t.shahad, 'suppliers')).toEqual([['مؤسسة ورق تجريبية', 2, 3450, 1000, 2450], ['شركة وقود تجريبية', 1, 400, 400, 0]]);
    expect(await rows(fx.t.ceo, 'departments')).toEqual([['التشغيل', 2, 3450, 1000, 2450], ['التسويق', 1, 400, 400, 0]]);
    // «التقرير الشهري» and «التقرير السنوي»: what arrived, what was approved, what was paid.
    const month = day(0).slice(0, 7);
    const monthly = await rows(fx.t.ceo, 'monthly');
    expect(monthly.find((r) => r[0] === month)?.slice(0, 7)).toEqual([month, 4, 3, 3400, 450, 3850, 1400]);
    expect((await rows(fx.t.shahad, 'monthly')).find((r) => r[0] === month)?.slice(0, 7)).toEqual([month, 5, 4, 83_400, 450, 83_850, 1400]);
    // The revenue columns belong to the invoice register: empty for a department, a number for Finance.
    expect((await rows(fx.t.khalid, 'monthly')).find((r) => r[0] === month)).toEqual([month, 3, 2, 3000, 450, 3450, 1000, '', '']);
    expect((await rows(fx.t.shahad, 'monthly')).find((r) => r[0] === month)?.slice(7)).toEqual([0, 0]);
    expect((await rows(fx.t.ceo, 'annual')).find((r) => r[0] === day(0).slice(0, 4))).toEqual([day(0).slice(0, 4), 4, 3, 3850, 1400]);

    // «قابلة للتصدير بصيغة Excel و PDF»; each export is audited with its filters.
    const xlsx = await report(fx.t.shahad, 'expenses', { department: 'ops' }, { format: 'xlsx' });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    const pdf = await report(fx.t.khalid, 'departments', {}, { format: 'pdf' });
    expect(pdf.status).toBe(200);
    expect(pdf.text).toContain('تقرير الأقسام');
    expect(await AuditLog.countDocuments({ action: 'export', resource: 'finance.reports', 'meta.format': 'xlsx' })).toBe(1);
  });

  it('«تقرير المشاريع» and the figure another department shows are the register\'s own: a request linked to a project counts once it is approved [FIN §3, §11; DECISIONS §29 Q19]', async () => {
    const fx = await finSetup();
    const r = await sentInvoice(fx, fx.t.khalid);
    const project = { type: 'sustainability_volunteering', id: '656565656565656565656565', label: 'VOL-2026-00001 — يوم تطوعي تجريبي' };
    await FinRequest.updateOne({ _id: r._id }, { $set: { projectRef: project } });
    expect(await spentFacts({ projectRef: project })).toBeNull();
    expect(await spentFacts({ departmentId: String(fx.dept.ops._id) })).toBeNull();
    await step(fx.t.shahad, r._id, 'start_review');
    await figures(fx.t.shahad, r._id, { lines: [LINE] });
    await step(fx.t.shahad, r._id, 'submit_for_approval');
    expect((await step(fx.t.aziz, r._id, 'approve')).status).toBe(200);
    expect((await FinCase.findOne({ sourceId: r._id }).lean())?.projectRef).toMatchObject({ type: project.type, id: project.id });
    expect(await spentFacts({ projectRef: project })).toEqual({ count: 1, approvedHalalas: 115_000, paidHalalas: 0 });
    expect((await pay(fx.t.shahad, r._id, 15_000)).status).toBe(201);
    expect(await spentFacts({ projectRef: { type: project.type, id: project.id } })).toEqual({ count: 1, approvedHalalas: 115_000, paidHalalas: 15_000 });
    expect(await spentFacts({ departmentId: String(fx.dept.ops._id), from: day(0), to: day(0) })).toEqual({ count: 1, approvedHalalas: 115_000, paidHalalas: 15_000 });
    expect(await spentFacts({ departmentId: String(fx.dept.ops._id), from: day(-9), to: day(-1) })).toBeNull();
    expect(await spentFacts({ departmentId: String(fx.dept.marketing._id) })).toBeNull();
    expect(await spentFacts({})).toBeNull();
    const res = await report(fx.t.shahad, 'projects');
    expect(res.body.rows).toEqual([[project.label, 1, 1150, 150, 1000]]);
    expect((await report(fx.t.shahad, 'expenses', { project: 'تطوعي' })).body.rows).toHaveLength(1);
    expect((await report(fx.t.shahad, 'expenses', { project: 'غير موجود' })).body.rows).toHaveLength(0);
  });
});

describe('Finance F4 — «أرشيف إلكتروني للمستندات» [FIN §1, §13, §14.9; DECISIONS §29 Q16]', () => {
  it('a view over closed requests, their payment proofs, complete statements and party documents — by department and period; each role reads what its record allows; what is archived is never deleted', async () => {
    const fx = await finSetup();
    const closed = await approvedInvoice(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-ARC', invoiceDate: day(-12) });
    const open = await approvedInvoice(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-OPEN', netHalalas: 50_000, vatHalalas: 7_500, totalHalalas: 57_500 }, [{ ...LINE, netHalalas: 50_000, vatHalalas: 7_500 }]);
    const paid = await pay(fx.t.shahad, closed._id, 115_000);
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    expect((await step(fx.t.shahad, closed._id, 'close')).status).toBe(200);
    const statementFile = await upload(fx.t.khalid, 'statement.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const statement = await FinStatement.create({ number: 'FST-2026-00001', departmentId: fx.dept.ops._id, periodType: 'monthly', from: day(-40), to: day(-11), uploaderUserId: fx.u.khalid._id, fileAttachmentId: statementFile, state: 'completed', completedAt: new Date() });
    await Attachment.updateOne({ _id: statementFile }, { $set: { ownerType: 'fin_statement', ownerId: String(statement._id) } });
    const [cr, iban] = [await upload(fx.t.shahad, 'cr.pdf'), await upload(fx.t.shahad, 'iban-letter.pdf')];
    await DocumentRecord.create({ ownerType: 'party', ownerId: String(fx.p.paper._id), type: 'cr', titleAr: 'السجل التجاري', attachmentId: cr, uploadedBy: fx.u.shahad._id });
    await DocumentRecord.create({ ownerType: 'party', ownerId: String(fx.p.paper._id), type: 'iban_letter', titleAr: 'خطاب الآيبان', attachmentId: iban, uploadedBy: fx.u.shahad._id, sensitive: true });

    expect((await api(fx.t.turki).get('/finance/archive')).status).toBe(403);
    expect((await api(fx.t.admin).get('/finance/archive')).status).toBe(403);
    const kinds = (res: { body: { items: { kind: string }[] } }) => res.body.items.map((x) => x.kind).sort();
    const fin = await api(fx.t.shahad).get('/finance/archive');
    expect(fin.status, JSON.stringify(fin.body)).toBe(200);
    expect(kinds(fin)).toEqual(['party_document', 'party_document', 'payment_proof', 'request_file', 'statement']);
    // Nothing is purged in phase 1; the retention period is the owner's to give (Q16).
    expect(fin.body).toMatchObject({ total: 5, retentionYears: null, truncated: false });
    expect(fin.body.items.find((x: { kind: string }) => x.kind === 'request_file')).toMatchObject({ kindAr: 'مستند طلب مالي', docAr: 'الفاتورة', number: closed.number, departmentCode: 'ops', departmentAr: 'التشغيل', payeeName: 'مؤسسة ورق تجريبية', supplierInvoiceNumber: 'INV-ARC', day: day(-12), fileName: 'invoice.pdf', link: `/financial-requests/${closed._id}` });
    // An open request is not in the archive.
    expect(fin.body.items.some((x: { number: string }) => x.number === open.number)).toBe(false);
    // The executive reads everything except the sensitive party document (FIN §13 «الحسابات البنكية»).
    expect(kinds(await api(fx.t.ceo).get('/finance/archive'))).toEqual(['party_document', 'payment_proof', 'request_file', 'statement']);
    // The department: its own request files and statements — never a payment proof, never another department's.
    const dept = await api(fx.t.khalid).get('/finance/archive');
    expect(kinds(dept)).toEqual(['request_file', 'statement']);
    expect(dept.body.kinds.map((k: { code: string }) => k.code)).toEqual(['request_file', 'statement']);
    expect((await api(fx.t.lama).get('/finance/archive')).body.total).toBe(0);
    // «حسب القسم والأسبوع والشهر», and search.
    expect((await api(fx.t.shahad).get('/finance/archive?department=ops')).body.total).toBe(3);
    expect((await api(fx.t.shahad).get('/finance/archive?department=marketing')).body.total).toBe(0);
    expect(kinds(await api(fx.t.shahad).get(`/finance/archive?from=${day(-12)}&to=${day(-12)}`))).toEqual(['request_file']);
    expect(kinds(await api(fx.t.shahad).get(`/finance/archive?from=${day(-1)}&to=${day(0)}`))).toEqual(['party_document', 'party_document', 'payment_proof']);
    expect(kinds(await api(fx.t.shahad).get('/finance/archive?kind=statement'))).toEqual(['statement']);
    expect(kinds(await api(fx.t.shahad).get('/finance/archive?q=INV-ARC'))).toEqual(['payment_proof', 'request_file']);
    expect(kinds(await api(fx.t.shahad).get('/finance/archive?q=iban'))).toEqual(['party_document']);
    expect((await api(fx.t.shahad).get('/finance/archive?limit=2&page=3')).body.items).toHaveLength(1);
    await setSetting('finance.archiveRetentionYears', 10, SYSTEM_ACTOR);
    expect((await api(fx.t.shahad).get('/finance/archive')).body.retentionYears).toBe(10);
    // The archive never purges: the same five documents, whatever the retention says.
    expect((await api(fx.t.shahad).get('/finance/archive')).body.total).toBe(5);

    // The archive is a view: each file is opened through its own record's rule.
    const invoiceFile = fin.body.items.find((x: { kind: string }) => x.kind === 'request_file').attachmentId as string;
    const proofFile = fin.body.items.find((x: { kind: string }) => x.kind === 'payment_proof').attachmentId as string;
    expect((await api(fx.t.khalid).get(`/files/${invoiceFile}/url`)).status).toBe(200);
    expect((await api(fx.t.khalid).get(`/files/${proofFile}/url`)).status).toBeGreaterThanOrEqual(403);
    expect((await api(fx.t.shahad).get(`/files/${proofFile}/url`)).status).toBe(200);
    expect((await api(fx.t.lama).get(`/files/${invoiceFile}/url`)).status).toBeGreaterThanOrEqual(403);

    // What is archived keeps its files: a closed request, a complete statement, a ledger proof — even for the admin.
    const openFile = String((await FinRequest.findById(open._id).lean())!.attachments[0].attachmentId);
    for (const id of [invoiceFile, proofFile, statementFile]) {
      const del = await api(fx.t.admin).del(`/files/${id}`);
      expect(del.status, id).toBe(409);
      expect(del.body.error.message).toBe('الملف جزء من سجل مؤرشف ولا يُحذف');
    }
    expect(await Attachment.countDocuments({ _id: { $in: [invoiceFile, proofFile, statementFile] }, deletedAt: null })).toBe(3);
    // The lock is the archive's, not a blanket rule: an open request's file follows the ordinary rule.
    expect((await api(fx.t.admin).del(`/files/${openFile}`)).status).toBe(204);
    expect((await api(fx.t.khalid).patch(`/finance/requests/${closed._id}`, { attachments: [] })).status).toBe(400);
  });
});

describe('Finance F4 — the export file for the accounting program [DECISIONS §29 Q1]', () => {
  it('a period\'s approved expenses and payments in one generic file; a line is exported once, whatever periods are asked later; account codes stay as Finance set them; Finance roles only; every download audited', async () => {
    const { fx, a, b, c } = await world();
    const period = { from: day(-1), to: day(0) };
    for (const who of ['khalid', 'ceo', 'admin'] as const) {
      expect((await api(fx.t[who]).get('/finance/ledger-exports')).status, who).toBe(403);
      expect((await api(fx.t[who]).post('/finance/ledger-exports', period)).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/finance/ledger-exports/preview?from=${period.from}&to=${period.to}`)).status, who).toBe(403);
    }
    expect((await api(fx.t.shahad).post('/finance/ledger-exports', { from: day(0), to: day(-1) })).status).toBe(400);
    expect((await api(fx.t.shahad).post('/finance/ledger-exports', { from: day(0), to: day(1) })).status).toBe(400);
    expect((await api(fx.t.shahad).post('/finance/ledger-exports', { ...period, accounts: 'x' })).status).toBe(400);
    // An earlier period holds nothing: no empty file is made.
    expect((await api(fx.t.shahad).post('/finance/ledger-exports', { from: day(-30), to: day(-10) })).status).toBe(409);
    expect(await FinLedgerExport.countDocuments()).toBe(0);

    const preview = await api(fx.t.shahad).get(`/finance/ledger-exports/preview?from=${period.from}&to=${period.to}`);
    expect(preview.body).toMatchObject({ expenseCount: 4, paymentCount: 2, approvedHalalas: 8_385_000 });
    const made = await api(fx.t.shahad).post('/finance/ledger-exports', { ...period, note: 'تصدير تجريبي' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ from: period.from, to: period.to, expenseCount: 4, paymentCount: 2, approvedHalalas: 8_385_000, paidHalalas: 140_000, reversedHalalas: 0, note: 'تصدير تجريبي', byName: fx.u.shahad.displayNameAr });
    expect(made.body.number).toMatch(/^FLX-\d{4}-\d{5}$/);
    expect(await FinLedgerExportLine.countDocuments({ exportId: made.body._id })).toBe(6);
    expect(await AuditLog.countDocuments({ resource: 'finance.ledgerExport', action: 'create' })).toBe(1);
    // «ما صُدِّر لا يُصدَّر مرتين»: the same period, a wider one, a narrower one — nothing new, no file.
    for (const again of [period, { from: day(-20), to: day(0) }, { from: day(0), to: day(0) }]) {
      const res = await api(fx.t.aziz).post('/finance/ledger-exports', again);
      expect(res.status).toBe(409);
      expect(res.body.error.message).toContain('لا يُصدَّر مرتين');
    }
    expect(await FinLedgerExport.countDocuments()).toBe(1);

    // The file: two sheets, the columns named here; one row per classified line; codes exactly as Finance set them.
    const csv = async (id: string, sheet: string) => {
      const res = await api(fx.t.shahad).get(`/finance/ledger-exports/${id}/file?format=csv&sheet=${sheet}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');
      return res.text.replace(String.fromCharCode(0xfeff), '').trim().split('\r\n').map((l) => l.split(','));
    };
    const [head, ...lines] = await csv(made.body._id, 'expenses');
    expect(head).toEqual([...EXPENSE_COLUMNS]);
    const col = (name: (typeof EXPENSE_COLUMNS)[number]) => head.indexOf(name);
    expect(lines.map((l) => l[col('رقم الطلب')]).sort()).toEqual([a.number, b.number, c.number, 'PAY-2026-00001'].sort());
    const rowB = lines.find((l) => l[col('رقم الطلب')] === b.number)!;
    expect([rowB[0], rowB[col('نوع القيد')], rowB[col('رمز القسم')], rowB[col('رمز نوع المصروف')], rowB[col('نوع المصروف')], rowB[col('رمز الحساب في البرنامج المحاسبي')], rowB[col('التصنيف الضريبي')], rowB[col('ضريبة قابلة للاسترداد')], rowB[col('المبلغ قبل الضريبة')], rowB[col('قيمة الضريبة')], rowB[col('الإجمالي')], rowB[col('المستفيد')], rowB[col('الرقم الضريبي للمورد')], rowB[col('رقم فاتورة المورد')]]).toEqual([
      made.body.number,
      'مصروف',
      'ops',
      'maintenance',
      'صيانة',
      '',
      'خاضع للنسبة الأساسية',
      'نعم',
      '2000',
      '300',
      '2300',
      'مؤسسة ورق تجريبية',
      '311111111100003',
      'INV-B',
    ]);
    // No account name of any program is assumed: every code is empty until Finance fills it (Q1).
    expect(lines.every((l) => l[col('رمز الحساب في البرنامج المحاسبي')] === '')).toBe(true);
    const payroll = lines.find((l) => l[col('رقم الطلب')] === 'PAY-2026-00001')!;
    expect([payroll[col('رمز نوع المصروف')], payroll[col('الإجمالي')]]).toEqual(['', '80000']);
    const [payHead, ...payLines] = await csv(made.body._id, 'payments');
    expect(payHead).toEqual([...PAYMENT_COLUMNS]);
    expect(payLines.map((l) => [l[2], l[6], l[9], l[10], l[11]])).toEqual([['سداد', b.number, '1000', '1000', 'تحويل بنكي'], ['سداد', c.number, '400', '400', 'تحويل بنكي']]);
    const xlsx = await api(fx.t.aziz).get(`/finance/ledger-exports/${made.body._id}/file`);
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect(xlsx.headers['content-disposition']).toContain(`${made.body.number}.xlsx`);
    expect((await api(fx.t.khalid).get(`/finance/ledger-exports/${made.body._id}/file`)).status).toBe(403);
    expect(await AuditLog.countDocuments({ resource: 'finance.ledgerExport', action: 'export' })).toBe(3);

    // What happens after a batch goes into the next one — only that: a reversal and a new payment, no expense again.
    const first = await FinPayment.findOne({ sourceId: b._id }).lean();
    expect((await api(fx.t.shahad).post(`/finance/payments/${first!._id}/reverse`, { reason: 'حُوّل إلى حساب خاطئ' })).status).toBe(201);
    expect((await pay(fx.t.shahad, a._id, 115_000)).status).toBe(201);
    const next = await api(fx.t.shahad).post('/finance/ledger-exports', period);
    expect(next.status, JSON.stringify(next.body)).toBe(201);
    expect(next.body).toMatchObject({ expenseCount: 0, paymentCount: 2, approvedHalalas: 0, paidHalalas: 115_000, reversedHalalas: 100_000 });
    const [, ...nextPay] = await csv(next.body._id, 'payments');
    expect(nextPay.map((l) => [l[2], l[3], l[6], l[9], l[10]]).sort()).toEqual([['سداد', '', a.number, '1150', '1150'], ['عكس سداد', first!.number, b.number, '1000', '-1000']].sort());
    expect((await csv(next.body._id, 'expenses')).length).toBe(1);
    // A batch is never rebuilt: the first file is the same file.
    expect((await csv(made.body._id, 'payments')).length).toBe(3);
    const list = await api(fx.t.aziz).get('/finance/ledger-exports');
    expect(list.body.items.map((x: { number: string }) => x.number)).toEqual([next.body.number, made.body.number]);
    expect((await api(fx.t.shahad).get(`/finance/ledger-exports/preview?from=${period.from}&to=${period.to}`)).body).toMatchObject({ expenseCount: 0, paymentCount: 0 });
    // Append-only: no line is ever in two batches.
    expect(await FinLedgerExportLine.countDocuments()).toBe(8);
    expect((await FinLedgerExportLine.aggregate([{ $group: { _id: { k: '$kind', r: '$refId' }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }])).length).toBe(0);
  });
});
