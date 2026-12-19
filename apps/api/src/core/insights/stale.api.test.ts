import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { activateAccount, auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { User } from '../auth/model';
import { Holiday } from '../dates/model';
import { Ticket } from '../../modules/tickets/model';
import { staleCutoff } from './stale';

/**
 * Insights I8 — «الطلبات الواقفة» [DECISIONS §45 Q6–Q9, Q26–Q28; INSIGHTS_PLAN §3.5]. The portal tickets stand for every
 * registered source: the same core, the same rules. Every name here is invented.
 */
const app = () => testApp();
const DAY = 86_400_000;
const get = (token: string, path: string) => request(app()).get(`/api/v1${path}`).set(auth(token));

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const it = await makeDepartment('it', 'التقنية');
  const ops = await makeDepartment('ops', 'التشغيل');
  const gov = await makeDepartment('governance', 'الحوكمة والرقابة');
  await makeUser('hr@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
  const hr = await loginAs('hr@eayni.local');
  let n = 0;
  const mk = async (email: string, departmentId: unknown, directManagerId?: string) => {
    const r = await request(app())
      .post('/api/v1/hr/employees')
      .set(auth(hr))
      .send({
        firstNameAr: 'موظف',
        lastNameAr: `الواقف${++n}`,
        gender: 'male',
        nationality: 'سعودي',
        workEmail: email,
        identity: { type: 'national_id', number: `10${String(81000000 + n).padStart(8, '0')}` },
        hireDate: '2024-01-10',
        departmentId: String(departmentId),
        directManagerId,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return {
      employeeId: r.body._id as string,
      userId: r.body.userId as string,
      token: await activateAccount(email, r.body.temporaryPassword),
    };
  };
  const itMgr = await mk('itmgr@eayni.local', it._id);
  await User.updateOne(
    { _id: itMgr.userId },
    { $push: { roles: { role: 'department_manager', departmentId: it._id } } },
  );
  const tech = await mk('tech@eayni.local', it._id, itMgr.employeeId);
  const emp = await mk('emp@eayni.local', ops._id);
  const other = await mk('other@eayni.local', ops._id);
  await makeUser('ziad@eayni.local', [{ role: 'employee' }], {
    departmentId: gov._id,
    displayNameAr: 'زياد',
  });
  await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]);
  await makeUser('admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
  return {
    itMgr: { ...itMgr, token: await loginAs('itmgr@eayni.local') },
    tech,
    emp,
    other,
    gov: await loginAs('ziad@eayni.local'),
    ceo: await loginAs('ceo@eayni.local'),
    admin: await loginAs('admin@eayni.local'),
  };
}

async function openTicket(token: string, subject: string): Promise<string> {
  const r = await request(app())
    .post('/api/v1/tickets')
    .set(auth(token))
    .send({
      departmentCode: 'it',
      type: 'issue',
      subject,
      body: 'وصف تجريبي',
      priority: 'high',
      fields: { itType: 'device' },
    });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body._id as string;
}
const enteredDaysAgo = (id: string, days: number | null) =>
  Ticket.updateOne(
    { _id: id },
    { $set: { stateEnteredAt: days === null ? null : new Date(Date.now() - days * DAY) } },
  );

describe('I8 — «الطلبات الواقفة» [DECISIONS §45 Q6–Q9, Q26–Q28; INSIGHTS_PLAN §3.5]', () => {
  it('X empty: nothing is stuck, the card hides — both doors answer { enabled: false }', async () => {
    const { emp, itMgr, gov } = await setup();
    const id = await openTicket(emp.token, 'طابعة');
    await enteredDaysAgo(id, 40);
    for (const [token, path] of [
      [itMgr.token, '/insights/stale?department=it'],
      [emp.token, '/insights/stale'],
      [gov, '/governance/stale'],
    ] as const) {
      const r = await get(token, path);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({ enabled: false, businessDays: null, count: 0, items: [] });
    }
  });

  it('X = 3 business days skips Friday–Saturday and a holiday', async () => {
    await setSetting('insights.stale.businessDays', 3, SYSTEM_ACTOR);
    // Tuesday 22 December 2026, 10:00 in Riyadh.
    const now = new Date('2026-12-22T07:00:00Z');
    expect((await staleCutoff(now))!.cutoff.toISOString()).toBe('2026-12-17T07:00:00.000Z');
    await Holiday.create({ date: '2026-12-21', nameAr: 'عطلة تجريبية' });
    expect((await staleCutoff(now))!.cutoff.toISOString()).toBe('2026-12-16T07:00:00.000Z');
  });

  it('stuck once X business days pass in a state that is not final; a null «entered at» is never stuck; final states are left out', async () => {
    const { emp, itMgr } = await setup();
    await setSetting('insights.stale.businessDays', 3, SYSTEM_ACTOR);
    const old = await openTicket(emp.token, 'قديمة');
    await openTicket(emp.token, 'جديدة');
    const unknown = await openTicket(emp.token, 'مجهولة');
    const closed = await openTicket(emp.token, 'مغلقة');
    await enteredDaysAgo(old, 30);
    await enteredDaysAgo(unknown, null);
    await Ticket.updateOne(
      { _id: closed },
      { $set: { state: 'closed', stateEnteredAt: new Date(Date.now() - 30 * DAY) } },
    );
    const r = await get(itMgr.token, '/insights/stale?department=it');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.enabled).toBe(true);
    expect(r.body.businessDays).toBe(3);
    expect(r.body.items.map((i: { id: string }) => i.id)).toEqual([old]);
    expect(r.body.count).toBe(1);
    const [row] = r.body.items;
    expect(row).toMatchObject({ source: 'ticket', holder: 'it', link: `/tickets/${old}` });
    expect(row.businessDays).toBeGreaterThanOrEqual(15);
    // A queue, not a person (Q27).
    expect(row.responsibleAr).toBe('غير مسند — التقنية');
  });

  it('a state change resets the clock; an edit that leaves the state alone does not (updatedAt is never read)', async () => {
    const { emp, itMgr, tech } = await setup();
    await setSetting('insights.stale.businessDays', 3, SYSTEM_ACTOR);
    const id = await openTicket(emp.token, 'طابعة');
    await enteredDaysAgo(id, 30);
    await Ticket.updateOne({ _id: id }, { $set: { subject: 'طابعة الطابق الثاني', updatedAt: new Date() } });
    expect((await get(itMgr.token, '/insights/stale?department=it')).body.count).toBe(1);
    const moved = await request(app())
      .post(`/api/v1/tickets/${id}/transition`)
      .set(auth(itMgr.token))
      .send({ transition: 'assign', assigneeId: tech.userId });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect((await get(itMgr.token, '/insights/stale?department=it')).body.count).toBe(0);
  });

  it('each caller within his own list: the requester sees his ticket, a colleague none, the department manager his queue', async () => {
    const { emp, other, itMgr } = await setup();
    await setSetting('insights.stale.businessDays', 3, SYSTEM_ACTOR);
    const id = await openTicket(emp.token, 'طابعة');
    await enteredDaysAgo(id, 30);
    const mine = await get(emp.token, '/insights/stale');
    expect(mine.body.items.map((i: { id: string }) => i.id)).toEqual([id]);
    expect((await get(other.token, '/insights/stale')).body.items).toEqual([]);
    expect((await get(itMgr.token, '/insights/stale?department=it')).body.count).toBe(1);
    // Asked for the department that does not hold it, the manager's card counts nothing.
    expect((await get(itMgr.token, '/insights/stale?department=ops')).body.count).toBe(0);
  });

  it('Governance gathers every department under the holder, read-only; the executive reads it; staff and the admin may not', async () => {
    const { emp, gov, ceo, admin } = await setup();
    await setSetting('insights.stale.businessDays', 3, SYSTEM_ACTOR);
    const a = await openTicket(emp.token, 'طابعة');
    const b = await openTicket(emp.token, 'شبكة');
    await enteredDaysAgo(a, 30);
    await enteredDaysAgo(b, 10);
    const r = await get(gov, '/governance/stale');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.count).toBe(2);
    expect(r.body.items.map((i: { id: string }) => i.id)).toEqual([a, b]);
    expect(r.body.byDepartment).toEqual([{ code: 'it', nameAr: 'التقنية', count: 2 }]);
    expect((await get(gov, '/governance/stale?department=ops')).body.count).toBe(0);
    expect((await get(ceo, '/governance/stale')).status).toBe(200);
    expect((await get(emp.token, '/governance/stale')).status).toBe(403);
    expect((await get(admin, '/governance/stale')).status).toBe(403);
  });
});
