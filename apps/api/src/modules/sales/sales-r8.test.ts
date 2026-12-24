import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { setup } from '../../test/salesFixtures';
import { dayFromToday, govApi, govSetup } from '../../test/govFixtures';
import { riyadhPeriod } from '../../core/kpi/service';
import { Notification } from '../../core/notifications/model';
import type { Id } from '../../db';
import type { NotificationType } from '@eayni/shared';

/**
 * Sales review, slice R8 — the menu [SAL §15; DECISIONS §42 Q25–Q27, Q42, Q43, «The menu»]. The menu hides; the API
 * decides (golden rule 1). Each entry R8 takes out of a menu is held here to the rule the server already applies: what
 * the representative is refused stays refused, what the ruling keeps reachable (a page, a route, an API) still answers.
 * Every name, text and amount here is invented.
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
const told = (userId: Id, type: NotificationType) => Notification.countDocuments({ userId, type });

describe('R8 — «المستهدفات» out of the representative’s menu (Q43 (a)) [SAL §11.1, §15]', () => {
  it('the manager reads and sets every target; the representative reads his own only, whatever he asks, and sets none — inside «مؤشرات الأداء»', async () => {
    const { t, u } = await setup();
    const period = riyadhPeriod();
    const reem = String(u.reem._id);
    const majed = String(u.majed._id);
    for (const body of [
      { period, scope: 'user', userId: reem, value: 250_000_00 },
      { period, scope: 'user', userId: majed, value: 180_000_00 },
      { period, scope: 'department', value: 400_000_00 },
    ]) {
      const res = await as(t.mgr).post('/sales/management/targets', body);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }

    // The manager: the department's and each representative's.
    const mgr = await as(t.mgr).get(`/sales/management/targets?period=${period}`);
    expect(mgr.status).toBe(200);
    expect(
      mgr.body.items.map((r: { value: number }) => r.value).sort((a: number, b: number) => a - b),
    ).toEqual([180_000_00, 250_000_00, 400_000_00]);

    // The representative: the address keeps answering him, with his own target and nothing else (SAL §15).
    for (const path of [
      `/sales/management/targets?period=${period}`,
      `/sales/management/targets?period=${period}&userId=${majed}`,
    ]) {
      const own = await as(t.reem).get(path);
      expect(own.status, path).toBe(200);
      expect(own.body.items, path).toEqual([
        expect.objectContaining({ scope: 'user', userId: reem, value: 250_000_00 }),
      ]);
    }
    expect(
      (
        await as(t.reem).post('/sales/management/targets', {
          period,
          scope: 'user',
          userId: reem,
          value: 1_00,
        })
      ).status,
    ).toBe(403);

    // «مؤشرات الأداء»: his target, and no door to the manager's page; the manager's board opens «المستهدفات».
    const kpi = await as(t.reem).get(`/sales/management/kpi?period=${period}`);
    expect(kpi.status, JSON.stringify(kpi.body)).toBe(200);
    expect(kpi.body.board.monthlyTarget.value).toBe(250_000_00);
    expect(kpi.body.board.monthlyTarget.link).toBeUndefined();
    const mgrKpi = await as(t.mgr).get(`/sales/management/kpi?period=${period}`);
    expect(mgrKpi.body.board.monthlyTarget.link).toBe(`/sales/targets?period=${period}`);
    // The notice of a set or changed target opens «مؤشرات الأداء» for its month.
    const notices = await Notification.find({ userId: u.reem._id, type: 'sales.target.changed' }).lean();
    expect(notices.map((n) => n.link)).toEqual([`/sales/kpi?period=${period}`]);
    // The executive reads every target, as before (he keeps the entry).
    const ceo = await as(t.ceo).get(`/sales/management/targets?period=${period}`);
    expect(ceo.status).toBe(200);
    expect(ceo.body.items).toHaveLength(3);
  });
});

describe('R8 — «الملاحظات الرقابية» hidden outside Governance (Q25 (a), Q42) [GOV §1.10; DECISIONS §34 Q14]', () => {
  it('a note on Sales reaches the manager, who opens it from its notice; the representative is not told and does not find it', async () => {
    const fx = await govSetup();
    const note = await govApi(fx.t.ziad).post('/governance/notes', {
      departmentId: String(fx.dept.sales._id),
      kind: 'violation',
      title: 'تأخر تحديث سجل العملاء',
      description: 'لم تُحدَّث بيانات عدد من العملاء منذ ثلاثة أشهر',
    });
    expect(note.status, JSON.stringify(note.body)).toBe(201);
    const id = note.body._id as string;

    // S15, check 4: sultan is told and opens it; reem and majed are not told and do not find it.
    expect(await told(fx.u.sultan._id, 'gov.note.registered')).toBe(1);
    const notice = await Notification.findOne({
      userId: fx.u.sultan._id,
      type: 'gov.note.registered',
    }).lean();
    expect(notice?.link).toBe(`/governance/notes/${id}`);
    expect((await govApi(fx.t.sultan).get(`/governance/notes/${id}`)).status).toBe(200);
    expect(
      (await govApi(fx.t.sultan).get('/governance/notes')).body.items.map((n: { _id: string }) => n._id),
    ).toEqual([id]);
    for (const who of ['reem', 'majed'] as const) {
      expect(await told(fx.u[who]._id, 'gov.note.registered'), who).toBe(0);
      expect((await govApi(fx.t[who]).get(`/governance/notes/${id}`)).status, who).toBe(404);
      expect((await govApi(fx.t[who]).get('/governance/notes')).body.items, who).toEqual([]);
    }
    // Another department's manager does not find it either; Governance and the executive read the register.
    const khalid = await makeUser(
      'khalid@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(fx.dept.ops._id) }],
      { departmentId: fx.dept.ops._id },
    );
    expect((await govApi(await loginAs(khalid.email)).get(`/governance/notes/${id}`)).status).toBe(404);
    for (const who of ['ziad', 'ceo'] as const)
      expect((await govApi(fx.t[who]).get('/governance/notes')).body.items, who).toHaveLength(1);

    // A corrective action that names the representative is hers to answer (§34 Q14; Q46 (a)): she is told and opens it.
    const action = await govApi(fx.t.ziad).post(`/governance/notes/${id}/actions`, {
      responsibleUserId: String(fx.u.reem._id),
      required: 'تحديث بيانات العملاء المتأخرة',
      deadline: dayFromToday(7),
    });
    expect(action.status, JSON.stringify(action.body)).toBe(201);
    expect(await told(fx.u.reem._id, 'gov.action.requested')).toBe(1);
    expect((await govApi(fx.t.reem).get(`/governance/notes/${id}`)).status).toBe(200);
    expect((await govApi(fx.t.majed).get(`/governance/notes/${id}`)).status).toBe(404);
  });
});

describe('R8 — «الموظفون المفوضون», «الهيكل التنظيمي» and «طلب تعاون مع موردين»: the routes and APIs stay (Q26 (a), Q27 (a), «The menu»)', () => {
  it('the manager still names his delegates from «الطلبات المالية»; the org chart still answers who reads it; Procurement says who raises', async () => {
    const fx = await govSetup();
    const hr = await makeUser('sara@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
    const khalid = await makeUser(
      'khalid@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(fx.dept.ops._id) }],
      { departmentId: fx.dept.ops._id },
    );
    const tk = { hr: await loginAs(hr.email), khalid: await loginAs(khalid.email) };

    // Q26 (a): the page the link inside «الطلبات المالية» opens — the department's manager names, nobody else.
    expect((await as(fx.t.sultan).get('/finance/meta')).body).toMatchObject({
      canRaise: true,
      canSend: true,
    });
    expect((await as(fx.t.reem).get('/finance/meta')).body).toMatchObject({
      canRaise: false,
      canSend: false,
    });
    expect((await as(fx.t.sultan).get('/finance/delegates')).status).toBe(200);
    expect((await as(fx.t.reem).get('/finance/delegates')).status).toBe(403);

    // S7, check 5: reem is neither manager nor delegate — she raises nothing; S7, checks 1 and 4: sultan and khalid raise.
    const prc = async (token: string) =>
      (await as(token).get('/procurement/meta')).body as { canRaise: boolean };
    expect((await prc(fx.t.sultan)).canRaise).toBe(true);
    expect((await prc(tk.khalid)).canRaise).toBe(true);
    expect((await prc(fx.t.reem)).canRaise).toBe(false);
    // Once named a delegate she prepares Sales' requests (§29 Q5, §31 Q2), and still names nobody.
    const named = await as(fx.t.sultan).post('/finance/delegates', { userId: String(fx.u.reem._id) });
    expect(named.status, JSON.stringify(named.body)).toBe(201);
    expect((await prc(fx.t.reem)).canRaise).toBe(true);
    expect((await as(fx.t.reem).get('/finance/meta')).body).toMatchObject({ canRaise: true, canSend: false });
    expect((await as(fx.t.reem).get('/finance/delegates')).status).toBe(403);
    // The delegate named before stays (S8, check 5).
    const list = await as(fx.t.sultan).get('/finance/delegates');
    expect(list.body.items.map((d: { userId: string }) => d.userId)).toContain(String(fx.u.reem._id));

    // Q27 (a): the entry leaves the managers' and the executive's menu; the API and the data stay for whoever reads them.
    for (const token of [fx.t.sultan, tk.khalid, fx.t.ceo, tk.hr]) {
      const chart = await as(token).get('/hr/org-chart');
      expect(chart.status).toBe(200);
      expect(chart.body.departments.map((d: { code: string }) => d.code)).toEqual(
        expect.arrayContaining(['sales', 'ops', 'governance']),
      );
    }
  });
});
