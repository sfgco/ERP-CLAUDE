import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { activateAccount, auth, loginAs, makeDepartment, makeUser, testApp } from './test/helpers';
import { setSetting } from './core/settings/service';
import { SYSTEM_ACTOR } from './core/http/context';
import { AuditLog } from './core/audit/model';
import { StageLog } from './core/workflow/model';
import { HrRequestAction } from './modules/hr/requests.model';

/**
 * QA queue «السيناريوهات من أولها لآخرها بين الأقسام» (people flows). Each scenario walks one flow from its first step to
 * its last through the HTTP API, every step by the account of the role that really does it: the state, the receiver's
 * own queue, the receiver's notification, the append-only history and the audit entry at every hand-off, and the
 * refusals at the key steps. Every name, number and text is invented (public repo rule).
 */
const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) =>
    request(app())
      .post(`/api/v1${path}`)
      .set(auth(token))
      .send(body ?? {}),
  put: (path: string, body?: object) =>
    request(app())
      .put(`/api/v1${path}`)
      .set(auth(token))
      .send(body ?? {}),
});

type Notif = { type: string; titleAr: string; bodyAr?: string; link?: string };
/** The user's own notification center (EP §15), newest first. */
async function inbox(token: string): Promise<Notif[]> {
  const res = await api(token).get('/notifications?limit=100');
  expect(res.status).toBe(200);
  return res.body.items as Notif[];
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Scenario 4 — an employee's self-service request through the direct manager and HR [HR §3.5; EP §11; DECISIONS §4, §5]
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const employeeBody = (over: Record<string, unknown>) => ({
  firstNameAr: 'سامي',
  lastNameAr: 'التجريبي',
  gender: 'male',
  nationality: 'سعودي',
  hireDate: '2024-01-10',
  basicSalaryHalalas: 800_000,
  ...over,
});

async function peopleSetup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const ops = await makeDepartment('ops', 'التشغيل');
  await makeUser('hr.officer@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }], {
    displayNameAr: 'موظف الموارد البشرية',
  });
  const hr = await loginAs('hr.officer@eayni.local');
  // HR registers the manager and the employee; the employee's file names the manager (DECISIONS §4: the direct manager
  // comes from the employee record, never from a role).
  const boss = await api(hr).post(
    '/hr/employees',
    employeeBody({
      firstNameAr: 'خالد',
      workEmail: 'khaled@eayni.local',
      identity: { type: 'national_id', number: '1000000101' },
      departmentId: String(ops._id),
    }),
  );
  expect(boss.status, JSON.stringify(boss.body)).toBe(201);
  const staff = await api(hr).post(
    '/hr/employees',
    employeeBody({
      workEmail: 'sami@eayni.local',
      identity: { type: 'national_id', number: '1000000102' },
      departmentId: String(ops._id),
      directManagerId: boss.body._id,
    }),
  );
  expect(staff.status, JSON.stringify(staff.body)).toBe(201);
  // A department manager of the same department who is NOT the employee's direct manager (DECISIONS §4), and a peer.
  await makeUser(
    'dept.mgr@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(ops._id) }],
    { departmentId: ops._id },
  );
  await makeUser('peer@eayni.local', [{ role: 'employee' }], { departmentId: ops._id });
  return {
    hr,
    boss: boss.body as { _id: string; userId: string; temporaryPassword: string },
    staff: staff.body as { _id: string; userId: string; temporaryPassword: string },
    me: await activateAccount('sami@eayni.local', staff.body.temporaryPassword),
    mgr: await activateAccount('khaled@eayni.local', boss.body.temporaryPassword),
    deptMgr: await loginAs('dept.mgr@eayni.local'),
    peer: await loginAs('peer@eayni.local'),
  };
}

const act = (token: string, id: string, transition: string, extra: Record<string, unknown> = {}) =>
  api(token).post(`/hr/requests/${id}/transition`, { transition, ...extra });
const numbersIn = async (token: string, view: string) => {
  const res = await api(token).get(`/hr/requests?view=${view}`);
  expect(res.status).toBe(200);
  return (res.body.items as { number: string }[]).map((i) => i.number);
};
/** The request's history and audit trail: both only ever grow (golden rules 3 and 4). */
async function trail(id: string) {
  const [actions, stages, audits] = await Promise.all([
    HrRequestAction.find({ requestId: id }).sort({ at: 1, _id: 1 }).lean(),
    StageLog.find({ recordType: 'hr_request', recordId: id }).sort({ at: 1, _id: 1 }).lean(),
    AuditLog.find({ resource: 'hr.requests', resourceId: id }).sort({ at: 1, _id: 1 }).lean(),
  ]);
  return { actions, stages, audits };
}

describe('Scenario 4 — HR self-service request: employee → direct manager → HR → final approval [HR §3.5; EP §11]', () => {
  it('a leave request walks every stage with queues, notifications, history and audit, one «يحتاج استكمال» round-trip, and the refusals', async () => {
    const { hr, boss, staff, me, mgr, deptMgr, peer } = await peopleSetup();

    // Step 1 — the employee opens «رفع طلب» [EP §11]: leave goes through the direct manager, HR decides [DECISIONS §5].
    const types = await api(me).get('/hr/requests/types');
    expect(types.status).toBe(200);
    expect(types.body.items.find((t: { type: string }) => t.type === 'leave').route).toEqual({
      viaManager: true,
      finalApprover: 'hr',
    });
    const created = await api(me).post('/hr/requests', {
      type: 'leave',
      details: {
        leaveType: 'annual',
        startDate: '2027-01-10',
        endDate: '2027-01-14',
        reason: 'إجازة سنوية تجريبية',
      },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body._id as string;
    const number = created.body.number as string;
    expect(number).toMatch(/^HRQ-\d{4}-\d{5}$/);
    expect(created.body).toMatchObject({
      state: 'awaiting_manager',
      pendingWith: 'manager',
      requesterUserId: staff.userId,
      directManagerUserId: boss.userId,
    });
    let t = await trail(id);
    expect(t.actions.map((a) => a.action)).toEqual(['created', 'submit_to_manager']);
    expect(t.stages.map((s) => s.toState)).toEqual(['awaiting_manager']);
    expect(t.audits.map((a) => a.action)).toEqual(['create', 'transition']);
    expect(await numbersIn(me, 'mine')).toEqual([number]);

    // Step 2 — the direct manager sees it in their own inbox and is notified.
    expect(await numbersIn(mgr, 'inbox')).toEqual([number]);
    expect((await api(mgr).get('/hr/requests?view=inbox&limit=1')).body.total).toBe(1); // the nav badge
    expect(
      (await inbox(mgr)).filter((n) => n.titleAr === 'طلب بانتظار موافقتك' && n.bodyAr?.includes(number)),
    ).toHaveLength(1);
    expect(await numbersIn(hr, 'queue')).toEqual([]); // not HR's turn yet
    const mgrView = await api(mgr).get(`/hr/requests/${id}`);
    expect(mgrView.status).toBe(200);
    expect(mgrView.body.actions).toEqual(expect.arrayContaining(['approve', 'reject']));

    // Refusals while it waits for the manager: the requester can't decide their own request, a department manager who
    // isn't the direct manager can't (DECISIONS §4), HR can't jump the manager's stage, and a peer doesn't even see it.
    expect((await act(me, id, 'approve')).status).toBe(403);
    expect((await act(me, id, 'manager_approve')).status).toBe(403);
    const dmView = await api(deptMgr).get(`/hr/requests/${id}`);
    expect(dmView.status).toBe(200); // department scope sees it …
    expect(dmView.body.actions).not.toContain('approve');
    expect((await act(deptMgr, id, 'approve')).status).toBe(403); // … but may not decide it
    expect((await act(hr, id, 'approve')).status).toBe(403);
    expect((await act(peer, id, 'approve')).status).toBe(404); // hidden, like its page
    expect((await api(peer).get(`/hr/requests/${id}`)).status).toBe(404);
    // The direct manager can't take HR's decision on a type whose final approver is HR (route of DECISIONS §5).
    expect((await act(mgr, id, 'manager_final_approve')).status).toBe(403);
    expect((await api(me).get(`/hr/requests/${id}`)).body.state).toBe('awaiting_manager');
    expect((await trail(id)).actions).toHaveLength(2); // refusals write nothing

    // Step 3 — the direct manager approves → HR's queue, HR notified.
    const m1 = await act(mgr, id, 'approve');
    expect(m1.status, JSON.stringify(m1.body)).toBe(200);
    expect(m1.body).toMatchObject({ state: 'awaiting_hr', pendingWith: 'hr' });
    expect(await numbersIn(mgr, 'inbox')).toEqual([]);
    expect(await numbersIn(hr, 'queue')).toEqual([number]);
    expect(
      (await inbox(hr)).filter(
        (n) => n.titleAr === 'طلب موظف بانتظار الموارد البشرية' && n.bodyAr?.includes(number),
      ),
    ).toHaveLength(1);
    expect((await act(mgr, id, 'approve')).status).toBe(403); // the manager's stage is over
    // HR decides leave itself: no «تحويل للاعتماد النهائي» step outside the route (FLW-21).
    expect((await act(hr, id, 'hr_forward_final')).status).toBe(403);
    t = await trail(id);
    expect(t.actions.map((a) => a.action)).toEqual(['created', 'submit_to_manager', 'manager_approve']);
    expect(t.actions[2]).toMatchObject({
      actorRole: 'direct_manager',
      fromState: 'awaiting_manager',
      toState: 'awaiting_hr',
    });
    expect(String(t.actions[2].actorUserId)).toBe(boss.userId);
    expect(t.audits.at(-1)).toMatchObject({
      action: 'transition',
      actorUserId: boss.userId,
      after: { state: 'awaiting_hr' },
    });

    // Step 4 — HR returns it for completion (reason required) → the employee is told and sees «يحتاج استكمال».
    expect((await act(hr, id, 'return')).status).toBe(400);
    const ret = await act(hr, id, 'return', { reason: 'يرجى توضيح سبب الإجازة' });
    expect(ret.status).toBe(200);
    expect(ret.body).toMatchObject({ state: 'needs_completion', pendingWith: 'requester' });
    expect(await numbersIn(hr, 'queue')).toEqual([]);
    expect(
      (await inbox(me)).filter(
        (n) => n.titleAr === 'طلبك يحتاج استكمال' && n.bodyAr?.includes('يرجى توضيح سبب الإجازة'),
      ),
    ).toHaveLength(1);
    const mine = await api(me).get(`/hr/requests/${id}`);
    expect(mine.body.state).toBe('needs_completion');
    expect(mine.body.actions).toEqual(['resubmit']);
    // Only the requester edits; skipping the manager on the way back is refused (the route goes through the manager).
    expect(
      (
        await act(mgr, id, 'resubmit', {
          details: { leaveType: 'annual', startDate: '2027-01-10', endDate: '2027-01-14', reason: 'x' },
        })
      ).status,
    ).toBe(403);
    expect((await act(me, id, 'submit_to_hr')).status).toBe(403);

    // Step 5 — the employee completes and resubmits → back to the direct manager, who is notified again.
    const re = await act(me, id, 'resubmit', {
      details: {
        leaveType: 'annual',
        startDate: '2027-01-10',
        endDate: '2027-01-13',
        reason: 'إجازة سنوية لظرف عائلي',
      },
    });
    expect(re.status, JSON.stringify(re.body)).toBe(200);
    expect(re.body).toMatchObject({ state: 'awaiting_manager', pendingWith: 'manager' });
    expect(re.body.details.endDate).toMatch(/^2027-01-13/);
    expect(await numbersIn(mgr, 'inbox')).toEqual([number]);
    expect(
      (await inbox(mgr)).filter((n) => n.titleAr === 'طلب بانتظار موافقتك' && n.bodyAr?.includes(number)),
    ).toHaveLength(2);

    // Step 6 — manager approves again, HR approves: HR is the final approver of leave [DECISIONS §5].
    expect((await act(mgr, id, 'approve')).status).toBe(200);
    expect(await numbersIn(hr, 'queue')).toEqual([number]);
    expect((await act(me, id, 'approve')).status).toBe(403); // still not the requester's call
    const ok = await act(hr, id, 'approve');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ state: 'approved', pendingWith: null });
    expect(ok.body.closedAt).toBeTruthy();
    expect(await numbersIn(hr, 'queue')).toEqual([]);
    expect(
      (await inbox(me)).filter(
        (n) => n.type === 'request.decided' && n.bodyAr?.includes(`تم اعتماد`) && n.bodyAr.includes(number),
      ),
    ).toHaveLength(1);
    expect((await act(hr, id, 'approve')).status).toBe(400); // decided once

    // Step 7 — HR closes and archives it [HR §3.5 «المرحلة الرابعة»]; the employee sees the final state and the history.
    expect((await act(me, id, 'close')).status).toBe(403);
    const closed = await act(hr, id, 'close');
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body.state).toBe('closed');
    const final = await api(me).get(`/hr/requests/${id}`);
    expect(final.status).toBe(200);
    expect(final.body).toMatchObject({ state: 'closed', number, decision: { outcome: 'approved' } });
    expect(final.body.actions).toEqual([]);
    expect(final.body.history.actions.map((a: { action: string }) => a.action)).toEqual([
      'created',
      'submit_to_manager',
      'manager_approve',
      'hr_return',
      'submit_to_manager',
      'manager_approve',
      'hr_approve',
      'close',
    ]);
    expect(final.body.history.stages.map((s: { toState: string }) => s.toState)).toEqual([
      'awaiting_manager',
      'awaiting_hr',
      'needs_completion',
      'awaiting_manager',
      'awaiting_hr',
      'approved',
      'closed',
    ]);
    const hrReturn = final.body.history.actions.find((a: { action: string }) => a.action === 'hr_return');
    expect(hrReturn).toMatchObject({ note: 'يرجى توضيح سبب الإجازة', actorRole: 'hr_officer' });
    const resubmitted = final.body.history.actions[4];
    expect(resubmitted.changes.details.reason).toBe('إجازة سنوية لظرف عائلي'); // the edit is in the log
    expect(
      (await api(me).get('/hr/requests?view=mine&state=closed')).body.items.map(
        (i: { number: string }) => i.number,
      ),
    ).toEqual([number]);

    // Append-only: the first entries are untouched after the whole walk; one audit entry per write.
    const end = await trail(id);
    expect(end.actions.slice(0, t.actions.length).map((a) => String(a._id))).toEqual(
      t.actions.map((a) => String(a._id)),
    );
    expect(end.audits.map((a) => a.action)).toEqual(['create', ...Array(7).fill('transition')]);
    expect(end.audits.map((a) => (a.after as { state?: string } | undefined)?.state).slice(1)).toEqual([
      'awaiting_manager',
      'awaiting_hr',
      'needs_completion',
      'awaiting_manager',
      'awaiting_hr',
      'approved',
      'closed',
    ]);
  });
});
