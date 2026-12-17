import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { SALES_SERVICE_TYPE_AR } from '@eayni/shared';
import { auth, testApp } from '../../test/helpers';
import { setup, soldAndInvoiced, upload } from '../../test/salesFixtures';
import type { AuthedRequest } from '../../core/http/context';
import { periodDays } from '../../core/kpi/service';
import { User } from '../../core/auth/model';
import { CalendarEvent } from '../../core/calendar/model';
import { Notification } from '../../core/notifications/model';
import { Task } from '../../core/tasks/model';
import { getSetting } from '../../core/settings/service';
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

describe('Sales R10 — what a representative is sent [SAL §8.3, §11.1, §13, §15; DECISIONS §42 Q35–Q37, Q43]', () => {
  it('his own sales once beside his target, its last change, his tasks and meetings — and no department total, no spending, no employees group; the manager keeps them', async () => {
    const ctx = await setup();
    const { t, u } = ctx;
    const reem = String(u.reem._id);
    // majed's customer and sale, so the department's total differs from reem's own.
    const hers = await soldAndInvoiced(ctx, { tons: 2, externalNumber: 'PRG-R10-V1' });
    const period = hers.period;
    const other = await as(t.majed).post('/crm/customers', {
      nameAr: 'مصنع تجريبي للورق',
      source: 'field_visits',
      phone: '0500000001',
    });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    await soldAndInvoiced(
      { ...ctx, t: { ...t, reem: t.majed }, customerId: other.body._id },
      { tons: 3, externalNumber: 'PRG-R10-V2' },
    );
    // Three tons for majed: no figure of reem's own (her price per ton is 60,000.00) can equal his by chance.
    const OWN = 120_000_00;
    const MAJED = 180_000_00;
    const DEPARTMENT = OWN + MAJED;
    const DEPARTMENT_TARGET = 400_000_00;

    // The manager sets her target, then changes it with a reason: the notice opens «مؤشرات الأداء».
    const target = { period, scope: 'user', userId: reem };
    expect((await as(t.mgr).post('/sales/management/targets', { ...target, value: 200_000_00 })).status).toBe(
      201,
    );
    expect(
      (
        await as(t.mgr).post('/sales/management/targets', {
          ...target,
          value: 150_000_00,
          reason: 'إعادة توزيع المستهدف',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await as(t.mgr).post('/sales/management/targets', {
          period,
          scope: 'department',
          value: DEPARTMENT_TARGET,
        })
      ).status,
    ).toBe(201);
    const notices = await Notification.find({ userId: u.reem._id, type: 'sales.target.changed' }).lean();
    expect(notices).toHaveLength(2);
    for (const n of notices) expect(n.link).toBe(`/sales/kpi?period=${period}`);

    // One open task and one scheduled meeting of hers in the month; one of each for majed.
    const inMonth = new Date(`${periodDays(period).from}T09:00:00+03:00`);
    for (const [who, n] of [
      [u.reem, 1],
      [u.majed, 2],
    ] as const) {
      await Task.create({
        number: `TSK-R10-${n}`,
        title: 'متابعة عرض سعر',
        assignerId: u.mgr._id,
        assigneeId: who._id,
        departmentId: ctx.depts.sales,
        status: 'in_progress',
      });
      await CalendarEvent.create({
        number: `EVT-R10-${n}`,
        title: 'اجتماع مع عميل',
        type: 'meeting',
        status: 'scheduled',
        startAt: inMonth,
        endAt: new Date(inMonth.getTime() + 3_600_000),
        ownerId: who._id,
      });
    }

    // «مؤشرات الأداء» — hers, whatever employee she asks for.
    for (const path of [
      `/sales/management/kpi?period=${period}`,
      `/sales/management/kpi?period=${period}&userId=${u.majed._id}`,
    ]) {
      const kpi = await as(t.reem).get(path);
      expect(kpi.status, JSON.stringify(kpi.body)).toBe(200);
      expect(kpi.body.kpis.map((k: { code: string }) => k.code)).toEqual([
        'sales.tons_sold',
        'sales.quote_conversion',
        'sales.avg_price_per_ton',
        'sales.avg_collection_days',
      ]);
      expect(kpi.body.board.revenue).toBeUndefined();
      expect(kpi.body.board.achieved.value).toBe(OWN);
      // Her target is on this page: the cell opens no other list.
      expect(kpi.body.board.monthlyTarget).toEqual({ value: 150_000_00, monthsEntered: 1, months: 1 });
      expect(kpi.body.board.remaining.value).toBe(150_000_00 - OWN);
      expect(kpi.body.board.openTasks).toEqual({ value: 1, link: `/sales/tasks?assigneeId=${reem}` });
      expect(kpi.body.board.scheduledMeetings).toEqual({ value: 1 });
      expect(kpi.body.targetChange).toMatchObject({
        reason: 'إعادة توزيع المستهدف',
        byName: u.mgr.displayNameAr,
        version: 2,
        withdrawn: false,
      });
    }
    // A month with no target of hers: no value, not a zero, and no change to tell.
    const empty = await as(t.reem).get('/sales/management/kpi?period=2031-01');
    expect(empty.body.board.monthlyTarget.value).toBeNull();
    expect(empty.body.board.remaining.value).toBeNull();
    expect(empty.body.targetChange).toBeNull();

    // «لوحة تحكم المبيعات» — no budget block, no employees group, no card of the department's revenue.
    const dash = await as(t.reem).get(`/sales/management/dashboard?period=${period}`);
    expect(dash.status, JSON.stringify(dash.body)).toBe(200);
    expect(dash.body.budget).toBeUndefined();
    expect(dash.body.employees).toBeUndefined();
    expect(dash.body.sales.revenue).toBeUndefined();
    expect(dash.body.sales.achieved.value).toBe(OWN);
    expect(dash.body.sales.monthlyTarget).toEqual({
      value: 150_000_00,
      monthsEntered: 1,
      months: 1,
      link: `/sales/kpi?period=${period}`,
    });
    expect(dash.body.kpis.map((k: { code: string }) => k.code)).not.toContain('sales.revenue');

    // Nothing she is sent holds the department's total, a colleague's sales, the department's target or a spending
    // figure — on the home, the dashboard, the KPI page and her targets.
    const numbers = (
      v: unknown,
      keys: string[] = [],
      out: number[] = [],
    ): { keys: string[]; out: number[] } => {
      if (typeof v === 'number') out.push(v);
      else if (Array.isArray(v)) v.forEach((x) => numbers(x, keys, out));
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) {
          keys.push(k);
          numbers(x, keys, out);
        }
      return { keys, out };
    };
    for (const path of [
      '/sales/home',
      `/sales/management/dashboard?period=${period}`,
      `/sales/management/kpi?period=${period}`,
      `/sales/management/targets?period=${period}`,
    ]) {
      const res = await as(t.reem).get(path);
      expect(res.status, path).toBe(200);
      const { keys, out } = numbers(res.body);
      for (const n of [DEPARTMENT, MAJED, DEPARTMENT_TARGET]) expect(out, `${path} ${n}`).not.toContain(n);
      expect(
        keys.filter((k) => /budget|spent|employees/i.test(k)),
        path,
      ).toEqual([]);
    }
    // The reports and the export builder stay refused to her.
    expect((await as(t.reem).get('/export/resources')).status).toBe(403);
    expect(
      (
        await as(t.reem).post('/export', {
          resource: R('sales_by_period'),
          fields: ['period', 'subtotal'],
          filters: {},
          format: 'preview',
        })
      ).status,
    ).toBe(403);

    // The manager keeps all of it: the department's card, the employees group and the read-only budget block.
    const mgrKpi = await as(t.mgr).get(`/sales/management/kpi?period=${period}`);
    expect(mgrKpi.body.kpis[0]).toMatchObject({
      code: 'sales.revenue',
      actual: DEPARTMENT,
      target: DEPARTMENT_TARGET,
    });
    expect(mgrKpi.body.board.revenue.value).toBe(DEPARTMENT);
    expect(mgrKpi.body.board.monthlyTarget.link).toBe(`/sales/targets?period=${period}`);
    // The two counts are one employee's: none for the whole department, hers when the manager picks her.
    expect(mgrKpi.body.board.openTasks).toBeUndefined();
    const picked = await as(t.mgr).get(`/sales/management/kpi?period=${period}&userId=${reem}`);
    expect(picked.body.board.openTasks.value).toBe(1);
    expect(picked.body.board.scheduledMeetings.value).toBe(1);
    expect(picked.body.targetChange).toMatchObject({ version: 2, reason: 'إعادة توزيع المستهدف' });
    // Someone outside Sales: no count of his tasks is told.
    const outside = await as(t.mgr).get(`/sales/management/kpi?period=${period}&userId=${u.lama._id}`);
    expect(outside.status).toBe(200);
    expect(outside.body.board.openTasks).toBeUndefined();
    const mgrDash = await as(t.mgr).get(`/sales/management/dashboard?period=${period}`);
    expect(mgrDash.body.budget).toMatchObject({ revenueHalalas: DEPARTMENT, budgetsAvailable: false });
    expect(mgrDash.body.sales.revenue.value).toBe(DEPARTMENT);
    expect(mgrDash.body.employees.map((e: { userId: string }) => e.userId)).toEqual(
      expect.arrayContaining([reem, String(u.majed._id)]),
    );
  });
});

describe('Sales R10 — the customers list filtered by «الفرص البيعية» [SAL §4.2, §15; DECISIONS §42 Q38]', () => {
  it('«له فرصة مفتوحة» and the stage answer with the customers of the opportunities the caller sees, inside his scope and beside his other filters', async () => {
    const ctx = await setup();
    const { t, u } = ctx;
    const customer = async (tok: string, nameAr: string, phone: string, opportunity?: string) => {
      const res = await as(tok).post('/crm/customers', {
        nameAr,
        source: 'field_visits',
        phone,
        ...(opportunity ? { opportunity: { title: opportunity } } : {}),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return String(res.body._id);
    };
    const ids = async (tok: string, query: string) => {
      const res = await as(tok).get(`/crm/customers?limit=100&${query}`);
      expect(res.status, `${query} ${JSON.stringify(res.body)}`).toBe(200);
      expect(res.body.total).toBe(res.body.items.length);
      return (res.body.items as { _id: string }[]).map((c) => String(c._id)).sort();
    };
    // reem: the fixture's customer has one open opportunity; one customer with none; one whose only opportunity is
    // lost; one with two open opportunities. majed: one customer with an open opportunity.
    const withOpen = ctx.customerId;
    const none = await customer(t.reem, 'مؤسسة تجريبية للخدمات', '0500000002');
    const lost = await customer(t.reem, 'مطعم تجريبي للوجبات', '0500000003', 'عقد نظافة');
    const twice = await customer(t.reem, 'مدرسة تجريبية أهلية', '0500000004', 'حاويات فرز');
    const his = await customer(t.majed, 'مصنع تجريبي للبلاستيك', '0500000005', 'توريد بلاستيك');
    expect(
      (await as(t.reem).post('/sales/opportunities', { customerId: twice, title: 'عقد فرز سنوي' })).status,
    ).toBe(201);
    const lostOpportunity = (await as(t.reem).get(`/sales/opportunities?customerId=${lost}`)).body.items[0];
    const moved = await as(t.reem).post(`/sales/opportunities/${lostOpportunity._id}/stage`, {
      stage: 'lost',
      lostReason: (await getSetting('sales.lossReasons')).find((r: string) => !r.startsWith('أخرى')),
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);

    // «له فرصة مفتوحة»: the customers of the open opportunities she sees in «الفرص البيعية» — each once.
    const open = await as(t.reem).get('/sales/opportunities?open=true&limit=100');
    expect(open.body.total).toBe(3);
    const customersOfOpen = [
      ...new Set((open.body.items as { customerId: string }[]).map((o) => String(o.customerId))),
    ].sort();
    expect(await ids(t.reem, 'hasOpenOpportunity=true')).toEqual(customersOfOpen);
    expect(customersOfOpen).toEqual([withOpen, twice].sort());
    // The stage: lost is not open; the two together ask for an open opportunity at that stage.
    expect(await ids(t.reem, 'opportunityStage=lost')).toEqual([lost]);
    expect(await ids(t.reem, 'opportunityStage=new')).toEqual([withOpen, twice].sort());
    expect(await ids(t.reem, 'hasOpenOpportunity=true&opportunityStage=new')).toEqual(
      [withOpen, twice].sort(),
    );
    expect(await ids(t.reem, 'hasOpenOpportunity=true&opportunityStage=lost')).toEqual([]);
    // Beside the other filters: the status, the search, and «العملاء المحتملون» (none of these came from a lead).
    expect(await ids(t.reem, 'hasOpenOpportunity=true&status=potential')).toEqual([withOpen, twice].sort());
    expect(await ids(t.reem, 'hasOpenOpportunity=true&status=active')).toEqual([]);
    expect(await ids(t.reem, `hasOpenOpportunity=true&q=${encodeURIComponent('الخليج')}`)).toEqual([
      withOpen,
    ]);
    expect(await ids(t.reem, 'hasOpenOpportunity=true&referredFromCs=true')).toEqual([]);
    // Without the filter the list is as it was: nothing is taken away.
    expect(await ids(t.reem, '')).toEqual([withOpen, none, lost, twice].sort());

    // Inside the caller's scope: majed gets his own, the manager the department's — and one employee's when he asks.
    expect(await ids(t.majed, 'hasOpenOpportunity=true')).toEqual([his]);
    expect(await ids(t.majed, `hasOpenOpportunity=true&ownerUserId=${u.reem._id}`)).toEqual([]);
    expect(await ids(t.mgr, 'hasOpenOpportunity=true')).toEqual([withOpen, twice, his].sort());
    expect(await ids(t.mgr, `hasOpenOpportunity=true&ownerUserId=${u.reem._id}`)).toEqual(
      [withOpen, twice].sort(),
    );
    // A stage that is not one of the eight is refused.
    expect((await as(t.reem).get('/crm/customers?opportunityStage=archived')).status).toBe(400);
  });
});
