import {
  LEGAL_DEPARTMENT_CODE,
  LEGAL_DELIVERY_AR,
  LEGAL_EVENT_AR,
  LEGAL_MESSAGE_KIND_AR,
  LEGAL_OPEN_STATES,
  LEGAL_PRIORITIES,
  LEGAL_PRIORITY_AR,
  LEGAL_REQUEST_TYPES,
  LEGAL_REQUEST_TYPE_AR,
  LEGAL_STATES,
  LEGAL_STATE_AR,
  LEGAL_TOKEN_PATTERN,
  SETTING_DEFINITIONS,
  normalizeArabic,
  type DepartmentCode,
  type LegalDelivery,
  type LegalListQuery,
  type LegalMessageKind,
  type LegalPriority,
  type LegalRequestInput,
  type LegalRequestType,
  type LegalState,
  type NotificationType,
  type SettingKey,
  zodIssues,
} from '@eayni/shared';
import { Types, type ClientSession } from 'mongoose';
import { withTransaction } from '../../db';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { Attachment } from '../../core/files/model';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { getSetting, getSettingMeta, setSetting } from '../../core/settings/service';
import { riyadhDayRange } from '../../core/dates/businessDays';
import { Department } from '../../core/org/model';
import { LegalEvent, LegalMessage, LegalRequest, LegalVersion, type LegalRequestDoc } from './model';
import {
  OID,
  canResend,
  departmentNames,
  hasLegalPlace,
  inCircle,
  legalReach,
  legalUserIds,
  loadInCircle,
  logLegalEvent,
  noPlaceMessage,
  senderDepartmentCodes,
  type LegalReach,
} from './access';
import { DEV_OUTBOX, composeRequestMail, deliver, devMailAvailable, newReplyToken, type LegalDeliveryResult } from './mail';
import { refuse } from './errors';

/**
 * Legal Affairs l1 [LEG §1, §1.1, §1.3, §1.4, §2; docs/LEGAL_PLAN.md; DECISIONS §33 a, b, c, d]: the request, its first
 * version and its files, the email to the representative, the lists and the request page, «البريد الصادر», settings.
 */

// ---- Gates: who may call a route, checked before its body (403 before 400) -------------------------------------
export async function requirePlace(req: AuthedRequest): Promise<LegalReach> {
  const r = await legalReach(req);
  if (!hasLegalPlace(r)) throw forbidden(await noPlaceMessage(r));
  return r;
}
const sends = (r: LegalReach): r is LegalReach & { senderDepartmentId: string } => !!r.senderDepartmentId;
export async function requireSender(req: AuthedRequest): Promise<LegalReach & { senderDepartmentId: string }> {
  const r = await legalReach(req);
  if (sends(r)) return r;
  throw forbidden(await cannotSendMessage(r));
}
/** Why the caller may not send (also shown on «طلب قانوني جديد» instead of the form). */
export async function cannotSendMessage(r: LegalReach): Promise<string> {
  if (r.officer) return 'الشؤون القانونية تستقبل الطلبات القانونية وترد عليها، ويرسلها موظفو الإدارات الأربع';
  return noPlaceMessage(r, 'send');
}
export async function requireOfficer(req: AuthedRequest, step = 'هذه الخطوة'): Promise<LegalReach> {
  const r = await legalReach(req);
  if (r.officer) return r;
  if (!hasLegalPlace(r)) throw forbidden(await noPlaceMessage(r));
  throw forbidden(`${step} للموظف القانوني`);
}
export async function requireLegalManager(req: AuthedRequest, step = 'إعدادات الشؤون القانونية'): Promise<LegalReach> {
  const r = await legalReach(req);
  if (r.manager) return r;
  if (!hasLegalPlace(r)) throw forbidden(await noPlaceMessage(r));
  throw forbidden(`${step} لمدير الشؤون القانونية`);
}

// ---- Helpers -----------------------------------------------------------------------------------------------------
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const searchTextOf = (parts: (string | null | undefined)[]) => normalizeArabic(parts.filter(Boolean).join(' ')).toLowerCase();
const ids = (xs: readonly unknown[] | undefined) => (xs ?? []).map(String);

export async function filesOf(attachmentIds: readonly unknown[]): Promise<Map<string, { attachmentId: string; fileName: string; size: number; mimeType: string }>> {
  const unique = [...new Set(ids(attachmentIds))].filter((x) => OID.test(x));
  if (!unique.length) return new Map();
  const rows = await Attachment.find({ _id: { $in: unique } }).select('originalName size mimeType').lean();
  return new Map(rows.map((a) => [String(a._id), { attachmentId: String(a._id), fileName: a.originalName, size: a.size, mimeType: a.mimeType }]));
}

/** `legal.maxAttachmentMb` (empty: the platform's own limit applies — Q21). */
export async function checkFileSizes(attachmentIds: readonly string[]): Promise<void> {
  const maxMb = (await getSetting('legal.maxAttachmentMb')) as number | null;
  if (!maxMb || !attachmentIds.length) return;
  const files = await Attachment.find({ _id: { $in: attachmentIds.filter((x) => OID.test(x)) } }).select('originalName size').lean();
  const big = files.find((f) => f.size > maxMb * 1024 * 1024);
  if (big) throw refuse([{ path: 'attachmentIds', message: `الملف «${big.originalName}» أكبر من الحد المسموح للمرفقات القانونية (${maxMb} ميغابايت)` }]);
}

/** Notify without ever failing the write (a channel failure is logged by the notifications core). */
export async function tell(userIds: string[], type: NotificationType, doc: { _id: unknown; number: string; title: string }, extra = ''): Promise<void> {
  await notify({ userIds, type, bodyAr: `${doc.number} — ${doc.title}${extra ? ` — ${extra}` : ''}`, link: `/legal/requests/${String(doc._id)}`, data: { requestId: String(doc._id), number: doc.number } });
}

/** Audit rows of Legal carry ids, numbers, states, versions and counts — never content (answer d; Q23). */
export async function audit(
  req: AuthedRequest,
  action: 'create' | 'update' | 'transition' | 'send',
  doc: { _id: unknown; number: string; state: string; version: number },
  meta: Record<string, unknown> = {},
  session?: ClientSession,
): Promise<void> {
  await recordAudit(actorFrom(req), { action, resource: 'legal.requests', resourceId: String(doc._id), after: { number: doc.number, state: doc.state, version: doc.version }, meta }, session);
}

const MAIL_EVENT: Record<LegalDeliveryResult['delivery'], string> = { sent: 'mail_sent', queued: 'mail_queued', failed: 'mail_failed', no_recipient: 'mail_no_recipient' };

/**
 * Email the current version to the representative (Q13) and keep the mail in the request's correspondence, whatever
 * happened: no address, the provider failed, or no provider yet. Legal is told when the mail did not leave.
 */
export async function mailRepresentative(
  req: AuthedRequest,
  doc: LegalRequestDoc & { _id: Types.ObjectId },
  kind: Extract<LegalMessageKind, 'request' | 'resend' | 'send_again'>,
  changeNote?: string,
): Promise<LegalDeliveryResult> {
  const departmentNameAr = (await departmentNames([doc.departmentId])).get(String(doc.departmentId)) ?? '';
  const mail = composeRequestMail({
    number: doc.number,
    replyToken: doc.replyToken,
    departmentNameAr,
    requesterNameAr: doc.requesterNameAr,
    sentAt: doc.sentAt,
    type: doc.type as LegalRequestType,
    typeOther: doc.typeOther ?? '',
    title: doc.title,
    details: doc.details,
    priority: doc.priority as LegalPriority,
    version: doc.version,
    changeNote,
    attachmentIds: ids(doc.attachmentIds),
  });
  const by = { userId: String(req.auth.user._id), nameAr: req.auth.user.displayNameAr };
  const out = await deliver(mail, by);
  const at = new Date();
  await LegalMessage.create({
    requestId: doc._id,
    number: doc.number,
    version: doc.version,
    direction: 'out',
    kind,
    from: out.from,
    to: out.to,
    subject: mail.subject,
    bodyText: mail.bodyText,
    attachmentIds: mail.attachmentIds,
    byUserId: by.userId,
    byNameAr: by.nameAr,
    delivery: out.delivery,
    provider: out.provider,
    providerMessageId: out.providerMessageId,
    error: out.error,
    at,
  });
  await logLegalEvent({ requestId: doc._id, type: MAIL_EVENT[out.delivery], version: doc.version, note: out.error ?? '', byUserId: by.userId, byNameAr: by.nameAr });
  if (out.delivery !== 'sent') await tell(await legalUserIds(), 'legal.mail.not_sent', doc, LEGAL_DELIVERY_AR[out.delivery]);
  return out;
}

// ---- Meta (the navigation and the forms) ------------------------------------------------------------------------
export async function legalMeta(req: AuthedRequest) {
  const r = await legalReach(req);
  const place = hasLegalPlace(r);
  const codes = place ? await senderDepartmentCodes() : [];
  const departments = r.officer ? await Department.find({ code: { $in: codes }, deletedAt: null }).select('nameAr code').sort({ nameAr: 1 }).lean() : [];
  const managed = r.managedDepartmentIds.length ? await departmentNames(r.managedDepartmentIds) : new Map<string, string>();
  return {
    place,
    officer: r.officer,
    manager: r.manager,
    canSend: !!r.senderDepartmentId,
    // The server's own reasons, so a page says what the API says (owner's walk 2026-12-07, point 5a).
    noPlaceAr: place ? null : await noPlaceMessage(r),
    cannotSendAr: r.senderDepartmentId ? null : await cannotSendMessage(r),
    // «اسم مقدم الطلب» on «طلب قانوني جديد» (point 7): shown read-only; createRequest still takes it from the account.
    userNameAr: r.nameAr,
    senderDepartmentNameAr: r.senderDepartmentNameAr,
    managedDepartments: [...managed.entries()].map(([id, nameAr]) => ({ id, nameAr })),
    devMail: r.officer && devMailAvailable(),
    // The simulator's «From» (l2): Legal reads the representative's addresses; nobody else does.
    representatives: r.officer ? ((await getSetting('legal.representativeEmails')) as string[]) : [],
    types: LEGAL_REQUEST_TYPES.map((code) => ({ code, labelAr: LEGAL_REQUEST_TYPE_AR[code] })),
    priorities: LEGAL_PRIORITIES.map((code) => ({ code, labelAr: LEGAL_PRIORITY_AR[code] })),
    states: LEGAL_STATES.map((code) => ({ code, labelAr: LEGAL_STATE_AR[code] })),
    departments: departments.map((d) => ({ id: String(d._id), nameAr: d.nameAr, code: d.code })),
  };
}

// ---- «إرسال» a request [LEG §1.1, §2] ---------------------------------------------------------------------------
export async function createRequest(req: AuthedRequest, input: LegalRequestInput) {
  const r = await requireSender(req);
  const attachmentIds = [...new Set(input.attachmentIds)];
  await checkFileSizes(attachmentIds);
  const now = new Date();
  const typeOther = input.type === 'other' ? (input.typeOther ?? '').trim() : '';
  const doc = await withTransaction(async (session) => {
    const number = await nextNumber('legalRequest', session ?? undefined);
    const [created] = await LegalRequest.create(
      [
        {
          number,
          departmentId: r.senderDepartmentId,
          requesterUserId: r.userId,
          requesterNameAr: r.nameAr,
          sentAt: now,
          type: input.type,
          typeOther,
          title: input.title,
          details: input.details,
          attachmentIds,
          priority: input.priority,
          state: 'sent',
          version: 1,
          replyToken: newReplyToken(),
          lastSentAt: now,
          searchText: searchTextOf([number, input.title, input.details, typeOther]),
        },
      ],
      session ? { session } : {},
    );
    await claimAttachments(attachmentIds, 'legal_request', String(created._id), r.userId, session ?? undefined);
    await LegalVersion.create(
      [{ requestId: created._id, version: 1, kind: 'original', type: input.type, typeOther, title: input.title, details: input.details, priority: input.priority, attachmentIds, byUserId: r.userId, byNameAr: r.nameAr, at: now }],
      session ? { session } : {},
    );
    await logLegalEvent({ requestId: created._id, type: 'created', to: 'sent', version: 1, byUserId: r.userId, byNameAr: r.nameAr }, session ?? undefined);
    await audit(req, 'create', created, { departmentId: r.senderDepartmentId, attachments: attachmentIds.length }, session ?? undefined);
    return created;
  });
  await tell(await legalUserIds(), 'legal.request.received', doc);
  const mail = await mailRepresentative(req, doc.toObject() as never, 'request');
  return { ...(await requestView(r, doc.toObject() as never)), mail: { delivery: mail.delivery, deliveryAr: LEGAL_DELIVERY_AR[mail.delivery] } };
}

// ---- The lists and the archive [LEG §1, §1.8] ---------------------------------------------------------------
function circleFilter(r: LegalReach): Record<string, unknown> {
  if (r.officer) return {};
  return { $or: [{ requesterUserId: r.userId }, ...(r.managedDepartmentIds.length ? [{ departmentId: { $in: r.managedDepartmentIds } }] : [])] };
}

export function rowOf(d: LegalRequestDoc & { _id: Types.ObjectId }, deptNames: Map<string, string>) {
  return {
    _id: String(d._id),
    number: d.number,
    departmentId: String(d.departmentId),
    departmentNameAr: deptNames.get(String(d.departmentId)) ?? '',
    requesterUserId: String(d.requesterUserId),
    requesterNameAr: d.requesterNameAr,
    sentAt: d.sentAt,
    type: d.type,
    typeAr: LEGAL_REQUEST_TYPE_AR[d.type as LegalRequestType],
    typeOther: d.typeOther ?? '',
    title: d.title,
    priority: d.priority,
    priorityAr: LEGAL_PRIORITY_AR[d.priority as LegalPriority],
    state: d.state,
    stateAr: LEGAL_STATE_AR[d.state as LegalState],
    version: d.version,
    replyCount: d.replyCount ?? 0,
    firstReplyAt: d.firstReplyAt ?? null,
    lastReplyAt: d.lastReplyAt ?? null,
    lastSentAt: d.lastSentAt,
    completedAt: d.completedAt ?? null,
  };
}

export async function listRequests(req: AuthedRequest, q: LegalListQuery) {
  const r = await requirePlace(req);
  const circle = circleFilter(r);
  const filter: Record<string, unknown> = { ...circle };
  const and: Record<string, unknown>[] = [];
  if (q.mine) filter.requesterUserId = r.userId;
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.type) filter.type = q.type;
  if (q.priority) filter.priority = q.priority;
  if (q.state) filter.state = q.state;
  else if (q.open) filter.state = { $in: LEGAL_OPEN_STATES };
  const range = riyadhDayRange(q.from || undefined, q.to || undefined);
  if (range) filter.sentAt = range;
  if (q.number) and.push({ number: { $regex: escapeRegex(q.number.trim().toUpperCase()) } });
  if (q.q) and.push({ searchText: { $regex: escapeRegex(searchTextOf([q.q])) } });
  if (and.length) filter.$and = and;
  const [total, rows, byState] = await Promise.all([
    LegalRequest.countDocuments(filter),
    LegalRequest.find(filter)
      .sort({ sentAt: -1, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    LegalRequest.aggregate<{ _id: string; n: number }>([{ $match: castCircle(circle) }, { $group: { _id: '$state', n: { $sum: 1 } } }]),
  ]);
  const names = await departmentNames(rows.map((d) => d.departmentId));
  const counts = Object.fromEntries(LEGAL_STATES.map((s) => [s, byState.find((x) => x._id === s)?.n ?? 0]));
  return { total, page: q.page, limit: q.limit, counts, items: rows.map((d) => rowOf(d as never, names)) };
}
/** `aggregate` does not cast strings to ObjectIds. */
export function castCircle(circle: Record<string, unknown>): Record<string, unknown> {
  const or = circle.$or as Record<string, unknown>[] | undefined;
  if (!or) return circle;
  return {
    $or: or.map((c) =>
      'requesterUserId' in c ? { requesterUserId: new Types.ObjectId(String(c.requesterUserId)) } : { departmentId: { $in: ((c.departmentId as { $in: string[] }).$in ?? []).map((x) => new Types.ObjectId(x)) } },
    ),
  };
}

// ---- The request page [LEG §2, §3] --------------------------------------------------------------------------
/**
 * The department never sees a reply token (Q24) — its own request's, nor any other one a mail attached from «ردود غير
 * مطابقة» may carry (the owner's walk 2026-12-07, point 8): every R-XXXXXXXX in a text shown to the department is masked.
 */
const ANY_TOKEN = new RegExp(LEGAL_TOKEN_PATTERN.source, 'gi');
export const maskTokens = (text: string) => text.replace(ANY_TOKEN, '••••••••');

/**
 * What the viewer may do on the request (docs/LEGAL_PLAN.md §4): Legal starts the review of a «مرسل» request, replies
 * and records the outcome while it is open, completes it once a legal reply exists; the sender or his department's
 * manager edits and resends while it is open (l3).
 */
export function actionsOf(r: LegalReach, d: { state: string; replyCount?: number; requesterUserId: unknown; departmentId: unknown }) {
  const open = LEGAL_OPEN_STATES.includes(d.state as LegalState);
  return {
    sendAgain: r.officer && open,
    startReview: r.officer && d.state === 'sent',
    reply: r.officer && open,
    complete: r.officer && open && (d.replyCount ?? 0) > 0,
    resend: open && canResend(r, d),
  };
}

export async function requestView(r: LegalReach, d: LegalRequestDoc & { _id: Types.ObjectId }) {
  const [names, versions, messages, events] = await Promise.all([
    departmentNames([d.departmentId]),
    LegalVersion.find({ requestId: d._id }).sort({ version: -1 }).lean(),
    LegalMessage.find({ requestId: d._id }).sort({ at: 1, _id: 1 }).lean(),
    LegalEvent.find({ requestId: d._id }).sort({ at: 1, _id: 1 }).lean(),
  ]);
  const files = await filesOf([...ids(d.attachmentIds), ...versions.flatMap((v) => ids(v.attachmentIds)), ...messages.flatMap((m) => ids(m.attachmentIds))]);
  const fileList = (xs: readonly unknown[] | undefined) => ids(xs).map((id) => files.get(id) ?? { attachmentId: id, fileName: '', size: 0, mimeType: '' });
  const shown = (text: string) => (r.officer ? text : maskTokens(text));
  return {
    ...rowOf(d, names),
    details: d.details,
    attachments: fileList(d.attachmentIds),
    replyToken: r.officer ? d.replyToken : null,
    versions: versions.map((v) => ({
      version: v.version,
      kind: v.kind,
      type: v.type,
      typeAr: LEGAL_REQUEST_TYPE_AR[v.type as LegalRequestType],
      typeOther: v.typeOther ?? '',
      title: v.title,
      details: v.details,
      priority: v.priority,
      priorityAr: LEGAL_PRIORITY_AR[v.priority as LegalPriority],
      attachments: fileList(v.attachmentIds),
      changeNote: v.changeNote ?? '',
      byNameAr: v.byNameAr,
      at: v.at,
      current: v.version === d.version,
    })),
    messages: messages.map((m) => ({
      _id: String(m._id),
      version: m.version,
      direction: m.direction,
      kind: m.kind,
      kindAr: LEGAL_MESSAGE_KIND_AR[m.kind as LegalMessageKind],
      from: m.from,
      to: m.to,
      subject: shown(m.subject),
      bodyText: shown(m.bodyText),
      attachments: fileList(m.attachmentIds),
      attachedManually: !!m.attachedManually,
      byNameAr: m.byNameAr,
      delivery: m.delivery,
      deliveryAr: LEGAL_DELIVERY_AR[m.delivery as LegalDelivery],
      provider: r.officer ? m.provider : null,
      error: r.officer ? m.error : null,
      at: m.at,
    })),
    events: events.map((e) => ({ type: e.type, labelAr: LEGAL_EVENT_AR[e.type] ?? e.type, from: e.from ? LEGAL_STATE_AR[e.from as LegalState] ?? e.from : null, to: e.to ? LEGAL_STATE_AR[e.to as LegalState] ?? e.to : null, version: e.version, note: shown(e.note ?? ''), byNameAr: e.byNameAr, at: e.at })),
    can: actionsOf(r, d),
  };
}

export async function getRequest(req: AuthedRequest, id: string) {
  const { r, doc } = await loadInCircle(req, id);
  return requestView(r, doc.toObject() as never);
}

// ---- «إرسال مرة أخرى» (Legal) [Q13] --------------------------------------------------------------------------
export async function sendAgain(req: AuthedRequest, id: string) {
  const r = await requireOfficer(req, 'إعادة إرسال البريد إلى الممثل القانوني');
  const { doc } = await loadInCircle(req, id);
  if (doc.state === 'completed') throw conflict(`الطلب ${doc.number} «مكتمل»، والحالة نهائية: لا يُعاد إرسال بريده`);
  const out = await mailRepresentative(req, doc.toObject() as never, 'send_again');
  await logLegalEvent({ requestId: doc._id, type: 'sent_again', version: doc.version, byUserId: r.userId, byNameAr: r.nameAr });
  await audit(req, 'send', doc, { kind: 'send_again', delivery: out.delivery });
  return { ...(await requestView(r, doc.toObject() as never)), mail: { delivery: out.delivery, deliveryAr: LEGAL_DELIVERY_AR[out.delivery] } };
}

// ---- «البريد الصادر» (Legal) [LEG §1.1; answer c] --------------------------------------------------------------
export async function listOutbox(req: AuthedRequest) {
  await requireOfficer(req, 'البريد الصادر');
  const [rows, to] = await Promise.all([LegalMessage.find({ direction: 'out' }).sort({ at: -1, _id: -1 }).limit(200).lean(), getSetting('legal.representativeEmails') as Promise<string[]>]);
  return {
    devMail: devMailAvailable(),
    representativeSet: to.length > 0,
    items: rows.map((m) => ({
      _id: String(m._id),
      requestId: String(m.requestId),
      number: m.number,
      version: m.version,
      kind: m.kind,
      kindAr: LEGAL_MESSAGE_KIND_AR[m.kind as LegalMessageKind],
      to: m.to,
      from: m.from,
      subject: m.subject,
      delivery: m.delivery,
      deliveryAr: LEGAL_DELIVERY_AR[m.delivery as LegalDelivery],
      provider: m.provider,
      devOutbox: m.provider === DEV_OUTBOX,
      attachmentCount: (m.attachmentIds ?? []).length,
      byNameAr: m.byNameAr,
      at: m.at,
    })),
  };
}
export async function getOutboxMessage(req: AuthedRequest, id: string) {
  await requireOfficer(req, 'البريد الصادر');
  if (!OID.test(id)) throw notFound('الرسالة غير موجودة');
  const m = await LegalMessage.findOne({ _id: id, direction: 'out' }).lean();
  if (!m) throw notFound('الرسالة غير موجودة');
  const files = await filesOf(ids(m.attachmentIds));
  return {
    _id: String(m._id),
    requestId: String(m.requestId),
    number: m.number,
    version: m.version,
    kindAr: LEGAL_MESSAGE_KIND_AR[m.kind as LegalMessageKind],
    from: m.from,
    to: m.to,
    subject: m.subject,
    bodyText: m.bodyText,
    attachments: ids(m.attachmentIds).map((x) => files.get(x) ?? { attachmentId: x, fileName: '', size: 0, mimeType: '' }),
    delivery: m.delivery,
    deliveryAr: LEGAL_DELIVERY_AR[m.delivery as LegalDelivery],
    provider: m.provider,
    error: m.error,
    byNameAr: m.byNameAr,
    at: m.at,
  };
}

// ---- «إعدادات الشؤون القانونية» [DECISIONS §33 Q5, Q14, Q20, Q21] ------------------------------------------------
export const LEGAL_SETTING_KEYS = ['legal.representativeEmails', 'legal.mailboxAddress', 'legal.senderDepartmentCodes', 'legal.noReplyAlertDays', 'legal.maxAttachmentMb'] as const;
const ADDRESS_KEYS = new Set<string>(['legal.representativeEmails', 'legal.mailboxAddress']);

/** «الإدارة التنفيذية» does not see legal requests (answer d), so it is never a sending department (DECISIONS §38.2). */
const EXECUTIVE_DEPARTMENT_CODE: DepartmentCode = 'executive';
/** The departments that can never send, each with its reason. */
const NEVER_SENDS: Record<string, string> = {
  [LEGAL_DEPARTMENT_CODE]: 'الشؤون القانونية تستقبل الطلبات القانونية ولا ترسلها؛ لا تُضاف إلى الإدارات المرسلة',
  [EXECUTIVE_DEPARTMENT_CODE]: 'الإدارة التنفيذية لا تطّلع على الطلبات القانونية؛ لا تُضاف إلى الإدارات المرسلة',
};

/**
 * The departments «الإدارات التي ترسل طلبات قانونية» is chosen from (the owner's walk 2026-12-07, point 1): the org
 * chart's active departments by their Arabic names, Legal itself excluded (it receives, it does not send) and
 * «الإدارة التنفيذية» excluded (the owner's note from the same walk; answer d — DECISIONS §38.2). The setting still
 * stores codes.
 */
async function senderDepartmentOptions(): Promise<{ code: string; nameAr: string }[]> {
  const rows = await Department.find({ deletedAt: null, active: { $ne: false }, code: { $nin: Object.keys(NEVER_SENDS) } }).select('code nameAr').sort({ nameAr: 1 }).lean();
  return rows.map((d) => ({ code: d.code, nameAr: d.nameAr }));
}

/** A saved code must name an active department of the org chart, and never Legal itself or «الإدارة التنفيذية». */
async function checkSenderDepartmentCodes(codes: string[]): Promise<void> {
  const known = new Set((await senderDepartmentOptions()).map((d) => d.code));
  const errors = codes.flatMap((code, i) =>
    Object.hasOwn(NEVER_SENDS, code)
      ? [{ path: `value.${i}`, message: NEVER_SENDS[code]! }]
      : known.has(code)
        ? []
        : [{ path: `value.${i}`, message: `الإدارة «${code}» غير موجودة في الهيكل التنظيمي أو غير نشطة` }],
  );
  if (errors.length) throw refuse(errors);
}

export async function listLegalSettings(req: AuthedRequest) {
  const r = await requireOfficer(req, 'إعدادات الشؤون القانونية');
  return {
    canEdit: r.manager,
    departments: await senderDepartmentOptions(),
    items: await Promise.all(
      LEGAL_SETTING_KEYS.map(async (key) => {
        const d = SETTING_DEFINITIONS[key as SettingKey];
        const meta = await getSettingMeta(key as SettingKey);
        return { key, labelAr: d.labelAr, descriptionAr: d.descriptionAr ?? '', value: meta.value, provisional: !!meta.provisional };
      }),
    ),
  };
}
export async function setLegalSetting(req: AuthedRequest, key: string, value: unknown) {
  const r = await requireLegalManager(req);
  if (!(LEGAL_SETTING_KEYS as readonly string[]).includes(key)) throw notFound('الإعداد غير موجود');
  if (value === undefined) throw refuse([{ path: 'value', message: 'القيمة مطلوبة' }]);
  const parsed = SETTING_DEFINITIONS[key as SettingKey].schema.safeParse(value);
  if (!parsed.success) throw refuse(zodIssues(parsed.error.issues).map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })), 'القيمة غير صحيحة');
  if (key === 'legal.senderDepartmentCodes') await checkSenderDepartmentCodes(parsed.data as string[]);
  await setSetting(key as SettingKey, parsed.data as never, actorFrom(req));
  // Where requests are emailed changed: every member of Legal is told (plan §5.3 rule 4).
  if (ADDRESS_KEYS.has(key))
    await notify({ userIds: (await legalUserIds()).filter((u) => u !== r.userId), type: 'legal.settings.changed', bodyAr: `غيّر ${r.nameAr} «${SETTING_DEFINITIONS[key as SettingKey].labelAr}»`, link: '/legal/settings' });
  return listLegalSettings(req);
}

export { inCircle, OID };
