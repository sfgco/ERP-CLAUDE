import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { activateAccount, auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { Notification } from '../notifications/model';
import { AuditLog } from '../audit/model';
import { User } from '../auth/model';
import { Employee } from '../../modules/hr/model';
import { TaskEvent } from './model';

/**
 * BD-r (a) — «مهامي» › «لوحة مهام القسم» across the organisation [EP §16; DECISIONS §35 BD-r (a), Q17; §40 Q21]. The
 * reviewer's note: «فلتر الموظف وقائمة الإسناد في لوحة تطوير الأعمال، ولوحة الحوكمة والرقابة، تعرض كل موظفي المنشأة
 * النشطين. الإسناد لموظف من قسم ثاني يمر بنفس قواعد المهام الحالية وإشعاراتها». Every rule with a user it lets in and one
 * it keeps out; the API decides. Names are invented.
 */
const app = () => testApp();

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const [bd, gov, sales, ops] = await Promise.all([
    makeDepartment('business_development', 'تطوير الأعمال'),
    makeDepartment('governance', 'الحوكمة والرقابة'),
    makeDepartment('sales', 'المبيعات'),
    makeDepartment('ops', 'التشغيل'),
  ]);
  await makeUser('hr@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
  const hr = await loginAs('hr@eayni.local');
  let n = 0;
  const mk = async (email: string, departmentId: unknown, directManagerId?: string) => {
    const r = await request(app())
      .post('/api/v1/hr/employees')
      .set(auth(hr))
      .send({
        firstNameAr: 'موظف',
        lastNameAr: `تجريبي${++n}`,
        gender: 'male',
        nationality: 'سعودي',
        workEmail: email,
        mobile: `05000017${String(n).padStart(2, '0')}`,
        identity: { type: 'national_id', number: `10${String(71000000 + n).padStart(8, '0')}` },
        hireDate: '2024-01-10',
        departmentId: String(departmentId),
        directManagerId,
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return {
      email,
      employeeId: r.body._id as string,
      userId: r.body.userId as string,
      token: await activateAccount(email, r.body.temporaryPassword),
    };
  };
  // «تطوير الأعمال»: nawaf manages it; raghad reports to him and is fahad's direct manager; fahad has no team.
  const nawaf = await mk('nawaf@eayni.local', bd._id);
  const raghad = await mk('raghad@eayni.local', bd._id, nawaf.employeeId);
  const fahad = await mk('fahad@eayni.local', bd._id, raghad.employeeId);
  // «الحوكمة والرقابة»: bassam manages it; ziad has no team.
  const bassam = await mk('bassam@eayni.local', gov._id);
  const ziad = await mk('ziad@eayni.local', gov._id, bassam.employeeId);
  // Sales: sultan manages it, reem reports to him. Operations: rashed, and gone, whose service ended.
  const sultan = await mk('sultan@eayni.local', sales._id);
  const reem = await mk('reem@eayni.local', sales._id, sultan.employeeId);
  const rashed = await mk('rashed@eayni.local', ops._id);
  const gone = await mk('gone@eayni.local', ops._id);
  await Employee.updateOne({ _id: gone.employeeId }, { $set: { status: 'terminated' } });
  for (const [who, dept] of [
    [nawaf, bd],
    [bassam, gov],
    [sultan, sales],
  ] as const)
    await User.updateOne(
      { _id: who.userId },
      { $push: { roles: { role: 'department_manager', departmentId: dept._id } } },
    );
  for (const who of [nawaf, bassam, sultan]) who.token = await loginAs(who.email);
  return {
    dept: { bd, gov, sales, ops },
    hr,
    nawaf,
    raghad,
    fahad,
    bassam,
    ziad,
    sultan,
    reem,
    rashed,
    gone,
  };
}
type Fx = Awaited<ReturnType<typeof setup>>;

const create = (token: string, body: Record<string, unknown>) =>
  request(app())
    .post('/api/v1/tasks')
    .set(auth(token))
    .send({ title: 'مهمة تجريبية بين الأقسام', ...body });
const assign = (token: string, id: string, body: Record<string, unknown>) =>
  request(app()).post(`/api/v1/tasks/${id}/assign`).set(auth(token)).send(body);
const assignees = (token: string) => request(app()).get('/api/v1/hr/team/assignees').set(auth(token));
const userIdsOf = (r: { body: { items: { userId: string }[] } }) =>
  r.body.items.map((i) => String(i.userId)).sort();
const everyoneBut = (fx: Fx, ...who: { userId: string }[]) =>
  [fx.nawaf, fx.raghad, fx.fahad, fx.bassam, fx.ziad, fx.sultan, fx.reem, fx.rashed]
    .filter((p) => !who.some((w) => w.userId === p.userId))
    .map((p) => p.userId)
    .sort();

describe('BD-r (a) — assigning across the organisation from the board of BD and Governance', () => {
  it('BD: the department manager and a direct manager assign any active employee; the task keeps the platform rules — the assignee’s department, the notice, the review by the assigner', async () => {
    const fx = await setup();
    const t = await create(fx.nawaf.token, {
      assigneeId: fx.reem.userId,
      departmentId: String(fx.dept.bd._id),
    });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    expect(t.body.departmentId).toBe(String(fx.dept.sales._id)); // from the assignee, never from the client
    expect(t.body.assignerId).toBe(fx.nawaf.userId);
    const id = t.body._id as string;
    expect(await Notification.countDocuments({ userId: fx.reem.userId, type: 'task.assigned' })).toBe(1);
    expect(await AuditLog.exists({ resource: 'tasks', resourceId: id, action: 'create' })).toBeTruthy();
    // A direct manager in BD (team scope) reaches Operations too.
    const byLead = await create(fx.raghad.token, { assigneeId: fx.rashed.userId });
    expect(byLead.status, JSON.stringify(byLead.body)).toBe(201);
    expect(byLead.body.departmentId).toBe(String(fx.dept.ops._id));
    // The board's «الموظف» filter: the assigner reads the task he gave to another department, by that employee.
    const board = await request(app())
      .get(`/api/v1/tasks?assigneeId=${fx.reem.userId}`)
      .set(auth(fx.nawaf.token));
    expect(board.body.items.map((x: { _id: string }) => x._id)).toEqual([id]);
    // The same review step: the assignee's «إكمال» waits for the assigner, who approves.
    const patch = (token: string, body: Record<string, unknown>) =>
      request(app()).patch(`/api/v1/tasks/${id}`).set(auth(token)).send(body);
    expect((await patch(fx.reem.token, { status: 'in_progress' })).body.status).toBe('in_progress');
    expect((await patch(fx.reem.token, { status: 'done' })).body.status).toBe('waiting_review');
    expect(
      await Notification.countDocuments({ userId: fx.nawaf.userId, type: 'task.review_requested' }),
    ).toBe(1);
    expect(
      (
        await request(app())
          .post(`/api/v1/tasks/${id}/review`)
          .set(auth(fx.reem.token))
          .send({ approve: true })
      ).status,
    ).toBe(403);
    const ok = await request(app())
      .post(`/api/v1/tasks/${id}/review`)
      .set(auth(fx.nawaf.token))
      .send({ approve: true });
    expect(ok.body.status).toBe('done');
    expect(await Notification.countDocuments({ userId: fx.reem.userId, type: 'task.approved' })).toBe(1);
    expect((await TaskEvent.find({ taskId: id }).sort({ at: 1 }).lean()).map((e) => e.type)).toEqual([
      'created',
      'status_changed',
      'review_requested',
      'approved',
    ]);
    // The other department's manager sees the task of his employee, as for any task in his department.
    const salesView = await request(app()).get(`/api/v1/tasks/${id}`).set(auth(fx.sultan.token));
    expect(salesView.status).toBe(200);
  });

  it('Governance: the manager assigns a task of his queue to an Operations employee and moves it to Sales with a reason; both are told', async () => {
    const fx = await setup();
    const queued = await create(fx.bassam.token, { title: 'متابعة ملاحظة رقابية' });
    expect(queued.status, JSON.stringify(queued.body)).toBe(201);
    expect(queued.body.departmentId).toBe(String(fx.dept.gov._id));
    const id = queued.body._id as string;
    const first = await assign(fx.bassam.token, id, { assigneeId: fx.rashed.userId });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.assigneeId).toBe(fx.rashed.userId);
    expect(await Notification.countDocuments({ userId: fx.rashed.userId, type: 'task.assigned' })).toBe(1);
    // A reassignment still needs its reason.
    expect((await assign(fx.bassam.token, id, { assigneeId: fx.reem.userId })).status).toBe(400);
    const moved = await assign(fx.bassam.token, id, {
      assigneeId: fx.reem.userId,
      reason: 'الملاحظة تخص المبيعات',
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await Notification.countDocuments({ userId: fx.rashed.userId, type: 'task.reassigned' })).toBe(1);
    expect(await Notification.countDocuments({ userId: fx.reem.userId, type: 'task.assigned' })).toBe(1);
    expect(
      await TaskEvent.countDocuments({ taskId: id, type: 'reassigned', note: 'الملاحظة تخص المبيعات' }),
    ).toBe(1);
    // And directly, at creation.
    expect((await create(fx.bassam.token, { assigneeId: fx.nawaf.userId })).status).toBe(201);
  });

  it('refused: other departments keep their reach; staff without a team assign nothing; the queue stays the board’s own; an inactive employee never; tickets and report requests keep their reach', async () => {
    const fx = await setup();
    // Sales' board: unchanged — Operations is outside it.
    const out = await create(fx.sultan.token, { assigneeId: fx.rashed.userId });
    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('assignee_out_of_scope');
    expect((await create(fx.sultan.token, { assigneeId: fx.reem.userId })).status).toBe(201);
    const salesTask = await create(fx.sultan.token, { assigneeId: fx.reem.userId, title: 'مهمة المبيعات' });
    expect(
      (await assign(fx.sultan.token, salesTask.body._id, { assigneeId: fx.rashed.userId, reason: 'نقل' }))
        .status,
    ).toBe(403);
    // BD and Governance staff without a team hold no «إسناد مهمة».
    expect((await create(fx.fahad.token, { assigneeId: fx.reem.userId })).status).toBe(403);
    expect((await create(fx.ziad.token, { assigneeId: fx.reem.userId })).status).toBe(403);
    // The queue: a task without an assignee stays in the board's own department.
    const queue = await create(fx.nawaf.token, { departmentId: String(fx.dept.sales._id) });
    expect(queue.status).toBe(403);
    expect(queue.body.error.code).toBe('department_out_of_scope');
    expect((await create(fx.raghad.token, { title: 'بدون مكلّف' })).status).toBe(403);
    // Only an active employee: a terminated one is refused for BD as for anyone.
    expect((await create(fx.nawaf.token, { assigneeId: fx.gone.userId })).status).toBe(400);
    expect((await create(fx.bassam.token, { assigneeId: fx.gone.userId })).status).toBe(400);
    // Asking a report keeps the reach of «فريقي»: own department yes, another department no.
    const ask = (employeeUserId: string) =>
      request(app())
        .post('/api/v1/hr/employee-reports/requests')
        .set(auth(fx.nawaf.token))
        .send({ employeeUserId, type: 'daily' });
    expect((await ask(fx.raghad.userId)).status).toBe(201);
    expect((await ask(fx.reem.userId)).status).toBe(403);
  });
});

describe('BD-r (a) — the people of the board: «الموظف» and «إسناد مهمة»', () => {
  it('a BD or Governance member who assigns tasks gets every active employee of the organisation, without personal data', async () => {
    const fx = await setup();
    for (const who of [fx.nawaf, fx.raghad, fx.bassam]) {
      const r = await assignees(who.token);
      expect(r.status, who.email).toBe(200);
      expect(r.body.scope, who.email).toBe('organization');
      // Every on-duty employee with an account but the caller; the terminated one is not there.
      expect(userIdsOf(r), who.email).toEqual(everyoneBut(fx, who));
    }
    const r = await assignees(fx.nawaf.token);
    const row = r.body.items.find((i: { userId: string }) => i.userId === fx.reem.userId);
    expect(row).toMatchObject({
      fullNameAr: expect.any(String),
      employeeNumber: expect.any(String),
      departmentId: String(fx.dept.sales._id),
      status: 'active',
      openTasks: 0,
      lateTasks: 0,
    });
    for (const key of ['mobile', 'workEmail', 'pendingRequests', 'openTickets', 'secondment'])
      expect(row, key).not.toHaveProperty(key);
    await create(fx.nawaf.token, { assigneeId: fx.reem.userId });
    const after = (await assignees(fx.bassam.token)).body.items.find(
      (i: { userId: string }) => i.userId === fx.reem.userId,
    );
    expect(after.openTasks).toBe(1);
  });

  it('anyone else gets the people of «فريقي», as before; BD and Governance staff without a team get nobody', async () => {
    const fx = await setup();
    const sales = await assignees(fx.sultan.token);
    expect(sales.body.scope).toBe('department');
    const team = await request(app()).get('/api/v1/hr/team').set(auth(fx.sultan.token));
    expect(userIdsOf(sales)).toEqual(userIdsOf(team));
    expect(userIdsOf(sales)).toEqual([fx.reem.userId]);
    // «فريقي» itself keeps its personal columns.
    expect(team.body.items[0]).toHaveProperty('mobile');
    expect(sales.body.items[0]).not.toHaveProperty('mobile');
    for (const who of [fx.fahad, fx.ziad, fx.reem, fx.rashed]) {
      const r = await assignees(who.token);
      expect(r.body.scope, who.email).not.toBe('organization');
      expect(r.body.items, who.email).toEqual([]);
    }
  });
});
