import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { Task } from './model';
import type { Id } from '../../db';

const app = () => testApp();
const DAY = 86_400_000;

describe('the home cards «مهامي» and «المهام المسندة» [EP §4, §10; DECISIONS §40 Q1, Q2]', () => {
  it('view=assigned lists what I gave to someone else, never self-assigned or queue tasks, and never anyone else’s', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const d = await makeDepartment('ops');
    const mgr = await makeUser(
      'mgr@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(d._id) }],
      { departmentId: d._id },
    );
    const emp = await makeUser('emp@eayni.local', [{ role: 'employee' }], { departmentId: d._id });
    const other = await makeUser('other@eayni.local', [{ role: 'employee' }], { departmentId: d._id });
    const now = Date.now();
    let n = 0;
    const task = (assigner: { _id: Id }, assignee: { _id: Id } | null, extra: Record<string, unknown> = {}) =>
      Task.create({
        number: `TSK-T-${++n}`,
        title: `t${n}`,
        assignerId: assigner._id,
        assigneeId: assignee?._id ?? null,
        departmentId: d._id,
        ...extra,
      });
    const late = await task(mgr, emp, { dueAt: new Date(now - DAY), status: 'late' });
    const soon = await task(mgr, emp, { dueAt: new Date(now + 2 * DAY) });
    const undated = await task(mgr, emp);
    await task(mgr, mgr, { dueAt: new Date(now - 2 * DAY) }); // self-assigned
    await task(mgr, null); // the department queue
    const done = await task(mgr, emp, { status: 'done', dueAt: new Date(now - 3 * DAY) });
    const byEmp = await task(emp, other, { dueAt: new Date(now + DAY) });
    const toEmp = await task(other, emp, { dueAt: new Date(now + 5 * DAY) });

    const mgrT = await loginAs('mgr@eayni.local');
    const ids = (r: request.Response) => (r.body.items as { _id: string }[]).map((x) => x._id);
    const open = await request(app())
      .get('/api/v1/tasks?view=assigned&open=true&sort=urgency&limit=5')
      .set(auth(mgrT));
    expect(open.status).toBe(200);
    // Late first, then by due date, the undated last; the self-assigned and the queue task are not «المسندة».
    expect(ids(open)).toEqual([String(late._id), String(soon._id), String(undated._id)]);
    expect(open.body.total).toBe(3);
    // Without `open` the closed one counts too; `assigneeId` narrows it to one person.
    const all = await request(app()).get(`/api/v1/tasks?view=assigned&assigneeId=${emp._id}`).set(auth(mgrT));
    expect(all.body.total).toBe(4);
    expect(ids(all)).toContain(String(done._id));

    // The assignee's own call answers only what they assigned themselves, not what was given to them.
    const empT = await loginAs('emp@eayni.local');
    const empView = await request(app()).get('/api/v1/tasks?view=assigned').set(auth(empT));
    expect(ids(empView)).toEqual([String(byEmp._id)]);
    // Another employee never reads someone else's «المسندة».
    const otherT = await loginAs('other@eayni.local');
    const otherView = await request(app()).get('/api/v1/tasks?view=assigned').set(auth(otherT));
    expect(ids(otherView)).toEqual([String(toEmp._id)]);
    expect(ids(otherView)).not.toContain(String(late._id));

    // Contradictory asks are refused, not answered empty.
    for (const qs of ['mine=true', 'unassigned=true', `assignerId=${emp._id}`, `assigneeId=${mgr._id}`])
      expect((await request(app()).get(`/api/v1/tasks?view=assigned&${qs}`).set(auth(mgrT))).status, qs).toBe(
        400,
      );
    expect((await request(app()).get('/api/v1/tasks?view=other').set(auth(mgrT))).status).toBe(400);
  });

  it('sort=urgency keeps the undated tasks after the dated ones across pages', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const d = await makeDepartment('ops');
    const mgr = await makeUser('mgr@eayni.local', [{ role: 'employee' }], { departmentId: d._id });
    const emp = await makeUser('emp@eayni.local', [{ role: 'employee' }], { departmentId: d._id });
    const now = Date.now();
    let n = 0;
    const task = (dueAt?: Date) =>
      Task.create({
        number: `TSK-U-${++n}`,
        title: `u${n}`,
        assignerId: mgr._id,
        assigneeId: emp._id,
        departmentId: d._id,
        ...(dueAt ? { dueAt } : {}),
      });
    const undated = await task();
    const later = await task(new Date(now + 3 * DAY));
    const overdue = await task(new Date(now - DAY));
    const soon = await task(new Date(now + DAY));

    const empT = await loginAs('emp@eayni.local');
    const page = async (p: number) =>
      (
        await request(app())
          .get(`/api/v1/tasks?mine=true&open=true&sort=urgency&limit=3&page=${p}`)
          .set(auth(empT))
      ).body as { items: { _id: string }[]; total: number };
    const one = await page(1);
    expect(one.items.map((x) => x._id)).toEqual([String(overdue._id), String(soon._id), String(later._id)]);
    expect(one.total).toBe(4);
    expect((await page(2)).items.map((x) => x._id)).toEqual([String(undated._id)]);
    // The default order is unchanged: a missing date still sorts first there.
    const plain = await request(app()).get('/api/v1/tasks?mine=true').set(auth(empT));
    expect(plain.body.items[0]._id).toBe(String(undated._id));
  });
});
