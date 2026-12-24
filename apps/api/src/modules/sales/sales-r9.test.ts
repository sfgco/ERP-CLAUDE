import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, testApp } from '../../test/helpers';
import { setup } from '../../test/salesFixtures';
import { Task } from '../../core/tasks/model';
import { Customer, Lead } from '../crm/model';
import type { Id } from '../../db';

/**
 * Sales review, slice R9 — the Sales home «الواجهة الرئيسية للمبيعات» [SAL §13, §15, §18; DECISIONS §42 Q1–Q3]: whose data
 * for the manager, each card once and counted with the filter of the list it opens, the two task counts from the one
 * store, and a representative's home that stays his own. Every customer and number here is invented.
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
const DAY = 86_400_000;

/** reem holds the fixture's customer; majed and the manager one each; one lead each for reem and majed, one in the queue. */
async function seedHome(ctx: Ctx) {
  const { t, u, depts } = ctx;
  for (const [token, n] of [
    [t.majed, 1],
    [t.mgr, 2],
  ] as const) {
    const c = await as(token).post('/crm/customers', {
      nameAr: `عميل الواجهة ${n}`,
      source: 'field_visits',
      phone: `05500000${n}0`,
      opportunity: { title: `فرصة الواجهة ${n}` },
    });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
  }
  // majed's follow-up is due now; the manager's was due yesterday; reem's customer has none.
  const today = new Date();
  await Customer.updateOne({ _id: ctx.customerId }, { $unset: { nextFollowUpAt: 1 } });
  await Customer.updateOne({ nameAr: 'عميل الواجهة 1' }, { $set: { nextFollowUpAt: today } });
  await Customer.updateOne(
    { nameAr: 'عميل الواجهة 2' },
    { $set: { nextFollowUpAt: new Date(today.getTime() - DAY) } },
  );
  let n = 0;
  const lead = (assignee: { _id: Id } | null) =>
    Lead.create({
      number: `LED-R9-${++n}`,
      customerName: `جهة مهتمة ${n}`,
      interest: 'عقد نظافة',
      targetDepartment: 'sales',
      targetDepartmentId: depts.sales,
      referredByUserId: u.mgr._id,
      assigneeUserId: assignee?._id ?? null,
      assignedAt: assignee ? new Date() : null,
      state: 'referred',
    });
  await lead(u.reem);
  await lead(u.majed);
  await lead(null);
  // Tasks of the Sales department: reem's late one, majed's open one, the manager's own, one in the queue.
  let k = 0;
  const task = (assignee: { _id: Id } | null, dueAt?: Date) =>
    Task.create({
      number: `TSK-R9-${++k}`,
      title: `مهمة ${k}`,
      assignerId: u.mgr._id,
      assigneeId: assignee?._id ?? null,
      departmentId: depts.sales,
      ...(dueAt ? { dueAt } : {}),
    });
  await task(u.reem, new Date(Date.now() - DAY));
  await task(u.majed, new Date(Date.now() + 3 * DAY));
  await task(u.mgr);
  await task(null);
}

describe('Sales R9 — the Sales home: whose data, each card once [SAL §13, §18; DECISIONS §42 Q1, Q2]', () => {
  it('«الكل» is the manager and the team; each group is counted apart, and the two groups make «الكل»', async () => {
    const ctx = await setup();
    await seedHome(ctx);
    const { t, u } = ctx;
    const all = await as(t.mgr).get('/sales/home');
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    expect(all.body).toMatchObject({
      scope: 'all',
      canFilter: true,
      customers: 3,
      openOpportunities: 3,
      leads: 3,
      unassignedLeads: 1,
      tasks: { open: 4, late: 1 },
    });
    // Each thing once: none of the old pairs is sent.
    for (const k of ['myCustomers', 'deptCustomers', 'leadsForMe', 'isManager'])
      expect(all.body).not.toHaveProperty(k);

    const manager = (await as(t.mgr).get('/sales/home?scope=manager')).body;
    const team = (await as(t.mgr).get('/sales/home?scope=team')).body;
    expect(manager).toMatchObject({ scope: 'manager', customers: 1, openOpportunities: 1, leads: 0 });
    expect(manager.tasks).toEqual({ open: 1, late: 0 });
    expect(team).toMatchObject({ scope: 'team', customers: 2, openOpportunities: 2, leads: 2 });
    expect(team.tasks).toEqual({ open: 2, late: 1 });
    // The queue's lead and task belong to no employee: they are «الكل»'s only.
    expect(manager.unassignedLeads).toBeNull();
    expect(team.unassignedLeads).toBeNull();
    for (const k of ['customers', 'openOpportunities', 'followUpsDue', 'overdueOpportunities'] as const)
      expect(manager[k] + team[k], k).toBe(all.body[k]);
    expect(manager.leads + team.leads + all.body.unassignedLeads).toBe(all.body.leads);

    // «موظف واحد» ← reem: the same numbers she reads on her own home.
    const one = (await as(t.mgr).get(`/sales/home?scope=user&userId=${u.reem._id}`)).body;
    const hers = (await as(t.reem).get('/sales/home')).body;
    expect(one).toMatchObject({ scope: 'user', userId: String(u.reem._id) });
    for (const k of [
      'customers',
      'followUpsDue',
      'openOpportunities',
      'overdueOpportunities',
      'leads',
      'tasks',
    ])
      expect(one[k], k).toEqual(hers[k]);
  });

  it('every card opens a list of the same length: customers, follow-ups due today, opportunities, leads and tasks', async () => {
    const ctx = await setup();
    await seedHome(ctx);
    const { t, u, depts } = ctx;
    const mgrId = String(u.mgr._id);
    for (const [scope, q, tq] of [
      ['all', '', `departmentId=${depts.sales}`],
      ['manager', 'ownerGroup=manager', `departmentId=${depts.sales}&assigneeIds=${mgrId}`],
      ['team', 'ownerGroup=team', `departmentId=${depts.sales}&exceptAssigneeIds=${mgrId}`],
      ['user', `ownerUserId=${u.majed._id}`, `assigneeId=${u.majed._id}`],
    ] as const) {
      const home = (
        await as(t.mgr).get(`/sales/home?scope=${scope}${scope === 'user' ? `&userId=${u.majed._id}` : ''}`)
      ).body;
      const total = async (path: string) => {
        const r = await as(t.mgr).get(path);
        expect(r.status, `${path} ${JSON.stringify(r.body)}`).toBe(200);
        return r.body.total as number;
      };
      expect(await total(`/crm/customers?${q}`), scope).toBe(home.customers);
      expect(await total(`/crm/customers?followUpToday=true&${q}`), scope).toBe(home.followUpsDue);
      expect(await total(`/sales/opportunities?open=true&${q}`), scope).toBe(home.openOpportunities);
      expect(await total(`/sales/opportunities?followUpDue=true&${q}`), scope).toBe(
        home.overdueOpportunities,
      );
      const leadQ = scope === 'user' ? `assigneeUserId=${u.majed._id}` : q;
      expect(await total(`/crm/leads?open=true&${leadQ}`), scope).toBe(home.leads);
      expect(await total(`/tasks?open=true&${tq}`), scope).toBe(home.tasks.open);
      expect(await total(`/tasks?overdue=true&${tq}`), scope).toBe(home.tasks.late);
    }
    const all = (await as(t.mgr).get('/sales/home')).body;
    expect(await (await as(t.mgr).get('/crm/leads?open=true&unassigned=true')).body.total).toBe(
      all.unassignedLeads,
    );
    // The pipeline's columns follow the same group.
    const stages = (await as(t.mgr).get('/sales/opportunities/pipeline?ownerGroup=team')).body
      .stages as Record<string, { count: number }>;
    expect(Object.values(stages).reduce((n, s) => n + s.count, 0)).toBe(2);
    // «متابعات مستحقة اليوم» counts to the end of today; «تجاوز موعد المتابعة» (`followUpDue`) only what has passed.
    expect(all.followUpsDue).toBe(2);
    expect((await as(t.mgr).get('/crm/customers?followUpDue=true')).body.total).toBeLessThanOrEqual(2);
  });

  it('a representative’s home is his own: no filter, every other scope refused, and a group never widens his lists', async () => {
    const ctx = await setup();
    await seedHome(ctx);
    const { t, u } = ctx;
    const mine = await as(t.reem).get('/sales/home');
    expect(mine.status).toBe(200);
    expect(mine.body).toMatchObject({
      scope: 'me',
      canFilter: false,
      customers: 1,
      openOpportunities: 1,
      leads: 1,
      unassignedLeads: null,
      tasks: { open: 1, late: 1 },
    });
    for (const q of ['scope=all', 'scope=team', 'scope=manager', `scope=user&userId=${u.majed._id}`]) {
      const r = await as(t.reem).get(`/sales/home?${q}`);
      expect(r.status, q).toBe(403);
    }
    // A group asked by hand is added beside her scope: nothing of the manager's, nothing of majed's.
    expect((await as(t.reem).get('/crm/customers?ownerGroup=manager')).body.total).toBe(0);
    expect((await as(t.reem).get('/crm/customers?ownerGroup=team')).body.total).toBe(1);
    expect((await as(t.reem).get('/sales/opportunities?ownerGroup=team')).body.total).toBe(1);
    expect((await as(t.reem).get('/crm/leads?ownerGroup=team&open=true')).body.total).toBe(1);
    expect((await as(t.reem).get('/crm/leads?unassigned=true')).body.total).toBe(0);
    expect(
      (await as(t.reem).get(`/tasks?open=true&exceptAssigneeIds=${u.mgr._id}`)).body.items.map(
        (x: { assigneeId: string }) => x.assigneeId,
      ),
    ).toEqual([String(u.reem._id)]);
  });

  it('«موظف واحد» names a Sales employee only; the query is checked; a group filter on tasks stands alone', async () => {
    const ctx = await setup();
    const { t, u } = ctx;
    // Outside Sales (Marketing): refused, and nothing about her is counted.
    const outsider = await as(t.mgr).get(`/sales/home?scope=user&userId=${u.lama._id}`);
    expect(outsider.status).toBe(400);
    expect(outsider.body.error.details.code).toBe('not_sales_staff');
    expect((await as(t.mgr).get('/sales/home?scope=user')).status).toBe(400);
    expect((await as(t.mgr).get(`/sales/home?scope=team&userId=${u.reem._id}`)).status).toBe(400);
    expect((await as(t.mgr).get('/sales/home?scope=everyone')).status).toBe(400);
    // The executive reads the department as «الكل» and may choose a group too.
    const ceo = await as(t.ceo).get('/sales/home?scope=team');
    expect(ceo.status, JSON.stringify(ceo.body)).toBe(200);
    expect(ceo.body.canFilter).toBe(true);
    // Marketing has no Sales home.
    expect((await as(t.lama).get('/sales/home')).status).toBe(403);
    // The tasks list: one group, or one person, never both.
    for (const q of [
      `assigneeIds=${u.reem._id}&assigneeId=${u.reem._id}`,
      `assigneeIds=${u.reem._id}&exceptAssigneeIds=${u.mgr._id}`,
      `exceptAssigneeIds=${u.mgr._id}&mine=true`,
      'assigneeIds=not-an-id',
    ]) {
      const r = await as(t.mgr).get(`/tasks?${q}`);
      expect(r.status, q).toBe(400);
    }
    // /crm/sales-team names the department's managers for the group «مدير القسم».
    const team = await as(t.mgr).get('/crm/sales-team');
    expect(team.status).toBe(200);
    expect(team.body.managerUserIds).toEqual([String(u.mgr._id)]);
  });
});
