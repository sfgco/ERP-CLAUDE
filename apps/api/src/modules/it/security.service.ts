import {
  IT_BACKUP_KIND_AR,
  IT_BACKUP_RESULT_AR,
  IT_REVIEW_SCOPE_AR,
  IT_SEC_KIND_AR,
  IT_SEC_SEVERITIES,
  IT_SEC_SEVERITY_AR,
  IT_SEC_STATE_AR,
  type ItAccessReviewInput,
  type ItBackupFrequency,
  type ItBackupInput,
  type ItSecState,
  type ItSecurityActionInput,
  type ItSecurityItemInput,
  type RoleAssignment,
  type SettingKey,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { AuditLog } from '../../core/audit/model';
import { LoginLog, Session, User } from '../../core/auth/model';
import { mfaRequiredFor } from '../../core/auth/middleware';
import { Notification } from '../../core/notifications/model';
import { notify } from '../../core/notifications/service';
import { nextNumber } from '../../core/numbering/service';
import { Department } from '../../core/org/model';
import { Outbox } from '../../core/outbox/model';
import { Role } from '../../core/rbac/model';
import { roleCodesOf } from '../../core/rbac/service';
import { getSetting } from '../../core/settings/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { withTransaction, type FilterOf } from '../../db';
import { endedServiceUsers } from '../hr/itCustody';
import { itPeople, itReach, itUserIds, logItEvent, userNames, type ItReach } from './access';
import { ItAsset } from './assets.model';
import { refuse } from './errors';
import { ItSystem } from './infra.model';
import { ItAccessReview, ItBackup, ItSecurityItem } from './security.model';

/**
 * IT it5 — «الأمن والصلاحيات / الوصول والنسخ الاحتياطي والحوادث» [IT §7.5; docs/IT_PLAN.md §3.9, §5.2; DECISIONS §32
 * Q25–Q27]. Who sees what: the platform's account facts (rows) are for the IT manager and the system admin, the
 * executive sees their counts, IT staff never see them; the register and backups are IT's work (staff and manager
 * write, the executive and the system admin read); access reviews are written by the IT manager or the system admin.
 */
const OID = /^[0-9a-f]{24}$/i;
const DAY = 86_400_000;
const today = () => riyadhDate(new Date());
const LINK = (id: string) => `/it/security/items/${id}`;

export interface SecReach extends ItReach {
  admin: boolean;
}
export function secReach(req: AuthedRequest): SecReach {
  return { ...itReach(req), admin: req.auth.roleCodes.includes('system_admin') };
}
/** The register, backups and the panel's counts: IT, the executive and the system admin. */
export function requireSecurityReader(req: AuthedRequest): SecReach {
  const r = secReach(req);
  if (!r.reader && !r.admin) throw forbidden('الأمن والصلاحيات لقسم التقنية والإدارة التنفيذية ومدير النظام');
  return r;
}
/** Vulnerabilities, incidents and backups are recorded by IT (plan §5.2). */
export function requireSecurityWriter(req: AuthedRequest): SecReach {
  const r = secReach(req);
  if (!r.staff) throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على سجل الأمن ولا تكتب فيه' : r.admin ? 'يسجّل الثغرات والحوادث والنسخ الاحتياطي قسمُ التقنية؛ لمدير النظام الاطلاع ومراجعات الصلاحيات' : 'سجل الأمن يكتبه قسم التقنية');
  return r;
}
/** Account facts (rows) and access reviews: the IT manager and the system admin; the executive reads counts (Q27). */
export function requireAccountFacts(req: AuthedRequest): SecReach {
  const r = secReach(req);
  if (r.manager || r.admin || r.executive) return r;
  throw forbidden(r.staff ? 'حقائق الحسابات (الدخول والجلسات والصلاحيات) لمدير التقنية ومدير النظام' : 'الأمن والصلاحيات لقسم التقنية والإدارة التنفيذية ومدير النظام');
}
export function requireReviewer(req: AuthedRequest): SecReach {
  const r = secReach(req);
  if (r.manager || r.admin) return r;
  throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على مراجعات الصلاحيات ولا تسجّلها' : 'مراجعة الصلاحيات لمدير التقنية ومدير النظام');
}

// ---- The platform's facts — read where they live, never copied (Q27) ---------------------------------------------
/**
 * «أحداث متعثرة في المنصة» (the owner's walk 2026-12-07, point 3): an event whose delivery failed — its retries used up
 * (`failed`), or an error on its last try while it waits for the next. An event no module listens to (`unhandled`) is
 * not stuck, and is not counted.
 */
export const STUCK_EVENTS: FilterOf<typeof Outbox> = { $or: [{ status: 'failed' }, { status: { $ne: 'delivered' }, lastError: { $exists: true, $nin: [null, ''] } }] };
/** How many stuck events are listed; the count is the true one. */
export const STUCK_EVENTS_LISTED = 50;
export async function securityFacts(req: AuthedRequest, days = 30) {
  const r = requireAccountFacts(req);
  const rows = r.manager || r.admin;
  const since = new Date(Date.now() - days * DAY);
  const now = new Date();
  const [failed, locked, sessions, active, roleChanges, alerts, outbox, stuckCount, ended] = await Promise.all([
    LoginLog.find({ event: { $in: ['login_failed', 'login_locked', 'mfa_failed', 'mfa_locked', 'mfa_user_locked', 'mfa_replayed'] }, at: { $gte: since } }).sort({ at: -1 }).limit(500).select('at email event ip userId').lean(),
    User.find({ deletedAt: null, $or: [{ lockedUntil: { $gt: now } }, { mfaLockedUntil: { $gt: now } }] }).select('displayNameAr email lockedUntil mfaLockedUntil').lean(),
    Session.find({ revokedAt: null, expiresAt: { $gt: now } }).sort({ lastSeenAt: -1 }).limit(500).select('userId lastSeenAt ip userAgent createdAt').lean(),
    User.find({ status: 'active', deletedAt: null }).select('displayNameAr email roles departmentId totpEnabled').lean(),
    AuditLog.find({ resource: 'users', 'meta.roleChanges': { $exists: true, $ne: null }, at: { $gte: since } }).sort({ at: -1 }).limit(200).select('at actorEmail resourceId meta').lean(),
    Notification.countDocuments({ type: 'security.alert', createdAt: { $gte: since } }),
    Outbox.find(STUCK_EVENTS).sort({ createdAt: -1 }).limit(STUCK_EVENTS_LISTED).select('type status attempts lastError createdAt availableAt').lean(),
    Outbox.countDocuments(STUCK_EVENTS),
    endedServiceUsers(),
  ]);
  // Second factor: the active accounts whose roles (implied ones included) require it and have not enrolled.
  const noMfa: { userId: string; name: string; email: string }[] = [];
  for (const u of active) {
    if (u.totpEnabled) continue;
    const codes = await roleCodesOf(u.roles as RoleAssignment[], u.departmentId ? String(u.departmentId) : undefined);
    if (await mfaRequiredFor(codes)) noMfa.push({ userId: String(u._id), name: u.displayNameAr, email: u.email });
  }
  const activeIds = new Set(active.map((u) => String(u._id)));
  const endedActive = ended.filter((e) => activeIds.has(e.userId));
  const names = await userNames([...sessions.map((s) => s.userId), ...roleChanges.map((a) => a.resourceId)]);
  const counts = {
    failedSignIns: failed.length,
    lockedAccounts: locked.length,
    activeSessions: sessions.length,
    withoutSecondFactor: noMfa.length,
    roleChanges: roleChanges.length,
    securityAlerts: alerts,
    failedEvents: stuckCount,
    endedServiceActive: endedActive.length,
  };
  if (!rows) return { days, rows: false as const, counts };
  return {
    days,
    rows: true as const,
    counts,
    failedSignIns: failed.slice(0, 100).map((x) => ({ at: x.at, email: x.email ?? '', event: x.event, ip: x.ip ?? '' })),
    lockedAccounts: locked.map((u) => ({ userId: String(u._id), name: u.displayNameAr, email: u.email, until: u.lockedUntil && u.lockedUntil > now ? u.lockedUntil : u.mfaLockedUntil })),
    activeSessions: sessions.slice(0, 100).map((s) => ({ userId: String(s.userId), name: names.get(String(s.userId)) ?? '', lastSeenAt: s.lastSeenAt, createdAt: s.createdAt, ip: s.ip ?? '', userAgent: s.userAgent ?? '' })),
    withoutSecondFactor: noMfa,
    roleChanges: roleChanges.map((a) => ({ at: a.at, by: a.actorEmail ?? '', userId: a.resourceId ?? '', name: names.get(String(a.resourceId)) ?? '', changes: (a.meta as { roleChanges?: unknown })?.roleChanges ?? null })),
    failedEvents: outbox.map((o) => ({
      type: o.type,
      status: o.status,
      // «استُنفدت المحاولات» or «يُعاد إرساله» at its next try.
      gaveUp: o.status === 'failed',
      nextTryAt: o.status === 'failed' ? null : (o.availableAt ?? null),
      attempts: o.attempts ?? 0,
      lastError: o.lastError ?? '',
      at: o.createdAt,
    })),
    endedServiceActive: endedActive,
  };
}

// ---- The register of vulnerabilities and incidents (Q25) ----------------------------------------------------------
type ItemDoc = InstanceType<typeof ItSecurityItem>;
async function itemCards(rows: ItemDoc[]) {
  const [owners, systems] = await Promise.all([
    userNames(rows.map((x) => x.ownerUserId)),
    ItSystem.find({ _id: { $in: rows.flatMap((x) => x.systemIds ?? []) } }).select('nameAr').lean(),
  ]);
  const sys = new Map(systems.map((s) => [String(s._id), s.nameAr]));
  return rows.map((x) => ({
    _id: String(x._id),
    number: x.number,
    kind: x.kind,
    kindAr: IT_SEC_KIND_AR[x.kind as keyof typeof IT_SEC_KIND_AR],
    title: x.title,
    severity: x.severity,
    severityAr: IT_SEC_SEVERITY_AR[x.severity as keyof typeof IT_SEC_SEVERITY_AR],
    state: x.state as ItSecState,
    stateAr: IT_SEC_STATE_AR[x.state as ItSecState],
    foundOn: x.foundOn,
    ownerUserId: String(x.ownerUserId),
    ownerName: owners.get(String(x.ownerUserId)) ?? '',
    systems: (x.systemIds ?? []).map((id) => ({ _id: String(id), nameAr: sys.get(String(id)) ?? '' })),
    closedAt: x.closedAt ?? null,
    createdAt: (x as unknown as { createdAt: Date }).createdAt,
  }));
}

export async function listSecurityItems(req: AuthedRequest, q: { kind?: string; severity?: string; state?: string; open?: 'true' | 'false' }) {
  const r = requireSecurityReader(req);
  const filter: Record<string, unknown> = {};
  if (q.kind) filter.kind = q.kind;
  if (q.severity) filter.severity = q.severity;
  if (q.state) filter.state = q.state;
  if (q.open === 'true') filter.state = { $ne: 'closed' };
  const rows = await ItSecurityItem.find(filter).sort({ createdAt: -1 }).limit(1000);
  const all = await ItSecurityItem.find({}).select('kind severity state').lean();
  const open = all.filter((x) => x.state !== 'closed');
  return {
    canWrite: r.staff,
    counts: {
      open: open.length,
      vulnerabilities: open.filter((x) => x.kind === 'vulnerability').length,
      incidents: open.filter((x) => x.kind === 'incident').length,
      bySeverity: Object.fromEntries(IT_SEC_SEVERITIES.map((s) => [s, open.filter((x) => x.severity === s).length])),
    },
    items: await itemCards(rows),
  };
}

async function loadItem(id: string) {
  const x = OID.test(id) ? await ItSecurityItem.findById(id) : null;
  if (!x) throw notFound('البند غير موجود في سجل الأمن');
  return x;
}

export async function getSecurityItem(req: AuthedRequest, id: string) {
  const r = requireSecurityReader(req);
  const x = await loadItem(id);
  const [card] = await itemCards([x]);
  const assets = await ItAsset.find({ _id: { $in: x.assetIds ?? [] } }).select('number typeCode').lean();
  const open = x.state !== 'closed';
  return {
    ...card,
    foundHow: x.foundHow,
    details: x.details ?? '',
    assets: assets.map((a) => ({ _id: String(a._id), number: a.number })),
    updates: (x.updates ?? []).map((u) => ({ action: u.action ?? '', from: u.from ?? '', to: u.to ?? '', note: u.note ?? '', byName: u.byName ?? '', at: u.at })),
    can: { start: r.staff && x.state === 'open', note: r.staff && open, close: r.staff && open, reopen: r.staff && !open },
  };
}

export async function createSecurityItem(req: AuthedRequest, input: ItSecurityItemInput) {
  requireSecurityWriter(req);
  if (input.foundOn > today()) throw refuse([{ path: 'foundOn', message: 'تاريخ الاكتشاف لا يكون في المستقبل' }]);
  if (!(await itUserIds()).includes(input.ownerUserId)) throw refuse([{ path: 'ownerUserId', message: 'المسؤول عن المتابعة من موظفي التقنية' }]);
  if (input.systemIds.length && (await ItSystem.countDocuments({ _id: { $in: input.systemIds } })) !== new Set(input.systemIds).size)
    throw refuse([{ path: 'systemIds', message: 'نظام غير موجود في سجل الأنظمة' }]);
  if (input.assetIds.length && (await ItAsset.countDocuments({ _id: { $in: input.assetIds } })) !== new Set(input.assetIds).size)
    throw refuse([{ path: 'assetIds', message: 'جهاز غير موجود في سجل الأصول' }]);
  const id = await withTransaction(async (session) => {
    const number = await nextNumber('itSecurity', session);
    const [x] = await ItSecurityItem.create(
      [{ ...input, details: input.details ?? '', number, state: 'open', createdByUserId: req.auth.user._id, updates: [{ action: 'opened', to: 'open', note: input.foundHow, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() }] }],
      { session },
    );
    await logItEvent(req, { sourceType: 'it_security', sourceId: String(x._id), type: 'opened', to: 'open', note: input.title }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.security', resourceId: String(x._id), after: { number, kind: input.kind, severity: input.severity, title: input.title } }, session);
    return String(x._id);
  });
  // A critical one is told to the IT manager and the system admins at once (plan §4.4).
  if (input.severity === 'critical') {
    const admins = (await User.find({ status: 'active', deletedAt: null, 'roles.role': 'system_admin' }).select('_id').lean()).map((u) => String(u._id));
    const to = [...new Set([...(await itUserIds(true)), ...admins])].filter((u) => u !== String(req.auth.user._id));
    if (to.length) await notify({ userIds: to, type: 'it.security.critical', bodyAr: `${IT_SEC_KIND_AR[input.kind]} ${IT_SEC_SEVERITY_AR.critical}: ${input.title}`, link: LINK(id), data: { itemId: id } });
  }
  return getSecurityItem(req, id);
}

/** «مفتوحة → قيد المعالجة → مغلقة»: closing needs what was done, reopening its reason; the trail is append-only. */
export async function actOnSecurityItem(req: AuthedRequest, id: string, input: ItSecurityActionInput) {
  requireSecurityWriter(req);
  const x = await loadItem(id);
  const from = x.state as ItSecState;
  const to: ItSecState | null = input.action === 'start' ? 'in_progress' : input.action === 'close' ? 'closed' : input.action === 'reopen' ? 'open' : null;
  if (input.action === 'start' && from !== 'open') throw refuse([{ path: 'action', message: `البند ${IT_SEC_STATE_AR[from]}؛ يبدأ العمل على بند «مفتوحة» فقط` }]);
  if ((input.action === 'close' || input.action === 'note') && from === 'closed') throw refuse([{ path: 'action', message: 'البند مغلق؛ أعد فتحه بسبب أولاً' }]);
  if (input.action === 'reopen' && from !== 'closed') throw refuse([{ path: 'action', message: 'لا يُعاد فتح بند غير مغلق' }]);
  const now = new Date();
  const ok = await withTransaction(async (session) => {
    const res = await ItSecurityItem.updateOne(
      { _id: x._id, state: from },
      {
        ...(to ? { $set: { state: to, closedAt: to === 'closed' ? now : null } } : {}),
        $push: { updates: { action: input.action, from, to: to ?? from, note: input.note ?? '', byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: now } },
      },
      { session },
    );
    if (!res.modifiedCount) return false;
    await logItEvent(req, { sourceType: 'it_security', sourceId: id, type: input.action, from, to: to ?? from, note: input.note }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.security', resourceId: id, before: { state: from }, after: { state: to ?? from, action: input.action, note: input.note ?? null } }, session);
    return true;
  });
  if (!ok) throw refuse([{ path: 'action', message: 'تغيّرت حالة البند أثناء العمل عليه؛ حدّث الصفحة' }]);
  return getSecurityItem(req, id);
}

// ---- Backups (Q26): an append-only log per system; «فائت» only with the owner's days -------------------------------
export async function backupFrequency(): Promise<ItBackupFrequency> {
  return ((await getSetting('it.backups.expectedEveryDays' as SettingKey)) ?? {}) as ItBackupFrequency;
}
export async function backupsBySystem() {
  const [systems, freq, last] = await Promise.all([
    ItSystem.find({ deletedAt: null }).select('nameAr critical').sort({ nameAr: 1 }).lean(),
    backupFrequency(),
    ItBackup.aggregate<{ _id: unknown; lastDay: string; lastSuccess: string | null; runs: number }>([
      { $sort: { day: 1 } },
      { $group: { _id: '$systemId', lastDay: { $last: '$day' }, lastSuccess: { $max: { $cond: [{ $eq: ['$result', 'success'] }, '$day', null] } }, runs: { $sum: 1 } } },
    ]),
  ]);
  const byId = new Map(last.map((l) => [String(l._id), l]));
  const d = today();
  return systems.map((s) => {
    const l = byId.get(String(s._id));
    const every = freq[String(s._id)] ?? null;
    const dueBy = every ? (l?.lastSuccess ? new Date(new Date(`${l.lastSuccess}T00:00:00Z`).getTime() + every * DAY).toISOString().slice(0, 10) : null) : null;
    // «فائت» needs the owner's days: no rule, nothing is missed.
    const missed = !!every && (!l?.lastSuccess || (dueBy !== null && dueBy < d));
    return { systemId: String(s._id), nameAr: s.nameAr, critical: !!s.critical, lastDay: l?.lastDay ?? null, lastSuccess: l?.lastSuccess ?? null, runs: l?.runs ?? 0, expectedEveryDays: every, missed };
  });
}

export async function listBackups(req: AuthedRequest, q: { systemId?: string }) {
  const r = requireSecurityReader(req);
  const rows = await ItBackup.find(q.systemId && OID.test(q.systemId) ? { systemId: q.systemId } : {}).sort({ day: -1, at: -1 }).limit(500).lean();
  const systems = new Map((await ItSystem.find({ _id: { $in: rows.map((b) => b.systemId) } }).select('nameAr').lean()).map((s) => [String(s._id), s.nameAr]));
  return {
    canWrite: r.staff,
    systems: await backupsBySystem(),
    items: rows.map((b) => ({
      _id: String(b._id),
      systemId: String(b.systemId),
      systemAr: systems.get(String(b.systemId)) ?? '',
      day: b.day,
      kind: b.kind,
      kindAr: IT_BACKUP_KIND_AR[b.kind as keyof typeof IT_BACKUP_KIND_AR],
      result: b.result,
      resultAr: IT_BACKUP_RESULT_AR[b.result as keyof typeof IT_BACKUP_RESULT_AR],
      restoreResult: b.restoreResult ?? null,
      restoreResultAr: b.restoreResult ? IT_BACKUP_RESULT_AR[b.restoreResult as keyof typeof IT_BACKUP_RESULT_AR] : '',
      note: b.note ?? '',
      byName: b.byName ?? '',
      at: b.at,
    })),
  };
}

export async function addBackup(req: AuthedRequest, input: ItBackupInput) {
  requireSecurityWriter(req);
  if (input.day > today()) throw refuse([{ path: 'day', message: 'تاريخ النسخة لا يكون في المستقبل' }]);
  const system = await ItSystem.findById(input.systemId).select('nameAr').lean();
  if (!system) throw refuse([{ path: 'systemId', message: 'النظام غير موجود في سجل الأنظمة' }]);
  const id = await withTransaction(async (session) => {
    const [b] = await ItBackup.create([{ ...input, note: input.note ?? '', byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr }], { session });
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.backups', resourceId: String(b._id), after: { system: system.nameAr, day: input.day, kind: input.kind, result: input.result, restoreResult: input.restoreResult } }, session);
    return String(b._id);
  });
  return { _id: id, ...(await listBackups(req, { systemId: input.systemId })) };
}

// ---- Access reviews (Q27): records; the reviewer is never one of the accounts reviewed ------------------------------
async function scopeAccounts(input: ItAccessReviewInput): Promise<{ userIds: string[] | null; labelAr: string }> {
  const users = await User.find({ status: 'active', deletedAt: null }).select('roles departmentId').lean();
  if (input.scope === 'all') return { userIds: users.map((u) => String(u._id)), labelAr: IT_REVIEW_SCOPE_AR.all };
  if (input.scope === 'department') {
    const d = OID.test(input.scopeRef ?? '') ? await Department.findOne({ _id: input.scopeRef, deletedAt: null }).select('nameAr').lean() : null;
    if (!d) throw refuse([{ path: 'scopeRef', message: 'القسم غير موجود' }]);
    return { userIds: users.filter((u) => String(u.departmentId) === input.scopeRef).map((u) => String(u._id)), labelAr: `${IT_REVIEW_SCOPE_AR.department}: ${d.nameAr}` };
  }
  if (input.scope === 'role') {
    const role = await Role.findOne({ code: input.scopeRef }).select('nameAr').lean();
    if (!role) throw refuse([{ path: 'scopeRef', message: 'الدور غير موجود' }]);
    const holders: string[] = [];
    for (const u of users) if ((await roleCodesOf(u.roles as RoleAssignment[], u.departmentId ? String(u.departmentId) : undefined)).includes(input.scopeRef!)) holders.push(String(u._id));
    return { userIds: holders, labelAr: `${IT_REVIEW_SCOPE_AR.role}: ${(role as { nameAr?: string }).nameAr ?? input.scopeRef}` };
  }
  const s = OID.test(input.scopeRef ?? '') ? await ItSystem.findById(input.scopeRef).select('nameAr').lean() : null;
  if (!s) throw refuse([{ path: 'scopeRef', message: 'النظام غير موجود في سجل الأنظمة' }]);
  // A system's own accounts live outside the platform; the review records what was checked there.
  return { userIds: null, labelAr: `${IT_REVIEW_SCOPE_AR.system}: ${s.nameAr}` };
}

export async function listAccessReviews(req: AuthedRequest) {
  const r = requireAccountFacts(req);
  const [rows, every, roles, departments, systems] = await Promise.all([
    ItAccessReview.find({}).sort({ day: -1, at: -1 }).limit(500).lean(),
    getSetting('it.accessReviews.everyDays' as SettingKey) as Promise<number | null>,
    Role.find({}).select('code nameAr').sort({ code: 1 }).lean(),
    Department.find({ deletedAt: null }).select('nameAr').sort({ nameAr: 1 }).lean(),
    ItSystem.find({ deletedAt: null }).select('nameAr').sort({ nameAr: 1 }).lean(),
  ]);
  const last = rows[0]?.day ?? null;
  const dueOn = every && last ? new Date(new Date(`${last}T00:00:00Z`).getTime() + every * DAY).toISOString().slice(0, 10) : null;
  return {
    canWrite: r.manager || r.admin,
    everyDays: every ?? null,
    lastDay: last,
    // Due only with the owner's days (Q27).
    due: !!every && (!last || (dueOn !== null && dueOn <= today())),
    scopes: {
      roles: roles.map((x) => ({ code: x.code, labelAr: (x as { nameAr?: string }).nameAr ?? x.code })),
      departments: departments.map((d) => ({ _id: String(d._id), nameAr: d.nameAr })),
      systems: systems.map((s) => ({ _id: String(s._id), nameAr: s.nameAr })),
    },
    items: rows.map((x) => ({
      _id: String(x._id),
      day: x.day,
      scope: x.scope,
      scopeLabelAr: x.scopeLabelAr ?? '',
      accountsReviewed: x.accountsReviewed ?? 0,
      excludesReviewer: !!x.excludesReviewer,
      findings: x.findings,
      actions: x.actions ?? '',
      nextReviewOn: x.nextReviewOn ?? null,
      reviewerName: x.reviewerName ?? '',
      at: x.at,
    })),
  };
}

export async function addAccessReview(req: AuthedRequest, input: ItAccessReviewInput) {
  requireReviewer(req);
  if (input.day > today()) throw refuse([{ path: 'day', message: 'تاريخ المراجعة لا يكون في المستقبل' }]);
  const me = String(req.auth.user._id);
  const { userIds, labelAr } = await scopeAccounts(input);
  // «كل الحسابات» means every account but the reviewer's; a narrower scope that holds the reviewer goes to someone else.
  const inScope = !!userIds?.includes(me);
  if (inScope && input.scope !== 'all') throw refuse([{ path: 'scopeRef', message: 'لا يراجع المراجع صلاحيات نفسه: حسابك من هذا النطاق؛ يراجعه شخص آخر' }]);
  const reviewed = userIds ? userIds.filter((u) => u !== me).length : 0;
  const id = await withTransaction(async (session) => {
    const [x] = await ItAccessReview.create(
      [{ ...input, scopeRef: input.scopeRef ?? '', scopeLabelAr: labelAr, accountsReviewed: reviewed, excludesReviewer: inScope, actions: input.actions ?? '', nextReviewOn: input.nextReviewOn ?? null, reviewerUserId: req.auth.user._id, reviewerName: req.auth.user.displayNameAr }],
      { session },
    );
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.access_reviews', resourceId: String(x._id), after: { day: input.day, scope: labelAr, accountsReviewed: reviewed, excludesReviewer: inScope } }, session);
    return String(x._id);
  });
  return { _id: id, ...(await listAccessReviews(req)) };
}

export async function securityMeta(req: AuthedRequest) {
  const r = requireSecurityReader(req);
  const [people, systems, assets] = await Promise.all([
    r.reader ? itPeople() : [],
    ItSystem.find({ deletedAt: null }).select('nameAr').sort({ nameAr: 1 }).lean(),
    ItAsset.find({ retiredAt: null }).select('number').sort({ number: 1 }).limit(2000).lean(),
  ]);
  return {
    canWrite: r.staff,
    accountFacts: r.manager || r.admin || r.executive,
    accountRows: r.manager || r.admin,
    canReview: r.manager || r.admin,
    people,
    systems: systems.map((s) => ({ _id: String(s._id), nameAr: s.nameAr })),
    assets: assets.map((a) => ({ _id: String(a._id), number: a.number })),
  };
}
