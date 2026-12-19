import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { riyadhPeriod } from './service';
import { shiftMonthPeriod } from './compare';
import { prcApi, prcSetup } from '../../test/prcFixtures';
import { itApi, itSetup } from '../../test/itFixtures';
import { govApi, govSetup } from '../../test/govFixtures';
import { bdApi, bdSetup, dayFromToday } from '../../test/bdFixtures';
import { HrRequest } from '../../modules/hr/requests.model';
import { ItMaintenance } from '../../modules/it/assets.model';
import { BdRisk } from '../../modules/bd/model';

/**
 * I4 — the previous period on the other dashboards [DECISIONS §45 «I4 built»; INSIGHTS_PLAN §3.2, slice I4]: HR,
 * Procurement's KPI page, IT, Marketing, Sustainability, Governance and Business Development. Each reads the previous
 * window with the same function and the caller's own scope, answers with `Cache-Control: no-store` and «آخر تحديث», marks
 * what counts «الآن», and has nothing to compare for a period not begun.
 */
const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) =>
    request(app())
      .post(`/api/v1${path}`)
      .set(auth(token))
      .send(body ?? {}),
});

/** The month before this Riyadh month, and an instant on its first day that is inside the previous window whatever today is. */
function previousMonth() {
  const period = riyadhPeriod();
  const prev = shiftMonthPeriod(period, -1);
  return { period, prev, at: new Date(`${prev}-01T10:00:00+03:00`) };
}
const freshAnswer = (res: request.Response) => {
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  expect(Number.isNaN(Date.parse(res.body.computedAt))).toBe(false);
};

describe('I4 — the previous period on the other dashboards [DECISIONS §45]', () => {
  it('HR: the requests of the period against the same days of the month before; the cards that count now are named; the direct-manager board is all «لقطة حالية»', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const ops = await makeDepartment('ops', 'التشغيل');
    await makeUser('hr@eayni.local', [{ role: 'employee' }, { role: 'hr_manager' }]);
    await makeUser(
      'dm@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(ops._id) }],
      { departmentId: ops._id },
    );
    const hr = await loginAs('hr@eayni.local');
    const dm = await loginAs('dm@eayni.local');
    const { prev, at } = previousMonth();
    // Two requests submitted and approved on the 1st of last month, one submitted now.
    const now = new Date();
    await HrRequest.collection.insertMany([
      {
        number: 'REQ-2026-99901',
        type: 'leave',
        state: 'approved',
        deletedAt: null,
        createdAt: at,
        closedAt: at,
        decision: { outcome: 'approved', at },
      },
      {
        number: 'REQ-2026-99902',
        type: 'leave',
        state: 'approved',
        deletedAt: null,
        createdAt: at,
        closedAt: at,
        decision: { outcome: 'approved', at },
      },
      {
        number: 'REQ-2026-99903',
        type: 'leave',
        state: 'new',
        deletedAt: null,
        createdAt: now,
        closedAt: now,
      },
    ]);
    const res = await api(hr).get('/hr/dashboard/hr');
    freshAnswer(res);
    expect(res.body.comparison.previous.from).toBe(`${prev}-01`);
    expect(res.body.requestsByState.new).toBe(1);
    expect(res.body.compare['requestsByState.new']).toMatchObject({
      previous: 2,
      change: -50,
      changeKind: 'pct',
      trend: 'down',
      tone: 'neutral',
    });
    expect(res.body.compare['requestsByState.approved']).toMatchObject({
      previous: 2,
      change: -100,
      trend: 'down',
    });
    expect(res.body.compare['attendance.absent']).toMatchObject({ previous: 0, trend: null });
    for (const key of [
      'headcount.total',
      'requests.open',
      'requestsByState.pending',
      'requestsByState.needsCompletion',
      'attendance.onLeaveToday',
    ])
      expect(res.body.snapshotCards, key).toContain(key);
    expect(Object.keys(res.body.compare)).not.toContain('requestsByState.pending');
    // A period not begun has nothing to compare.
    const later = await api(hr).get('/hr/dashboard/hr?from=2099-01-01&to=2099-01-31');
    expect(later.body.comparison).toBeNull();
    expect(later.body.compare['requestsByState.new']).toBeNull();
    // The board is for whoever sees every employee: a department manager is refused, as before.
    expect((await api(dm).get('/hr/dashboard/hr')).status).toBe(403);
    // The direct-manager board has no period: every card counts now.
    const mgr = await api(dm).get('/hr/dashboard/manager');
    freshAnswer(mgr);
    expect(mgr.body.comparison).toBeNull();
    expect(mgr.body.snapshotCards).toEqual(
      expect.arrayContaining(['team', 'tasksOpen', 'tasksOverdue', 'requestsPending', 'meetingsThisWeek']),
    );
  });

  it('Procurement: the dashboard has no period — every line «لقطة حالية», for the department too; the KPI page compares the month', async () => {
    const fx = await prcSetup();
    const dash = await prcApi(fx.t.nasser).get('/procurement/dashboard');
    freshAnswer(dash);
    expect(dash.body.comparison).toBeNull();
    for (const [key, card] of Object.entries(
      dash.body.cards as Record<string, { snapshot?: boolean; compare?: unknown }>,
    )) {
      expect(card.snapshot, key).toBe(true);
      expect(card.compare, key).toBeUndefined();
    }
    // A department manager reads his own department's lines, marked the same way.
    const dept = await prcApi(fx.t.khalid).get('/procurement/dashboard');
    freshAnswer(dept);
    expect(dept.body.scope).toBe('department');
    expect(dept.body.cards.total.snapshot).toBe(true);
    const { period, prev } = previousMonth();
    const kpi = await prcApi(fx.t.nasser).get(`/procurement/kpi?period=${period}`);
    freshAnswer(kpi);
    expect(kpi.body.comparison).toMatchObject({
      current: { from: `${period}-01` },
      previous: { from: `${prev}-01` },
    });
    const item = (code: string) =>
      (
        kpi.body.items as {
          code: string;
          compare?: { changeKind: string; trend: string | null } | null;
          snapshot?: boolean;
        }[]
      ).find((k) => k.code === code)!;
    // «عدد الطلبات المتأخرة» is the inbox's list now; the others happened in the month (nothing yet: no arrow).
    expect(item('prc.late_requests')).toMatchObject({ snapshot: true });
    expect(item('prc.late_requests').compare).toBeUndefined();
    expect(item('prc.on_time_requests').compare).toMatchObject({ changeKind: 'points', trend: null });
    expect(item('prc.processing_days').compare).toMatchObject({ changeKind: 'pct', trend: null });
    const later = await prcApi(fx.t.nasser).get('/procurement/kpi?period=2099-01');
    expect(later.body.comparison).toBeNull();
    expect(
      (later.body.items as { code: string; compare?: unknown }[]).find(
        (k) => k.code === 'prc.processing_days',
      )!.compare,
    ).toBeNull();
    // The KPIs are Procurement's and the executive's; a department manager is refused, as before.
    expect((await prcApi(fx.t.khalid).get(`/procurement/kpi?period=${period}`)).status).toBe(403);
  });

  it("IT: the month against the same days of the month before; what counts now is «لقطة حالية»; the admin's panel is fresh too", async () => {
    const fx = await itSetup();
    const { period, prev } = previousMonth();
    // One maintenance recorded on the 1st of last month, none this month.
    await ItMaintenance.collection.insertOne({
      assetId: new Types.ObjectId(),
      kind: 'corrective',
      day: `${prev}-01`,
      note: 'صيانة تجريبية',
    });
    for (const who of ['faisal', 'ceo'] as const) {
      const d = await itApi(fx.t[who]).get('/it/dashboard');
      freshAnswer(d);
      expect(d.body.comparison.previous.from).toBe(`${prev}-01`);
      expect(d.body.support.maintenanceThisMonth).toMatchObject({
        value: 0,
        compare: { previous: 1, change: -100, trend: 'down', tone: 'neutral' },
      });
      // «متوسط مدة المعالجة» takes K1's declared direction; nothing resolved yet, so no arrow.
      expect(d.body.support.averageHours.compare).toMatchObject({ trend: null });
      expect(d.body.systems.availability.compare.changeKind).toBe('points');
      for (const key of [
        'openRequests',
        'lateRequests',
        'openOutages',
        'projectsInProgress',
        'devicesNeedingMaintenance',
        'openSecurityItems',
      ]) {
        expect(d.body.summary[key].snapshot, key).toBe(true);
        expect(d.body.summary[key].compare, key).toBeUndefined();
      }
      const kpis = d.body.reports.kpis as { code: string; snapshot?: boolean; compare?: unknown }[];
      expect(kpis.find((k) => k.code === 'it.p2_late_tasks')!.snapshot).toBe(true);
      expect(kpis.find((k) => k.code === 'it.k5_closure_rate')!.compare).toMatchObject({
        changeKind: 'points',
      });
    }
    const admin = await itApi(fx.t.admin).get('/it/dashboard');
    freshAnswer(admin);
    expect(admin.body.scope).toBe('admin');
    expect(admin.body.comparison).toBeNull();
    expect(admin.body.security.openVulnerabilities.snapshot).toBe(true);
    expect((await itApi(fx.t.omar).get('/it/dashboard')).status).toBe(403);
    // The KPI page: the same window; a month not begun has none.
    const kpi = await itApi(fx.t.faisal).get(`/it/kpi?period=${period}`);
    freshAnswer(kpi);
    expect(kpi.body.comparison.previous.from).toBe(`${prev}-01`);
    expect(
      (kpi.body.items as { code: string; snapshot?: boolean }[]).find((k) => k.code === 'it.p1_off_schedule')!
        .snapshot,
    ).toBe(true);
    const later = await itApi(fx.t.faisal).get('/it/kpi?period=2099-01');
    expect(later.body.comparison).toBeNull();
    expect(
      (later.body.items as { code: string; compare?: unknown }[]).find(
        (k) => k.code === 'it.k1_resolution_hours',
      )!.compare,
    ).toBeNull();
  });

  it("Marketing: a complete month against the whole month before, each caller's projects only, with «آخر إدخال»; a month in progress is compared at its end", async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const marketing = await makeDepartment('marketing', 'التسويق');
    const sales = await makeDepartment('sales', 'المبيعات');
    const mk = { departmentId: marketing._id };
    await makeUser(
      'hind@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(marketing._id) }],
      mk,
    );
    const lamaU = await makeUser('lama@eayni.local', [{ role: 'employee' }], mk);
    const nouraU = await makeUser('noura@eayni.local', [{ role: 'employee' }], mk);
    await makeUser('reem@eayni.local', [{ role: 'employee' }], { departmentId: sales._id });
    const [hind, lama, reem] = [
      await loginAs('hind@eayni.local'),
      await loginAs('lama@eayni.local'),
      await loginAs('reem@eayni.local'),
    ];
    const project = async (nameAr: string, ownerUserId: unknown) => {
      const res = await api(hind).post('/marketing/projects', {
        nameAr,
        strategy: 'زيادة تحميلات التطبيق',
        platforms: ['Instagram', 'X'],
        segments: ['families'],
        ownerUserId: String(ownerUserId),
        startDate: '2024-01-01',
        endDate: '2030-12-31',
        plannedBudgetHalalas: 10_000_00,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body._id as string;
    };
    const mine = await project('مشروع لمى التجريبي', lamaU._id);
    const other = await project('مشروع نورة التجريبي', nouraU._id);
    const month = shiftMonthPeriod(riyadhPeriod(), -2);
    const before = shiftMonthPeriod(month, -1);
    for (const [projectId, period, value] of [
      [mine, before, 100],
      [mine, month, 150],
      [other, before, 400],
      [other, month, 200],
    ] as const) {
      const r = await api(hind).post('/marketing/actuals', { metricCode: 'views', period, projectId, value });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    const views = (body: { cards: { code: string }[] }) =>
      body.cards.find((c) => c.code === 'views') as unknown as Record<string, unknown> & {
        compare: Record<string, unknown>;
      };
    const dept = await api(hind).get(`/marketing/dashboard?period=${month}`);
    freshAnswer(dept);
    expect(dept.body.comparison).toEqual({
      current: { from: `${month}-01`, to: expect.stringMatching(new RegExp(`^${month}-\\d{2}$`)) },
      previous: { from: `${before}-01`, to: expect.stringMatching(new RegExp(`^${before}-\\d{2}$`)) },
    });
    expect(views(dept.body)).toMatchObject({
      actual: 350,
      compare: { previous: 500, change: -30, trend: 'down', tone: 'bad' },
    });
    expect(Number.isNaN(Date.parse(views(dept.body).enteredAt as string))).toBe(false);
    // lama's previous month is her own project's too.
    const own = await api(lama).get(`/marketing/dashboard?period=${month}`);
    freshAnswer(own);
    expect(views(own.body)).toMatchObject({
      actual: 150,
      compare: { previous: 100, change: 50, trend: 'up', tone: 'good' },
    });
    // The month in progress: no window, each card compared at the month's end.
    const kpi = await api(hind).get(`/marketing/kpi?period=${riyadhPeriod()}`);
    freshAnswer(kpi);
    expect(kpi.body.comparison).toBeNull();
    for (const c of kpi.body.kpis as { code: string; untilEnd?: boolean; compare?: unknown }[]) {
      expect(c.untilEnd, c.code).toBe(true);
      expect(c.compare, c.code).toBeNull();
    }
    const later = await api(hind).get(`/marketing/dashboard?period=${shiftMonthPeriod(riyadhPeriod(), 2)}`);
    expect(later.body.comparison).toBeNull();
    expect(views(later.body).untilEnd).toBeUndefined();
    expect(views(later.body).compare).toBeNull();
    expect((await api(reem).get(`/marketing/dashboard?period=${month}`)).status).toBe(403);
  });

  it('Sustainability: each KPI against its previous period of the same kind once complete, with its declared direction and «آخر إدخال»', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
    const hrDept = await makeDepartment('hr', 'الموارد البشرية');
    await makeUser(
      'reem@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sus._id) }],
      { departmentId: sus._id },
    );
    await makeUser('sara@eayni.local', [{ role: 'employee' }], { departmentId: sus._id });
    await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hrDept._id });
    const [reem, sara, omar] = [
      await loginAs('reem@eayni.local'),
      await loginAs('sara@eayni.local'),
      await loginAs('omar@eayni.local'),
    ];
    const last = Number(riyadhPeriod().slice(0, 4)) - 1;
    for (const [period, value] of [
      [`${last}-Q3`, 300],
      [`${last}-Q4`, 450],
    ] as const) {
      const r = await api(reem).post('/sustainability/kpi-actuals', {
        kpiCode: 'sus.awareness_beneficiaries',
        period,
        value,
        source: 'كشوف حضور تجريبية',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    const card = (body: { cards: { code: string }[] }, code: string) =>
      body.cards.find((c) => c.code === code) as Record<string, unknown>;
    const dec = await api(sara).get(`/sustainability/dashboard?year=${last}&month=12`);
    freshAnswer(dec);
    expect(dec.body.comparison).toEqual({
      current: { from: `${last}-12-01`, to: `${last}-12-31` },
      previous: { from: `${last}-11-01`, to: `${last}-11-30` },
    });
    expect(card(dec.body, 'sus.awareness_beneficiaries')).toMatchObject({
      period: `${last}-Q4`,
      actual: 450,
      compare: { previous: 300, change: 50, trend: 'up', tone: 'good' },
      window: {
        current: { from: `${last}-10-01`, to: `${last}-12-31` },
        previous: { from: `${last}-07-01`, to: `${last}-09-30` },
      },
    });
    expect(Number.isNaN(Date.parse(card(dec.body, 'sus.awareness_beneficiaries').enteredAt as string))).toBe(
      false,
    );
    expect(card(dec.body, 'sus.tons_diverted')).toMatchObject({
      compare: { trend: null },
      window: { previous: { from: `${last}-11-01` } },
    });
    expect(card(dec.body, 'sus.grants_value')).toMatchObject({
      window: { current: { from: `${last}-01-01`, to: `${last}-12-31` } },
    });
    expect(dec.body.snapshotCards).toEqual(['initiatives', 'destruction']);
    // This month runs: the monthly, quarterly and yearly cards are compared at their period's end.
    const now = await api(reem).get('/sustainability/dashboard');
    freshAnswer(now);
    expect(now.body.comparison).toBeNull();
    for (const code of ['sus.tons_diverted', 'sus.grants_value'])
      expect(card(now.body, code), code).toMatchObject({ untilEnd: true, compare: null });
    // A period not begun: neither.
    const later = await api(reem).get('/sustainability/dashboard?year=2099&month=1');
    expect(later.body.comparison).toBeNull();
    expect(card(later.body, 'sus.tons_diverted')).toMatchObject({ compare: null });
    expect(card(later.body, 'sus.tons_diverted').untilEnd).toBeUndefined();
    expect((await api(omar).get('/sustainability/dashboard')).status).toBe(403);
  });

  it("Governance: the board's period cards against the same days of the period before, its «الآن» cards marked, its target cards neither", async () => {
    const fx = await govSetup();
    const d = await govApi(fx.t.ziad).get('/governance/dashboard?period=2026-Q1');
    freshAnswer(d);
    // A quarter goes back a quarter: 1 January–31 March against 1 October–31 December.
    expect(d.body.comparison).toEqual({
      current: { from: '2026-01-01', to: '2026-03-31' },
      previous: { from: '2025-10-01', to: '2025-12-31' },
    });
    const card = (section: string, key: string) =>
      (
        d.body[section] as {
          key: string;
          compare?: { trend: string | null; changeKind: string } | null;
          snapshot?: boolean;
        }[]
      ).find((c) => c.key === key)!;
    for (const [section, key] of [
      ['financial', 'revenue'],
      ['financial', 'expensesPaid'],
      ['operational', 'opsIncoming'],
      ['operational', 'weightKg'],
      ['operational', 'csReceived'],
    ] as const)
      expect(card(section, key).compare, key).toMatchObject({ trend: null });
    for (const [section, key] of [
      ['financial', 'receivable'],
      ['administrative', 'headcount'],
      ['operational', 'opsOpen'],
      ['governance', 'govTasksLate'],
    ] as const) {
      expect(card(section, key).snapshot, key).toBe(true);
      expect(card(section, key).compare, key).toBeUndefined();
    }
    const target = card('targets', 'target_below');
    expect(target.compare).toBeUndefined();
    expect(target.snapshot).toBeUndefined();
    // The default period is the month so far, against the same days of the month before.
    const { period, prev } = previousMonth();
    const month = await govApi(fx.t.ceo).get('/governance/dashboard');
    freshAnswer(month);
    expect(month.body.comparison).toMatchObject({
      current: { from: `${period}-01` },
      previous: { from: `${prev}-01` },
    });
    const later = await govApi(fx.t.ziad).get('/governance/dashboard?period=2099-01');
    expect(later.body.comparison).toBeNull();
    expect(
      (later.body.financial as { key: string; compare?: unknown }[]).find((c) => c.key === 'revenue')!
        .compare,
    ).toBeNull();
    expect((await govApi(fx.t.reem).get('/governance/dashboard')).status).toBe(403);
  });

  it("Business Development: the board through Governance's figures with its profit and margin; its own work «لقطة حالية»; the nine KPIs by their own functions", async () => {
    const fx = await bdSetup();
    const d = await bdApi(fx.t.raghad).get('/bd/dashboard?period=2026-Q1');
    freshAnswer(d);
    expect(d.body.comparison).toEqual({
      current: { from: '2026-01-01', to: '2026-03-31' },
      previous: { from: '2025-10-01', to: '2025-12-31' },
    });
    const fin = (key: string) =>
      (
        d.body.financial as {
          key: string;
          compare?: { trend: string | null; changeKind: string } | null;
          snapshot?: boolean;
        }[]
      ).find((c) => c.key === key)!;
    expect(fin('profit').compare).toMatchObject({ changeKind: 'pct', trend: null });
    expect(fin('marginBp').compare).toMatchObject({ changeKind: 'points', trend: null });
    expect(fin('payable').snapshot).toBe(true);
    for (const c of d.body.work as { key: string; snapshot?: boolean }[])
      expect(c.snapshot, c.key).toBe(true);
    expect((await bdApi(fx.t.reem).get('/bd/dashboard')).status).toBe(403);
    // Three challenges treated: one now, two moved to the 1st of last month.
    const ids: string[] = [];
    for (const title of ['بطء اعتماد العروض', 'تأخر الردود', 'تكرار الإدخال']) {
      const risk = await bdApi(fx.t.raghad).post('/bd/risks', {
        kind: 'challenge',
        title,
        description: 'وصف تجريبي',
        departmentId: String(fx.dept.sales._id),
        likelihood: 'medium',
        impact: 'high',
        ownerUserId: String(fx.u.reem._id),
        deadline: dayFromToday(10),
      });
      expect(risk.status, JSON.stringify(risk.body)).toBe(201);
      expect(
        (await bdApi(fx.t.reem).post(`/bd/risks/${risk.body._id}/actions/treated`, { note: 'عولجت' })).status,
      ).toBe(200);
      ids.push(risk.body._id);
    }
    const { period, prev, at } = previousMonth();
    await BdRisk.updateMany(
      { _id: { $in: ids.slice(1).map((id) => new Types.ObjectId(id)) } },
      { $set: { treatedAt: at } },
    );
    const kpi = await bdApi(fx.t.ceo).get(`/bd/kpi?period=${period}`);
    freshAnswer(kpi);
    expect(kpi.body.comparison.previous.from).toBe(`${prev}-01`);
    const item = (code: string) =>
      (kpi.body.items as { code: string; actual: number | null; compare?: unknown }[]).find(
        (k) => k.code === code,
      )!;
    expect(item('bd.challenges_treated')).toMatchObject({
      actual: 1,
      compare: { previous: 2, change: -50, trend: 'down', tone: 'bad' },
    });
    expect(item('bd.plan_execution').compare).toMatchObject({ changeKind: 'points', trend: null });
    // «نسبة تحسن أداء الإدارات» is read against the target store: neither.
    expect(item('bd.dept_improvement').compare).toBeUndefined();
    const later = await bdApi(fx.t.raghad).get('/bd/kpi?period=2099-01');
    expect(later.body.comparison).toBeNull();
    expect(
      (later.body.items as { code: string; compare?: unknown }[]).find(
        (k) => k.code === 'bd.challenges_treated',
      )!.compare,
    ).toBeNull();
  });
});
