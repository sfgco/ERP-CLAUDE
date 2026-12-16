import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { SALES_SERVICE_TYPE_AR } from '@eayni/shared';
import { auth, testApp } from '../../test/helpers';
import { setup, soldAndInvoiced, upload } from '../../test/salesFixtures';
import type { AuthedRequest } from '../../core/http/context';
import { periodDays } from '../../core/kpi/service';
import { User } from '../../core/auth/model';
import { Lead } from '../crm/model';
import { Invoice } from '../finance/invoices.model';
import { salesCellActual } from './management.service';

/**
 * Sales review, slice R10 — the representative's view [SAL §11, §11.1, §13, §15; DECISIONS §20, §30 Q4, §42]. Every
 * customer, number and amount here is invented.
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
const due = () => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

/** A note on an issued invoice: prepared by Finance staff, approved by the Finance manager, issued with the program's file. */
async function issuedNote(ctx: Ctx, invoiceId: string, body: object, externalNumber: string) {
  const { t } = ctx;
  const n = await as(t.shahad).post(`/finance/invoices/${invoiceId}/notes`, body);
  expect(n.status, JSON.stringify(n.body)).toBe(201);
  expect(
    (await as(t.abdulaziz).post(`/finance/invoices/${n.body._id}/other-decision`, { decision: 'approve' }))
      .status,
  ).toBe(200);
  const issued = await as(t.shahad).post(`/finance/invoices/${n.body._id}/issue`, {
    externalNumber,
    issueDateTime: new Date(Date.now() - 30_000).toISOString(),
    dueDate: due(),
    pdfAttachmentId: await upload(t.shahad, `${externalNumber}.pdf`),
  });
  expect(issued.status, JSON.stringify(issued.body)).toBe(200);
  return issued.body as { _id: string; number: string; subtotalHalalas: number };
}

/** reem's month: two invoices (2 tons and 1 ton of cardboard), a partial credit note on the first, a debit note on the second. */
async function monthWithNotes(ctx: Ctx) {
  const a = await soldAndInvoiced(ctx, { tons: 2, externalNumber: 'PRG-R10-A' }); // 120,000.00 before VAT
  const b = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-R10-B' }); // 60,000.00
  // The fixture's sale has no service request behind it; the second invoice is given a service so one can be followed
  // (a note takes its invoice's service and employee when Finance prepares it).
  await Invoice.updateOne({ _id: b.invoice._id }, { $set: { serviceType: SERVICE } });
  const credit = await issuedNote(
    ctx,
    a.invoice._id,
    {
      docType: 'credit_note',
      reason: 'خطأ في السعر',
      lines: [{ descriptionAr: 'كرتون', unit: 'ton', quantity: 1, unitPriceHalalas: 10_000_00 }],
    },
    'PRG-R10-CN',
  );
  // A debit note whose line names no price-list item: counted in the total and in its service, placed on no material.
  const debit = await issuedNote(
    ctx,
    b.invoice._id,
    {
      docType: 'debit_note',
      reason: 'رسوم نقل إضافية',
      lines: [{ descriptionAr: 'رسوم نقل', unit: 'piece', quantity: 1, unitPriceHalalas: 1_200_00 }],
    },
    'PRG-R10-DN',
  );
  return { period: a.period, a: a.invoice, b: b.invoice, credit, debit };
}
const SERVICE = 'containerSale' as const;
const INVOICED = 180_000_00;
const NET = INVOICED - 10_000_00 + 1_200_00; // invoices less the credit note plus the debit note, before VAT
const NET_OF_SERVICE = 60_000_00 + 1_200_00; // the second invoice and its debit note

describe('Sales R10 — one figure for «المحقق» [SAL §11, §11.1, §13; DECISIONS §30 Q4, §42]', () => {
  it('a month with a credit note and a debit note: the achieved amount is Finance’s revenue on the KPI board, the targets, the dashboard, what Governance reads and the reports', async () => {
    const ctx = await setup();
    const { t, u } = ctx;
    const { period, credit, debit } = await monthWithNotes(ctx);
    const reem = String(u.reem._id);
    for (const target of [
      { period, scope: 'user', userId: reem, value: 250_000_00 },
      { period, scope: 'department', value: 400_000_00 },
      { period, scope: 'user', userId: reem, metric: 'quantity', value: 5000 },
      {
        period,
        scope: 'user',
        userId: reem,
        dimension: 'material',
        dimensionKey: ctx.cardboardId,
        value: 200_000_00,
      },
      { period, scope: 'user', userId: reem, dimension: 'service', dimensionKey: SERVICE, value: 100_000_00 },
    ])
      expect((await as(t.mgr).post('/sales/management/targets', target)).status).toBe(201);

    // «مؤشرات الأداء» — reem's own, and the manager's read of her: the one figure.
    for (const who of [
      as(t.reem).get(`/sales/management/kpi?period=${period}`),
      as(t.mgr).get(`/sales/management/kpi?period=${period}&userId=${reem}`),
    ]) {
      const kpi = await who;
      expect(kpi.status, JSON.stringify(kpi.body)).toBe(200);
      expect(kpi.body.board.achieved.value).toBe(NET);
      expect(kpi.body.board.remaining.value).toBe(250_000_00 - NET);
      // Tons and the material figures stay on the invoice lines; the notes are said beside them, not placed.
      expect(kpi.body.kpis.find((k: { code: string }) => k.code === 'sales.tons_sold').actual).toBe(3000);
      expect(kpi.body.materials).toEqual([
        expect.objectContaining({ nameAr: 'كرتون', kg: 3000, revenueHalalas: INVOICED }),
      ]);
      expect(kpi.body.notesHalalas).toBe(NET - INVOICED);
    }
    const board = (await as(t.reem).get(`/sales/management/kpi?period=${period}`)).body.board;
    // One service: its invoice and the debit note on it.
    expect(
      (await as(t.reem).get(`/sales/management/kpi?period=${period}&serviceType=${SERVICE}`)).body.board
        .achieved.value,
    ).toBe(NET_OF_SERVICE);

    // «المستهدفات» — the manager's list and reem's own.
    for (const tok of [t.mgr, t.reem]) {
      const targets = await as(tok).get(`/sales/management/targets?period=${period}`);
      expect(targets.status).toBe(200);
      const row = (f: (r: Record<string, unknown>) => boolean) =>
        targets.body.items.find((r: Record<string, unknown>) => r.userId === reem && f(r));
      const total = row((r) => r.dimension === 'none' && r.metric === 'revenue');
      expect(total).toMatchObject({ achieved: NET, achievementBp: board.achievementBp.value, met: false });
      expect(total.achievedLink).toBe(board.achieved.link);
      // Not changed: kilograms and the revenue of one material come from invoice lines and open no documents list.
      expect(row((r) => r.metric === 'quantity')).toMatchObject({ achieved: 3000 });
      expect(row((r) => r.metric === 'quantity').achievedLink).toBeUndefined();
      expect(row((r) => r.dimension === 'material')).toMatchObject({ achieved: INVOICED });
      // A note that names no item is counted in its service.
      expect(row((r) => r.dimension === 'service')).toMatchObject({
        achieved: NET_OF_SERVICE,
        achievedLink: `/sales/achieved?period=${period}&userId=${reem}&serviceType=${SERVICE}`,
      });
      if (tok === t.mgr)
        expect(
          targets.body.items.find((r: Record<string, unknown>) => r.scope === 'department'),
        ).toMatchObject({ achieved: NET });
    }

    // «لوحة تحكم المبيعات» — the cards and the row of «مؤشرات الموظفين».
    const dash = await as(t.mgr).get(`/sales/management/dashboard?period=${period}`);
    expect(dash.status, JSON.stringify(dash.body)).toBe(200);
    expect(dash.body.sales.achieved.value).toBe(NET);
    const emp = dash.body.employees.find((e: { userId: string }) => e.userId === reem);
    expect(emp).toMatchObject({
      achieved: NET,
      target: 250_000_00,
      achievementBp: board.achievementBp.value,
    });
    expect(emp.links.achieved).toBe(board.achieved.link);
    expect(
      dash.body.employees.find((e: { userId: string }) => e.userId === String(u.majed._id)).achieved,
    ).toBe(0);

    // What Governance and the other readers of the one target store get from Sales.
    const reader = {
      auth: { user: await User.findById(u.mgr._id), roleCodes: ['employee'] },
    } as unknown as AuthedRequest;
    expect(await salesCellActual(reader, { period, scope: 'user', userId: reem })).toBe(NET);
    expect(await salesCellActual(reader, { period, scope: 'department' })).toBe(NET);
    expect(await salesCellActual(reader, { period, scope: 'user', userId: String(u.majed._id) })).toBe(0);
    expect(await salesCellActual(reader, { period, scope: 'user', userId: reem, metric: 'quantity' })).toBe(
      3000,
    );
    expect(
      await salesCellActual(reader, {
        period,
        scope: 'department',
        dimension: 'material',
        dimensionKey: ctx.cardboardId,
      }),
    ).toBe(INVOICED);

    // The reports [SAL §12]: revenue before VAT is the same figure, split by month, service, employee and classification.
    const { from, to } = periodDays(period);
    const report = async (code: string, fields: string[], filters: object = {}) => {
      const res = await as(t.mgr).post('/export', {
        resource: R(code),
        fields,
        filters: { from, to, ...filters },
        format: 'preview',
      });
      expect(res.status, `${code} ${JSON.stringify(res.body)}`).toBe(200);
      return res.body.rows as (string | number)[][];
    };
    const sum = (rows: (string | number)[][], i: number) =>
      Math.round(rows.reduce((s, r) => s + (Number(r[i]) || 0), 0) * 100);
    const byMonth = await report(
      'sales_by_period',
      ['period', 'invoices', 'subtotal', 'vat', 'total', 'kg'],
      { granularity: 'month' },
    );
    expect(byMonth).toEqual([[period, 2, NET / 100, (NET * 0.15) / 100, (NET * 1.15) / 100, 3]]);
    expect(sum(await report('sales_by_period', ['period', 'subtotal'], { granularity: 'day' }), 1)).toBe(NET);
    // By service: the debit note is counted in its invoice's service; the notes are no invoices.
    expect(await report('revenue_by_service', ['service', 'invoices', 'subtotal'])).toEqual([
      ['غير محدد', 1, (NET - NET_OF_SERVICE) / 100],
      [SALES_SERVICE_TYPE_AR[SERVICE], 1, NET_OF_SERVICE / 100],
    ]);
    expect(
      await report('revenue_by_service', ['service', 'invoices', 'subtotal'], { serviceType: SERVICE }),
    ).toEqual([[SALES_SERVICE_TYPE_AR[SERVICE], 1, NET_OF_SERVICE / 100]]);
    expect(sum(await report('customers_by_classification', ['classification', 'revenue']), 1)).toBe(NET);
    const employees = await report('employees', ['employee', 'achieved', 'target', 'achievementBp']);
    expect(employees.find((r) => r[0] === 'reem')).toEqual([
      'reem',
      NET / 100,
      250_000,
      board.achievementBp.value / 100,
    ]);
    expect(employees.find((r) => r[0] === 'majed')?.[1]).toBe(0);
    // By material: the invoice lines as before, and the notes under them as not placed — the report adds up to the figure.
    const byMaterial = await report('revenue_by_material', ['material', 'kg', 'revenue', 'invoices']);
    expect(byMaterial).toEqual([
      ['كرتون', 3, INVOICED / 100, 2],
      ['إشعارات دائنة ومدينة — غير موزعة على المواد', '', (NET - INVOICED) / 100, 2],
    ]);
    expect(sum(byMaterial, 2)).toBe(NET);
    expect(await report('quantities', ['material', 'kg'])).toEqual([['كرتون', 3]]);
    // One employee's report is his figure; another's is empty.
    expect(
      sum(
        await report('sales_by_period', ['period', 'subtotal'], {
          granularity: 'month',
          ownerUserId: String(u.majed._id),
        }),
        1,
      ),
    ).toBe(0);

    // «مستندات المبيعات المحققة»: the figure opens the invoices and the notes it is made of, and they add up to it.
    expect(board.achieved.link).toBe(`/sales/achieved?period=${period}&userId=${reem}`);
    for (const who of [
      as(t.reem).get(`/sales/management/achieved?period=${period}`),
      as(t.mgr).get(`/sales/management/achieved?period=${period}&userId=${reem}`),
      as(t.mgr).get(`/sales/management/achieved?period=${period}`),
      as(t.ceo).get(`/sales/management/achieved?period=${period}`),
    ]) {
      const docs = await who;
      expect(docs.status, JSON.stringify(docs.body)).toBe(200);
      expect(docs.body.netHalalas).toBe(NET);
      const items = docs.body.items as {
        kind: string;
        number: string;
        subtotalHalalas: number;
        link: string;
      }[];
      expect(items.map((i) => i.kind).sort()).toEqual(['credit_note', 'debit_note', 'invoice', 'invoice']);
      expect(items.reduce((s, i) => s + i.subtotalHalalas, 0)).toBe(NET);
      expect(items.find((i) => i.kind === 'credit_note')).toMatchObject({
        number: credit.number,
        subtotalHalalas: -10_000_00,
        link: `/sales/invoices/${credit._id}`,
      });
      expect(items.find((i) => i.kind === 'debit_note')).toMatchObject({
        number: debit.number,
        subtotalHalalas: 1_200_00,
      });
    }
    // Another representative gets his own documents whatever employee he asks for; outside Sales the list is refused.
    const majed = await as(t.majed).get(`/sales/management/achieved?period=${period}&userId=${reem}`);
    expect(majed.body).toMatchObject({ items: [], netHalalas: 0, userId: String(u.majed._id) });
    for (const tok of [t.shahad, t.lama])
      expect((await as(tok).get(`/sales/management/achieved?period=${period}`)).status).toBe(403);
    // One service: its documents only; a service that sold nothing has none.
    const ofService = await as(t.mgr).get(
      `/sales/management/achieved?period=${period}&serviceType=${SERVICE}`,
    );
    expect(ofService.body.netHalalas).toBe(NET_OF_SERVICE);
    expect(ofService.body.items.map((i: { kind: string }) => i.kind).sort()).toEqual([
      'debit_note',
      'invoice',
    ]);
    expect(
      (await as(t.mgr).get(`/sales/management/achieved?period=${period}&serviceType=destruction`)).body,
    ).toMatchObject({ items: [], netHalalas: 0 });
    expect((await as(t.mgr).get('/sales/management/achieved?period=2026-13')).status).toBe(400);
  });
});

describe('Sales R10 — a filter the caller asks for never replaces his scope [SAL §15; DECISIONS §42]', () => {
  it('a representative who asks for a colleague by `ownerUserId` gets nothing of hers on customers, opportunities, the pipeline, quotes and leads; the manager’s same filter works', async () => {
    const ctx = await setup();
    const { t, u, depts } = ctx;
    await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-R10-OWN' }); // reem: a customer, an opportunity, a quote
    await Lead.create({
      number: 'LED-R10-1',
      customerName: 'مطعم تجريبي',
      interest: 'عقد نظافة',
      targetDepartment: 'sales',
      targetDepartmentId: depts.sales,
      referredByUserId: u.mgr._id,
      assigneeUserId: u.reem._id,
      assignedAt: new Date(),
      state: 'referred',
    });
    const reem = String(u.reem._id);
    const lists = [
      `/crm/customers?ownerUserId=${reem}`,
      `/sales/opportunities?ownerUserId=${reem}`,
      `/sales/quotes?ownerUserId=${reem}`,
      `/crm/leads?assigneeUserId=${reem}`,
      // With a search as well: the search and the asked owner are both added, neither replaces the other.
      `/crm/customers?ownerUserId=${reem}&q=${encodeURIComponent('شركة')}`,
    ];
    for (const path of lists) {
      // The manager filters by employee, as the dashboard's links do.
      const mine = await as(t.mgr).get(path);
      expect(mine.status, path).toBe(200);
      if (!path.includes('&q=')) expect(mine.body.total, path).toBeGreaterThan(0);
      expect(
        mine.body.items.every(
          (r: { ownerUserId?: string; assigneeUserId?: string }) =>
            (r.ownerUserId ?? r.assigneeUserId) === reem,
        ),
        path,
      ).toBe(true);
      // majed has nothing: reem's id in the address must not open her list to him.
      const his = await as(t.majed).get(path);
      expect(his.status, path).toBe(200);
      expect(his.body.total, path).toBe(0);
      expect(his.body.items, path).toEqual([]);
      // reem herself reads the same rows whether she names herself or not.
      const hers = await as(t.reem).get(path);
      expect(hers.body.total, path).toBe(mine.body.total);
    }
    // The pipeline's columns: nothing of reem's for majed, her one opportunity for the manager who filters by her.
    const count = (b: { stages: Record<string, { count: number }> }) =>
      Object.values(b.stages).reduce((n, s) => n + s.count, 0);
    expect(count((await as(t.majed).get(`/sales/opportunities/pipeline?ownerUserId=${reem}`)).body)).toBe(0);
    expect(count((await as(t.mgr).get(`/sales/opportunities/pipeline?ownerUserId=${reem}`)).body)).toBe(1);
    expect(
      count((await as(t.mgr).get(`/sales/opportunities/pipeline?ownerUserId=${String(u.majed._id)}`)).body),
    ).toBe(0);
  });
});
