import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { ClientSession, QueryFilter } from 'mongoose';
import {
  HR_INVITATION_STATE_AR,
  type INVITATION_PHOTO_MIME_TYPES,
  INVITATION_PRIVACY_VERSION,
  INVITATION_TOKEN_PATTERN,
  arabicSearchRegex,
  type ActivateInvitationInput,
  type HrInvitationDelivery,
  type HrInvitationEvent,
  type HrInvitationSkipReason,
  type HrInvitationState,
  type OpenedInvitation,
} from '@eayni/shared';
import type { z } from 'zod';
import type {
  invitationCandidatesQuerySchema,
  invitationPhotoSchema,
  listInvitationsQuerySchema,
} from '@eayni/shared';
import { env, isProd } from '../../config';
import { withTransaction, type Id } from '../../db';
import { logger } from '../../logger';
import { AppError, badRequest, conflict, notFound } from '../../core/http/errors';
import { actorFrom, SYSTEM_ACTOR, type Actor, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { publish } from '../../core/outbox/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { mailboxProvider } from '../../core/email/service';
import { User, type UserDoc } from '../../core/auth/model';
import { hashPassword, randomToken, sha256 } from '../../core/auth/crypto';
import { revokeAllSessions } from '../../core/auth/session';
import { signInActivatedAccount, validatePasswordPolicy, type ClientMeta } from '../../core/auth/service';
import { Attachment } from '../../core/files/model';
import { storage } from '../../core/files/storage';
import { Department } from '../../core/org/model';
import { Employee, EmployeeEvent, type EmployeeDoc } from './model';
import { HrInvitation, HrInvitationEventLog, type HrInvitationDoc } from './invitations.model';
import { hrUserIds } from './service';

/**
 * «دعوة الموظفين لتفعيل حساباتهم» [EP §3; EP §5–8; HR §3.1; DECISIONS §49]. HR invites an employee (or imports a file);
 * the system creates his account inactive (no password) and a personal single-use link; the employee opens it, chooses
 * his password under the existing rules, completes what he may edit, accepts the privacy notice and is signed in.
 *
 * The link's secret lives only in the link: the database keeps its SHA-256, and the HR user gets the link once, in the
 * answer that made it (create or re-send). No password, token or link is ever written to the audit log, the history,
 * the outbox or a notification.
 */

/** `disabledReason` of an account waiting for its invitation (no password yet). */
export const AWAITING_ACTIVATION = 'awaiting_activation';
/** Statuses of an employee who left: no invitation, no activation. */
const LEFT = ['resigned', 'terminated'];
const MAX_PHOTO_UPLOADS = 10;
const DAY_MS = 86_400_000;

/** One answer for every link that does not work — unknown, malformed, expired, used or cancelled (§49): it reveals nothing. */
export const invalidInvitation = () =>
  new AppError(
    404,
    'invitation_invalid',
    'رابط الدعوة غير صالح أو انتهت صلاحيته. إن كنت فعّلت حسابك فسجّل الدخول، وإلا فاطلب رابطًا جديدًا من الموارد البشرية',
  );

/**
 * A password hash that no password matches — the account has none yet. A real scrypt hash of a random secret nobody
 * keeps, so a login against an account awaiting activation costs the same scrypt as any other (review D23): a fast
 * 401 would tell which emails belong to a pending new hire. Made once per process: an invitation batch pays no scrypt.
 */
let unusableHash: Promise<string> | undefined;
const unusablePasswordHash = () => (unusableHash ??= hashPassword(randomToken(32)));

export function invitationLink(token: string): string {
  return `${env().APP_URL.replace(/\/+$/, '')}/invite/${token}`;
}

/** The state an invitation shows: a live one past its expiry is «منتهية» even before the daily job writes it. */
export function displayState(inv: { state: string; expiresAt: Date }, now = new Date()): HrInvitationState {
  if ((inv.state === 'sent' || inv.state === 'opened') && inv.expiresAt.getTime() <= now.getTime())
    return 'expired';
  return inv.state as HrInvitationState;
}

interface EventActor {
  userId?: string;
  name?: string;
}
const actorOf = (req: AuthedRequest): EventActor => ({
  userId: String(req.auth.user._id),
  name: req.auth.user.displayNameAr,
});

async function logEvent(
  inv: { _id: Id; employeeId: Id },
  type: HrInvitationEvent,
  by: EventActor,
  meta?: Record<string, unknown>,
  session?: ClientSession,
  at?: Date,
): Promise<void> {
  await HrInvitationEventLog.create(
    [
      {
        invitationId: inv._id,
        employeeId: inv.employeeId,
        type,
        actorUserId: by.userId,
        actorName: by.name,
        meta,
        ...(at ? { at } : {}),
      },
    ],
    { session },
  );
}

// ------------------------------------------------------------------------------------------------------------------
// Mail — the platform's mailbox port; outside production with no provider, the dev outbox (§49, §36)
// ------------------------------------------------------------------------------------------------------------------
export const DEV_OUTBOX = 'dev-outbox';

/** The mail carries the employee's name and the link only (§49). */
export function invitationMail(fullNameAr: string, link: string, days: number) {
  return {
    subject: 'دعوة لتفعيل حسابك في بوابة الموظفين',
    bodyText: [
      `مرحبًا ${fullNameAr}،`,
      '',
      `دعتك الموارد البشرية إلى تفعيل حسابك في بوابة الموظفين. افتح الرابط التالي خلال ${days} أيام، واختر كلمة المرور، وأكمل بياناتك:`,
      link,
      '',
      'الرابط شخصي ويُستخدم مرة واحدة؛ لا تشاركه مع أحد.',
    ].join('\n'),
  };
}

async function deliverMail(
  employee: Pick<EmployeeDoc, 'workEmail' | 'fullNameAr'>,
  link: string,
  days: number,
  by: EventActor,
): Promise<{ state: HrInvitationDelivery; provider: string | null; error?: string }> {
  const p = mailboxProvider();
  if (p.enabled) {
    try {
      await p.send({
        from: { userId: by.userId ?? '', name: 'الموارد البشرية', mailbox: 'department' },
        to: [employee.workEmail],
        cc: [],
        ...invitationMail(employee.fullNameAr, link, days),
        attachmentIds: [],
      });
      return { state: 'sent', provider: p.name };
    } catch (e) {
      // The provider's message may quote the mail; keep a short, link-free reason.
      logger.warn({ provider: p.name }, 'invitation mail failed');
      return { state: 'failed', provider: p.name, error: String((e as Error)?.name ?? 'error').slice(0, 80) };
    }
  }
  if (!isProd()) return { state: 'dev_outbox', provider: DEV_OUTBOX };
  return { state: 'queued', provider: null };
}

async function sendAndRecord(
  inv: HrInvitationDoc,
  employee: Pick<EmployeeDoc, '_id' | 'workEmail' | 'fullNameAr'>,
  token: string,
  kind: 'sent' | 'resent',
  by: EventActor,
  actor: Actor,
): Promise<HrInvitationDelivery> {
  const days = await getSetting('hr.invites.expiryDays');
  const delivery = await deliverMail(employee, invitationLink(token), days, by);
  await HrInvitation.updateOne(
    { _id: inv._id },
    {
      $set: {
        delivery: {
          state: delivery.state,
          provider: delivery.provider,
          at: new Date(),
          error: delivery.error,
        },
      },
    },
  );
  await logEvent(inv, kind, by, { delivery: delivery.state, provider: delivery.provider });
  await recordAudit(actor, {
    action: 'send',
    resource: 'hr.invitations',
    resourceId: String(inv._id),
    meta: { channel: 'email', delivery: delivery.state, kind, employeeId: String(employee._id) },
  });
  return delivery.state;
}

// ------------------------------------------------------------------------------------------------------------------
// Issuing an invitation
// ------------------------------------------------------------------------------------------------------------------
type Issued = { invitation: HrInvitationDoc; token: string; employee: EmployeeDoc };
type Skipped = { skip: HrInvitationSkipReason };

const SKIP_AR: Record<HrInvitationSkipReason, string> = {
  not_found: 'الموظف غير موجود',
  left: 'الموظف غير على رأس العمل (مستقيل أو منتهي الخدمة)',
  account_active: 'حساب الموظف مفعّل؛ استخدم إعادة تعيين كلمة المرور إن لزم',
  account_disabled: 'حساب الموظف معطّل؛ يعيد مدير النظام تفعيله',
  email_taken: 'يوجد حساب مستخدم آخر بالبريد الوظيفي نفسه',
  already_invited: 'للموظف دعوة قائمة؛ استخدم «إعادة إرسال»',
};

/**
 * The account an invitation activates (§49): created inactive with no password when the employee has none; an account
 * that never signed in with its temporary password is put back to «بانتظار التفعيل» (the temporary password stops
 * working); an active or otherwise disabled account is not touched.
 */
async function prepareAccount(
  employee: EmployeeDoc,
  actor: Actor,
  session?: ClientSession,
): Promise<{ user: UserDoc; created: boolean; converted: boolean } | Skipped> {
  const s = session ?? null;
  if (employee.userId) {
    const user = await User.findOne({ _id: employee.userId, deletedAt: null }).session(s);
    if (!user) return { skip: 'account_disabled' };
    if (user.status === 'disabled') {
      return user.disabledReason === AWAITING_ACTIVATION
        ? { user, created: false, converted: false }
        : { skip: 'account_disabled' };
    }
    // Active: only a temporary password never used may be replaced by an invitation.
    if (!(user.mustChangePassword && !user.lastLoginAt)) return { skip: 'account_active' };
    const before = { status: user.status, mustChangePassword: user.mustChangePassword };
    user.status = 'disabled';
    user.disabledAt = new Date();
    user.disabledReason = AWAITING_ACTIVATION;
    user.passwordHash = await unusablePasswordHash();
    user.mustChangePassword = false;
    await user.save({ session });
    await recordAudit(
      actor,
      {
        action: 'update',
        resource: 'users',
        resourceId: String(user._id),
        before,
        after: { status: 'disabled', disabledReason: AWAITING_ACTIVATION },
        meta: { invitation: true, temporaryPasswordVoided: true },
      },
      session,
    );
    return { user, created: false, converted: true };
  }
  if (await User.exists({ email: employee.workEmail }).session(s)) return { skip: 'email_taken' };
  const [user] = await User.create(
    [
      {
        email: employee.workEmail,
        displayNameAr: employee.fullNameAr,
        passwordHash: await unusablePasswordHash(),
        status: 'disabled',
        disabledAt: new Date(),
        disabledReason: AWAITING_ACTIVATION,
        roles: [{ role: 'employee' }],
        departmentId: employee.departmentId,
        employeeId: employee._id,
        mustChangePassword: false,
      },
    ],
    { session },
  );
  employee.userId = user._id;
  await Employee.updateOne({ _id: employee._id }, { $set: { userId: user._id } }, { session });
  await recordAudit(
    actor,
    {
      action: 'create',
      resource: 'users',
      resourceId: String(user._id),
      after: {
        email: user.email,
        status: 'disabled',
        disabledReason: AWAITING_ACTIVATION,
        employeeId: String(employee._id),
      },
      meta: { invitation: true },
    },
    session,
  );
  return { user, created: true, converted: false };
}

/** Writes one invitation (no mail): the caller sends it after the transaction commits. */
export async function issueInvitation(
  employee: EmployeeDoc,
  actor: Actor,
  by: EventActor,
  session?: ClientSession,
): Promise<Issued | Skipped> {
  if (LEFT.includes(employee.status)) return { skip: 'left' };
  if (await HrInvitation.exists({ employeeId: employee._id, live: true }).session(session ?? null))
    return { skip: 'already_invited' };
  const account = await prepareAccount(employee, actor, session);
  if ('skip' in account) return account;
  const days = await getSetting('hr.invites.expiryDays');
  const now = new Date();
  const token = randomToken(32);
  const [invitation] = await HrInvitation.create(
    [
      {
        employeeId: employee._id,
        userId: account.user._id,
        state: 'sent',
        live: true,
        tokenHash: sha256(token),
        expiresAt: new Date(now.getTime() + days * DAY_MS),
        sentAt: now,
        sendCount: 1,
        createdBy: by.userId,
        createdByName: by.name,
      },
    ],
    { session },
  );
  await logEvent(
    invitation,
    'created',
    by,
    {
      accountCreated: account.created,
      temporaryPasswordVoided: account.converted,
      expiresAt: invitation.expiresAt,
    },
    session,
  );
  await recordAudit(
    actor,
    {
      action: 'create',
      resource: 'hr.invitations',
      resourceId: String(invitation._id),
      after: {
        employeeId: String(employee._id),
        employeeNumber: employee.employeeNumber,
        state: 'sent',
        expiresAt: invitation.expiresAt,
      },
    },
    session,
  );
  return { invitation, token, employee };
}

export interface InviteResult {
  created: {
    invitationId: string;
    employeeId: string;
    fullNameAr: string;
    /** The link, given once to the HR user who made it (§49) — never stored. */
    link: string;
    expiresAt: Date;
    delivery: HrInvitationDelivery;
  }[];
  skipped: { employeeId: string; fullNameAr?: string; reason: HrInvitationSkipReason; reasonAr: string }[];
}

/** After the commit: the mails, and the answer with the links. */
async function finishIssued(
  issued: Issued[],
  by: EventActor,
  actor: Actor,
): Promise<InviteResult['created']> {
  const out: InviteResult['created'] = new Array(issued.length);
  // A few mails at a time (review): a batch of a hundred stays inside the API's time limit once a real mailbox is
  // connected; the answer keeps the order of the request.
  let next = 0;
  const worker = async () => {
    while (next < issued.length) {
      const n = next++;
      const i = issued[n]!;
      const delivery = await sendAndRecord(i.invitation, i.employee, i.token, 'sent', by, actor);
      out[n] = {
        invitationId: String(i.invitation._id),
        employeeId: String(i.employee._id),
        fullNameAr: i.employee.fullNameAr,
        link: invitationLink(i.token),
        expiresAt: i.invitation.expiresAt,
        delivery,
      };
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAIL_CONCURRENCY, issued.length) }, worker));
  return out;
}

const MAIL_CONCURRENCY = 5;

const isDuplicateKey = (e: unknown) => (e as { code?: number })?.code === 11000;

/** «إرسال دعوة» for one employee or several (§49): each employee on its own; the answer lists the invited and the skipped. */
export async function inviteEmployees(req: AuthedRequest, employeeIds: string[]): Promise<InviteResult> {
  const actor = actorFrom(req);
  const by = actorOf(req);
  const issued: Issued[] = [];
  const skipped: InviteResult['skipped'] = [];
  for (const id of [...new Set(employeeIds)]) {
    const employee = await Employee.findOne({ _id: id, deletedAt: null });
    if (!employee) {
      skipped.push({ employeeId: id, reason: 'not_found', reasonAr: SKIP_AR.not_found });
      continue;
    }
    let r: Issued | Skipped;
    try {
      r = await withTransaction(async (session) => {
        const fresh = (await Employee.findOne({ _id: id, deletedAt: null }).session(session ?? null))!;
        return issueInvitation(fresh, actor, by, session);
      });
    } catch (e) {
      // Two HR users inviting the same employee at once: the unique live index lets one through.
      if (!isDuplicateKey(e)) throw e;
      r = { skip: 'already_invited' };
    }
    if ('skip' in r) {
      skipped.push({
        employeeId: id,
        fullNameAr: employee.fullNameAr,
        reason: r.skip,
        reasonAr: SKIP_AR[r.skip],
      });
      continue;
    }
    issued.push(r);
  }
  return { created: await finishIssued(issued, by, actor), skipped };
}

// ------------------------------------------------------------------------------------------------------------------
// HR's follow-up: list, detail, re-send, cancel, link copied
// ------------------------------------------------------------------------------------------------------------------
async function loadInvitation(id: string): Promise<HrInvitationDoc> {
  const inv = /^[a-f\d]{24}$/i.test(id) ? await HrInvitation.findById(id) : null;
  if (!inv) throw notFound('الدعوة غير موجودة');
  return inv;
}

function stateFilter(state: HrInvitationState | undefined, now: Date): QueryFilter<unknown> {
  if (!state) return {};
  if (state === 'expired')
    return { $or: [{ state: 'expired' }, { state: { $in: ['sent', 'opened'] }, expiresAt: { $lte: now } }] };
  if (state === 'sent' || state === 'opened') return { state, expiresAt: { $gt: now } };
  return { state };
}

async function summarize(items: HrInvitationDoc[] | Record<string, unknown>[], now: Date) {
  const rows = items as unknown as (Record<string, unknown> & {
    employeeId: unknown;
    state: string;
    expiresAt: Date;
  })[];
  const employees = await Employee.find({ _id: { $in: rows.map((r) => r.employeeId) } })
    .select('fullNameAr employeeNumber departmentId workEmail status')
    .lean();
  const byId = new Map(employees.map((e) => [String(e._id), e]));
  return rows.map((r) => {
    const e = byId.get(String(r.employeeId));
    const state = displayState(r, now);
    return {
      _id: r._id,
      employeeId: r.employeeId,
      employee: e
        ? {
            fullNameAr: e.fullNameAr,
            employeeNumber: e.employeeNumber,
            departmentId: e.departmentId,
            workEmail: e.workEmail,
            status: e.status,
          }
        : null,
      state,
      stateAr: HR_INVITATION_STATE_AR[state],
      live: r.live,
      sentAt: r.sentAt,
      sendCount: r.sendCount,
      openedAt: r.openedAt,
      activatedAt: r.activatedAt,
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason,
      expiresAt: r.expiresAt,
      delivery: (r.delivery as { state?: string } | undefined)?.state ?? null,
      createdByName: r.createdByName,
      createdAt: r.createdAt,
    };
  });
}

export async function listInvitations(q: z.infer<typeof listInvitationsQuerySchema>) {
  const now = new Date();
  const filter: QueryFilter<unknown> = { ...stateFilter(q.state, now) };
  if (q.q || q.departmentId) {
    const ef: QueryFilter<unknown> = { deletedAt: null };
    if (q.departmentId) ef.departmentId = q.departmentId;
    if (q.q)
      ef.$or = [
        { fullNameAr: arabicSearchRegex(q.q) },
        { employeeNumber: new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
        { workEmail: new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
      ];
    filter.employeeId = { $in: await Employee.find(ef).distinct('_id') };
  }
  const [docs, total, counts] = await Promise.all([
    HrInvitation.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    HrInvitation.countDocuments(filter),
    stateCounts(now),
  ]);
  return { items: await summarize(docs as never, now), total, page: q.page, limit: q.limit, counts };
}

async function stateCounts(now: Date): Promise<Record<HrInvitationState, number>> {
  const [sent, opened, activated, expired, cancelled] = await Promise.all(
    (['sent', 'opened', 'activated', 'expired', 'cancelled'] as const).map((s) =>
      HrInvitation.countDocuments(stateFilter(s, now)),
    ),
  );
  return { sent, opened, activated, expired, cancelled };
}

export async function getInvitation(id: string) {
  const inv = await loadInvitation(id);
  const now = new Date();
  const [row] = await summarize([inv.toObject()] as never, now);
  const events = await HrInvitationEventLog.find({ invitationId: inv._id }).sort({ at: 1, _id: 1 }).lean();
  return {
    ...row,
    history: events.map((e) => ({ type: e.type, at: e.at, actorName: e.actorName, meta: e.meta ?? {} })),
  };
}

/** «إعادة إرسال» (§49): a new link and a new expiry; the old link stops working at once. */
export async function resendInvitation(req: AuthedRequest, id: string) {
  const inv = await loadInvitation(id);
  if (!inv.live) throw conflict('الدعوة مفعّلة أو ملغاة؛ لا يعاد إرسالها. أرسل دعوة جديدة إن لزم');
  const employee = await Employee.findOne({ _id: inv.employeeId, deletedAt: null });
  if (!employee || LEFT.includes(employee.status)) throw conflict(SKIP_AR.left);
  const user = await User.findById(inv.userId).select('status disabledReason').lean();
  if (!user || user.status !== 'disabled' || user.disabledReason !== AWAITING_ACTIVATION)
    throw conflict('حساب الموظف لم يعد بانتظار التفعيل');
  const days = await getSetting('hr.invites.expiryDays');
  const token = randomToken(32);
  const now = new Date();
  const before = { state: displayState(inv, now), expiresAt: inv.expiresAt };
  const updated = await HrInvitation.findOneAndUpdate(
    { _id: inv._id, live: true },
    {
      $set: {
        state: 'sent',
        tokenHash: sha256(token),
        expiresAt: new Date(now.getTime() + days * DAY_MS),
        sentAt: now,
      },
      $inc: { sendCount: 1 },
      $unset: { openedAt: 1 },
    },
    { returnDocument: 'after' },
  );
  if (!updated) throw conflict('تغيّرت الدعوة أثناء العمل؛ حدّث الصفحة');
  const actor = actorFrom(req);
  await recordAudit(actor, {
    action: 'update',
    resource: 'hr.invitations',
    resourceId: String(inv._id),
    before,
    after: { state: 'sent', expiresAt: updated.expiresAt, sendCount: updated.sendCount },
    meta: { resent: true },
  });
  const delivery = await sendAndRecord(updated, employee, token, 'resent', actorOf(req), actor);
  return {
    invitationId: String(updated._id),
    employeeId: String(employee._id),
    fullNameAr: employee.fullNameAr,
    link: invitationLink(token),
    expiresAt: updated.expiresAt,
    delivery,
  };
}

/** «إلغاء» (§49): the link stops working; the account stays waiting, so a new invitation may be sent later. */
export async function cancelInvitation(req: AuthedRequest, id: string, reason?: string) {
  const inv = await loadInvitation(id);
  const now = new Date();
  const before = { state: displayState(inv, now) };
  const done = await HrInvitation.findOneAndUpdate(
    { _id: inv._id, live: true },
    {
      $set: {
        state: 'cancelled',
        live: false,
        cancelledAt: now,
        cancelledBy: req.auth.user._id,
        cancelReason: reason,
      },
      $unset: { tokenHash: 1 },
    },
    { returnDocument: 'after' },
  );
  if (!done) throw conflict('الدعوة مفعّلة أو ملغاة');
  await logEvent(done, 'cancelled', actorOf(req), reason ? { reason } : undefined);
  await recordAudit(actorFrom(req), {
    action: 'update',
    resource: 'hr.invitations',
    resourceId: String(done._id),
    before,
    after: { state: 'cancelled', cancelReason: reason },
  });
  return getInvitation(String(done._id));
}

/**
 * «نسخ الرابط» (§49): the HR user copied the link the server gave him once, to send it himself (WhatsApp…). Recorded in
 * the history and the audit as «نسخ رابط الدعوة» — without the link.
 */
export async function recordLinkCopied(req: AuthedRequest, id: string) {
  const inv = await loadInvitation(id);
  if (!inv.live) throw conflict('الدعوة مفعّلة أو ملغاة');
  await logEvent(inv, 'link_copied', actorOf(req));
  await recordAudit(actorFrom(req), {
    action: 'send',
    resource: 'hr.invitations',
    resourceId: String(inv._id),
    meta: { channel: 'copy_link', employeeId: String(inv.employeeId) },
  });
  return { ok: true };
}

/** Employees HR may invite: on the file, not left, with no active account and no live invitation. */
export async function invitationCandidates(q: z.infer<typeof invitationCandidatesQuerySchema>) {
  const filter: QueryFilter<unknown> = { deletedAt: null, status: { $nin: LEFT } };
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.q) filter.fullNameAr = arabicSearchRegex(q.q);
  const [employees, live] = await Promise.all([
    Employee.find(filter)
      .select('fullNameAr employeeNumber departmentId workEmail userId')
      .sort({ fullNameAr: 1 })
      .limit(1000)
      .lean(),
    HrInvitation.find({ live: true }).distinct('employeeId'),
  ]);
  const invited = new Set(live.map(String));
  const users = await User.find({ _id: { $in: employees.map((e) => e.userId).filter(Boolean) } })
    .select('status disabledReason mustChangePassword lastLoginAt')
    .lean();
  const userById = new Map(users.map((u) => [String(u._id), u]));
  const items = employees
    .filter((e) => !invited.has(String(e._id)))
    .map((e) => {
      const u = e.userId ? userById.get(String(e.userId)) : undefined;
      const account = !e.userId
        ? 'none'
        : u?.status === 'disabled' && u.disabledReason === AWAITING_ACTIVATION
          ? 'awaiting'
          : u?.status === 'active' && u.mustChangePassword && !u.lastLoginAt
            ? 'temporary'
            : null;
      return account
        ? {
            _id: e._id,
            fullNameAr: e.fullNameAr,
            employeeNumber: e.employeeNumber,
            departmentId: e.departmentId,
            workEmail: e.workEmail,
            account,
          }
        : null;
    })
    .filter(Boolean)
    .slice(0, 500);
  return { items };
}

/** Daily: a live invitation past its expiry becomes «منتهية» in its history; its inviter is told (§49). */
export async function runInvitationExpiry(now = new Date()): Promise<number> {
  const due = await HrInvitation.find({
    live: true,
    state: { $in: ['sent', 'opened'] },
    expiresAt: { $lte: now },
  })
    .limit(500)
    .lean();
  let n = 0;
  for (const inv of due) {
    const r = await HrInvitation.updateOne(
      { _id: inv._id, live: true, state: inv.state, expiresAt: inv.expiresAt },
      { $set: { state: 'expired' }, $unset: { tokenHash: 1 } },
    );
    if (!r.modifiedCount) continue;
    // Recorded when the job sees it (the history is in the order things were written); the expiry itself is in meta.
    await logEvent(inv, 'expired', { name: 'النظام' }, { expiresAt: inv.expiresAt });
    await recordAudit(SYSTEM_ACTOR, {
      action: 'update',
      resource: 'hr.invitations',
      resourceId: String(inv._id),
      before: { state: inv.state },
      after: { state: 'expired' },
      meta: { job: 'hr.invitations.expire' },
    });
    if (inv.createdBy) {
      const e = await Employee.findById(inv.employeeId).select('fullNameAr').lean();
      await notify({
        userIds: [String(inv.createdBy)],
        type: 'generic',
        titleAr: 'انتهت صلاحية دعوة تفعيل حساب',
        bodyAr: `انتهت دعوة ${e?.fullNameAr ?? ''} دون تفعيل؛ يمكنك إعادة إرسالها`,
        link: '/hr/invitations',
      });
    }
    n++;
  }
  return n;
}

// ------------------------------------------------------------------------------------------------------------------
// The employee's side — no session; the token is the only key (rate-limited in the routes)
// ------------------------------------------------------------------------------------------------------------------
/** The live invitation the token opens, and its employee; anything else is the one generic answer. */
async function findByToken(token: string, now = new Date()) {
  if (typeof token !== 'string' || !INVITATION_TOKEN_PATTERN.test(token)) throw invalidInvitation();
  const hash = sha256(token);
  const inv = await HrInvitation.findOne({ tokenHash: hash, live: true });
  // The index found it by the hash; the stored hash is compared once more in constant time.
  if (!inv?.tokenHash || !timingSafeEqual(Buffer.from(inv.tokenHash, 'hex'), Buffer.from(hash, 'hex')))
    throw invalidInvitation();
  if (displayState(inv, now) !== 'sent' && displayState(inv, now) !== 'opened') throw invalidInvitation();
  const employee = await Employee.findOne({ _id: inv.employeeId, deletedAt: null });
  if (!employee || LEFT.includes(employee.status)) throw invalidInvitation();
  return { inv, employee, hash };
}

const employeeActor = (inv: HrInvitationDoc, employee: EmployeeDoc, meta: ClientMeta): Actor => ({
  userId: String(inv.userId),
  email: employee.workEmail,
  roleCodes: ['employee'],
  ip: meta.ip,
});

/** The page opens: the name and the department only; the first valid open of this link is recorded (§49). */
export async function openInvitation(token: string, meta: ClientMeta): Promise<OpenedInvitation> {
  const { inv, employee, hash } = await findByToken(token);
  if (!inv.openedAt) {
    const now = new Date();
    const first = await HrInvitation.updateOne(
      { _id: inv._id, tokenHash: hash, live: true, openedAt: null },
      { $set: { openedAt: now, state: 'opened' } },
    );
    if (first.modifiedCount) {
      await logEvent(inv, 'opened', { userId: String(inv.userId), name: employee.fullNameAr });
      await recordAudit(employeeActor(inv, employee, meta), {
        action: 'update',
        resource: 'hr.invitations',
        resourceId: String(inv._id),
        before: { state: 'sent' },
        after: { state: 'opened' },
      });
    }
  }
  const dept = await Department.findById(employee.departmentId).select('nameAr').lean();
  return {
    fullNameAr: employee.fullNameAr,
    departmentNameAr: dept?.nameAr ?? '',
    passwordMinLength: await getSetting('auth.passwordMinLength'),
    privacyVersion: INVITATION_PRIVACY_VERSION,
  };
}

const EXT: Record<(typeof INVITATION_PHOTO_MIME_TYPES)[number], string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

/**
 * The photo's upload target (§49): bound to this invitation — the file belongs to the invited account and the
 * invitation, at most ten per invitation, images only. It becomes the employee's photo only on activation.
 */
export async function presignInvitationPhoto(input: z.infer<typeof invitationPhotoSchema>) {
  const { inv } = await findByToken(input.token);
  const bumped = await HrInvitation.updateOne(
    { _id: inv._id, live: true, photoUploads: { $lt: MAX_PHOTO_UPLOADS } },
    { $inc: { photoUploads: 1 } },
  );
  if (!bumped.modifiedCount)
    throw new AppError(429, 'rate_limited', 'تجاوزت عدد مرات رفع الصورة لهذه الدعوة');
  const now = new Date();
  const key = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}${EXT[input.mimeType]}`;
  const att = await Attachment.create({
    key,
    originalName: input.fileName,
    mimeType: input.mimeType,
    size: input.size,
    uploadedBy: inv.userId,
    ownerType: 'hr_invitation',
    ownerId: String(inv._id),
  });
  const upload = await storage().createUploadUrl(key, input.mimeType, input.size);
  return { attachmentId: String(att._id), upload };
}

/**
 * Activation (§49): the password under the existing rules (never stored, logged or returned), the photo uploaded
 * through this invitation, the fields the employee may edit [EP §5.4, §5.5], the privacy notice. One transaction:
 * the link is claimed (used once), the account becomes active with the new hash, the file gets the fields.
 */
export async function activateInvitation(input: ActivateInvitationInput, meta: ClientMeta) {
  const { inv, employee, hash } = await findByToken(input.token);
  if (input.password !== input.confirmPassword)
    throw badRequest('كلمتا المرور غير متطابقتين', [
      { path: 'confirmPassword', message: 'كلمتا المرور غير متطابقتين' },
    ]);
  await validatePasswordPolicy(input.password);
  if (input.privacyVersion !== INVITATION_PRIVACY_VERSION)
    throw badRequest('تغيّر نص إشعار الخصوصية؛ أعد تحميل الصفحة ووافق عليه من جديد');
  const photo = input.photoAttachmentId
    ? await Attachment.findOne({
        _id: input.photoAttachmentId,
        ownerType: 'hr_invitation',
        ownerId: String(inv._id),
        uploadedBy: inv.userId,
        deletedAt: null,
      })
    : null;
  if (input.photoAttachmentId && (!photo || !photo.mimeType.startsWith('image/')))
    throw badRequest('الصورة غير صالحة؛ ارفعها من جديد', [
      { path: 'photoAttachmentId', message: 'الصورة غير صالحة' },
    ]);
  const passwordHash = await hashPassword(input.password);
  const set: Record<string, unknown> = {};
  const contact = input.contact ?? {};
  if (contact.mobile) set.mobile = contact.mobile;
  if (contact.extension) set.extension = contact.extension;
  const address = Object.fromEntries(Object.entries(contact.address ?? {}).filter(([, v]) => !!v));
  for (const [k, v] of Object.entries(address)) set[`address.${k}`] = v;
  if (photo) set.photoAttachmentId = photo._id;
  const changed = [
    ...(contact.mobile ? ['mobile'] : []),
    ...(contact.extension ? ['extension'] : []),
    ...(Object.keys(address).length ? ['address'] : []),
    ...(photo ? ['photoAttachmentId'] : []),
  ];
  const actor = employeeActor(inv, employee, meta);
  const now = new Date();
  await withTransaction(async (session) => {
    const claimed = await HrInvitation.updateOne(
      {
        _id: inv._id,
        tokenHash: hash,
        live: true,
        state: { $in: ['sent', 'opened'] },
        expiresAt: { $gt: now },
      },
      {
        $set: {
          state: 'activated',
          live: false,
          activatedAt: now,
          privacy: { version: input.privacyVersion, acceptedAt: now },
        },
        $unset: { tokenHash: 1 },
      },
      { session },
    );
    if (!claimed.modifiedCount) throw invalidInvitation();
    const account = await User.updateOne(
      { _id: inv.userId, status: 'disabled', disabledReason: AWAITING_ACTIVATION, deletedAt: null },
      {
        $set: {
          passwordHash,
          passwordChangedAt: now,
          status: 'active',
          mustChangePassword: false,
          failedLogins: 0,
        },
        $unset: { disabledReason: 1, disabledAt: 1, lockedUntil: 1 },
      },
      { session },
    );
    if (!account.modifiedCount) throw invalidInvitation();
    if (Object.keys(set).length) {
      await Employee.updateOne({ _id: employee._id }, { $set: set }, { session });
      await EmployeeEvent.create(
        [
          {
            employeeId: employee._id,
            type: 'updated',
            changedFields: changed,
            actorUserId: actor.userId,
            actorEmail: actor.email,
          },
        ],
        { session },
      );
      await recordAudit(
        actor,
        {
          action: 'update',
          resource: 'hr.employees',
          resourceId: String(employee._id),
          before: { changedFields: changed },
          after: { changedFields: changed },
          meta: { invitation: true },
        },
        session,
      );
    }
    if (photo)
      await Attachment.updateOne(
        { _id: photo._id },
        {
          $set: {
            ownerType: 'employee',
            ownerId: String(employee._id),
            status: 'uploaded',
            uploadedAt: photo.uploadedAt ?? now,
          },
        },
        { session },
      );
    await logEvent(
      inv,
      'activated',
      { userId: String(inv.userId), name: employee.fullNameAr },
      { updatedFields: changed, privacyVersion: input.privacyVersion },
      session,
    );
    await recordAudit(
      actor,
      {
        action: 'update',
        resource: 'hr.invitations',
        resourceId: String(inv._id),
        before: { state: displayState(inv, now) },
        after: { state: 'activated', privacyVersion: input.privacyVersion },
      },
      session,
    );
    await recordAudit(
      actor,
      {
        action: 'update',
        resource: 'users',
        resourceId: String(inv.userId),
        before: { status: 'disabled' },
        after: { status: 'active' },
        meta: { activatedByInvitation: true },
      },
      session,
    );
    await publish(
      {
        type: 'hr.invitation.activated',
        aggregateType: 'employee',
        aggregateId: String(employee._id),
        payload: { invitationId: String(inv._id), userId: String(inv.userId) },
        actorUserId: String(inv.userId),
      },
      session,
    );
  });
  // A session left from before (none should exist) never survives the new password.
  await revokeAllSessions(String(inv.userId), 'account_activated');
  const recipients = [
    ...new Set([...(await hrUserIds()), ...(inv.createdBy ? [String(inv.createdBy)] : [])]),
  ];
  await notify({
    userIds: recipients,
    type: 'generic',
    titleAr: 'فعّل موظف حسابه',
    bodyAr: `${employee.fullNameAr} فعّل حسابه في بوابة الموظفين`,
    link: '/hr/invitations',
  });
  const user = (await User.findById(inv.userId))!;
  const signedIn = await signInActivatedAccount(user, meta);
  return { ...signedIn, email: user.email };
}
