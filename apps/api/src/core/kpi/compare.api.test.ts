import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import { auth, testApp } from '../../test/helpers';
import { riyadhPeriod } from './service';
import { setup as salesSetup } from '../../test/salesFixtures';
import { Customer } from '../../modules/crm/model';
import { conversation, csApi, csSetup } from '../../test/csFixtures';
import { CsConversation } from '../../modules/cs/model';
import { opsApi, opsSetup } from '../../test/opsFixtures';
import { finApi, finSetup } from '../../test/financeFixtures';

/**
 * The previous period on the dashboards of Sales, Customer Service, Operations and Finance [DECISIONS §45 Q1, Q2, Q20–Q22;
 * INSIGHTS_PLAN §3.2, slice I3]: the same days of the period before, read with the caller's own scope; «لقطة حالية» on
 * what counts «الآن»; «آخر تحديث» from the server; never a stored copy.
 */
const app = () => testApp();

/** The month before this Riyadh month, and an instant on its first day that is inside the previous window whatever today is. */
function previousMonth() {
  const period = riyadhPeriod();
  const [y, m] = period.split('-').map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  return { period, prev, at: new Date(`${prev}-01T10:00:00+03:00`) };
}

describe('I3 — the previous period on KPI cards [DECISIONS §45]', () => {
  it('Sales: the same days of the month before, each caller in his own scope; «لقطة حالية» on what is open now', async () => {
    const ctx = await salesSetup();
    const { t } = ctx;
    const { period, prev, at } = previousMonth();
    const create = async (token: string, nameAr: string, phone: string) => {
      const res = await request(app())
        .post('/api/v1/crm/customers')
        .set(auth(token))
        .send({ nameAr, source: 'field_visits', phone });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body._id as string;
    };
    // Three customers registered on the 1st of last month: one of reem's, two of majed's.
    const old = [
      await create(t.reem, 'مؤسسة الأفق للتدوير', '0501111101'),
      await create(t.majed, 'شركة النخبة للورق', '0501111102'),
      await create(t.majed, 'مصنع الريادة للكرتون', '0501111103'),
    ];
    await Customer.collection.updateMany(
      { _id: { $in: old.map((id) => new Types.ObjectId(id)) } },
      { $set: { createdAt: at } },
    );

    const mgr = await request(app())
      .get(`/api/v1/sales/management/dashboard?period=${period}`)
      .set(auth(t.mgr));
    expect(mgr.status, JSON.stringify(mgr.body)).toBe(200);
    expect(mgr.headers['cache-control']).toBe('no-store');
    expect(Number.isNaN(Date.parse(mgr.body.computedAt))).toBe(false);
    expect(mgr.body.comparison.current.from).toBe(`${period}-01`);
    expect(mgr.body.comparison.previous.from).toBe(`${prev}-01`);
    // This month: the customer of the setup. Last month: the three — every owner's, for the manager.
    expect(mgr.body.customers.new.value).toBe(1);
    expect(mgr.body.customers.new.compare).toMatchObject({
      previous: 3,
      change: -66.7,
      changeKind: 'pct',
      trend: 'down',
      tone: 'neutral',
    });
    // A representative's previous month is his own too.
    const reem = await request(app())
      .get(`/api/v1/sales/management/dashboard?period=${period}`)
      .set(auth(t.reem));
    expect(reem.status).toBe(200);
    expect(reem.body.customers.new.compare).toMatchObject({
      previous: 1,
      change: 0,
      trend: 'flat',
      tone: 'neutral',
    });
    const majed = await request(app())
      .get(`/api/v1/sales/management/dashboard?period=${period}`)
      .set(auth(t.majed));
    expect(majed.body.customers.new).toMatchObject({
      value: 0,
      compare: { previous: 2, change: -100, trend: 'down' },
    });
    // What counts «الآن» has no past value: no arrow, the mark «لقطة حالية».
    for (const card of [
      mgr.body.customers.total,
      mgr.body.customers.active,
      mgr.body.opportunities.inProgress,
      mgr.body.collection.unpaid,
      mgr.body.collection.overdue,
    ]) {
      expect(card.snapshot).toBe(true);
      expect(card.compare).toBeUndefined();
    }
    // Without Finance's data the money cards and the KPIs have nothing to compare: no arrow.
    expect(mgr.body.sales.achieved.compare).toMatchObject({ trend: null, change: null });
    for (const k of mgr.body.kpis) expect(k.compare, k.code).toMatchObject({ trend: null });
    expect(
      mgr.body.kpis.find((k: { code: string }) => k.code === 'sales.quote_conversion').compare.changeKind,
    ).toBe('points');
    // «مؤشرات الأداء» carries the same comparison on its board.
    const kpi = await request(app()).get(`/api/v1/sales/management/kpi?period=${period}`).set(auth(t.mgr));
    expect(kpi.headers['cache-control']).toBe('no-store');
    expect(kpi.body.board.newCustomers.compare).toMatchObject({ previous: 3 });
    expect(kpi.body.comparison).toEqual(mgr.body.comparison);
  });

  it('Customer Service: the period cards against the same days of the month before; the open ones are «لقطة حالية»', async () => {
    const fx = await csSetup();
    const { prev, at } = previousMonth();
    await csApi(fx.t.arwa).post('/cs/conversations', conversation());
    const older = [
      (await csApi(fx.t.arwa).post('/cs/conversations', conversation())).body._id,
      (await csApi(fx.t.arwa).post('/cs/conversations', conversation({ type: 'complaint' }))).body._id,
    ];
    await CsConversation.collection.updateMany(
      { _id: { $in: older.map((id: string) => new Types.ObjectId(id)) } },
      { $set: { receivedAt: at } },
    );
    const res = await csApi(fx.t.muneera).get('/cs/dashboard');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.comparison.previous.from).toBe(`${prev}-01`);
    expect(Number.isNaN(Date.parse(res.body.computedAt))).toBe(false);
    const card = (key: string) => res.body.cards.find((c: { key: string }) => c.key === key);
    expect(card('incoming')).toMatchObject({
      value: 1,
      compare: { previous: 2, change: -50, trend: 'down', tone: 'neutral' },
    });
    expect(card('complaints')).toMatchObject({
      value: 0,
      compare: { previous: 1, change: -100, trend: 'down', tone: 'neutral' },
    });
    // Nothing last month to compare with: no arrow.
    expect(card('new_customers').compare).toMatchObject({ previous: 0, trend: null });
    expect(card('response_time').compare).toMatchObject({ trend: null });
    for (const key of ['customers', 'open', 'late', 'inactive']) {
      expect(card(key).snapshot, key).toBe(true);
      expect(card(key).compare, key).toBeUndefined();
    }
  });

  it('Operations: a free range against the days just before it; a period not begun has nothing to compare', async () => {
    const fx = await opsSetup();
    const res = await opsApi(fx.t.khalid).get('/ops/dashboard?from=2026-11-05&to=2026-11-14');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.comparison).toEqual({
      current: { from: '2026-11-05', to: '2026-11-14' },
      previous: { from: '2026-10-26', to: '2026-11-04' },
    });
    for (const key of ['incoming', 'completed', 'visitsScheduled', 'visitsDone', 'collections', 'receipts'])
      expect(res.body.cards[key].compare, key).toMatchObject({ trend: null });
    expect(res.body.weights.compare).toMatchObject({ trend: null });
    for (const key of [
      'new',
      'open',
      'waiting',
      'late',
      'containersAvailable',
      'containersInUse',
      'containersMaintenance',
      'vehiclesAvailable',
      'vehiclesBusy',
    ])
      expect(res.body.cards[key].snapshot, key).toBe(true);
    // The dashboard's readers only, as before: field staff are refused.
    expect((await opsApi(fx.t.turki).get('/ops/dashboard?from=2026-11-05&to=2026-11-14')).status).toBe(403);
    const later = await opsApi(fx.t.khalid).get('/ops/dashboard?from=2099-01-01&to=2099-01-31');
    expect(later.body.comparison).toBeNull();
    expect(later.body.cards.incoming.compare).toBeNull();
  });

  it("Finance: the reader's and the department manager's sides, each with its own reach", async () => {
    const fx = await finSetup();
    const res = await finApi(fx.t.shahad).get('/finance/dashboard?from=2026-11-05&to=2026-11-14');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.comparison).toEqual({
      current: { from: '2026-11-05', to: '2026-11-14' },
      previous: { from: '2026-10-26', to: '2026-11-04' },
    });
    const card = (code: string) =>
      (res.body.cards as { code: string; compare?: unknown; snapshot?: boolean }[]).find(
        (c) => c.code === code,
      )!;
    for (const code of ['incoming', 'approved', 'paid', 'revenue', 'expenses'])
      expect(card(code).compare, code).toMatchObject({ trend: null });
    for (const code of ['review', 'incomplete', 'awaiting_payment', 'dues'])
      expect(card(code).snapshot, code).toBe(true);
    expect(card('reports').compare).toBeUndefined();
    // The default period is the month so far, against the same days of the month before.
    const { prev, period } = previousMonth();
    const month = await finApi(fx.t.shahad).get('/finance/dashboard');
    expect(month.body.comparison).toMatchObject({
      current: { from: `${period}-01` },
      previous: { from: `${prev}-01` },
    });
    // A department manager: his department's approved amount is compared; a request's state is «لقطة حالية».
    const dept = await finApi(fx.t.khalid).get('/finance/dashboard?from=2026-11-05&to=2026-11-14');
    expect(dept.status, JSON.stringify(dept.body)).toBe(200);
    expect(dept.body.side).toBe('department');
    const expenses = (dept.body.cards as { code: string; compare?: unknown }[]).find(
      (c) => c.code === 'expenses',
    )!;
    expect(expenses.compare).toMatchObject({ trend: null, changeKind: 'pct' });
    expect((await finApi(fx.t.turki).get('/finance/dashboard')).status).toBe(403);
  });
});
