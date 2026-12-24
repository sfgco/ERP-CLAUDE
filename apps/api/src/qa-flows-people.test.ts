import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { INVITATION_PRIVACY_VERSION } from '@eayni/shared';
import {
  activateAccount,
  auth,
  loginAs,
  makeDepartment,
  makeUser,
  PASSWORD,
  testApp,
  tokenFromCookies,
} from './test/helpers';
import { setSetting } from './core/settings/service';
import { SYSTEM_ACTOR } from './core/http/context';
import { AuditLog } from './core/audit/model';
import { StageLog } from './core/workflow/model';
import { HrRequest, HrRequestAction } from './modules/hr/requests.model';
import { govSetup } from './test/govFixtures';
import { DocumentCode, DocumentCodeEvent } from './core/coding/model';
import { GovLetterEvent } from './modules/governance/letters.model';
import { User } from './core/auth/model';
import { HrInvitationEventLog } from './modules/hr/invitations.model';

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
    ops,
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

  it('an advance goes one stage further: HR forwards it to Finance, which decides it on its own inbox and case door, same number [HR §3.5 «تحويله للاعتماد النهائي»; FIN §5, §11, §12; DECISIONS §5, §13, §29]', async () => {
    const { hr, me, mgr } = await peopleSetup();
    await makeUser('fin.mgr@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }]);
    await makeUser('fin.staff@eayni.local', [{ role: 'employee' }, { role: 'finance_staff' }]);
    await makeUser('hr.mgr@eayni.local', [{ role: 'employee' }, { role: 'hr_manager' }]);
    await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]);
    const [fin, finStaff, hrMgr, ceo] = await Promise.all([
      loginAs('fin.mgr@eayni.local'),
      loginAs('fin.staff@eayni.local'),
      loginAs('hr.mgr@eayni.local'),
      loginAs('ceo@eayni.local'),
    ]);
    const finInbox = async (token: string) => {
      const res = await api(token).get('/finance/inbox?source=hr_advance');
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body.items as Record<string, unknown>[];
    };
    const caseFile = (token: string, rid: string) => api(token).get(`/finance/cases/hr_advance/${rid}`);
    const caseAct = (token: string, rid: string, action: string, extra: Record<string, unknown> = {}) =>
      api(token).post(`/finance/cases/hr_advance/${rid}/actions`, { action, ...extra });
    const decisions = (res: { body: { actions: { code: string; blockedAr?: string }[] } }) =>
      res.body.actions.filter((a) => !a.blockedAr).map((a) => a.code);
    const raise = async (amountHalalas: number) => {
      const res = await api(me).post('/hr/requests', {
        type: 'advance',
        details: { amountHalalas, instalments: 2, reason: 'ظرف طارئ تجريبي' },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        state: 'awaiting_manager',
        route: { viaManager: true, finalApprover: 'hr_then_finance' },
      });
      return { id: res.body._id as string, number: res.body.number as string };
    };

    const { id, number } = await raise(100_000);
    expect((await finInbox(fin)).map((r) => r.number)).toEqual([]); // not Finance's until HR forwards it
    expect((await act(mgr, id, 'approve')).body.state).toBe('awaiting_hr');
    // HR's approval forwards it: «بانتظار الاعتماد النهائي», with Finance, the same number (FIN §11).
    const fwd = await act(hr, id, 'approve');
    expect(fwd.status, JSON.stringify(fwd.body)).toBe(200);
    expect(fwd.body).toMatchObject({
      state: 'awaiting_final',
      pendingWith: 'finance',
      number,
      handoff: { department: 'finance', status: 'waiting' },
    });
    expect(await numbersIn(hr, 'queue')).toEqual([]);
    expect(
      (await inbox(fin)).filter(
        (n) => n.titleAr === 'طلب سلفة محوّل إلى المالية' && n.bodyAr?.includes(number),
      ),
    ).toHaveLength(1);
    // Finance's own list: one row, the HR record's number and state, «بانتظار الاعتماد» for Finance, HR's amount.
    expect(await finInbox(fin)).toEqual([
      expect.objectContaining({
        sourceType: 'hr_advance',
        sourceId: id,
        number,
        stateAr: 'بانتظار الاعتماد النهائي',
        finState: 'awaiting_approval',
        finStateAr: 'بانتظار الاعتماد',
        sourceAmountHalalas: 100_000,
      }),
    ]);
    expect((await finInbox(finStaff)).map((r) => r.number)).toEqual([number]);
    // Finance's case door: the Finance manager may decide it; Finance staff open it but may not; HR has no Finance door.
    const staffFile = await caseFile(finStaff, id);
    expect(staffFile.status, JSON.stringify(staffFile.body)).toBe(200);
    expect(decisions(staffFile)).toEqual([]);
    expect((await caseAct(finStaff, id, 'approve')).status).toBe(403);
    expect((await caseAct(hr, id, 'approve')).status).toBe(403);
    const mgrFile = await caseFile(fin, id);
    expect(decisions(mgrFile)).toEqual(['approve', 'reject']);
    expect(mgrFile.body.sourceLink).toBe(`/hr/requests/${id}`);
    // HR's door refuses the final step to everyone but its approvers, too.
    for (const [token, who] of [
      [hr, 'hr_officer'],
      [hrMgr, 'hr_manager'],
      [finStaff, 'finance_staff'],
      [me, 'requester'],
    ] as const)
      expect((await act(token, id, 'approve')).status, who).toBe(403);
    expect((await api(me).get(`/hr/requests/${id}`)).body.state).toBe('awaiting_final');

    // The Finance manager approves through Finance's door: the HR record is approved, the hand-off done.
    const ok = await caseAct(fin, id, 'approve');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    // «معتمد» in HR's words is «بانتظار السداد» for Finance: the advance is now Finance's to pay (FIN §5, §6).
    expect(ok.body).toMatchObject({
      number,
      stateAr: 'معتمد',
      finState: 'awaiting_payment',
      finStateAr: 'بانتظار السداد',
      approvedHalalas: 100_000,
    });
    const final = await api(me).get(`/hr/requests/${id}`);
    expect(final.body).toMatchObject({ state: 'approved', number, handoff: { status: 'done' } });
    expect(
      (await inbox(me)).filter((n) => n.type === 'request.decided' && n.bodyAr?.includes(number)),
    ).toHaveLength(1);
    expect(final.body.history.actions.map((a: { action: string }) => a.action)).toEqual([
      'created',
      'submit_to_manager',
      'manager_approve',
      'hr_forward_final',
      'final_approve',
    ]);
    expect(final.body.history.actions.at(-1)).toMatchObject({ actorRole: 'finance_manager' });
    // The audit: every write, and each reading of the case file through Finance's door (a sensitive view) — the staff
    // member's file and his refused step, the manager's file, and the manager's step before and after the decision.
    const audits = (await trail(id)).audits;
    expect(audits.map((a) => [a.action, (a.meta as { via?: string } | undefined)?.via ?? null])).toEqual([
      ['create', null],
      ['transition', null],
      ['transition', null],
      ['transition', null],
      ['view', 'finance.inbox'],
      ['view', 'finance.inbox'],
      ['view', 'finance.inbox'],
      ['view', 'finance.inbox'],
      ['transition', null],
      ['view', 'finance.inbox'],
    ]);
    expect(audits.filter((a) => a.action === 'view').every((a) => a.sensitive)).toBe(true);
    expect(
      audits.filter((a) => a.action === 'transition').map((a) => (a.after as { state: string }).state),
    ).toEqual(['awaiting_manager', 'awaiting_hr', 'awaiting_final', 'approved']);
    expect((await finInbox(fin))[0]).toMatchObject({ number, finState: 'awaiting_payment' });

    // The executive is the other final approver: his inbox lists the advance without the pay amount, and he decides it.
    const second = await raise(50_000);
    expect((await act(mgr, second.id, 'approve')).status).toBe(200);
    expect((await act(hr, second.id, 'approve')).body.state).toBe('awaiting_final');
    expect((await finInbox(ceo)).find((r) => r.number === second.number)).toMatchObject({
      finState: 'awaiting_approval',
      sourceAmountHalalas: null,
    });
    const byCeo = await caseAct(ceo, second.id, 'approve');
    expect(byCeo.status, JSON.stringify(byCeo.body)).toBe(200);
    expect((await api(me).get(`/hr/requests/${second.id}`)).body.state).toBe('approved');
  });

  // QA FLW-24 (owner 2026-12-24): a request waiting for a manager who is gone moves to HR, and HR decides it.
  describe('FLW-24 — the direct manager is removed or has no account while a request waits for him', () => {
    const changeManager = (hr: string, employeeId: string, directManagerId: string | null) =>
      api(hr).post(`/hr/employees/${employeeId}/manager`, {
        directManagerId,
        effectiveDate: '2026-12-20',
        reason: 'إعادة تنظيم تجريبية',
      });
    const raiseLeave = async (me: string) => {
      const res = await api(me).post('/hr/requests', {
        type: 'leave',
        details: {
          leaveType: 'annual',
          startDate: '2027-02-07',
          endDate: '2027-02-09',
          reason: 'إجازة تجريبية',
        },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.state).toBe('awaiting_manager');
      return { id: res.body._id as string, number: res.body.number as string };
    };
    const raiseAdvance = async (me: string) => {
      const res = await api(me).post('/hr/requests', {
        type: 'advance',
        details: { amountHalalas: 60_000, instalments: 2, reason: 'ظرف طارئ تجريبي' },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.state).toBe('awaiting_manager');
      return { id: res.body._id as string, number: res.body.number as string };
    };
    /**
     * The move is in the record (with the «no manager» flag), the stage log, the action log and the audit — whose «before»
     * names the manager the request was waiting for — with its reason, by HR's account.
     */
    async function expectMovedToHr(
      hr: string,
      id: string,
      hrUserId: string,
      reasonPart: string,
      oldManagerUserId: string,
    ) {
      const rec = await api(hr).get(`/hr/requests/${id}`);
      expect(rec.status).toBe(200);
      expect(rec.body).toMatchObject({ state: 'awaiting_hr', pendingWith: 'hr' });
      expect(rec.body.directManagerUserId).toBeUndefined();
      expect(rec.body.flags).toContain('no_direct_manager');
      expect(rec.body.actions).toEqual(expect.arrayContaining(['approve', 'reject', 'return']));
      const t = await trail(id);
      expect(t.stages.at(-1)).toMatchObject({
        transition: 'moved_to_hr',
        fromState: 'awaiting_manager',
        toState: 'awaiting_hr',
        actorUserId: hrUserId,
      });
      expect(t.stages.at(-1)?.reason).toContain(reasonPart);
      expect(t.actions.at(-1)).toMatchObject({
        action: 'moved_to_hr',
        fromState: 'awaiting_manager',
        toState: 'awaiting_hr',
      });
      expect(t.actions.at(-1)?.note).toContain(reasonPart);
      expect(String(t.actions.at(-1)?.actorUserId)).toBe(hrUserId);
      expect(t.audits.at(-1)).toMatchObject({
        action: 'transition',
        actorUserId: hrUserId,
        before: { state: 'awaiting_manager', directManagerUserId: oldManagerUserId },
        after: { state: 'awaiting_hr', directManagerUserId: null },
        meta: { transition: 'moved_to_hr' },
      });
    }

    it('manager removed from the file → «بانتظار الموارد البشرية» with the reason in the stage log and audit, HR notified and decides along the route; the old manager can no longer act', async () => {
      const { hr, boss, staff, me, mgr, deptMgr } = await peopleSetup();
      const hrUser = await User.findOne({ email: 'hr.officer@eayni.local' }).lean();
      const leave = await raiseLeave(me);
      const perm = await api(me).post('/hr/requests', {
        type: 'permission',
        details: { date: '2027-02-10', startTime: '09:00', endTime: '10:00', reason: 'موعد تجريبي' },
      });
      expect(perm.body.state).toBe('awaiting_manager');
      const adv = await raiseAdvance(me);
      expect(await numbersIn(hr, 'queue')).toEqual([]);

      const res = await changeManager(hr, staff._id, null);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      for (const id of [leave.id, perm.body._id as string, adv.id])
        await expectMovedToHr(hr, id, String(hrUser!._id), 'أُزيل المدير المباشر', boss.userId);
      // HR's own queue and notification center [EP §15].
      expect((await numbersIn(hr, 'queue')).sort()).toEqual(
        [leave.number, perm.body.number, adv.number].sort(),
      );
      const notes = await inbox(hr);
      for (const n of [leave.number, perm.body.number, adv.number])
        expect(
          notes.filter((x) => x.titleAr === 'طلب موظف بانتظار الموارد البشرية' && x.bodyAr?.includes(n)),
        ).toHaveLength(1);

      // The old manager can no longer act: the request left his inbox and his team's scope.
      expect(await numbersIn(mgr, 'inbox')).toEqual([]);
      expect((await act(mgr, leave.id, 'approve')).status).toBe(404);
      expect((await act(mgr, leave.id, 'manager_approve')).status).toBe(404);
      // A department manager who sees it by department scope may not decide it either (DECISIONS §4).
      expect((await act(deptMgr, leave.id, 'approve')).status).toBe(403);
      expect((await act(deptMgr, leave.id, 'manager_approve')).status).toBe(400); // the manager's stage is over
      expect((await act(me, leave.id, 'approve')).status).toBe(403);

      // HR decides along the type's route from the HR state (FLW-21): leave → HR final; a raw code of the other branch
      // is refused; a rejection needs its reason; an advance goes on to the final approver with the same number.
      expect((await act(hr, leave.id, 'hr_forward_final')).status).toBe(403);
      const ok = await act(hr, leave.id, 'approve');
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body).toMatchObject({ state: 'approved', pendingWith: null });
      expect(
        (await inbox(me)).filter((n) => n.type === 'request.decided' && n.bodyAr?.includes(leave.number)),
      ).toHaveLength(1);
      expect((await act(hr, perm.body._id, 'reject')).status).toBe(400);
      const no = await act(hr, perm.body._id, 'reject', { reason: 'لا يناسب موعد العمل' });
      expect(no.status).toBe(200);
      expect(no.body.state).toBe('rejected');
      expect((await act(hr, adv.id, 'hr_approve')).status).toBe(403);
      const fwd = await act(hr, adv.id, 'approve');
      expect(fwd.status, JSON.stringify(fwd.body)).toBe(200);
      expect(fwd.body).toMatchObject({ state: 'awaiting_final', pendingWith: 'finance', number: adv.number });

      // The whole story of the leave request, append-only.
      expect((await trail(leave.id)).actions.map((a) => a.action)).toEqual([
        'created',
        'submit_to_manager',
        'moved_to_hr',
        'hr_approve',
      ]);
      // A new request of the same employee goes straight to HR (no manager on file).
      const next = await api(me).post('/hr/requests', {
        type: 'leave',
        details: {
          leaveType: 'annual',
          startDate: '2027-03-07',
          endDate: '2027-03-08',
          reason: 'إجازة تجريبية',
        },
      });
      expect(next.body).toMatchObject({ state: 'awaiting_hr', pendingWith: 'hr' });
    });

    it('manager replaced by an employee with no account, or with a disabled account → the same move to HR, the reason says why', async () => {
      const { ops, hr, boss, staff, me, mgr } = await peopleSetup();
      const hrUser = await User.findOne({ email: 'hr.officer@eayni.local' }).lean();
      const noAccount = await api(hr).post(
        '/hr/employees',
        employeeBody({
          firstNameAr: 'فهد',
          workEmail: 'fahad@eayni.local',
          identity: { type: 'national_id', number: '1000000103' },
          departmentId: String(ops._id),
          createAccount: false,
        }),
      );
      expect(noAccount.status, JSON.stringify(noAccount.body)).toBe(201);
      expect(noAccount.body.userId).toBeFalsy();
      const first = await raiseLeave(me);
      expect((await changeManager(hr, staff._id, noAccount.body._id)).status).toBe(200);
      await expectMovedToHr(hr, first.id, String(hrUser!._id), 'ليس له حساب نشط', boss.userId);
      expect(await numbersIn(hr, 'queue')).toEqual([first.number]);
      expect((await act(mgr, first.id, 'approve')).status).toBe(404);
      expect((await act(hr, first.id, 'approve')).body.state).toBe('approved');

      // A manager whose account is disabled (for example after the end of service) can't decide either.
      const disabled = await api(hr).post(
        '/hr/employees',
        employeeBody({
          firstNameAr: 'ماجد',
          workEmail: 'majed@eayni.local',
          identity: { type: 'national_id', number: '1000000104' },
          departmentId: String(ops._id),
        }),
      );
      expect(disabled.status).toBe(201);
      await User.updateOne(
        { _id: disabled.body.userId },
        { $set: { status: 'disabled', disabledAt: new Date() } },
      );
      expect((await changeManager(hr, staff._id, boss._id)).status).toBe(200); // back to a manager who can sign in
      const second = await raiseLeave(me);
      expect((await changeManager(hr, staff._id, disabled.body._id)).status).toBe(200);
      await expectMovedToHr(hr, second.id, String(hrUser!._id), 'ليس له حساب نشط', boss.userId);
      const rec = await HrRequestAction.find({ requestId: second.id }).lean();
      expect(rec.at(-1)?.changes).toMatchObject({
        cause: 'manager_without_account',
        toManagerUserId: disabled.body.userId,
      });
      expect((await act(hr, second.id, 'approve')).body.state).toBe('approved');

      // The submission follows the same rule: with the disabled manager on file, a new request never waits for him.
      const third = await api(me).post('/hr/requests', {
        type: 'leave',
        details: {
          leaveType: 'annual',
          startDate: '2027-04-04',
          endDate: '2027-04-05',
          reason: 'إجازة تجريبية',
        },
      });
      expect(third.status, JSON.stringify(third.body)).toBe(201);
      expect(third.body).toMatchObject({ state: 'awaiting_hr', pendingWith: 'hr' });
      expect(third.body.flags).toContain('no_direct_manager');
      expect(third.body.directManagerUserId).toBeUndefined();
      expect(await numbersIn(hr, 'queue')).toEqual([third.body.number]);
    });

    it('a manager decision that lands first wins: nothing moves to HR, and the request no longer names the old manager', async () => {
      const { hr, staff, me, mgr } = await peopleSetup();
      const leave = await raiseLeave(me);
      // The race, replayed: the manager-change handler reads the open requests just before the manager's approval lands,
      // so it is handed the copy read before the approval.
      const stale = await HrRequest.find({ _id: leave.id });
      expect((await act(mgr, leave.id, 'approve')).body.state).toBe('awaiting_hr');
      const before = await trail(leave.id);
      const spy = vi.spyOn(HrRequest, 'find').mockReturnValueOnce(Promise.resolve(stale) as never);
      try {
        expect((await changeManager(hr, staff._id, null)).status).toBe(200);
        // The handler's own read of the employee's open requests is the one that was handed the stale copy.
        const filter = (spy.mock.calls as unknown[][])[0]?.[0] as { employeeId?: unknown } | undefined;
        expect(String(filter?.employeeId)).toBe(staff._id);
      } finally {
        spy.mockRestore();
      }
      const now = await HrRequest.findById(leave.id).lean();
      expect(now).toMatchObject({ state: 'awaiting_hr', pendingWith: 'hr' });
      expect(now?.directManagerUserId).toBeUndefined();
      expect(now?.flags).not.toContain('no_direct_manager');
      const after = await trail(leave.id);
      expect(after.stages.map((x) => x.transition)).toEqual(before.stages.map((x) => x.transition));
      expect(after.actions).toHaveLength(before.actions.length);
      expect(after.audits).toHaveLength(before.audits.length);
      expect((await act(hr, leave.id, 'approve')).body.state).toBe('approved');
    });

    it('manager replaced by one with an active account → the request moves to the new manager, who decides it (existing behaviour)', async () => {
      const { ops, hr, staff, me, mgr } = await peopleSetup();
      const newBoss = await api(hr).post(
        '/hr/employees',
        employeeBody({
          firstNameAr: 'نايف',
          workEmail: 'nayef@eayni.local',
          identity: { type: 'national_id', number: '1000000105' },
          departmentId: String(ops._id),
        }),
      );
      expect(newBoss.status).toBe(201);
      const newMgr = await activateAccount('nayef@eayni.local', newBoss.body.temporaryPassword);
      const leave = await raiseLeave(me);
      expect((await changeManager(hr, staff._id, newBoss.body._id)).status).toBe(200);
      const rec = await api(hr).get(`/hr/requests/${leave.id}`);
      expect(rec.body).toMatchObject({
        state: 'awaiting_manager',
        pendingWith: 'manager',
        directManagerUserId: newBoss.body.userId,
      });
      const t = await trail(leave.id);
      expect(t.stages.at(-1)).toMatchObject({
        transition: 'reassigned_manager',
        toState: 'awaiting_manager',
      });
      expect(t.actions.map((a) => a.action)).toEqual(['created', 'submit_to_manager', 'reassigned_manager']);
      expect(await numbersIn(hr, 'queue')).toEqual([]);
      expect(await numbersIn(newMgr, 'inbox')).toEqual([leave.number]);
      expect((await act(mgr, leave.id, 'approve')).status).toBe(404);
      const ok = await act(newMgr, leave.id, 'approve');
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body.state).toBe('awaiting_hr');
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Scenario 6 — an outgoing letter through Governance's review to the executive's approval and its LTR-OUT code
// [GOV §1.7; POL-ADM-001; DECISIONS §34 «GOV-r — الخطابات الصادرة», §47 NUM2 G1–G2]
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const YEAR = Number(
  new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(new Date()),
);
const LTR = (n: number) => `LTR-OUT-${YEAR}-${String(n).padStart(3, '0')}`;
type LetterView = {
  _id: string;
  state: string;
  number: string | null;
  numberStatus: string;
  departmentNameAr: string;
  events: { type: string; number: string; note: string }[];
  can: Record<string, boolean>;
};

describe('Scenario 6 — outgoing letter: Governance drafts → review → executive approval → LTR-OUT code [GOV §1.7; DECISIONS §47 G1–G2]', () => {
  it('no number until the executive approves; the code is issued once, lands in «سجل الترميز» with the responsible department, the next letter takes the next code; who approves is enforced; the register refuses writes', async () => {
    const fx = await govSetup();
    const { t, u } = fx;
    const letterApi = (token: string) => ({
      open: async (id: string) => {
        const res = await api(token).get(`/governance/letters/${id}`);
        expect(res.status).toBe(200);
        return res.body as LetterView;
      },
      step: (id: string, s: string, body?: object) => api(token).post(`/governance/letters/${id}/${s}`, body),
      queue: async (state: string) =>
        ((await api(token).get(`/governance/letters?state=${state}`)).body.items as { _id: string }[]).map(
          (x) => x._id,
        ),
    });
    const audits = (id: string) =>
      AuditLog.find({ resource: 'governance.letters', resourceId: id }).sort({ at: 1, _id: 1 }).lean();
    const registerTotal = async () =>
      (await api(t.bassam).get('/coding/register?classification=LTR-OUT')).body.total as number;

    // Step 1 — a Governance member drafts the letter: «مسودة», no number, nothing in the register.
    const draft = await api(t.ziad).post('/governance/letters', {
      subject: 'طلب تزويد ببيانات تجريبية',
      body: 'السلام عليكم\nنص تجريبي لخطاب صادر من الحوكمة والرقابة.',
      attachmentsNote: '',
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    const id = draft.body._id as string;
    expect(draft.body).toMatchObject({
      state: 'draft',
      number: null,
      numberStatus: 'draft',
      departmentNameAr: 'الحوكمة والرقابة',
    });
    expect((await api(t.ziad).get(`/governance/letters/${id}/print`)).text).toContain(
      'مسودة — يصدر الرقم عند الاعتماد',
    );
    expect(await registerTotal()).toBe(0);
    expect((await audits(id)).map((a) => a.action)).toEqual(['create', 'view']); // the print is logged too

    // Step 2 — the author sends it for review → the other Governance members are told and see it in their queue.
    // Only the letter's writers (Governance for a Governance letter, DECISIONS §34 L7) submit it: another department's
    // manager doesn't see it, and the executive doesn't write or submit letters.
    expect((await letterApi(t.sultan).step(id, 'submit')).status).toBe(404);
    expect((await letterApi(t.ceo).step(id, 'submit')).status).toBe(404);
    const sub = await letterApi(t.ziad).step(id, 'submit');
    expect(sub.status).toBe(200);
    expect(sub.body).toMatchObject({ state: 'in_review', number: null, numberStatus: 'draft' });
    expect(await letterApi(t.hamad).queue('in_review')).toEqual([id]);
    expect(
      (await inbox(t.hamad)).filter(
        (n) => n.type === 'gov.letter.submitted' && n.link === `/governance/letters/${id}`,
      ),
    ).toHaveLength(1);
    expect((await inbox(t.bassam)).filter((n) => n.type === 'gov.letter.submitted')).toHaveLength(1);
    expect((await inbox(t.ziad)).filter((n) => n.type === 'gov.letter.submitted')).toHaveLength(0); // not the author himself
    // The author never reviews his own letter; the executive doesn't see it before it is forwarded.
    expect((await letterApi(t.ziad).step(id, 'forward')).status).toBe(403);
    expect((await letterApi(t.ceo).step(id, 'approve')).status).toBe(404);
    expect(await letterApi(t.ceo).queue('in_review')).toEqual([]);

    // Step 3 — the reviewer returns it with a reason; the author is told, edits and sends it again.
    expect((await letterApi(t.hamad).step(id, 'return', {})).status).toBe(400);
    const back = await letterApi(t.hamad).step(id, 'return', { reason: 'يرجى ذكر الجهة المرسل إليها' });
    expect(back.body).toMatchObject({ state: 'returned', number: null });
    expect(
      (await inbox(t.ziad)).filter(
        (n) => n.type === 'gov.letter.returned' && n.bodyAr?.includes('يرجى ذكر الجهة المرسل إليها'),
      ),
    ).toHaveLength(1);
    const edited = await api(t.ziad).put(`/governance/letters/${id}`, {
      subject: 'طلب تزويد ببيانات تجريبية إلى جهة تجريبية',
      body: 'السلام عليكم\nنص تجريبي معدّل.',
      attachmentsNote: '',
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect((await letterApi(t.ziad).step(id, 'submit')).body.state).toBe('in_review');

    // Step 4 — the reviewer forwards it → the executive is told and sees it in his queue; still no number.
    const fwd = await letterApi(t.hamad).step(id, 'forward');
    expect(fwd.status).toBe(200);
    expect(fwd.body).toMatchObject({ state: 'with_executive', number: null, numberStatus: 'draft' });
    expect(await letterApi(t.ceo).queue('with_executive')).toEqual([id]);
    expect(
      (await inbox(t.ceo)).filter(
        (n) => n.type === 'gov.letter.forwarded' && n.link === `/governance/letters/${id}`,
      ),
    ).toHaveLength(1);
    expect((await letterApi(t.ceo).open(id)).can).toMatchObject({ approve: true, return: true, edit: false });
    expect(await registerTotal()).toBe(0);

    // Refusals at the approval: the author, another Governance member and the Governance manager may not take the
    // executive's step (403); the system admin doesn't even see the letter (404) and has no approval right [FIN §12].
    for (const who of ['ziad', 'hamad', 'bassam'] as const) {
      const res = await letterApi(t[who]).step(id, 'approve');
      expect(res.status, who).toBe(403);
      expect(res.body.error.message, who).toMatch(/للإدارة التنفيذية فقط/);
    }
    expect((await letterApi(t.admin).step(id, 'approve')).status).toBe(404);
    expect((await letterApi(t.hamad).open(id)).number).toBeNull();
    expect(await registerTotal()).toBe(0);

    // Step 5 — the executive approves: the code is issued once, at this step, and the author is told.
    const ok = await letterApi(t.ceo).step(id, 'approve');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ state: 'approved', number: LTR(1), numberStatus: 'approved' });
    expect(
      (await inbox(t.ziad)).filter((n) => n.type === 'gov.letter.approved' && n.bodyAr?.startsWith(LTR(1))),
    ).toHaveLength(1);
    expect((await letterApi(t.ceo).step(id, 'approve')).status).toBe(409); // approved once
    expect(await DocumentCode.countDocuments({ documentId: id })).toBe(1);
    // «سجل الترميز»: the code with its document, the responsible department (the letter's: Governance), who issued it.
    const row = await api(t.bassam).get(`/coding/register/${LTR(1)}`);
    expect(row.status).toBe(200);
    expect(row.body).toMatchObject({
      code: LTR(1),
      classification: 'LTR-OUT',
      documentType: 'gov.letter',
      documentId: id,
      title: 'طلب تزويد ببيانات تجريبية إلى جهة تجريبية',
      departmentId: String(fx.dept.governance._id),
      departmentNameAr: 'الحوكمة والرقابة',
      link: `/governance/letters/${id}`,
      state: 'approved',
      issuedBy: { userId: String(u.ceo._id), nameAr: 'الرئيس التنفيذي' },
    });
    expect(row.body.events.map((e: { type: string }) => e.type)).toEqual(['issued']);
    expect((await api(t.ceo).get(`/coding/register?q=${LTR(1)}`)).body.total).toBe(1);
    expect(await AuditLog.countDocuments({ resource: 'coding.code', resourceId: LTR(1) })).toBe(1);
    // The letter's own log and audit trail, append-only, end with the approval and its code.
    const view = await letterApi(t.ziad).open(id);
    expect(view.events.map((e) => e.type)).toEqual([
      'created',
      'printed',
      'submitted',
      'returned',
      'edited',
      'submitted',
      'forwarded',
      'approved',
    ]);
    expect(view.events.at(-1)).toMatchObject({ type: 'approved', number: LTR(1) });
    expect(view.events[1]).toMatchObject({ type: 'printed', number: '' }); // printed as a draft, without a number
    expect(view.events[3]).toMatchObject({ type: 'returned', note: 'يرجى ذكر الجهة المرسل إليها' });
    expect((await audits(id)).map((a) => a.action)).toEqual([
      'create',
      'view',
      'transition',
      'transition',
      'update',
      'transition',
      'transition',
      'approve',
    ]);
    expect(await GovLetterEvent.countDocuments({ letterId: id })).toBe(8);
    const print = (await api(t.ziad).get(`/governance/letters/${id}/print`)).text;
    expect(print).toContain(LTR(1));
    expect(print).not.toContain('يصدر الرقم عند الاعتماد');

    // Step 6 — a second letter (a department manager's, Sales) takes the next code, with its own department.
    const second = await api(t.sultan).post('/governance/letters', {
      subject: 'خطاب تجريبي ثان',
      body: 'نص تجريبي ثان.',
      attachmentsNote: '',
    });
    expect(second.status).toBe(201);
    const id2 = second.body._id as string;
    expect((await letterApi(t.sultan).step(id2, 'submit')).status).toBe(200);
    expect((await letterApi(t.hamad).step(id2, 'forward')).status).toBe(200);
    expect((await letterApi(t.sultan).open(id2)).number).toBeNull();
    const ok2 = await letterApi(t.ceo).step(id2, 'approve');
    expect(ok2.body).toMatchObject({ state: 'approved', number: LTR(2), departmentNameAr: 'المبيعات' });
    expect((await api(t.ceo).get(`/coding/register/${LTR(2)}`)).body).toMatchObject({
      departmentNameAr: 'المبيعات',
      documentId: id2,
    });
    expect(await registerTotal()).toBe(2);
    // §52 ز: every department reads the whole register, read only. The Sales manager reads his department's code in full
    // with its link (he wrote that letter); Governance's code shows only its number, type, department, date and state.
    type Row = { code: string; restricted: boolean; title: string; link: string | null };
    const sales = await api(t.sultan).get('/coding/register');
    expect(sales.status).toBe(200);
    const salesRows = new Map((sales.body.items as Row[]).map((r) => [r.code, r]));
    expect([...salesRows.keys()].sort()).toEqual([LTR(1), LTR(2)]);
    expect(salesRows.get(LTR(2))).toMatchObject({
      restricted: false,
      title: 'خطاب تجريبي ثان',
      link: `/governance/letters/${id2}`,
    });
    expect(salesRows.get(LTR(1))).toMatchObject({
      restricted: true,
      title: '',
      link: null,
      departmentNameAr: 'الحوكمة والرقابة',
      state: 'approved',
    });
    expect((await api(t.sultan).get(`/coding/register/${LTR(1)}`)).body).toMatchObject({
      restricted: true,
      title: '',
      link: null,
    });
    // A Sales staff member reads both numbers; neither letter is his to open, so neither shows a title or a link, and the
    // letter's own route still refuses him. The system admin, with no department, is still refused.
    const staff = await api(t.reem).get('/coding/register');
    expect(staff.status).toBe(200);
    expect((staff.body.items as Row[]).map((r) => [r.code, r.restricted, r.title, r.link]).sort()).toEqual([
      [LTR(1), true, '', null],
      [LTR(2), true, '', null],
    ]);
    expect((await api(t.reem).get(`/governance/letters/${id2}`)).status).toBe(404);
    expect((await api(t.admin).get('/coding/register')).status).toBe(403);

    // The register refuses every write, whoever asks [POL-ADM-001 controls 1–4]: no manual number, no edit, no delete.
    const before = await DocumentCode.find().sort({ code: 1 }).lean();
    const beforeEvents = await DocumentCodeEvent.countDocuments();
    for (const who of ['ceo', 'bassam', 'ziad', 'admin'] as const) {
      const writes = [
        request(app())
          .post('/api/v1/coding/register')
          .set(auth(t[who]))
          .send({ code: LTR(3), title: 'رقم يدوي' }),
        request(app())
          .post('/api/v1/coding/issue')
          .set(auth(t[who]))
          .send({ classification: 'LTR-OUT', documentId: id }),
        request(app())
          .put(`/api/v1/coding/register/${LTR(1)}`)
          .set(auth(t[who]))
          .send({ title: 'تعديل' }),
        request(app())
          .patch(`/api/v1/coding/register/${LTR(1)}`)
          .set(auth(t[who]))
          .send({ state: 'cancelled' }),
        request(app())
          .delete(`/api/v1/coding/register/${LTR(1)}`)
          .set(auth(t[who])),
        request(app())
          .post(`/api/v1/coding/register/${LTR(1)}/cancel`)
          .set(auth(t[who]))
          .send({ reason: 'تجربة' }),
      ];
      const answers = await Promise.all(writes);
      answers.forEach((res, i) => {
        expect(res.status, `${who} write ${i}`).toBe(405);
        expect(res.body.error.code, `${who} write ${i}`).toBe('manual_number_forbidden');
      });
    }
    expect(await DocumentCode.find().sort({ code: 1 }).lean()).toEqual(before);
    expect(await DocumentCodeEvent.countDocuments()).toBe(beforeEvents);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Scenario 7 — HR invites a new employee, who activates the account and signs in [EP §3; EP §5; DECISIONS §49]
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('Scenario 7 — employee invitation → activation → sign-in [EP §3; EP §5.4–5.5; DECISIONS §49]', () => {
  it('HR adds and invites; the link shows only name and department; the employee sets a password, fills the allowed fields, accepts the notice; sent → opened → activated with its log; the used link is dead; the employee signs in and reads his own profile; HR sees the final state', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const hrDept = await makeDepartment('hr', 'الموارد البشرية');
    const ops = await makeDepartment('ops', 'التشغيل');
    const hrUser = await makeUser('hr.inviter@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }], {
      departmentId: hrDept._id,
      displayNameAr: 'موظفة الموارد البشرية',
    });
    const hr = await loginAs('hr.inviter@eayni.local');
    const pubIp = '10.77.0.7';
    const pub = (path: string, body: object) =>
      request(app()).post(`/api/v1/auth/invitations${path}`).set('X-Forwarded-For', pubIp).send(body);
    const CHOSEN = PASSWORD; // the test helpers' sample password, chosen by the invitee
    const activation = (token: string, over: Record<string, unknown> = {}) => ({
      token,
      password: CHOSEN,
      confirmPassword: CHOSEN,
      privacyAccepted: true,
      privacyVersion: INVITATION_PRIVACY_VERSION,
      ...over,
    });
    const invitationAudits = (id: string) =>
      AuditLog.find({ resource: 'hr.invitations', resourceId: id }).sort({ at: 1, _id: 1 }).lean();

    // Step 1 — HR adds the employee's file (no account yet), with a direct manager; he is a candidate for an invitation.
    const boss = await api(hr).post(
      '/hr/employees',
      employeeBody({
        firstNameAr: 'خالد',
        workEmail: 'khaled.boss@eayni.local',
        identity: { type: 'national_id', number: '1000000301' },
        departmentId: String(ops._id),
        createAccount: false,
      }),
    );
    expect(boss.status, JSON.stringify(boss.body)).toBe(201);
    const added = await api(hr).post(
      '/hr/employees',
      employeeBody({
        firstNameAr: 'نورة',
        lastNameAr: 'التجريبية',
        gender: 'female',
        nationality: 'سعودية',
        workEmail: 'noura@eayni.local',
        identity: { type: 'national_id', number: '1000000302' },
        departmentId: String(ops._id),
        directManagerId: boss.body._id,
        createAccount: false,
      }),
    );
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const employeeId = added.body._id as string;
    expect(added.body.temporaryPassword).toBeUndefined();
    const candidates = await api(hr).get('/hr/invitations/candidates');
    expect(candidates.body.items.map((x: { _id: string }) => x._id)).toContain(employeeId);

    // Step 2 — HR invites: «مرسلة», the link comes back once; the account exists but can't sign in yet.
    const sent = await api(hr).post('/hr/invitations', { employeeIds: [employeeId] });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body.skipped).toEqual([]);
    const { invitationId, link } = sent.body.created[0] as { invitationId: string; link: string };
    const token = link.split('/invite/')[1]!;
    let list = await api(hr).get('/hr/invitations');
    expect(list.body.items.find((i: { _id: string }) => i._id === invitationId)).toMatchObject({
      state: 'sent',
      stateAr: 'مرسلة',
    });
    expect(list.body.counts).toMatchObject({ sent: 1, opened: 0, activated: 0 });
    expect(JSON.stringify(list.body)).not.toContain(token);
    const account = (await User.findOne({ email: 'noura@eayni.local' }).lean())!;
    expect(account.status).toBe('disabled');
    expect(
      (await request(app()).post('/api/v1/auth/login').send({ email: 'noura@eayni.local', password: CHOSEN }))
        .status,
    ).toBe(401);
    expect((await invitationAudits(invitationId)).map((a) => a.action)).toEqual(['create', 'send']);

    // Step 3 — the invitee opens the link: the name and the department only (no email, identity, manager).
    const opened = await pub('/open', { token });
    expect(opened.status).toBe(200);
    expect(Object.keys(opened.body).sort()).toEqual([
      'departmentNameAr',
      'fullNameAr',
      'passwordMinLength',
      'privacyVersion',
    ]);
    expect(opened.body).toMatchObject({
      fullNameAr: 'نورة التجريبية',
      departmentNameAr: 'التشغيل',
      privacyVersion: INVITATION_PRIVACY_VERSION,
    });
    const shown = JSON.stringify(opened.body);
    for (const hidden of ['noura@eayni.local', '1000000302', 'خالد']) expect(shown).not.toContain(hidden);
    let detail = await api(hr).get(`/hr/invitations/${invitationId}`);
    expect(detail.body.state).toBe('opened');
    expect(detail.body.history.map((h: { type: string }) => h.type)).toEqual(['created', 'sent', 'opened']);

    // Step 4 — the invitee uploads a photo through the invitation, then activates: the notice must be accepted.
    const pre = await pub('/photo', { token, fileName: 'photo.jpg', mimeType: 'image/jpeg', size: 4 });
    expect(pre.status, JSON.stringify(pre.body)).toBe(201);
    const url = new URL(pre.body.upload.url);
    expect(
      (
        await request(app())
          .put(url.pathname + url.search)
          .set('Content-Type', 'image/jpeg')
          .send(Buffer.from('jpeg'))
      ).status,
    ).toBe(200);
    expect((await pub('/activate', activation(token, { privacyAccepted: false }))).status).toBe(400);
    expect(
      (
        await pub(
          '/activate',
          activation(token, { bank: { bankName: 'بنك', iban: 'SA0000000000000000000000' } }),
        )
      ).status,
    ).toBe(400); // not a field the invitee fills
    expect((await User.findById(account._id).lean())!.status).toBe('disabled');
    const done = await pub(
      '/activate',
      activation(token, {
        photoAttachmentId: pre.body.attachmentId,
        contact: {
          mobile: '+966500000777',
          address: { city: 'مدينة تجريبية', district: 'حي تجريبي', postalCode: '00000' },
        },
      }),
    );
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toEqual({ ok: true, mfa: 'none', email: 'noura@eayni.local' });
    expect(JSON.stringify(done.body)).not.toContain(CHOSEN);

    // Step 5 — the used link is dead: opening, a photo or a second activation get the generic answer.
    for (const res of [
      await pub('/open', { token }),
      await pub('/activate', activation(token)),
      await pub('/photo', { token, fileName: 'x.jpg', mimeType: 'image/jpeg', size: 4 }),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('invitation_invalid');
    }

    // Step 6 — signed in by the activation, and again with a fresh login: the employee reads his own profile.
    const session = tokenFromCookies(done);
    const me = await api(session).get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ user: { email: 'noura@eayni.local' }, mustChangePassword: false });
    const login = await request(app())
      .post('/api/v1/auth/login')
      .send({ email: 'noura@eayni.local', password: CHOSEN });
    expect(login.status).toBe(200);
    const fresh = tokenFromCookies(login);
    const profile = await api(fresh).get('/hr/me');
    expect(profile.status, JSON.stringify(profile.body)).toBe(200);
    expect(profile.body).toMatchObject({
      _id: employeeId,
      fullNameAr: 'نورة التجريبية',
      mobile: '+966500000777',
      address: { city: 'مدينة تجريبية', district: 'حي تجريبي', postalCode: '00000' },
      photoAttachmentId: pre.body.attachmentId,
      labels: { department: 'التشغيل', directManager: boss.body.fullNameAr },
    });
    expect((await api(fresh).get(`/files/${pre.body.attachmentId}/url`)).status).toBe(200); // his own photo
    expect((await api(fresh).get('/hr/requests/types')).status).toBe(200); // the portal's «رفع طلب» opens
    expect((await api(fresh).get('/notifications')).status).toBe(200);
    expect((await api(fresh).get('/hr/invitations')).status).toBe(403); // an employee, not HR

    // Step 7 — HR sees the final state, is told, and the log and audit trail hold every step.
    list = await api(hr).get('/hr/invitations');
    expect(list.body.items.find((i: { _id: string }) => i._id === invitationId)).toMatchObject({
      state: 'activated',
    });
    expect(list.body.counts).toMatchObject({ sent: 0, opened: 0, activated: 1 });
    detail = await api(hr).get(`/hr/invitations/${invitationId}`);
    expect(detail.body.state).toBe('activated');
    expect(detail.body.history.map((h: { type: string }) => h.type)).toEqual([
      'created',
      'sent',
      'opened',
      'activated',
    ]);
    expect(
      (await inbox(hr)).filter(
        (n) => n.titleAr === 'فعّل موظف حسابه' && n.bodyAr?.includes('نورة التجريبية'),
      ),
    ).toHaveLength(1);
    // The invitation's audit trail, in order: created «مرسلة», the mail sent, opened by the invitee, activated by him.
    const trailOf = await invitationAudits(invitationId);
    expect(
      trailOf.map((a) => [
        a.action,
        (a.before as { state?: string } | undefined)?.state ?? null,
        (a.after as { state?: string } | undefined)?.state ?? null,
      ]),
    ).toEqual([
      ['create', null, 'sent'],
      ['send', null, null],
      ['update', 'sent', 'opened'],
      ['update', 'opened', 'activated'],
    ]);
    expect(trailOf.map((a) => a.actorUserId)).toEqual([
      String(hrUser._id),
      String(hrUser._id),
      String(account._id),
      String(account._id),
    ]);
    expect((trailOf[1].meta as { channel?: string }).channel).toBe('email');
    expect(
      await AuditLog.countDocuments({
        resource: 'users',
        resourceId: String(account._id),
        'meta.activatedByInvitation': true,
      }),
    ).toBe(1);
    expect(
      await AuditLog.countDocuments({
        resource: 'hr.employees',
        resourceId: employeeId,
        'meta.invitation': true,
      }),
    ).toBe(1);
    expect(await HrInvitationEventLog.countDocuments({ invitationId })).toBe(4);
    // The activated employee is no longer a candidate, a new invitation is skipped, and the used one is not re-sent.
    expect(
      (await api(hr).get('/hr/invitations/candidates')).body.items.map((x: { _id: string }) => x._id),
    ).not.toContain(employeeId);
    const again = await api(hr).post('/hr/invitations', { employeeIds: [employeeId] });
    expect(again.body.created).toEqual([]);
    expect(again.body.skipped[0]).toMatchObject({ employeeId, reason: 'account_active' });
    expect((await api(hr).post(`/hr/invitations/${invitationId}/resend`)).status).toBe(409);
  });
});
