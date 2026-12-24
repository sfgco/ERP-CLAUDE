import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import {
  activateAccount,
  auth,
  loginAs,
  makeDepartment,
  makeUser,
  PASSWORD,
  testApp,
} from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { FinCustody } from '../finance/payments.model';
import { DisciplinaryAction } from './performance.model';
import type { FieldsOf } from '../../db';

const DAY = 86_400_000;
const api = (token: string) => ({
  get: (p: string) => request(testApp()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, body?: object) => request(testApp()).post(`/api/v1${p}`).set(auth(token)).send(body),
});

/**
 * EP3 «الملف الشخصي» (DECISIONS §40 Q13–Q15): «العهدة» — the HR register and the Finance custodies I hold; «الإنذارات»
 * — what was delivered to me; and goal progress, which the direct manager records, no longer the employee.
 */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const ops = await makeDepartment('ops', 'التشغيل');
  await makeUser('hr@eayni.local', [{ role: 'employee' }, { role: 'hr_manager' }]);
  await makeUser('admin@eayni.local', [{ role: 'system_admin' }]);
  // The executive role alone: the employee role would bring `hr.discipline:view` at scope own.
  await makeUser('exec@eayni.local', [{ role: 'executive' }]);
  const [hr, admin, exec] = await Promise.all(
    ['hr', 'admin', 'exec'].map((u) => loginAs(`${u}@eayni.local`)),
  );
  let n = 0;
  const mk = async (email: string, first: string, directManagerId?: string) => {
    const r = await api(hr).post('/hr/employees', {
      firstNameAr: first,
      lastNameAr: 'الشهري',
      gender: 'male',
      nationality: 'سعودي',
      workEmail: email,
      identity: {
        type: 'national_id',
        number: `10${String(81000000 + ++n).padStart(8, '0')}`,
        expiryDate: new Date(Date.now() + 400 * DAY),
      },
      hireDate: '2024-01-10',
      departmentId: String(ops._id),
      directManagerId,
      basicSalaryHalalas: 600_000,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return {
      employeeId: r.body._id as string,
      userId: r.body.userId as string,
      token: await activateAccount(email, r.body.temporaryPassword),
    };
  };
  const mgr = await mk('mgr@eayni.local', 'خالد');
  const a = await mk('a@eayni.local', 'عمر', mgr.employeeId);
  const b = await mk('b@eayni.local', 'راشد', mgr.employeeId);
  return { hr, admin, exec, ops, mgr, a, b };
}

describe('EP3 «العهدة» — GET /hr/me/custody [HR §3.3; FIN §3; DECISIONS §40 Q14]', () => {
  it('lists my HR custody items, then the Finance custodies I hold, open first; never anyone else’s', async () => {
    const { hr, admin, ops, a, b } = await setup();
    const laptop = await api(hr).post(`/hr/employees/${a.employeeId}/custody`, {
      itemName: 'حاسب محمول',
      assetTag: 'IT-0042',
      serialNumber: 'SN-1',
      issuedAt: '2026-01-05',
    });
    expect(laptop.status, JSON.stringify(laptop.body)).toBe(201);
    const card = await api(hr).post(`/hr/employees/${a.employeeId}/custody`, {
      itemName: 'بطاقة دخول',
      issuedAt: '2025-06-01',
    });
    expect(
      (
        await api(hr).post(`/hr/employees/${a.employeeId}/custody/${card.body._id}/return`, {
          returnedAt: '2026-02-01',
          condition: 'سليمة',
        })
      ).status,
    ).toBe(200);
    await api(hr).post(`/hr/employees/${b.employeeId}/custody`, { itemName: 'هاتف', issuedAt: '2026-01-05' });

    const fin = (holder: string, number: string, state: 'open' | 'settled', openedAt: string) =>
      FinCustody.create({
        requestId: new Types.ObjectId(),
        number,
        departmentId: ops._id,
        departmentCode: 'ops',
        holderEmployeeId: holder,
        holderName: 'اسم داخلي',
        purpose: 'مشتريات ميدانية',
        amountHalalas: 500_000,
        settledHalalas: state === 'settled' ? 500_000 : 120_000,
        state,
        openedAt: new Date(openedAt),
      });
    await fin(a.employeeId, 'FRQ-2026-00001', 'settled', '2026-03-01');
    await fin(a.employeeId, 'FRQ-2026-00002', 'open', '2026-01-01');
    await fin(b.employeeId, 'FRQ-2026-00003', 'open', '2026-04-01');

    const mine = await api(a.token).get('/hr/me/custody');
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    // Held items first, then the returned one (its row stays — append-only history).
    expect(mine.body.items.map((c: { itemName: string }) => c.itemName)).toEqual([
      'حاسب محمول',
      'بطاقة دخول',
    ]);
    expect(mine.body.items[1].condition).toBe('سليمة');
    expect(mine.body.finance.map((c: { number: string }) => c.number)).toEqual([
      'FRQ-2026-00002',
      'FRQ-2026-00001',
    ]);
    expect(mine.body.finance[0]).toMatchObject({
      balanceHalalas: 380_000,
      state: 'open',
      departmentAr: 'التشغيل',
    });
    // What stays inside Finance: the holder's name as Finance typed it and the request behind the custody.
    expect(mine.body.finance[0].holderName).toBeUndefined();
    expect(mine.body.finance[0].requestId).toBeUndefined();

    const theirs = await api(b.token).get('/hr/me/custody');
    expect(theirs.body.items.map((c: { itemName: string }) => c.itemName)).toEqual(['هاتف']);
    expect(theirs.body.finance.map((c: { number: string }) => c.number)).toEqual(['FRQ-2026-00003']);

    // Forbidden: the system admin holds no HR custody grant (FIN §12; DECISIONS §21 H3a «Permissions»).
    expect((await api(admin).get('/hr/me/custody')).status).toBe(403);
  });

  it('a user with the grant but no employee file gets 404, never an empty list that looks like «no custody»', async () => {
    const { hr } = await setup();
    expect((await api(hr).get('/hr/me/custody')).status).toBe(404);
  });
});

describe('QA HR-5 — `/auth/me` says whether the account has an employee file [EP §4, §5; DECISIONS §40 Q29]', () => {
  it('true for an employee HR registered, false for the system admin and any account without a file — by the same lookup the «ملفي» endpoints answer 404 by', async () => {
    const { admin, hr, a } = await setup();
    // The seeded admin holds «employee» beside «system_admin»: the grants alone say nothing about a file.
    await makeUser('seeded.admin@eayni.local', [{ role: 'system_admin' }, { role: 'employee' }]);
    const seeded = await loginAs('seeded.admin@eayni.local');
    for (const [who, token, has] of [
      ['employee', a.token, true],
      ['hr (account only)', hr, false],
      ['system admin', admin, false],
      ['seeded admin', seeded, false],
    ] as const) {
      const meRes = await api(token).get('/auth/me');
      expect(meRes.status, who).toBe(200);
      expect(meRes.body.user.hasEmployeeFile, who).toBe(has);
      // The server's own answers are unchanged: the file's endpoints answer 404 without one.
      expect((await api(token).get('/hr/me')).status, who).toBe(has ? 200 : 404);
      expect((await api(token).get('/hr/employees/me')).status, who).toBe(has ? 200 : 404);
    }
    // An account whose stored link names an employee that has no account link back is still without a file.
    await makeUser('linked@eayni.local', [{ role: 'employee' }], { employeeId: new Types.ObjectId() });
    const linked = await api(await loginAs('linked@eayni.local')).get('/auth/me');
    expect(linked.body.user).toMatchObject({ hasEmployeeFile: false });
    expect(linked.body.user.employeeId).toBeTruthy();
    // The login answer carries it too.
    const login = await request(testApp())
      .post('/api/v1/auth/login')
      .send({ email: 'a@eayni.local', password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.hasEmployeeFile).toBe(true);
  });
});

describe('EP3 «الإنذارات» — GET /hr/discipline/me [HR §3.7; DECISIONS §40 Q13]', () => {
  it('shows only the actions delivered to me, without the evidence; the executive holds no discipline grant', async () => {
    const { exec, mgr, a, b } = await setup();
    let n = 0;
    const action = (
      employeeId: string,
      state: FieldsOf<typeof DisciplinaryAction>['state'],
      deliveredAt?: string,
    ) =>
      DisciplinaryAction.create({
        number: `DSP-2026-${String(++n).padStart(5, '0')}`,
        employeeId,
        kind: 'warning_1',
        kindLabelAr: 'إنذار أول',
        violationDate: '2026-11-01',
        description: 'تأخر متكرر',
        issuedBy: mgr.userId,
        state,
        stateEnteredAt: new Date(),
        deliveredAt: deliveredAt ? new Date(deliveredAt) : undefined,
        evidenceAttachmentIds: [new Types.ObjectId()],
      });
    await action(a.employeeId, 'draft');
    await action(a.employeeId, 'pending_approval');
    const older = await action(a.employeeId, 'upheld', '2026-10-01');
    const newer = await action(a.employeeId, 'delivered', '2026-11-10');
    await action(b.employeeId, 'delivered', '2026-11-11');

    const mine = await api(a.token).get('/hr/discipline/me');
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body.items.map((d: { _id: string }) => d._id)).toEqual([
      String(newer._id),
      String(older._id),
    ]);
    expect(mine.body.items[0].evidenceAttachmentIds).toBeUndefined();
    // «/me» is not read as an action's id.
    expect((await api(b.token).get('/hr/discipline/me')).body.items).toHaveLength(1);
    expect((await api(exec).get('/hr/discipline/me')).status).toBe(403);
  });
});

describe('EP3 goal progress [HR §3.7; DECISIONS §40 Q15]', () => {
  it('the direct manager and HR record it; the goal’s own employee is refused (403), another employee sees no goal (404)', async () => {
    const { hr, mgr, a, b } = await setup();
    const goal = await api(mgr.token).post('/hr/performance/goals', {
      employeeId: a.employeeId,
      title: 'إنهاء ملفات العملاء المتأخرة',
      weightBp: 10_000,
    });
    expect(goal.status, JSON.stringify(goal.body)).toBe(201);
    const progress = (token: string, percent: number) =>
      api(token).post(`/hr/performance/goals/${goal.body._id}/progress`, { percent });
    const own = await progress(a.token, 40);
    expect(own.status).toBe(403);
    expect(own.body.error.message).toContain('مديرك المباشر');
    expect((await progress(b.token, 40)).status).toBe(404);
    expect((await progress(mgr.token, 40)).body.percent).toBe(40);
    expect((await progress(hr, 60)).body.percent).toBe(60);
    // The entries stay append-only, and the employee still reads them.
    const me = await api(a.token).get('/hr/performance/me');
    expect(me.body.goals[0].progress).toHaveLength(2);
  });
});
