import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { SALES_REPORTS, SALES_SERVICE_TYPE_AR } from '@eayni/shared';
import { auth, testApp } from '../../test/helpers';
import { apiOf, setup, soldAndInvoiced } from '../../test/salesFixtures';
import { AuditLog } from '../../core/audit/model';
import { riyadhPeriod } from '../../core/kpi/service';
import { Invoice } from '../finance/invoices.model';
import { SalesReportNote } from './management.model';

/**
 * Sales review, slice R2 — periods and the department's performance report [SAL §11, §11.1, §12, §13; DECISIONS §42
 * Q5–Q12, Q55]. Every customer, number and amount here is invented.
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) =>
    request(app())
      .post(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
});
type Ctx = Awaited<ReturnType<typeof setup>>;
const R = (code: string) => `sales.report.${code}`;
const at = (day: string) => new Date(`${day}T09:00:00+03:00`);

/** An invoice of `tons`, moved to its day of issue (and, when given, to a service type) — the test's own shortcut. */
async function invoiceOn(ctx: Ctx, tons: number, day: string, externalNumber: string, serviceType?: string) {
  const sale = await soldAndInvoiced(ctx, { tons, externalNumber });
  await Invoice.updateOne(
    { _id: sale.invoice._id },
    { $set: { issueDateTime: at(day), ...(serviceType ? { serviceType } : {}) } },
  );
  return sale.invoice.subtotalHalalas as number;
}
const departmentTarget = (period: string, value: number, serviceType?: string) => ({
  period,
  scope: 'department',
  metric: 'revenue',
  value,
  ...(serviceType ? { dimension: 'service', dimensionKey: serviceType } : {}),
});

describe('Sales R2 — one period on the dashboard and «مؤشرات الأداء» [SAL §11, §13; DECISIONS §42 Q5–Q7]', () => {
  it('a quarter is the sum of its months, a year and a range likewise; a missing target is no target; a card equals its list', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const jan = await invoiceOn(ctx, 1, '2025-01-15', 'R2-JAN');
    const feb = await invoiceOn(ctx, 2, '2025-02-15', 'R2-FEB');
    const mar = await invoiceOn(ctx, 3, '2025-03-31', 'R2-MAR');
    const may = await invoiceOn(ctx, 4, '2025-05-01', 'R2-MAY');
    const quarter = jan + feb + mar;

    // Each month alone, then the quarter: Finance's revenue is additive by issue date.
    const board = async (who: keyof typeof t, query: string) => {
      const res = await as(t[who]).get(`/sales/management/kpi?${query}`);
      expect(res.status, `${query} ${JSON.stringify(res.body)}`).toBe(200);
      return res.body;
    };
    expect((await board('mgr', 'period=2025-01')).board.achieved.value).toBe(jan);
    expect((await board('mgr', 'period=2025-02')).board.achieved.value).toBe(feb);
    expect((await board('mgr', 'period=2025-03')).board.achieved.value).toBe(mar);
    const q1 = await board('mgr', 'period=2025-Q1');
    expect(q1.board.achieved.value).toBe(quarter);
    expect(q1.board.revenue.value).toBe(quarter);
    expect(q1.period).toBe('2025-Q1');
    expect(q1.window).toEqual({
      kind: 'quarter',
      key: '2025-Q1',
      months: 3,
      firstMonth: '2025-01',
      lastMonth: '2025-03',
      from: '2025-01-01',
      to: '2025-03-31',
    });
    // The figure opens its documents for the same period, and they add up to it.
    expect(q1.board.achieved.link).toBe('/sales/achieved?period=2025-Q1');
    const docs = await as(t.mgr).get('/sales/management/achieved?period=2025-Q1');
    expect(docs.body.items).toHaveLength(3);
    expect(docs.body.netHalalas).toBe(quarter);
    // The year, and a free range «من شهر – إلى شهر».
    expect((await board('mgr', 'period=2025')).board.achieved.value).toBe(quarter + may);
    const range = await board('mgr', 'from=2025-02&to=2025-05');
    expect(range.board.achieved.value).toBe(feb + mar + may);
    expect(range.window).toMatchObject({ kind: 'range', key: '2025-02..2025-05', months: 4 });
    expect(range.board.achieved.link).toBe('/sales/achieved?from=2025-02&to=2025-05');
    // A range of one month is that month.
    expect((await board('mgr', 'from=2025-02&to=2025-02')).window).toMatchObject({
      kind: 'month',
      key: '2025-02',
    });

    // No target entered in the period: no target and no percentage — never zero [Q7].
    const dash = async (who: keyof typeof t, query: string) => {
      const res = await as(t[who]).get(`/sales/management/dashboard?${query}`);
      expect(res.status, `${query} ${JSON.stringify(res.body)}`).toBe(200);
      return res.body;
    };
    const bare = await dash('mgr', 'period=2025-Q1');
    expect(bare.sales.revenue.value).toBe(quarter);
    expect(bare.sales.monthlyTarget).toMatchObject({ value: null, monthsEntered: 0, months: 3 });
    expect(bare.sales.achievementBp.value).toBeNull();
    expect(bare.sales.remaining.value).toBeNull();
    expect(bare.kpis[0]).toMatchObject({
      code: 'sales.revenue',
      actual: quarter,
      target: null,
      status: 'no_target',
    });
    expect(bare.employees.find((e: { name: string }) => e.name === 'reem')).toMatchObject({
      target: null,
      achieved: quarter,
      achievementBp: null,
      links: { achieved: `/sales/achieved?period=2025-Q1&userId=${ctx.u.reem._id}` },
    });

    // Two of the three months have a target: their sum, marked «2 من 3» [Q7 (a)]. Only the manager sets one.
    expect(
      (await as(t.ceo).post('/sales/management/targets', departmentTarget('2025-01', 100_000_00))).status,
    ).toBe(403);
    for (const [period, value] of [
      ['2025-01', 100_000_00],
      ['2025-02', 50_000_00],
    ] as const)
      expect(
        (await as(t.mgr).post('/sales/management/targets', departmentTarget(period, value))).status,
      ).toBe(201);
    for (const who of ['mgr', 'ceo'] as const) {
      const d = await dash(who, 'period=2025-Q1');
      expect(d.sales.monthlyTarget).toEqual({
        value: 150_000_00,
        monthsEntered: 2,
        months: 3,
        link: '/sales/targets?from=2025-01&to=2025-03',
      });
      expect(d.sales.achievementBp.value).toBe(Math.round((quarter * 10_000) / 150_000_00));
      // A quarter that has ended is expected in full.
      expect(d.kpis[0]).toMatchObject({ target: 150_000_00, expectedNow: 150_000_00 });
      expect(d.window.key).toBe('2025-Q1');
    }
    // One month alone is as it has always been.
    expect((await dash('mgr', 'period=2025-01')).sales.monthlyTarget).toEqual({
      value: 100_000_00,
      monthsEntered: 1,
      months: 1,
      link: '/sales/targets?period=2025-01',
    });
    expect((await dash('mgr', 'period=2025-03')).sales.monthlyTarget.value).toBeNull();

    // A card equals the list it opens, in a past quarter and in the current one, for the manager and the executive.
    const now = riyadhPeriod();
    const current = `${now.slice(0, 4)}-Q${Math.ceil(Number(now.slice(5)) / 3)}`;
    for (const who of ['mgr', 'ceo', 'reem'] as const)
      for (const period of ['2025-Q1', current]) {
        const d = await dash(who, `period=${period}`);
        const cards: { value: number | null; link?: string }[] = [
          d.customers.new,
          d.sales.won,
          d.opportunities.quotesSent,
          d.opportunities.quotesAccepted,
          d.collection.invoices,
          d.collection.paid,
        ];
        for (const c of cards) {
          if (!c.link || c.value === null) continue;
          const list = await as(t[who]).get(apiOf(c.link).replace('/api/v1', ''));
          expect(list.status, `${who} ${c.link}`).toBe(200);
          expect(list.body.total, `${who} ${period} ${c.link}`).toBe(c.value);
        }
        if (period === '2025-Q1') expect(d.collection.invoices.value).toBe(3);
        else expect(d.customers.new.value).toBe(1);
      }

    // A representative: her own sales for the period, no department total, and her target opens «مؤشرات الأداء».
    const rep = await dash('reem', 'period=2025-Q1');
    expect(rep.sales.revenue).toBeUndefined();
    expect(rep.employees).toBeUndefined();
    expect(rep.sales.achieved.value).toBe(quarter);
    expect(rep.sales.monthlyTarget.link).toBe('/sales/kpi?period=2025-Q1');
    expect((await board('reem', 'period=2025-Q1')).board.revenue).toBeUndefined();

    // A period the calendar does not have, half a range, a range upside down, two periods at once, more than 24 months.
    for (const bad of [
      'period=2025-13',
      'period=2025-Q5',
      'period=25',
      'from=2025-01',
      'to=2025-03',
      'from=2025-03&to=2025-01',
      'period=2025-Q1&from=2025-01&to=2025-03',
      'from=2023-01&to=2025-01',
    ])
      for (const path of ['kpi', 'dashboard', 'achieved', 'performance'])
        expect((await as(t.mgr).get(`/sales/management/${path}?${bad}`)).status, `${path}?${bad}`).toBe(400);
    expect((await as(t.mgr).get('/sales/management/dashboard?from=2023-02&to=2025-01')).status).toBe(200);
  });

  it('«مؤشرات التحصيل»: the period on two cards, every open invoice on the other two [DECISIONS §42 Q55 (a)]', async () => {
    const ctx = await setup();
    const { t } = ctx;
    // One invoice of this month, collected; one of June 2025, never paid and long overdue.
    await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'R2-PAID', pay: true });
    const old = await soldAndInvoiced(ctx, { tons: 2, externalNumber: 'R2-OLD' });
    await Invoice.updateOne(
      { _id: old.invoice._id },
      { $set: { issueDateTime: at('2025-06-10'), dueDate: at('2025-07-10') } },
    );
    for (const who of ['mgr', 'ceo', 'reem'] as const) {
      const d = (await as(t[who]).get('/sales/management/dashboard')).body;
      expect(d.collection.invoices).toMatchObject({ value: 1, basis: 'period' });
      expect(d.collection.paid).toMatchObject({ value: 1, basis: 'period' });
      expect(d.collection.unpaid).toMatchObject({
        value: 1,
        amountHalalas: old.invoice.totalHalalas,
        basis: 'open',
      });
      expect(d.collection.overdue).toMatchObject({ value: 1, basis: 'open' });
      // The scope is said, and each card still equals the list it opens.
      for (const c of [d.collection.invoices, d.collection.paid, d.collection.unpaid, d.collection.overdue]) {
        const list = await as(t[who]).get(apiOf(c.link).replace('/api/v1', ''));
        expect(list.body.total, `${who} ${c.link}`).toBe(c.value);
      }
      const k = (await as(t[who]).get('/sales/management/kpi')).body;
      expect(k.board.unpaidInvoices).toMatchObject({ value: 1, basis: 'open' });
    }
    // In June 2025 the same open invoice is also the month's one invoice; nothing of that month is paid.
    const june = (await as(t.mgr).get('/sales/management/dashboard?period=2025-06')).body;
    expect(june.collection.invoices.value).toBe(1);
    expect(june.collection.paid.value).toBe(0);
    expect(june.collection.unpaid.value).toBe(1);
  });
});

describe('Sales R2 — «تقرير أداء القسم» [SAL §12, §13; DECISIONS §42 Q7–Q12]', () => {
  it('a row per service line with target, actual, share and evidence; the total; the readers; the sheet', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const scrap = await invoiceOn(ctx, 1, '2025-01-15', 'R2-SCRAP', 'scrap');
    const plain = await invoiceOn(ctx, 2, '2025-02-15', 'R2-PLAIN');
    const destruction = await invoiceOn(ctx, 3, '2025-03-15', 'R2-DST', 'destruction');
    // Targets by service line: «سكراب» in one month of the three, and «عقد نظافة», which sold nothing.
    for (const body of [
      departmentTarget('2025-01', 40_000_00, 'scrap'),
      departmentTarget('2025-02', 20_000_00, 'cleaningContract'),
    ])
      expect((await as(t.mgr).post('/sales/management/targets', body)).status).toBe(201);

    const read = async (who: keyof typeof t, query: string) => {
      const res = await as(t[who]).get(`/sales/management/performance?${query}`);
      expect(res.status, `${who} ${query} ${JSON.stringify(res.body)}`).toBe(200);
      return res.body;
    };
    const report = await read('mgr', 'period=2025-Q1');
    expect(report.window).toMatchObject({ kind: 'quarter', from: '2025-01-01', to: '2025-03-31', months: 3 });
    expect(report.responsible).toEqual(['sultan']);
    expect(report.canWriteNotes).toBe(true);
    // The SAL §5 types with a target or revenue in the period, in their order, then «غير محدد» [Q8 (a)].
    expect(report.rows.map((r: { key: string }) => r.key)).toEqual([
      'cleaningContract',
      'destruction',
      'scrap',
      'unspecified',
    ]);
    const row = (key: string) => report.rows.find((r: { key: string }) => r.key === key);
    expect(row('scrap')).toMatchObject({
      serviceAr: SALES_SERVICE_TYPE_AR.scrap,
      targetHalalas: 40_000_00,
      targetMonthsEntered: 1,
      actualHalalas: scrap,
      achievementBp: Math.round((scrap * 10_000) / 40_000_00),
      evidenceLink: '/sales/achieved?period=2025-Q1&serviceType=scrap',
    });
    // A target and no sale is a row at zero; a sale and no target has no target and no percentage — «—», never 0%.
    expect(row('cleaningContract')).toMatchObject({
      targetHalalas: 20_000_00,
      actualHalalas: 0,
      achievementBp: 0,
    });
    expect(row('destruction')).toMatchObject({
      targetHalalas: null,
      actualHalalas: destruction,
      achievementBp: null,
    });
    expect(row('unspecified')).toMatchObject({
      serviceAr: 'غير محدد',
      targetHalalas: null,
      actualHalalas: plain,
      achievementBp: null,
      evidenceLink: '/sales/achieved?period=2025-Q1&noService=1',
    });
    // «موقع الشاهد» opens the invoices and notes behind each figure, and their net before VAT is the row's actual.
    for (const r of [...report.rows, report.total] as {
      key: string;
      actualHalalas: number;
      evidenceLink: string;
    }[]) {
      const docs = await as(t.mgr).get(
        r.evidenceLink.replace('/sales/achieved', '/sales/management/achieved'),
      );
      expect(docs.status, r.evidenceLink).toBe(200);
      expect(docs.body.netHalalas, r.key).toBe(r.actualHalalas);
      expect(
        docs.body.items.reduce((a: number, d: { subtotalHalalas: number }) => a + d.subtotalHalalas, 0),
        r.key,
      ).toBe(r.actualHalalas);
    }
    // The total: the rows add up to Finance's revenue of the period; with no department target, the sum of the rows'.
    expect(report.total).toMatchObject({
      key: 'total',
      actualHalalas: scrap + plain + destruction,
      targetHalalas: 60_000_00,
      targetSource: 'rows',
      rowsTargetHalalas: 60_000_00,
      targetsDiffer: false,
      achievementBp: Math.round(((scrap + plain + destruction) * 10_000) / 60_000_00),
      evidenceLink: '/sales/achieved?period=2025-Q1',
    });
    // The department's own target, once entered, is the total's — and the difference from the rows' sum is marked.
    expect(
      (await as(t.mgr).post('/sales/management/targets', departmentTarget('2025-01', 90_000_00))).status,
    ).toBe(201);
    expect((await read('mgr', 'period=2025-Q1')).total).toMatchObject({
      targetHalalas: 90_000_00,
      targetMonthsEntered: 1,
      targetSource: 'department',
      rowsTargetHalalas: 60_000_00,
      targetsDiffer: true,
    });
    // One month of it, and the same quarter asked as a range.
    const february = await read('mgr', 'period=2025-02');
    expect(february.rows.map((r: { key: string }) => r.key)).toEqual(['cleaningContract', 'unspecified']);
    expect(february.total).toMatchObject({
      actualHalalas: plain,
      targetHalalas: 20_000_00,
      targetSource: 'rows',
    });
    expect((await read('mgr', 'from=2025-01&to=2025-03')).total.actualHalalas).toBe(
      scrap + plain + destruction,
    );
    // A period with nothing: no rows, no target, a total of zero.
    const empty = await read('mgr', 'period=2024-Q4');
    expect(empty.rows).toEqual([]);
    expect(empty.total).toMatchObject({
      actualHalalas: 0,
      targetHalalas: null,
      achievementBp: null,
      targetSource: null,
    });

    // Readers [Q11 (a)]: the Sales manager and the executive. The executive reads and does not write the notes.
    const ceo = await read('ceo', 'period=2025-Q1');
    expect(ceo.canWriteNotes).toBe(false);
    expect(ceo.total.actualHalalas).toBe(scrap + plain + destruction);
    for (const who of ['reem', 'majed', 'lama'] as const)
      expect((await as(t[who]).get('/sales/management/performance?period=2025-Q1')).status, who).toBe(403);

    // The sheet and the printable page: the same rows through the export builder, for whole months only.
    expect(SALES_REPORTS.some((r) => r.code === 'performance')).toBe(true);
    const sheet = (who: keyof typeof t, filters: object) =>
      as(t[who]).post('/export', {
        resource: R('performance'),
        fields: ['service', 'target', 'targetMonths', 'actual', 'achievementBp'],
        filters,
        format: 'preview',
      });
    const quarterDays = { from: '2025-01-01', to: '2025-03-31' };
    for (const who of ['mgr', 'ceo'] as const) {
      const res = await sheet(who, quarterDays);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.rows).toEqual([
        [SALES_SERVICE_TYPE_AR.cleaningContract, 20_000, '1 من 3', 0, 0],
        [SALES_SERVICE_TYPE_AR.destruction, '', '', destruction / 100, ''],
        [
          SALES_SERVICE_TYPE_AR.scrap,
          40_000,
          '1 من 3',
          scrap / 100,
          Math.round((scrap * 10_000) / 40_000_00) / 100,
        ],
        ['غير محدد', '', '', plain / 100, ''],
        [
          'الإجمالي',
          90_000,
          '1 من 3',
          (scrap + plain + destruction) / 100,
          Math.round(((scrap + plain + destruction) * 10_000) / 90_000_00) / 100,
        ],
      ]);
    }
    expect((await sheet('reem', quarterDays)).status).toBe(403);
    expect((await sheet('mgr', { from: '2025-01-10', to: '2025-03-31' })).status).toBe(400);
    expect((await sheet('mgr', { from: '2025-01-01', to: '2025-03-30' })).status).toBe(400);
    expect((await sheet('mgr', { ...quarterDays, serviceType: 'scrap' })).status).toBe(400);
  });

  it('the notes are versions: each save is added with its author and time, and only the Sales manager writes', async () => {
    const ctx = await setup();
    const { t } = ctx;
    await invoiceOn(ctx, 1, '2025-01-15', 'R2-NOTE', 'scrap');
    const save = (who: keyof typeof t, body: object) =>
      as(t[who]).post('/sales/management/performance/notes', body);
    const note = { period: '2025-01', rowKey: 'scrap', kind: 'note' };

    // Only the Sales manager writes; the executive reads; a representative has neither.
    for (const who of ['ceo', 'reem', 'majed', 'lama'] as const)
      expect((await save(who, { ...note, text: 'ملاحظة' })).status, who).toBe(403);
    // Nothing to save, a row the period's report does not have, a row or a kind that does not exist.
    expect((await save('mgr', { ...note, text: '   ' })).status).toBe(400);
    expect((await save('mgr', { ...note, rowKey: 'destruction', text: 'ملاحظة' })).status).toBe(400);
    expect((await save('mgr', { ...note, rowKey: 'carbon', text: 'ملاحظة' })).status).toBe(400);
    expect((await save('mgr', { ...note, kind: 'actual', text: '1000' })).status).toBe(400);
    expect(
      (await save('mgr', { rowKey: 'scrap', kind: 'note', text: 'ملاحظة', from: '2025-01' })).status,
    ).toBe(400);
    expect(await SalesReportNote.countDocuments()).toBe(0);

    const first = await save('mgr', { ...note, text: 'تأخر توريد شحنة يناير' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body).toMatchObject({ version: 1, byName: 'sultan', text: 'تأخر توريد شحنة يناير' });
    expect(new Date(first.body.at).getTime()).toBeGreaterThan(Date.now() - 60_000);
    // The same wording again is no new version.
    expect((await save('mgr', { ...note, text: 'تأخر توريد شحنة يناير' })).status).toBe(400);
    const second = await save('mgr', { ...note, text: 'وُرّدت الشحنة في الأسبوع الأخير' });
    expect(second.body).toMatchObject({ version: 2 });
    // The typed reference beside «موقع الشاهد» (Q9, provisional), and a note on the total.
    expect((await save('mgr', { ...note, kind: 'evidence', text: 'ملف المبيعات — يناير' })).status).toBe(201);
    expect((await save('mgr', { ...note, rowKey: 'total', text: 'شهر ضعيف' })).status).toBe(201);

    const report = (await as(t.ceo).get('/sales/management/performance?period=2025-01')).body;
    const scrap = report.rows.find((r: { key: string }) => r.key === 'scrap');
    expect(scrap.note.current).toMatchObject({
      text: 'وُرّدت الشحنة في الأسبوع الأخير',
      version: 2,
      byName: 'sultan',
    });
    // What was read before is still there, under the new version.
    expect(scrap.note.versions.map((v: { text: string; version: number }) => [v.version, v.text])).toEqual([
      [2, 'وُرّدت الشحنة في الأسبوع الأخير'],
      [1, 'تأخر توريد شحنة يناير'],
    ]);
    expect(
      scrap.note.versions.every((v: { at: string; byName: string }) => v.at && v.byName === 'sultan'),
    ).toBe(true);
    expect(scrap.evidence.current.text).toBe('ملف المبيعات — يناير');
    expect(report.total.note.current.text).toBe('شهر ضعيف');

    // An empty text withdraws the wording: a third version, and the first two stay.
    const withdrawn = await save('mgr', { ...note, text: '' });
    expect(withdrawn.body).toMatchObject({ version: 3, text: '' });
    const after = (await as(t.mgr).get('/sales/management/performance?period=2025-01')).body.rows[0];
    expect(after.note.current).toBeNull();
    expect(after.note.versions).toHaveLength(3);
    expect((await save('mgr', { ...note, text: '' })).status).toBe(400);

    // A note belongs to its period: the quarter's is not January's, and the quarter asked as a range is the quarter.
    expect((await save('mgr', { ...note, period: '2025-Q1', text: 'ملاحظة الربع' })).status).toBe(201);
    const read = async (query: string) =>
      (await as(t.mgr).get(`/sales/management/performance?${query}`)).body.rows[0].note.current;
    expect(await read('period=2025-01')).toBeNull();
    expect((await read('period=2025-Q1')).text).toBe('ملاحظة الربع');
    expect((await read('from=2025-01&to=2025-03')).text).toBe('ملاحظة الربع');

    // The sheet carries the wording in force: the typed reference before the automatic one.
    const sheet = await as(t.mgr).post('/export', {
      resource: R('performance'),
      fields: ['service', 'evidence', 'note'],
      filters: { from: '2025-01-01', to: '2025-01-31' },
      format: 'preview',
    });
    expect(sheet.body.rows).toEqual([
      [
        SALES_SERVICE_TYPE_AR.scrap,
        `ملف المبيعات — يناير — مستندات المبيعات المحققة — ${SALES_SERVICE_TYPE_AR.scrap} — من 2025-01-01 إلى 2025-01-31`,
        '',
      ],
      ['الإجمالي', 'مستندات المبيعات المحققة — كل الخدمات — من 2025-01-01 إلى 2025-01-31', 'شهر ضعيف'],
    ]);

    // Six saves, six rows, six audit entries; nothing edits or deletes a version.
    expect(await SalesReportNote.countDocuments()).toBe(6);
    expect(await AuditLog.countDocuments({ resource: 'sales.report_notes' })).toBe(6);
    expect(await AuditLog.countDocuments({ resource: 'sales.report_notes', action: 'create' })).toBe(4);
    const id = first.body._id as string;
    for (const method of ['put', 'patch', 'delete'] as const)
      for (const path of ['/sales/management/performance/notes', `/sales/management/performance/notes/${id}`])
        expect(
          (await request(app())[method](`/api/v1${path}`).set(auth(t.mgr)).send({ text: 'x' })).status,
        ).toBe(404);
    expect((await SalesReportNote.findById(id).lean())?.text).toBe('تأخر توريد شحنة يناير');
  });
});
