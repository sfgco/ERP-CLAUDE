import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { activateAccount, auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { User } from '../../core/auth/model';
import { departmentPeopleUserIds } from '../../core/tasks/jobs';

/**
 * MKT-r ج (DECISIONS §25 — «مؤقت حتى تمشيها المراجِعة على رابط التجربة») [EP §9.4, §15]: a new request reaching a
 * department — an employee ticket, from Marketing or from anyone — tells every member of the receiving department and
 * its manager, never the rest of the organisation and never the sender; where the department's members cannot open it
 * (its staff queue switched off), only its managers.
 */
const app = () => testApp();

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const it = await makeDepartment('it', 'التقنية');
  const mkt = await makeDepartment('marketing', 'التسويق');
  const ops = await makeDepartment('ops', 'التشغيل');
  await makeUser('hr@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
  const hr = await loginAs('hr@eayni.local');
  let n = 0;
  const mk = async (email: string, departmentId: unknown, manager = false) => {
    const r = await request(app())
      .post('/api/v1/hr/employees')
      .set(auth(hr))
      .send({
        firstNameAr: 'موظف',
        lastNameAr: `الطلبات${++n}`,
        gender: 'male',
        nationality: 'سعودي',
        workEmail: email,
        identity: { type: 'national_id', number: `10${String(62000000 + n).padStart(8, '0')}` },
        hireDate: '2024-01-10',
        departmentId: String(departmentId),
      });
    expect(r.status).toBe(201);
    if (manager)
      await User.updateOne(
        { _id: r.body.userId },
        { $push: { roles: { role: 'department_manager', departmentId } } },
      );
    return { userId: r.body.userId as string, token: await activateAccount(email, r.body.temporaryPassword) };
  };
  const itMgr = await mk('itmgr2@eayni.local', it._id, true);
  const tech1 = await mk('tech1@eayni.local', it._id);
  const tech2 = await mk('tech2b@eayni.local', it._id);
  const mktMgr = await mk('mktmgr2@eayni.local', mkt._id, true);
  const mktEmp = await mk('mktemp@eayni.local', mkt._id);
  const mktEmp2 = await mk('mktemp2@eayni.local', mkt._id);
  const opsMgr = await mk('opsmgr2@eayni.local', ops._id, true);
  const field = await mk('field@eayni.local', ops._id);
  // A disabled account of IT: never told.
  const gone = await makeUser('gone@eayni.local', [{ role: 'employee' }], {
    departmentId: it._id,
    status: 'disabled',
  });
  return {
    it,
    mkt,
    ops,
    hr,
    itMgr,
    tech1,
    tech2,
    mktMgr,
    mktEmp,
    mktEmp2,
    opsMgr,
    field,
    gone: String(gone._id),
  };
}

const open = (token: string, body: Record<string, unknown> = {}) =>
  request(app())
    .post('/api/v1/tickets')
    .set(auth(token))
    .send({
      departmentCode: 'it',
      type: 'request',
      subject: 'تجهيز حساب لحملة الشتاء',
      body: 'نحتاج بريداً مشتركاً للحملة',
      priority: 'medium',
      fields: { itType: 'access' },
      ...body,
    });
const told = async (ticketId: string) =>
  (await Notification.find({ type: 'ticket.created', 'data.ticketId': ticketId }).select('userId').lean())
    .map((x) => String(x.userId))
    .sort();

describe('MKT-r ج — the new-request notice reaches the receiving department [EP §9.4; DECISIONS §25 MKT-r (c)]', () => {
  it('a Marketing employee’s ticket to IT tells every active member of IT and its manager — nobody else', async () => {
    const s = await setup();
    const t = await open(s.mktEmp.token);
    expect(t.status).toBe(201);
    expect(await told(t.body._id)).toEqual([s.itMgr.userId, s.tech1.userId, s.tech2.userId].sort());
    // Not the sender, not his department, not Operations, not HR, not the disabled account.
    const hrId = String((await User.findOne({ email: 'hr@eayni.local' }).lean())!._id);
    for (const id of [
      s.mktEmp.userId,
      s.mktMgr.userId,
      s.mktEmp2.userId,
      s.opsMgr.userId,
      s.field.userId,
      hrId,
      s.gone,
    ])
      expect(await Notification.countDocuments({ userId: id, type: 'ticket.created' })).toBe(0);
    // Every one told can open what the notice links to.
    for (const p of [s.itMgr, s.tech1, s.tech2]) {
      const got = await request(app()).get(`/api/v1/tickets/${t.body._id}`).set(auth(p.token));
      expect(got.status).toBe(200);
    }
    // …and those not told cannot.
    for (const p of [s.mktEmp2, s.opsMgr, s.field])
      expect((await request(app()).get(`/api/v1/tickets/${t.body._id}`).set(auth(p.token))).status).toBe(404);
  });

  it('the same from any department to any department: an Operations ticket to Marketing tells Marketing’s members and manager', async () => {
    const s = await setup();
    const t = await open(s.field.token, { departmentCode: 'marketing', type: 'inquiry', fields: {} });
    expect(t.status).toBe(201);
    expect(await told(t.body._id)).toEqual([s.mktMgr.userId, s.mktEmp.userId, s.mktEmp2.userId].sort());
    expect(await Notification.countDocuments({ userId: s.itMgr.userId, type: 'ticket.created' })).toBe(0);
  });

  it('where the department’s staff queue is off its members cannot open the ticket, so only its managers are told', async () => {
    const s = await setup();
    await setSetting('tickets.staffQueueDepartments', { it: false }, SYSTEM_ACTOR);
    const t = await open(s.mktEmp.token);
    expect(t.status).toBe(201);
    expect(await told(t.body._id)).toEqual([s.itMgr.userId]);
    expect((await request(app()).get(`/api/v1/tickets/${t.body._id}`).set(auth(s.tech1.token))).status).toBe(
      404,
    );
  });

  it('the one helper: managers and active members of that department only, never the sender; staff:false keeps the managers', async () => {
    const s = await setup();
    const itId = String(s.it._id);
    expect((await departmentPeopleUserIds(itId)).sort()).toEqual(
      [s.itMgr.userId, s.tech1.userId, s.tech2.userId].sort(),
    );
    expect(await departmentPeopleUserIds(itId, { staff: false })).toEqual([s.itMgr.userId]);
    expect((await departmentPeopleUserIds(itId, { exceptUserId: s.tech1.userId })).sort()).toEqual(
      [s.itMgr.userId, s.tech2.userId].sort(),
    );
    expect(await departmentPeopleUserIds(itId)).not.toContain(s.gone);
  });
});
