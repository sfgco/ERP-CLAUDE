import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { normalizeArabic } from '@eayni/shared';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { setup, soldAndInvoiced, upload } from '../../test/salesFixtures';
import { Party } from '../../core/parties/model';
import { SusEntity, SusGrant, SusInitiative, SusRevenue } from '../sustainability/model';
import { FinLedgerExport } from './ledgerExport.model';

/**
 * Finance F8 — the revenue side of the reports, the dashboard's revenue and receivables, the export file's revenue and
 * receipts sheets, and what Sustainability reads of its initiative revenue [FIN §2, §9, §11, §12; DECISIONS §30 Q4,
 * Q13, Q15]. Every customer, number and amount here is invented.
 *
 * The world, all issued today to «شركة الخليج للتغليف» (reem's customer):
 * - A: 1 ton — 60,000.00 + 9,000.00 VAT = 69,000.00; 20,000.00 collected by a receipt;
 * - B: 2 tons — 120,000.00 + 18,000.00 = 138,000.00; a credit note of half a ton (30,000.00 + 4,500.00) on it;
 * - C: 1 ton — 69,000.00, collected in full;
 * - a grant instalment of 30,000.00 received without an invoice.
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) => request(app()).post(`/api/v1${p}`).set(auth(token)).send(b ?? {}),
});
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const due = () => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
type Ctx = Awaited<ReturnType<typeof setup>>;

async function world() {
  const ctx = await setup();
  const { t } = ctx;
  const { invoice: a } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-A' });
  const { invoice: b } = await soldAndInvoiced(ctx, { tons: 2, externalNumber: 'PRG-B' });
  const { invoice: c } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-C', pay: true });
  const ra = await as(t.shahad).post('/finance/receipts', { customerId: ctx.customerId, amountHalalas: 20_000_00, receivedAt: today(), method: 'bank_transfer', proofAttachmentId: await upload(t.shahad, 'p.pdf'), allocations: [{ invoiceId: a._id, amountHalalas: 20_000_00 }] });
  expect(ra.status, JSON.stringify(ra.body)).toBe(201);
  const n = await as(t.shahad).post(`/finance/invoices/${b._id}/notes`, { docType: 'credit_note', reason: 'خصم على الكمية', lines: [{ descriptionAr: 'كرتون', unit: 'ton', quantity: 0.5, unitPriceHalalas: 60_000_00 }] });
  await as(t.abdulaziz).post(`/finance/invoices/${n.body._id}/other-decision`, { decision: 'approve' });
  const cn = await as(t.shahad).post(`/finance/invoices/${n.body._id}/issue`, { externalNumber: 'PRG-CN', issueDateTime: new Date(Date.now() - 30_000).toISOString(), dueDate: due(), pdfAttachmentId: await upload(t.shahad, 'PRG-CN.pdf') });
  expect(cn.status, JSON.stringify(cn.body)).toBe(200);
  const s = await sustainability(ctx);
  const g = await as(t.shahad).post('/finance/receipts/other', { target: 'grant', grantId: String(s.grant._id), amountHalalas: 30_000_00, receivedAt: today(), method: 'bank_transfer', proofAttachmentId: await upload(t.shahad, 'g.pdf') });
  expect(g.status, JSON.stringify(g.body)).toBe(201);
  // A department manager outside Sales: the expense reports of her department, never a customer's revenue.
  await makeUser('hind@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: ctx.depts.marketing }], { departmentId: new Types.ObjectId(ctx.depts.marketing) });
  return { ctx, a, b, c, cn: cn.body, receiptA: ra.body, s, hind: await loginAs('hind@eayni.local') };
}

async function sustainability(ctx: Ctx) {
  const party = await Party.create({ legalNameAr: 'صندوق دعم تجريبي', normalizedName: normalizeArabic('صندوق دعم تجريبي'), roles: ['customer'] });
  const entity = await SusEntity.create({ partyId: party._id, sector: 'nonprofit', region: 'الرياض' });
  const grant = await SusGrant.create({ number: 'GRT-2026-00001', funderEntityId: entity._id, programName: 'برنامج منح تجريبي', ownerUserId: ctx.u.lama._id, requesterUserId: ctx.u.lama._id, state: 'accepted', awardedHalalas: 50_000_00 });
  const initiativeId = new Types.ObjectId();
  await SusInitiative.collection.insertOne({ _id: initiativeId, number: 'INI-2026-00001', nameAr: 'مبادرة حي تجريبية', entityId: entity._id, receivedKg: 1200, state: 'done', closedAt: new Date(), deletedAt: null });
  const revenue = await SusRevenue.create({ initiativeId, initiativeNumber: 'INI-2026-00001', amountHalalas: 10_000_00, basis: 'بيع مواد مستلمة', state: 'approved', enteredByUserId: ctx.u.abdulaziz._id, enteredAt: new Date(), decidedAt: new Date() });
  return { party, grant, initiativeId, revenue };
}

const report = (token: string, resource: string, fields: string[], filters: Record<string, unknown> = {}) => as(token).post('/export', { resource: `fin.report.${resource}`, fields, filters: { from: today(), to: today(), ...filters }, format: 'preview' });
const rows = async (token: string, resource: string, fields: string[], filters: Record<string, unknown> = {}) => {
  const res = await report(token, resource, fields, filters);
  expect(res.status, `${resource} ${JSON.stringify(res.body)}`).toBe(200);
  return res.body.rows as unknown[][];
};

describe('Finance F8 — the revenue side of the reports [FIN §9, §12; DECISIONS §30 Q4, Q13, Q15]', () => {
  it('revenue, outgoing invoices, collection, customers and ageing: Finance and the executive every customer, the Sales manager the department, no other manager; before VAT, a credit note negative', async () => {
    const { ctx, cn, hind } = await world();
    const { t } = ctx;
    // «تقرير الإيرادات — حسب الفترة والخدمة»: the register of F7 — three invoices, the credit note and the grant.
    const rev = await rows(t.shahad, 'revenue', ['kind', 'externalNumber', 'subtotal', 'vat', 'total']);
    expect(rev.map((r) => r[1]).sort()).toEqual(['', 'PRG-A', 'PRG-B', 'PRG-C', 'PRG-CN'].sort());
    expect(rev.find((r) => r[1] === 'PRG-CN')).toEqual(['إشعار دائن', 'PRG-CN', -30_000, -4_500, -34_500]);
    expect(rev.reduce((s, r) => s + Number(r[2]), 0)).toBe(240_000); // 60,000 + 120,000 − 30,000 + 60,000 + 30,000 (grant)
    expect(await rows(t.ceo, 'revenue', ['kind'])).toHaveLength(5);
    // The Sales manager: the department's invoices — never the grant, which is Finance's.
    const mgr = await rows(t.mgr, 'revenue', ['kind', 'externalNumber']);
    expect(mgr.map((r) => r[1]).sort()).toEqual(['PRG-A', 'PRG-B', 'PRG-C', 'PRG-CN']);
    // No customer revenue for a department manager outside Sales, a rep without the report, or Marketing staff.
    for (const tok of [hind, t.reem, t.lama]) expect((await report(tok, 'revenue', ['kind'])).status).toBe(403);
    const listed = (await as(hind).get('/export/resources')).body.items.map((x: { resource: string }) => x.resource);
    expect(listed).toContain('fin.report.departments');
    expect(listed).not.toContain('fin.report.revenue');
    // The customer and project filters.
    expect(await rows(t.shahad, 'revenue', ['kind'], { customer: 'غير موجود' })).toHaveLength(0);
    expect((await rows(t.shahad, 'revenue', ['kind'], { customer: 'الخليج' })).length).toBe(4);
    expect((await report(t.shahad, 'revenue', ['kind'], { from: today(), to: '2020-01-01' })).status).toBe(400);

    // «تقرير الفواتير الصادرة — جميع الفواتير التي أصدرتها الجمعية»: invoices and notes, the note against its original.
    const out = await rows(t.shahad, 'outgoing', ['docType', 'externalNumber', 'original', 'subtotal', 'total', 'collectionState']);
    expect(out).toHaveLength(4);
    expect(out.find((r) => r[1] === 'PRG-CN')).toEqual(['إشعار دائن', 'PRG-CN', 'PRG-B', -30_000, -34_500, '']);
    expect(out.find((r) => r[1] === 'PRG-C')?.[5]).toBe('محصل بالكامل');
    expect(cn.number).toMatch(/^CRN-/);

    // «تقرير التحصيل — المبالغ المحصلة والمتأخرة»: per customer and Sales owner, with the average collection days.
    const col = await rows(t.shahad, 'collection', ['customer', 'owner', 'receipts', 'collected', 'collectedInvoices', 'avgDays', 'overdueCount', 'overdue', 'remaining']);
    // Remaining: A 49,000 + B 138,000 − 34,500 = 152,500; collected today: 20,000 on A + 69,000 on C.
    expect(col).toEqual([['شركة الخليج للتغليف', ctx.u.reem.displayNameAr, 2, 89_000, 1, 0, 0, 0, 152_500]]);
    expect(await rows(t.mgr, 'collection', ['remaining'])).toEqual([[152_500]]);

    // «تقرير العملاء»: invoiced in the period with VAT (the note negative), collected, remaining, late, unused credit.
    expect(await rows(t.shahad, 'customers', ['customer', 'invoices', 'invoiced', 'collected', 'remaining', 'overdue', 'credit'])).toEqual([['شركة الخليج للتغليف', 3, 241_500, 89_000, 152_500, 0, 0]]);

    // «تقرير أعمار الذمم»: today's remainder by the owner's buckets — empty («مؤقت»), so «غير مستحق بعد» only.
    expect(await rows(t.shahad, 'ageing', ['customer', 'bucket', 'amount', 'provisional'])).toEqual([['شركة الخليج للتغليف', 'غير مستحق بعد', 152_500, 'لم يحدد المالك فئات الأعمار بعد («مؤقت»)']]);
  });

  it('VAT: the output side of invoices and notes and the indicative difference, for Finance and the executive only; projects carry their revenue; the summaries read Finance\'s registers', async () => {
    const { ctx, s, hind } = await world();
    const { t } = ctx;
    // Output 9,000 + 18,000 − 4,500 + 9,000 = 31,500; no input VAT in this world; the difference is an indication.
    const vat = await rows(t.shahad, 'vat', ['side', 'taxCategory', 'net', 'vat']);
    expect(vat.filter((r) => r[0] === 'مخرجات').reduce((x, r) => x + Number(r[3]), 0)).toBe(31_500);
    expect(vat.filter((r) => r[0] === 'مخرجات').reduce((x, r) => x + Number(r[2]), 0)).toBe(210_000);
    expect(vat.at(-1)).toEqual(['الفرق (إرشادي)', 'ضريبة المخرجات ناقص ضريبة المدخلات القابلة للاسترداد', '', 31_500]);
    expect((await rows(t.ceo, 'vat', ['side'])).at(-1)).toEqual(['الفرق (إرشادي)']);
    // A department filter or a department manager: the input side only, as in phase 1.
    expect(await rows(t.shahad, 'vat', ['side'], { department: 'sales' })).toEqual([]);
    expect(await rows(hind, 'vat', ['side'])).toEqual([]);

    // «تقرير المشاريع — الإيرادات والمصروفات لكل مشروع»: the grant's receipt is the grant's revenue.
    expect(await rows(t.shahad, 'projects', ['project', 'count', 'approved', 'revenue', 'collected'])).toEqual([['GRT-2026-00001 — برنامج منح تجريبي', 0, 0, 30_000, 30_000]]);
    expect(await rows(t.shahad, 'projects', ['project'], { project: 'غير موجود' })).toEqual([]);
    expect(await rows(hind, 'projects', ['project'])).toEqual([]);

    // «التقرير الشهري»: revenue before VAT (the note subtracted), the grant on its own line, the receipts on invoices.
    const month = today().slice(0, 7);
    expect((await rows(t.shahad, 'monthly', ['period', 'revenue', 'otherRevenue', 'collected'])).find((r) => r[0] === month)).toEqual([month, 210_000, 30_000, 89_000]);
    expect((await rows(hind, 'monthly', ['period', 'revenue', 'otherRevenue', 'collected'])).every((r) => r[1] === '' && r[2] === '' && r[3] === '')).toBe(true);
    expect((await rows(t.ceo, 'annual', ['period', 'revenue'])).find((r) => r[0] === today().slice(0, 4))).toEqual([today().slice(0, 4), 210_000]);
    void s;
  });
});

describe('Finance F8 — the dashboard and the export file [FIN §2, §14; DECISIONS §29 Q1, §30 Q4, Q15]', () => {
  it('«إجمالي الإيرادات» is the register before VAT and equals the Sales KPI; its lines and «على العملاء» are each the total of the list they open', async () => {
    const { ctx } = await world();
    const { t } = ctx;
    for (const tok of [t.shahad, t.ceo]) {
      const dash = await as(tok).get(`/finance/dashboard?from=${today()}&to=${today()}`);
      expect(dash.status, JSON.stringify(dash.body)).toBe(200);
      const card = (code: string) => dash.body.cards.find((c: { code: string }) => c.code === code);
      const revenue = card('revenue');
      expect(revenue).toMatchObject({ count: 4, amountHalalas: 210_000_00, link: `/finance/revenue?from=${today()}&to=${today()}&side=invoiced` });
      const list = await as(tok).get(`/finance/revenue?from=${today()}&to=${today()}&side=invoiced`);
      expect(list.body.totals).toMatchObject({ count: revenue.count, netHalalas: revenue.amountHalalas });
      const [other, collected] = revenue.parts;
      expect(other).toMatchObject({ labelAr: 'منح وتبرعات وإيرادات بلا فاتورة', count: 1, amountHalalas: 30_000_00 });
      expect((await as(tok).get(other.link)).body.totals.netHalalas).toBe(other.amountHalalas);
      expect(collected).toMatchObject({ count: 3, amountHalalas: 119_000_00 });
      expect((await as(tok).get(collected.link)).body.totals.netHalalas).toBe(collected.amountHalalas);
      const customers = card('dues').parts.find((p: { labelAr: string }) => p.labelAr === 'على العملاء');
      expect(customers).toMatchObject({ amountHalalas: 152_500_00, link: '/finance/ageing' });
      expect((await as(tok).get('/finance/ageing')).body.totals.totalHalalas).toBe(customers.amountHalalas);
    }
    // One revenue function: the Sales revenue KPI reads the same figure (DECISIONS §30 Q4).
    const kpi = await as(t.mgr).get(`/sales/management/kpi?period=${today().slice(0, 7)}`);
    const by = Object.fromEntries(kpi.body.kpis.map((k: { code: string }) => [k.code, k]));
    expect(by['sales.revenue'].actual).toBe(210_000_00);
  });

  it('the export file gains «الإيرادات» (one row per line, signed, with the program number) and «سندات القبض» (one row per allocation); nothing is exported twice; a later reversal goes in a later file', async () => {
    const { ctx, receiptA } = await world();
    const { t } = ctx;
    const period = { from: today(), to: today() };
    const preview = await as(t.shahad).get(`/finance/ledger-exports/preview?from=${period.from}&to=${period.to}`);
    expect(preview.body).toMatchObject({ revenueCount: 4, receiptCount: 3, revenueHalalas: 210_000_00, receivedHalalas: 119_000_00 });
    for (const tok of [t.mgr, t.ceo, t.reem]) expect((await as(tok).post('/finance/ledger-exports', period)).status).toBe(403);
    const made = await as(t.shahad).post('/finance/ledger-exports', period);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ revenueCount: 4, receiptCount: 3, revenueHalalas: 210_000_00, receivedHalalas: 119_000_00 });
    const csv = async (id: string, sheet: string) => {
      const res = await as(t.shahad).get(`/finance/ledger-exports/${id}/file?format=csv&sheet=${sheet}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const [head, ...lines] = res.text.replace(String.fromCharCode(0xfeff), '').trim().split('\r\n').map((l) => l.split(','));
      return { head, lines, col: (name: string) => head.indexOf(name) };
    };
    const r = await csv(made.body._id, 'revenue');
    expect(r.lines).toHaveLength(4);
    const cnRow = r.lines.find((l) => l[r.col('رقم الفاتورة في البرنامج المحاسبي')] === 'PRG-CN')!;
    expect([cnRow[r.col('نوع المستند')], cnRow[r.col('على الفاتورة (للإشعار)')], cnRow[r.col('المبلغ قبل الضريبة')], cnRow[r.col('قيمة الضريبة')], cnRow[r.col('الإجمالي')]]).toEqual(['إشعار دائن', 'PRG-B', '-30000', '-4500', '-34500']);
    const rc = await csv(made.body._id, 'receipts');
    expect(rc.lines.map((l) => l[rc.col('نوع المقبوض')]).sort()).toEqual(['فاتورة', 'فاتورة', 'منحة']);
    const xlsx = await as(t.shahad).get(`/finance/ledger-exports/${made.body._id}/file`);
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    // Nothing new: no second file.
    expect((await as(t.abdulaziz).post('/finance/ledger-exports', period)).status).toBe(409);
    // A reversal of A's receipt (by a manager who did not record it) is new: a later file holds it, negative.
    expect((await as(t.abdulaziz).post(`/finance/receipts/${receiptA._id}/reverse`, { reason: 'حوالة لعميل آخر' })).status).toBe(201);
    const later = await as(t.abdulaziz).post('/finance/ledger-exports', period);
    expect(later.status, JSON.stringify(later.body)).toBe(201);
    expect(later.body).toMatchObject({ revenueCount: 0, receiptCount: 1, receivedHalalas: -20_000_00 });
    const rev = await csv(later.body._id, 'receipts');
    expect([rev.lines[0][rev.col('نوع القيد')], rev.lines[0][rev.col('المبلغ بالإشارة')]]).toEqual(['عكس قبض', '-20000']);
    expect(await FinLedgerExport.countDocuments()).toBe(2);
  });

  it('Sustainability reads what Finance collected of its approved initiative revenue — never the receipts or the payer', async () => {
    const { ctx, s } = await world();
    const { t } = ctx;
    const part = await as(t.shahad).post('/finance/receipts/other', { target: 'initiative', initiativeRevenueId: String(s.revenue._id), amountHalalas: 4_000_00, receivedAt: today(), method: 'cash', proofAttachmentId: await upload(t.shahad, 'r.pdf') });
    expect(part.status, JSON.stringify(part.body)).toBe(201);
    const list = await as(t.shahad).get('/sustainability/revenue?view=finance');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const item = list.body.items.find((i: { initiativeId: string }) => i.initiativeId === String(s.initiativeId));
    expect(item.revenue.collection).toEqual({ collectedHalalas: 4_000_00, remainingHalalas: 6_000_00, stateAr: 'محصل جزئياً' });
    expect(list.body.totalCollectedHalalas).toBe(4_000_00);
    expect(JSON.stringify(item)).not.toContain('RCT-');
  });
});
