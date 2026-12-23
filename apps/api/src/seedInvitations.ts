import { User } from './core/auth/model';
import { hashPassword } from './core/auth/crypto';
import { Department } from './core/org/model';
import { SYSTEM_ACTOR } from './core/http/context';
import { INVITATION_PRIVACY_VERSION } from '@eayni/shared';
import { Employee } from './modules/hr/model';
import { createEmployee } from './modules/hr/service';
import { HrInvitation, HrInvitationEventLog } from './modules/hr/invitations.model';
import { issueInvitation } from './modules/hr/invitations.service';

type Password = string | ((email: string) => string);

/**
 * Sample invitations [DECISIONS §49]: invented sample people, one in every state of «دعوات تفعيل الحسابات». Their links
 * are random and known to nobody — HR re-sends one to try the page. Real employees are entered only once production
 * exists and the owner has decided on the region and data residency (§1); on staging every account is sample data.
 */
const PEOPLE = [
  {
    first: 'ريان',
    last: 'المطيري',
    gender: 'male',
    dept: 'ops',
    email: 'invite.rayan@eayni.local',
    id: '1077000301',
    state: 'sent',
  },
  {
    first: 'جود',
    last: 'الحربي',
    gender: 'female',
    dept: 'cs',
    email: 'invite.jood@eayni.local',
    id: '1077000302',
    state: 'opened',
  },
  {
    first: 'مشاري',
    last: 'الزهراني',
    gender: 'male',
    dept: 'sales',
    email: 'invite.mishari@eayni.local',
    id: '1077000303',
    state: 'expired',
  },
  {
    first: 'لين',
    last: 'السبيعي',
    gender: 'female',
    dept: 'marketing',
    email: 'invite.leen@eayni.local',
    id: '1077000304',
    state: 'cancelled',
  },
  {
    first: 'تميم',
    last: 'العنزي',
    gender: 'male',
    dept: 'ops',
    email: 'invite.tamim@eayni.local',
    id: '1077000305',
    state: 'activated',
  },
] as const;

const DAY = 86_400_000;

export async function seedInvitations(passwordFor: Password): Promise<{ created: number }> {
  if ((await HrInvitation.exists({})) || (await Employee.exists({ workEmail: PEOPLE[0].email })))
    return { created: 0 };
  const password = (email: string) => (typeof passwordFor === 'string' ? passwordFor : passwordFor(email));
  const officer = await User.findOne({ email: 'sara@eayni.local' }).select('displayNameAr').lean();
  const by = officer
    ? { userId: String(officer._id), name: officer.displayNameAr }
    : { name: 'الموارد البشرية' };
  let created = 0;
  for (const [i, p] of PEOPLE.entries()) {
    const dept = await Department.findOne({ code: p.dept }).select('_id').lean();
    if (!dept) continue;
    const { employee } = await createEmployee(
      {
        firstNameAr: p.first,
        lastNameAr: p.last,
        gender: p.gender,
        nationality: 'سعودي',
        identity: { type: 'national_id', number: p.id },
        workEmail: p.email,
        departmentId: String(dept._id),
        employmentType: 'full_time',
        hireDate: new Date(Date.now() - (3 + i) * DAY),
        status: 'active',
        allowances: [],
        medicalInsurance: false,
        createAccount: false,
      },
      SYSTEM_ACTOR,
    );
    created++;
    const issued = await issueInvitation(employee, SYSTEM_ACTOR, by);
    if ('skip' in issued) continue;
    const inv = issued.invitation;
    const sentAt = new Date(Date.now() - (2 + i) * DAY);
    await HrInvitation.updateOne(
      { _id: inv._id },
      { $set: { sentAt, delivery: { state: 'dev_outbox', provider: 'dev-outbox', at: sentAt } } },
    );
    await HrInvitationEventLog.create({
      invitationId: inv._id,
      employeeId: employee._id,
      type: 'sent',
      actorUserId: by.userId,
      actorName: by.name,
      meta: { delivery: 'dev_outbox' },
      at: sentAt,
    });
    const later = new Date(sentAt.getTime() + 3_600_000);
    const employeeActor = { userId: String(inv.userId), name: employee.fullNameAr };
    if (p.state === 'opened' || p.state === 'activated') {
      await HrInvitation.updateOne({ _id: inv._id }, { $set: { state: 'opened', openedAt: later } });
      await HrInvitationEventLog.create({
        invitationId: inv._id,
        employeeId: employee._id,
        type: 'opened',
        actorUserId: employeeActor.userId,
        actorName: employeeActor.name,
        at: later,
      });
    }
    if (p.state === 'expired') {
      const expiresAt = new Date(Date.now() - DAY);
      await HrInvitation.updateOne(
        { _id: inv._id },
        { $set: { state: 'expired', expiresAt }, $unset: { tokenHash: 1 } },
      );
      await HrInvitationEventLog.create({
        invitationId: inv._id,
        employeeId: employee._id,
        type: 'expired',
        actorName: 'النظام',
        at: expiresAt,
      });
    }
    if (p.state === 'cancelled') {
      await HrInvitation.updateOne(
        { _id: inv._id },
        {
          $set: {
            state: 'cancelled',
            live: false,
            cancelledAt: later,
            cancelReason: 'بيانات تجريبية: بريد خاطئ',
          },
          $unset: { tokenHash: 1 },
        },
      );
      await HrInvitationEventLog.create({
        invitationId: inv._id,
        employeeId: employee._id,
        type: 'cancelled',
        actorUserId: by.userId,
        actorName: by.name,
        meta: { reason: 'بيانات تجريبية: بريد خاطئ' },
        at: later,
      });
    }
    if (p.state === 'activated') {
      const at = new Date(later.getTime() + 600_000);
      await User.updateOne(
        { _id: inv.userId },
        {
          $set: {
            passwordHash: await hashPassword(password(p.email)),
            passwordChangedAt: at,
            status: 'active',
          },
          $unset: { disabledReason: 1, disabledAt: 1 },
        },
      );
      await HrInvitation.updateOne(
        { _id: inv._id },
        {
          $set: {
            state: 'activated',
            live: false,
            activatedAt: at,
            privacy: { version: INVITATION_PRIVACY_VERSION, acceptedAt: at },
          },
          $unset: { tokenHash: 1 },
        },
      );
      await HrInvitationEventLog.create({
        invitationId: inv._id,
        employeeId: employee._id,
        type: 'activated',
        actorUserId: employeeActor.userId,
        actorName: employeeActor.name,
        meta: { updatedFields: [] },
        at,
      });
    }
  }
  return { created };
}
