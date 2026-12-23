import { describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { INVITATION_PRIVACY_VERSION } from '@eayni/shared';
import {
  auth,
  loginAs,
  makeDepartment,
  makeUser,
  PASSWORD,
  testApp,
  tokenFromCookies,
} from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Outbox } from '../../core/outbox/model';
import { LoginLog, User } from '../../core/auth/model';
import { Attachment } from '../../core/files/model';
import { Position } from '../../core/org/model';
import { Employee } from './model';
import { HrInvitation, HrInvitationEventLog } from './invitations.model';
import { AWAITING_ACTIVATION, runInvitationExpiry } from './invitations.service';

/**
 * «دعوة الموظفين لتفعيل حساباتهم» [EP §3; EP §5–8; HR §3.1; DECISIONS §49]: HR invites, the employee activates through a
 * personal single-use link; expired, used, cancelled and guessed links; the permissions; no password anywhere.
 */
const app = () => testApp();
const NEW_PASSWORD = 'Daleel2026pass';
let ipSeq = 0;
/** Each test talks to the public routes from its own address, so the per-address limiter never leaks between tests. */
const publicApi = (fixedIp?: string) => {
  const ip = fixedIp ?? `10.9.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}`;
  const post = (path: string, body: unknown) =>
    request(app())
      .post(`/api/v1/auth/invitations${path}`)
      .set('X-Forwarded-For', ip)
      .send(body as object);
  return {
    ip,
    open: (token: string) => post('/open', { token }),
    photo: (token: string, over: Record<string, unknown> = {}) =>
      post('/photo', { token, fileName: 'me.jpg', mimeType: 'image/jpeg', size: 4, ...over }),
    activate: (token: string, over: Record<string, unknown> = {}) =>
      post('/activate', {
        token,
        password: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
        privacyAccepted: true,
        privacyVersion: INVITATION_PRIVACY_VERSION,
        ...over,
      }),
  };
};
const tokenOf = (link: string) => link.split('/invite/')[1]!;

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const hrDept = await makeDepartment('hr', 'الموارد البشرية');
  const ops = await makeDepartment('ops', 'التشغيل');
  const sales = await makeDepartment('sales', 'المبيعات');
  await makeUser('hro@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }], {
    departmentId: hrDept._id,
  });
  const hr = await loginAs('hro@eayni.local');
  return { hrDept, ops, sales, hr };
}

let idSeq = 0;
async function newEmployee(hr: string, departmentId: unknown, over: Record<string, unknown> = {}) {
  idSeq++;
  const res = await request(app())
    .post('/api/v1/hr/employees')
    .set(auth(hr))
    .send({
      firstNameAr: 'منيرة',
      lastNameAr: 'الدوسري',
      gender: 'female',
      nationality: 'سعودية',
      identity: { type: 'national_id', number: `10${String(idSeq).padStart(8, '0')}` },
      workEmail: `invitee${idSeq}@eayni.local`,
      hireDate: '2026-12-01',
      departmentId: String(departmentId),
      createAccount: false,
      ...over,
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string; workEmail: string; fullNameAr: string; temporaryPassword?: string };
}

async function invite(hr: string, employeeIds: string[]) {
  const res = await request(app()).post('/api/v1/hr/invitations').set(auth(hr)).send({ employeeIds });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as {
    created: {
      invitationId: string;
      employeeId: string;
      link: string;
      delivery: string;
      expiresAt: string;
    }[];
    skipped: { employeeId: string; reason: string; reasonAr: string }[];
  };
}

/** Every document of the collections that must never hold a password or a token. */
async function everythingWritten(): Promise<string> {
  const docs = await Promise.all(
    [
      'auditlogs',
      'outboxes',
      'hrinvitationevents',
      'notifications',
      'loginlogs',
      'hrinvitations',
      'employeeevents',
    ].map(async (c) => mongoose.connection.db!.collection(c).find().toArray()),
  );
  return JSON.stringify(docs);
}

describe('invitations — HR invites, the employee activates [DECISIONS §49]', () => {
  it('HR invites: the account is created inactive with no password, the link is returned once and only its hash is kept', async () => {
    const { ops, hr } = await setup();
    const e = await newEmployee(hr, ops._id);
    const r = await invite(hr, [e._id]);
    expect(r.skipped).toEqual([]);
    expect(r.created).toHaveLength(1);
    const { link, delivery } = r.created[0]!;
    expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);
    expect(delivery).toBe('dev_outbox'); // no mailbox provider outside production: the dev outbox (§36)
    const token = tokenOf(link);

    const user = (await User.findOne({ email: e.workEmail }).lean())!;
    expect(user.status).toBe('disabled');
    expect(user.disabledReason).toBe(AWAITING_ACTIVATION);
    // A real scrypt hash of a secret nobody keeps: no password matches it, and a login costs the usual scrypt (review D23).
    expect(user.passwordHash.startsWith('scrypt$')).toBe(true);
    expect(String((await Employee.findById(e._id).lean())!.userId)).toBe(String(user._id));
    // Cannot sign in before activation, whatever is tried.
    expect(
      (await request(app()).post('/api/v1/auth/login').send({ email: e.workEmail, password: PASSWORD }))
        .status,
    ).toBe(401);

    const inv = (await HrInvitation.findOne({ employeeId: e._id }).lean())!;
    expect(inv.state).toBe('sent');
    expect(inv.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    // The expiry is the owner's value: 7 days.
    expect(Math.round((inv.expiresAt.getTime() - inv.sentAt.getTime()) / 86_400_000)).toBe(7);
    expect(await everythingWritten()).not.toContain(token);
    const history = await HrInvitationEventLog.find({ invitationId: inv._id }).sort({ at: 1 }).lean();
    expect(history.map((h) => h.type)).toEqual(['created', 'sent']);
    expect(await AuditLog.countDocuments({ resource: 'hr.invitations', action: 'create' })).toBe(1);
    expect(
      await AuditLog.countDocuments({ resource: 'users', action: 'create', resourceId: String(user._id) }),
    ).toBe(1);

    // One live invitation per employee: inviting again is skipped, re-send is the way.
    const again = await invite(hr, [e._id]);
    expect(again.created).toEqual([]);
    expect(again.skipped[0]).toMatchObject({ reason: 'already_invited' });

    // The follow-up list shows the state; the detail its history.
    const list = await request(app()).get('/api/v1/hr/invitations').set(auth(hr));
    expect(list.status).toBe(200);
    expect(list.body.items[0]).toMatchObject({ state: 'sent', stateAr: 'مرسلة', delivery: 'dev_outbox' });
    expect(list.body.counts).toMatchObject({ sent: 1, opened: 0, activated: 0, expired: 0, cancelled: 0 });
    expect(JSON.stringify(list.body)).not.toContain(token);
  });

  it('the link opens with the name and the department only, records «مفتوحة» once, and activates once', async () => {
    const { ops, hr } = await setup();
    await setSetting('auth.passwordMinLength', 10, SYSTEM_ACTOR);
    const e = await newEmployee(hr, ops._id);
    const token = tokenOf((await invite(hr, [e._id])).created[0]!.link);
    const pub = publicApi();

    const opened = await pub.open(token);
    expect(opened.status).toBe(200);
    // Nothing but the name and the department (and the password rule and the notice's version): no email, number or manager.
    expect(Object.keys(opened.body).sort()).toEqual([
      'departmentNameAr',
      'fullNameAr',
      'passwordMinLength',
      'privacyVersion',
    ]);
    expect(opened.body).toMatchObject({
      fullNameAr: 'منيرة الدوسري',
      departmentNameAr: 'التشغيل',
      passwordMinLength: 10,
    });
    expect(JSON.stringify(opened.body)).not.toContain(e.workEmail);
    await pub.open(token);
    const inv = (await HrInvitation.findOne({ employeeId: e._id }).lean())!;
    expect(inv.state).toBe('opened');
    expect(inv.openedAt).toBeTruthy();
    expect(await HrInvitationEventLog.countDocuments({ invitationId: inv._id, type: 'opened' })).toBe(1);

    // The existing password rules: length, letters and digits, and the confirmation.
    const short = await pub.activate(token, { password: 'abc12', confirmPassword: 'abc12' });
    expect(short.status).toBe(400);
    expect(short.body.error.message).toContain('10');
    const noDigit = await pub.activate(token, {
      password: 'onlylettershere',
      confirmPassword: 'onlylettershere',
    });
    expect(noDigit.status).toBe(400);
    expect(noDigit.body.error.message).toBe('كلمة المرور يجب أن تحتوي على أحرف وأرقام');
    const mismatch = await pub.activate(token, { confirmPassword: 'Different2026x' });
    expect(mismatch.status).toBe(400);
    const noPrivacy = await pub.activate(token, { privacyAccepted: false });
    expect(noPrivacy.status).toBe(400);
    // Identity and IBAN are not accepted here: they keep HR's entry and Finance's approval (EP §5.2, §8.1).
    const bank = await pub.activate(token, { bank: { bankName: 'بنك', iban: 'SA0380000000608010167519' } });
    expect(bank.status).toBe(400);
    const identity = await pub.activate(token, { identity: { type: 'national_id', number: '1111111111' } });
    expect(identity.status).toBe(400);
    expect((await User.findOne({ email: e.workEmail }).lean())!.status).toBe('disabled');

    const done = await pub.activate(token, {
      contact: { mobile: '+966500000001', address: { city: 'الدمام', postalCode: '32241' } },
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toEqual({ ok: true, mfa: 'none', email: e.workEmail });
    // Signed in: the cookie carries a working session.
    const session = tokenFromCookies(done);
    const me = await request(app()).get('/api/v1/auth/me').set(auth(session));
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(e.workEmail);
    expect(me.body.mustChangePassword).toBe(false);
    // The account is active with the chosen password; the file has the fields the employee may edit.
    const user = (await User.findOne({ email: e.workEmail }).lean())!;
    expect(user.status).toBe('active');
    expect(user.disabledReason).toBeUndefined();
    expect(
      (await request(app()).post('/api/v1/auth/login').send({ email: e.workEmail, password: NEW_PASSWORD }))
        .status,
    ).toBe(200);
    const file = (await Employee.findById(e._id).lean())!;
    expect(file.mobile).toBe('+966500000001');
    expect(file.address).toMatchObject({ city: 'الدمام', postalCode: '32241' });
    const after = (await HrInvitation.findById(inv._id).lean())!;
    expect(after.state).toBe('activated');
    expect(after.tokenHash).toBeUndefined();
    expect(after.privacy?.version).toBe(INVITATION_PRIVACY_VERSION);
    expect(after.privacy?.acceptedAt).toBeTruthy();

    // A used link: the same generic answer as any other link that does not work.
    const reused = await pub.activate(token);
    expect(reused.status).toBe(404);
    expect(reused.body.error.code).toBe('invitation_invalid');
    expect((await pub.open(token)).status).toBe(404);

    // The password is nowhere: not in the audit, the history, the outbox, the notifications, the login log, the answers.
    const written = await everythingWritten();
    expect(written).not.toContain(NEW_PASSWORD);
    expect(written).not.toContain(token);
    expect(JSON.stringify(done.body)).not.toContain(NEW_PASSWORD);
    // HR is told; the history and the audit have the activation.
    expect(await Notification.countDocuments({ titleAr: 'فعّل موظف حسابه' })).toBeGreaterThan(0);
    const detail = await request(app())
      .get(`/api/v1/hr/invitations/${inv._id}`)
      .set(auth(await loginAs('hro@eayni.local')));
    expect(detail.body.history.map((h: { type: string }) => h.type)).toEqual([
      'created',
      'sent',
      'opened',
      'activated',
    ]);
    expect(
      await AuditLog.countDocuments({
        resource: 'users',
        resourceId: String(user._id),
        'meta.activatedByInvitation': true,
      }),
    ).toBe(1);
    expect(await Outbox.countDocuments({ type: 'hr.invitation.activated' })).toBe(1);
    expect(await LoginLog.countDocuments({ userId: user._id, event: 'login_success' })).toBe(2);
  });

  it('two activations of one link at the same moment: one account, one session, one «مفعّلة» — the other gets the generic answer', async () => {
    const { ops, hr } = await setup();
    const e = await newEmployee(hr, ops._id);
    const token = tokenOf((await invite(hr, [e._id])).created[0]!.link);
    // While it waits, the account holds a real scrypt hash nobody knows: a login costs the same as any other (review D23).
    const waiting = (await User.findOne({ email: e.workEmail }).lean())!;
    expect(waiting.passwordHash.startsWith('scrypt$')).toBe(true);
    const pub = publicApi();
    const [a, b] = await Promise.all([
      pub.activate(token),
      pub.activate(token, { password: 'Another2026pass', confirmPassword: 'Another2026pass' }),
    ]);
    expect([a.status, b.status].sort(), JSON.stringify([a.body, b.body])).toEqual([200, 404]);
    const lost = a.status === 404 ? a : b;
    expect(lost.body.error.code).toBe('invitation_invalid');
    const user = (await User.findOne({ email: e.workEmail }).lean())!;
    expect(user.status).toBe('active');
    const inv = (await HrInvitation.findOne({ employeeId: e._id }).lean())!;
    expect(inv.state).toBe('activated');
    expect(await HrInvitationEventLog.countDocuments({ invitationId: inv._id, type: 'activated' })).toBe(1);
    expect(await LoginLog.countDocuments({ userId: user._id, event: 'login_success' })).toBe(1);
    expect(await Outbox.countDocuments({ type: 'hr.invitation.activated' })).toBe(1);
    // The winner's password is the account's password; the loser's never took hold.
    const winner = a.status === 200 ? NEW_PASSWORD : 'Another2026pass';
    const loser = a.status === 200 ? 'Another2026pass' : NEW_PASSWORD;
    const login = (password: string) =>
      request(app()).post('/api/v1/auth/login').send({ email: e.workEmail, password });
    expect((await login(loser)).status).toBe(401);
    expect((await login(winner)).status).toBe(200);
  });

  it('an expired link answers like an unknown one; the daily job writes «منتهية»; re-send gives a new link and voids the old', async () => {
    const { ops, hr } = await setup();
    const e = await newEmployee(hr, ops._id);
    const first = (await invite(hr, [e._id])).created[0]!;
    const oldToken = tokenOf(first.link);
    const pub = publicApi();
    await HrInvitation.updateOne(
      { _id: first.invitationId },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } },
    );

    const expired = await pub.open(oldToken);
    expect(expired.status).toBe(404);
    expect(expired.body.error.code).toBe('invitation_invalid');
    expect((await pub.activate(oldToken)).status).toBe(404);
    const list = await request(app()).get('/api/v1/hr/invitations?state=expired').set(auth(hr));
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].stateAr).toBe('منتهية');

    expect(await runInvitationExpiry(new Date())).toBe(1);
    const inv = (await HrInvitation.findById(first.invitationId).lean())!;
    expect(inv.state).toBe('expired');
    expect(await HrInvitationEventLog.countDocuments({ invitationId: inv._id, type: 'expired' })).toBe(1);
    expect(await Notification.countDocuments({ titleAr: 'انتهت صلاحية دعوة تفعيل حساب' })).toBe(1);

    const resent = await request(app())
      .post(`/api/v1/hr/invitations/${first.invitationId}/resend`)
      .set(auth(hr));
    expect(resent.status, JSON.stringify(resent.body)).toBe(200);
    const newToken = tokenOf(resent.body.link);
    expect(newToken).not.toBe(oldToken);
    expect((await pub.open(oldToken)).status).toBe(404);
    expect((await pub.open(newToken)).status).toBe(200);
    const again = (await HrInvitation.findById(first.invitationId).lean())!;
    expect(again).toMatchObject({ state: 'opened', sendCount: 2 });
    expect(again.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    expect(
      (await HrInvitationEventLog.find({ invitationId: inv._id }).sort({ at: 1, _id: 1 }).lean()).map(
        (h) => h.type,
      ),
    ).toEqual(['created', 'sent', 'expired', 'resent', 'opened']);

    // Re-sending again voids the second link too.
    const third = await request(app())
      .post(`/api/v1/hr/invitations/${first.invitationId}/resend`)
      .set(auth(hr));
    expect((await pub.activate(newToken)).status).toBe(404);
    expect((await pub.activate(tokenOf(third.body.link))).status).toBe(200);
  });

  it('a cancelled link stops working; it is not re-sent; a new invitation can follow; «نسخ الرابط» is recorded without the link', async () => {
    const { ops, hr } = await setup();
    const e = await newEmployee(hr, ops._id);
    const c = (await invite(hr, [e._id])).created[0]!;
    const token = tokenOf(c.link);
    const copied = await request(app())
      .post(`/api/v1/hr/invitations/${c.invitationId}/link-copied`)
      .set(auth(hr));
    expect(copied.status).toBe(200);
    const copyAudit = (await AuditLog.findOne({
      resource: 'hr.invitations',
      action: 'send',
      'meta.channel': 'copy_link',
    }).lean())!;
    expect(copyAudit).toBeTruthy();
    expect(JSON.stringify(copyAudit)).not.toContain(token);
    expect(await HrInvitationEventLog.countDocuments({ type: 'link_copied' })).toBe(1);

    const cancelled = await request(app())
      .post(`/api/v1/hr/invitations/${c.invitationId}/cancel`)
      .set(auth(hr))
      .send({ reason: 'بريد خاطئ' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ state: 'cancelled', stateAr: 'ملغاة', cancelReason: 'بريد خاطئ' });
    const pub = publicApi();
    expect((await pub.open(token)).status).toBe(404);
    expect((await pub.activate(token)).status).toBe(404);
    expect(
      (await request(app()).post(`/api/v1/hr/invitations/${c.invitationId}/resend`).set(auth(hr))).status,
    ).toBe(409);
    expect(
      (await request(app()).post(`/api/v1/hr/invitations/${c.invitationId}/cancel`).set(auth(hr)).send({}))
        .status,
    ).toBe(409);
    // The account still waits; a fresh invitation works.
    const fresh = await invite(hr, [e._id]);
    expect(fresh.created).toHaveLength(1);
    expect((await pub.activate(tokenOf(fresh.created[0]!.link))).status).toBe(200);
  });

  it('guessing: unknown and malformed links get the same answer, and the per-address limit stops a guesser', async () => {
    await setup();
    const pub = publicApi();
    const answers = new Set<string>();
    const malformed = ['', 'abc', 'x'.repeat(42), `${'A'.repeat(42)}!`, 'a'.repeat(200)];
    for (const token of malformed) {
      const r = await pub.open(token);
      expect(r.status, token).toBe(404);
      answers.add(JSON.stringify(r.body));
    }
    for (let i = 0; i < 24; i++) {
      const guess = Buffer.from(Array.from({ length: 32 }, () => Math.floor(Math.random() * 256))).toString(
        'base64url',
      );
      const r = i % 2 ? await pub.open(guess) : await pub.activate(guess);
      expect(r.status).toBe(404);
      answers.add(JSON.stringify(r.body));
    }
    expect(answers.size).toBe(1);
    expect(JSON.parse([...answers][0]!).error.code).toBe('invitation_invalid');
    // 29 failures so far from this address; the 30th is still answered, the 31st is refused.
    expect((await pub.open('A'.repeat(43))).status).toBe(404);
    const over = await pub.open('B'.repeat(43));
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('rate_limited');
    // Another address is not affected.
    expect((await publicApi().open('C'.repeat(43))).status).toBe(404);
  });

  it('the per-address limit counts an IPv6 address by its /64, as the login limiters do', async () => {
    await setup();
    // Thirty wrong links from thirty addresses of one /64 are thirty failures of one client.
    for (let i = 0; i < 30; i++) {
      // A new wrong link each time, so the per-link limit (20) never answers first.
      const r = await publicApi(`2001:db8:49:1::${(i + 1).toString(16)}`).open(
        `D${String(i).padStart(42, 'd')}`,
      );
      expect(r.status, `v6 ${i + 1}`).toBe(404);
    }
    const over = await publicApi('2001:db8:49:1::ff').open('E'.repeat(43));
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('rate_limited');
    // The next /64 is another client.
    expect((await publicApi('2001:db8:49:2::1').open('F'.repeat(43))).status).toBe(404);
  });

  it('one token gets 20 calls in 15 minutes, wrong or right', async () => {
    const { ops, hr } = await setup();
    const e = await newEmployee(hr, ops._id);
    const token = tokenOf((await invite(hr, [e._id])).created[0]!.link);
    for (let i = 0; i < 20; i++) expect((await publicApi().open(token)).status).toBe(200);
    expect((await publicApi().open(token)).status).toBe(429);
  });

  it('there is no sign-up: an account exists only through HR', async () => {
    await setup();
    for (const path of [
      '/auth/register',
      '/auth/signup',
      '/auth/invitations',
      '/auth/invitations/create',
      '/users/register',
    ])
      expect(
        (await request(app()).post(`/api/v1${path}`).send({ email: 'x@eayni.local', password: NEW_PASSWORD }))
          .status,
        path,
      ).toBe(404);
    expect(
      (
        await request(app())
          .post('/api/v1/users')
          .send({ email: 'x@eayni.local', displayNameAr: 'س', roles: [] })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app())
          .post('/api/v1/hr/invitations')
          .send({ employeeIds: [String(new mongoose.Types.ObjectId())] })
      ).status,
    ).toBe(401);
    expect(await User.countDocuments({ email: 'x@eayni.local' })).toBe(0);
  });

  it('permissions: HR officer and HR manager; never an employee, another department’s manager, Finance or the system admin', async () => {
    const { ops, sales, hr } = await setup();
    const e = await newEmployee(hr, ops._id);
    const c = (await invite(hr, [e._id])).created[0]!;
    await makeUser('hrm@eayni.local', [{ role: 'employee' }, { role: 'hr_manager' }]);
    await makeUser('emp@eayni.local', [{ role: 'employee' }], { departmentId: ops._id });
    await makeUser(
      'salesmgr@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sales._id) }],
      {
        departmentId: sales._id,
      },
    );
    await makeUser(
      'opsmgr@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(ops._id) }],
      {
        departmentId: ops._id,
      },
    );
    await makeUser('fin@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }]);
    await makeUser('root@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
    await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]);
    const calls = (t: string) => [
      request(app()).get('/api/v1/hr/invitations').set(auth(t)),
      request(app()).get(`/api/v1/hr/invitations/${c.invitationId}`).set(auth(t)),
      request(app()).get('/api/v1/hr/invitations/candidates').set(auth(t)),
      request(app()).get('/api/v1/hr/invitations/import/template').set(auth(t)),
      request(app())
        .post('/api/v1/hr/invitations')
        .set(auth(t))
        .send({ employeeIds: [e._id] }),
      request(app())
        .post('/api/v1/hr/invitations/import')
        .set(auth(t))
        .send({ fileBase64: 'UEsDBBQAAAAI', dryRun: true }),
      request(app()).post(`/api/v1/hr/invitations/${c.invitationId}/resend`).set(auth(t)),
      request(app()).post(`/api/v1/hr/invitations/${c.invitationId}/link-copied`).set(auth(t)),
      request(app()).post(`/api/v1/hr/invitations/${c.invitationId}/cancel`).set(auth(t)).send({}),
    ];
    for (const who of [
      'emp@eayni.local',
      'salesmgr@eayni.local',
      'opsmgr@eayni.local',
      'fin@eayni.local',
      'root@eayni.local',
      'ceo@eayni.local',
    ]) {
      const t = await loginAs(who);
      const answers = await Promise.all(calls(t));
      answers.forEach((res, i) => expect(res.status, `${who} call ${i}`).toBe(403));
    }
    for (const res of await Promise.all(calls('not-a-session'))) expect(res.status).toBe(401);
    // The HR manager may do everything the officer does.
    const hrm = await loginAs('hrm@eayni.local');
    expect((await request(app()).get('/api/v1/hr/invitations').set(auth(hrm))).status).toBe(200);
    expect(
      (await request(app()).post(`/api/v1/hr/invitations/${c.invitationId}/resend`).set(auth(hrm))).status,
    ).toBe(200);
    expect((await request(app()).get('/api/v1/hr/invitations/import/template').set(auth(hrm))).status).toBe(
      200,
    );
    // The invitation is untouched by the refused calls: still live, one re-send (by the manager).
    expect((await HrInvitation.findById(c.invitationId).lean())!).toMatchObject({ live: true, sendCount: 2 });
  });

  it('accounts: a temporary password never used is replaced by the invitation; an active account or a leaver is skipped', async () => {
    const { ops, hr } = await setup();
    const temp = await newEmployee(hr, ops._id, { createAccount: true });
    expect(temp.temporaryPassword).toBeTruthy();
    const used = await newEmployee(hr, ops._id, { createAccount: true });
    const usedToken = await loginAs(used.workEmail, used.temporaryPassword);
    await request(app())
      .post('/api/v1/auth/password/change')
      .set(auth(usedToken))
      .send({ currentPassword: used.temporaryPassword, newPassword: PASSWORD });
    const leaver = await newEmployee(hr, ops._id);
    await Employee.updateOne({ _id: leaver._id }, { $set: { status: 'resigned' } });
    const r = await invite(hr, [temp._id, used._id, leaver._id]);
    expect(r.created.map((x) => x.employeeId)).toEqual([temp._id]);
    expect(Object.fromEntries(r.skipped.map((s) => [s.employeeId, s.reason]))).toEqual({
      [used._id]: 'account_active',
      [leaver._id]: 'left',
    });
    // The temporary password no longer works; the invitation does.
    expect(
      (
        await request(app())
          .post('/api/v1/auth/login')
          .send({ email: temp.workEmail, password: temp.temporaryPassword })
      ).status,
    ).toBe(401);
    expect((await publicApi().activate(tokenOf(r.created[0]!.link))).status).toBe(200);
    // The candidates for an invitation: no active account, no live invitation, not left.
    const fresh = await newEmployee(hr, ops._id);
    const cands = await request(app()).get('/api/v1/hr/invitations/candidates').set(auth(hr));
    expect(cands.body.items.map((x: { _id: string }) => x._id)).toEqual([fresh._id]);
  });

  it('a leaver cannot activate a live invitation', async () => {
    const { ops, hr } = await setup();
    const e = await newEmployee(hr, ops._id);
    const token = tokenOf((await invite(hr, [e._id])).created[0]!.link);
    await Employee.updateOne({ _id: e._id }, { $set: { status: 'terminated' } });
    expect((await publicApi().activate(token)).status).toBe(404);
    expect((await User.findOne({ email: e.workEmail }).lean())!.status).toBe('disabled');
  });

  it('the photo is uploaded through the invitation and becomes the employee’s photo on activation', async () => {
    const { ops, hr } = await setup();
    const a = await newEmployee(hr, ops._id);
    const b = await newEmployee(hr, ops._id);
    const r = await invite(hr, [a._id, b._id]);
    const [ta, tb] = r.created.map((x) => tokenOf(x.link));
    const pub = publicApi();
    expect((await pub.photo(ta!, { mimeType: 'application/pdf', fileName: 'x.pdf' })).status).toBe(400);
    expect((await pub.photo(ta!, { size: 6 * 1024 * 1024 })).status).toBe(400);
    expect((await pub.photo('Z'.repeat(43))).status).toBe(404); // no open upload
    const pre = await pub.photo(ta!);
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
    const att = (await Attachment.findById(pre.body.attachmentId).lean())!;
    expect(att.ownerType).toBe('hr_invitation');
    // Another invitation cannot use it.
    expect((await pub.activate(tb!, { photoAttachmentId: pre.body.attachmentId })).status).toBe(400);
    const done = await pub.activate(ta!, { photoAttachmentId: pre.body.attachmentId });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(String((await Employee.findById(a._id).lean())!.photoAttachmentId)).toBe(pre.body.attachmentId);
    expect((await Attachment.findById(pre.body.attachmentId).lean())!).toMatchObject({
      ownerType: 'employee',
      ownerId: a._id,
      status: 'uploaded',
    });
    // The employee reads his own photo once signed in.
    const s = tokenFromCookies(done);
    expect((await request(app()).get(`/api/v1/files/${pre.body.attachmentId}/url`).set(auth(s))).status).toBe(
      200,
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The Excel import [DECISIONS §49]
// ---------------------------------------------------------------------------------------------------------------------
const HEAD = [
  'الاسم *',
  'البريد *',
  'القسم *',
  'المسمى',
  'المدير المباشر',
  'الجنس *',
  'الجنسية *',
  'نوع الهوية *',
  'رقم الهوية *',
  'تاريخ المباشرة *',
  'الرقم الوظيفي',
  'الجوال',
];
async function workbook(rows: (string | number | Date)[][]): Promise<string> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('الموظفون');
  ws.addRow(HEAD);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}
const row = (n: number, over: Partial<Record<number, string | Date>> = {}) => {
  const base: (string | Date)[] = [
    `ريم الشهري${n}`,
    `import${n}@eayni.local`,
    'التشغيل',
    '',
    '',
    'أنثى',
    'سعودية',
    'هوية وطنية',
    `20000000${String(n).padStart(2, '0')}`,
    '2026-12-01',
    '',
    '',
  ];
  for (const [i, v] of Object.entries(over)) base[Number(i)] = v!;
  return base;
};

describe('invitations — the Excel import [DECISIONS §49]', () => {
  it('the template downloads with the headers and the instructions', async () => {
    const { hr } = await setup();
    const res = await request(app())
      .get('/api/v1/hr/invitations/import/template')
      .set(auth(hr))
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as never);
    expect((wb.getWorksheet('الموظفون')!.getRow(1).values as string[]).filter(Boolean)).toEqual(HEAD);
    expect(wb.getWorksheet('تعليمات')).toBeTruthy();
  });

  it('a dry run reports every row; a file with one bad row writes nothing; a clean file creates the files and the invitations', async () => {
    const { ops, hr } = await setup();
    await Position.create({ code: 'driver', titleAr: 'سائق', departmentId: ops._id });
    const existing = await newEmployee(hr, ops._id);
    const bad = await workbook([
      row(1),
      row(2, { 1: 'import1@eayni.local' }), // duplicate email in the file
      row(3, { 2: 'قسم غير موجود' }),
      row(4, { 1: existing.workEmail }), // already on file
      row(5, { 0: 'اسم' }), // one word
      row(6, { 5: 'غير معروف', 9: '2026-02-30' }),
      row(7, { 4: 'nobody@eayni.local' }),
      row(8, { 3: 'مسمى غير موجود' }),
    ]);
    const before = await Employee.countDocuments();
    const dry = await request(app())
      .post('/api/v1/hr/invitations/import')
      .set(auth(hr))
      .send({ fileBase64: bad, dryRun: true });
    expect(dry.status, JSON.stringify(dry.body)).toBe(200);
    expect(dry.body).toMatchObject({ rows: 8, valid: 1, imported: 0 });
    expect(dry.body.errors.map((e: { row: number }) => e.row)).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(dry.body.errors.find((e: { row: number }) => e.row === 7).errors.join(' ')).toContain('الجنس');
    expect(dry.body.errors.find((e: { row: number }) => e.row === 7).errors.join(' ')).toContain(
      'تاريخ المباشرة',
    );
    // Not a dry run: still nothing written, because a row is bad (all or nothing).
    const refused = await request(app())
      .post('/api/v1/hr/invitations/import')
      .set(auth(hr))
      .send({ fileBase64: bad, dryRun: false });
    expect(refused.body.imported).toBe(0);
    expect(await Employee.countDocuments()).toBe(before);
    expect(await User.countDocuments({ email: /^import/ })).toBe(0);

    // A clean file: a manager in the same file (by email), a manager on file (by employee number), a title by name.
    const managerNumber = (await Employee.findById(existing._id).lean())!.employeeNumber;
    const good = await workbook([
      row(11, { 4: 'import12@eayni.local', 3: 'سائق' }),
      row(12, { 4: managerNumber, 11: '+966500000012' }),
      row(13, { 9: new Date(Date.UTC(2026, 11, 3)) }),
    ]);
    const ok = await request(app())
      .post('/api/v1/hr/invitations/import')
      .set(auth(hr))
      .send({ fileBase64: good, dryRun: false, invite: true });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ rows: 3, valid: 3, imported: 3, errors: [] });
    expect(ok.body.invitations.created).toHaveLength(3);
    const e11 = (await Employee.findOne({ workEmail: 'import11@eayni.local' }).lean())!;
    const e12 = (await Employee.findOne({ workEmail: 'import12@eayni.local' }).lean())!;
    const e13 = (await Employee.findOne({ workEmail: 'import13@eayni.local' }).lean())!;
    expect(String(e11.directManagerId)).toBe(String(e12._id));
    expect(String(e12.directManagerId)).toBe(existing._id);
    expect(e12.mobile).toBe('+966500000012');
    expect(e11.fullNameAr).toBe('ريم الشهري11');
    expect(e11.positionId).toBeTruthy();
    expect(e13.hireDate.toISOString().slice(0, 10)).toBe('2026-12-03');
    expect(e11.identity?.numberEnc).not.toContain('2000000011'); // the file's identity numbers are encrypted like any other
    for (const e of [e11, e12, e13])
      expect((await User.findById(e.userId).lean())!.disabledReason).toBe(AWAITING_ACTIVATION);
    // The imported employee activates with his link.
    const link = ok.body.invitations.created.find(
      (c: { employeeId: string }) => c.employeeId === String(e13._id),
    ).link;
    expect((await publicApi().activate(tokenOf(link))).status).toBe(200);
    expect(await AuditLog.countDocuments({ resource: 'hr.invitations', resourceId: 'import' })).toBe(1);

    // A re-import of the same file: every row is now on file.
    const again = await request(app())
      .post('/api/v1/hr/invitations/import')
      .set(auth(hr))
      .send({ fileBase64: good, dryRun: true });
    expect(again.body.valid).toBe(0);
  });

  it('a loop of managers inside the file and a file that is not Excel are refused', async () => {
    const { hr } = await setup();
    const loop = await workbook([
      row(21, { 4: 'import22@eayni.local' }),
      row(22, { 4: 'import21@eayni.local' }),
    ]);
    const r = await request(app())
      .post('/api/v1/hr/invitations/import')
      .set(auth(hr))
      .send({ fileBase64: loop, dryRun: true });
    expect(r.body.valid).toBe(0);
    expect(JSON.stringify(r.body.errors)).toContain('حلقة');
    const notExcel = await request(app())
      .post('/api/v1/hr/invitations/import')
      .set(auth(hr))
      .send({ fileBase64: Buffer.from('not a workbook at all').toString('base64'), dryRun: true });
    expect(notExcel.status).toBe(400);
  });

  it('import needs the right to add employee files', async () => {
    await setup();
    // A role with invitations but not employee creation is refused the import.
    const { Role } = await import('../../core/rbac/model');
    // Roles survive the per-test wipe (test/setup.ts): upsert, and remove it at the end.
    await Role.updateOne(
      { code: 'invites_only' },
      {
        $set: {
          nameAr: 'دعوات فقط',
          system: false,
          departmentScoped: false,
          grants: [{ resource: 'hr.invitations', actions: ['view', 'create', 'edit'], scope: 'all' }],
          fieldRules: [],
        },
      },
      { upsert: true },
    );
    const { clearRoleCache } = await import('../../core/rbac/service');
    clearRoleCache();
    await makeUser('inv@eayni.local', [{ role: 'employee' }, { role: 'invites_only' }]);
    const t = await loginAs('inv@eayni.local');
    const file = await workbook([row(31)]);
    expect(
      (
        await request(app())
          .post('/api/v1/hr/invitations/import')
          .set(auth(t))
          .send({ fileBase64: file, dryRun: true })
      ).status,
    ).toBe(403);
    // The same user is allowed the follow-up list: the refusal is the import's own rule.
    expect((await request(app()).get('/api/v1/hr/invitations').set(auth(t))).status).toBe(200);
    await Role.deleteOne({ code: 'invites_only' });
    clearRoleCache();
  });
});
