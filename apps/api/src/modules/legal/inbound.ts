import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import {
  LEGAL_INBOUND_MATCH_AR,
  LEGAL_NUMBER_PATTERN,
  LEGAL_TOKEN_PATTERN,
  LEGAL_UNMATCHED_REASON_AR,
  type LegalInboundMailInput,
  type LegalInboundMatch,
  type LegalUnmatchedReason,
} from '@eayni/shared';
import { isProd } from '../../config';
import { actorFrom, SYSTEM_ACTOR, type Actor, type AuthedRequest } from '../../core/http/context';
import { conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { OID, departmentSideUserIds, inCircle, legalReach, legalUserIds, logLegalEvent } from './access';
import { LegalInbound, LegalMessage, LegalRequest, type LegalRequestDoc } from './model';
import { refuse } from './errors';
import { checkFileSizes, filesOf, requireOfficer, searchTextOf, tell } from './service';

/**
 * The inbound port of the two-way email link [LEG §1 «ربط ثنائي الاتجاه», §1.2, §1.3, §1.7; DECISIONS §33 c, Q9–Q11,
 * Q15, Q27]. `receiveInbound` is the one function the dev simulator and the future provider webhook both call. A mail is
 * attached to a request only when it comes from a configured address of the representative and carries the request's
 * number and its own reply token; anything else waits in «ردود غير مطابقة» with its reason, where Legal attaches it
 * by hand or discards it with a reason — never automatically.
 */
export interface InboundMail {
  /** Set when files were claimed for the mail before it is stored (the simulator). */
  _id?: Types.ObjectId;
  messageId: string;
  from: string;
  to?: string[];
  subject: string;
  bodyText: string;
  attachmentIds?: string[];
  receivedAt?: Date;
  source: 'dev_simulator' | 'provider';
  simulatedByUserId?: string | null;
}
type InboundDoc = InstanceType<typeof LegalInbound>;

/** The number and the token: the subject first, then the body (the representative may edit the subject). */
export function referencesOf(subject: string, body: string): { number: string | null; token: string | null } {
  const find = (re: RegExp) => (subject.match(re)?.[0] ?? body.match(re)?.[0] ?? null)?.toUpperCase() ?? null;
  return { number: find(LEGAL_NUMBER_PATTERN), token: find(LEGAL_TOKEN_PATTERN) };
}

async function auditInbound(actor: Actor, action: 'create' | 'update', doc: { _id: unknown; match: string; reason?: string | null; requestId?: unknown }, meta: Record<string, unknown> = {}) {
  // Metadata only: never the sender's text, subject or file names (answer d).
  await recordAudit(actor, { action, resource: 'legal.mail', resourceId: String(doc._id), after: { match: doc.match, reason: doc.reason ?? null, requestId: doc.requestId ? String(doc.requestId) : null }, meta });
}

/**
 * A legal reply reached the request [LEG §1.2, §1.7, §3 «تاريخ الاستلام» «الرد القانوني» «المرفقات»]: kept in the
 * correspondence with its files, the request's reply dates and count move, «مرسل» becomes «قيد المراجعة», and the
 * requester and his department's managers are told. «يتطلب تعديلًا» and «مكتمل» stay as they are (Q9, Q11).
 */
async function recordRepresentativeReply(doc: LegalRequestDoc & { _id: Types.ObjectId }, inbound: InboundDoc, by: { userId: string; nameAr: string } | null): Promise<void> {
  const at = inbound.receivedAt ?? new Date();
  const moves = doc.state === 'sent';
  await LegalMessage.create({
    requestId: doc._id,
    number: doc.number,
    version: doc.version,
    direction: 'in',
    kind: 'representative_reply',
    from: inbound.from,
    to: inbound.to ?? [],
    subject: inbound.subject,
    bodyText: inbound.bodyText,
    attachmentIds: inbound.attachmentIds ?? [],
    inboundId: inbound._id,
    attachedManually: !!by,
    byUserId: by?.userId ?? null,
    byNameAr: by?.nameAr ?? '',
    delivery: 'received',
    provider: inbound.source === 'provider' ? 'provider' : 'dev-simulator',
    at,
  });
  await LegalRequest.updateOne(
    { _id: doc._id },
    {
      $inc: { replyCount: 1 },
      $set: {
        lastReplyAt: at,
        ...(doc.firstReplyAt ? {} : { firstReplyAt: at }),
        ...(moves ? { state: 'under_review' } : {}),
        searchText: `${doc.searchText ?? ''} ${searchTextOf([inbound.bodyText])}`.slice(0, 200_000),
      },
    },
  );
  await logLegalEvent({
    requestId: doc._id,
    type: by ? 'reply_attached' : 'reply_received',
    from: moves ? 'sent' : null,
    to: moves ? 'under_review' : null,
    version: doc.version,
    note: doc.state === 'completed' ? 'وصل الرد بعد اكتمال الطلب؛ بقيت الحالة «مكتمل»' : '',
    byUserId: by?.userId ?? null,
    byNameAr: by?.nameAr ?? '',
  });
  await recordAudit(by ? { ...SYSTEM_ACTOR, userId: by.userId } : SYSTEM_ACTOR, {
    action: 'transition',
    resource: 'legal.requests',
    resourceId: String(doc._id),
    after: { number: doc.number, state: moves ? 'under_review' : doc.state, version: doc.version },
    meta: { reply: 'representative', inboundId: String(inbound._id), attachedManually: !!by, files: (inbound.attachmentIds ?? []).length },
  });
  await tell(await departmentSideUserIds(doc), 'legal.reply.received', doc);
  // Legal is told of the representative's reply too, except the officer who attached it himself.
  await tell((await legalUserIds()).filter((u) => u !== by?.userId), 'legal.reply.received', doc, 'رد الممثل القانوني');
}

/** Store one mail and match it (idempotent on `messageId`): the port every provider and the simulator call. */
export async function receiveInbound(mail: InboundMail): Promise<{ inbound: InboundDoc; created: boolean }> {
  const existing = await LegalInbound.findOne({ messageId: mail.messageId });
  if (existing) return { inbound: existing, created: false };
  const from = mail.from.trim().toLowerCase();
  const representatives = ((await getSetting('legal.representativeEmails')) as string[]).map((x) => x.toLowerCase());
  const refs = referencesOf(mail.subject, mail.bodyText);
  let reason: LegalUnmatchedReason | null = null;
  let request: (LegalRequestDoc & { _id: Types.ObjectId }) | null = null;
  if (!representatives.includes(from)) reason = 'unknown_sender';
  else if (!refs.number || !refs.token) reason = 'no_reference';
  else {
    const found = (await LegalRequest.findOne({ number: refs.number }).lean()) as (LegalRequestDoc & { _id: Types.ObjectId }) | null;
    request = found;
    if (!found) reason = 'unknown_request';
    else if (found.replyToken !== refs.token) reason = 'token_mismatch';
  }
  let inbound: InboundDoc;
  try {
    inbound = await LegalInbound.create({
      ...(mail._id ? { _id: mail._id } : {}),
      messageId: mail.messageId,
      from,
      to: mail.to ?? [],
      subject: mail.subject,
      bodyText: mail.bodyText,
      attachmentIds: mail.attachmentIds ?? [],
      receivedAt: mail.receivedAt ?? new Date(),
      source: mail.source,
      simulatedByUserId: mail.simulatedByUserId ?? null,
      match: reason ? 'unmatched' : 'matched',
      reason,
      requestId: reason ? null : request!._id,
    });
  } catch (err) {
    // The same mail delivered twice at once: the unique index keeps one.
    if ((err as { code?: number }).code === 11000) return { inbound: (await LegalInbound.findOne({ messageId: mail.messageId }))!, created: false };
    throw err;
  }
  await auditInbound(SYSTEM_ACTOR, 'create', inbound, { source: mail.source, files: (mail.attachmentIds ?? []).length });
  if (!reason) await recordRepresentativeReply(request!, inbound, null);
  else
    await notify({
      userIds: await legalUserIds(),
      type: 'legal.reply.unmatched',
      bodyAr: LEGAL_UNMATCHED_REASON_AR[reason],
      link: '/legal/unmatched',
      data: { inboundId: String(inbound._id) },
    });
  return { inbound, created: true };
}

// ---- The dev simulator (outside production only) [Q26] ----------------------------------------------------------
export function requireDevMail(prod = isProd()): void {
  if (prod) throw forbidden('محاكاة رد الممثل القانوني متاحة خارج بيئة الإنتاج فقط؛ تصل الردود الحقيقية من بريد الجمعية بعد ربطه');
}

/** «محاكاة رد من الممثل القانوني»: the officer types the mail a representative would send; it goes through the port. */
export async function simulateInbound(req: AuthedRequest, input: LegalInboundMailInput) {
  const r = await requireOfficer(req, 'محاكاة رد الممثل القانوني');
  requireDevMail();
  const attachmentIds = [...new Set(input.attachmentIds)];
  await checkFileSizes(attachmentIds);
  // The files are the officer's uploads; from now on they belong to the inbound mail (sensitive, locked).
  const _id = new Types.ObjectId();
  await claimAttachments(attachmentIds, 'legal_inbound', String(_id), r.userId);
  const mailbox = (await getSetting('legal.mailboxAddress')) as string;
  const { inbound } = await receiveInbound({
    _id,
    messageId: `sim-${randomUUID()}`,
    from: input.from,
    to: mailbox ? [mailbox] : [],
    subject: input.subject,
    bodyText: input.body,
    attachmentIds,
    source: 'dev_simulator',
    simulatedByUserId: r.userId,
  });
  return inboundView((await LegalInbound.findById(inbound._id).lean()) as never);
}

// ---- «ردود غير مطابقة» and the inbound register (Legal only) ------------------------------------------------------
function inboundRow(d: Record<string, unknown> & { _id: unknown }) {
  return {
    _id: String(d._id),
    from: d.from as string,
    subject: d.subject as string,
    receivedAt: d.receivedAt as Date,
    source: d.source as string,
    match: d.match as LegalInboundMatch,
    matchAr: LEGAL_INBOUND_MATCH_AR[d.match as LegalInboundMatch],
    reason: (d.reason as LegalUnmatchedReason | null) ?? null,
    reasonAr: d.reason ? LEGAL_UNMATCHED_REASON_AR[d.reason as LegalUnmatchedReason] : '',
    requestId: d.requestId ? String(d.requestId) : null,
    attachmentCount: ((d.attachmentIds as unknown[]) ?? []).length,
    decidedByNameAr: (d.decidedByNameAr as string) ?? '',
    decidedAt: (d.decidedAt as Date | null) ?? null,
    decisionNote: (d.decisionNote as string) ?? '',
  };
}
async function inboundView(d: Record<string, unknown> & { _id: unknown }) {
  const files = await filesOf((d.attachmentIds as unknown[]) ?? []);
  const request = d.requestId ? await LegalRequest.findById(d.requestId).select('number title').lean() : null;
  return {
    ...inboundRow(d),
    to: (d.to as string[]) ?? [],
    bodyText: d.bodyText as string,
    attachments: ((d.attachmentIds as unknown[]) ?? []).map(String).map((id) => files.get(id)).filter(Boolean),
    request: request ? { _id: String(request._id), number: request.number, title: request.title } : null,
  };
}

export async function listInbound(req: AuthedRequest, match: 'unmatched' | 'all') {
  await requireOfficer(req, '«ردود غير مطابقة»');
  const filter = match === 'all' ? {} : { match: 'unmatched' as const };
  const [rows, waiting] = await Promise.all([LegalInbound.find(filter).sort({ receivedAt: -1 }).limit(200).lean(), LegalInbound.countDocuments({ match: 'unmatched' })]);
  return { waiting, devMail: !isProd(), items: rows.map((d) => inboundRow(d as never)) };
}

export async function getInbound(req: AuthedRequest, id: string) {
  await requireOfficer(req, '«ردود غير مطابقة»');
  if (!OID.test(id)) throw notFound('الرسالة غير موجودة');
  const d = await LegalInbound.findById(id).lean();
  if (!d) throw notFound('الرسالة غير موجودة');
  await recordAudit(actorFrom(req), { action: 'view', resource: 'legal.mail', resourceId: id, sensitive: true });
  return inboundView(d as never);
}

/** Take one unmatched mail for a decision, atomically: a mail is attached or discarded once. */
async function decide(req: AuthedRequest, id: string, to: 'attached' | 'discarded', set: Record<string, unknown>) {
  if (!OID.test(id)) throw notFound('الرسالة غير موجودة');
  const by = { userId: String(req.auth.user._id), nameAr: req.auth.user.displayNameAr };
  const doc = await LegalInbound.findOneAndUpdate(
    { _id: id, match: 'unmatched' },
    { $set: { match: to, decidedByUserId: by.userId, decidedByNameAr: by.nameAr, decidedAt: new Date(), ...set } },
    { returnDocument: 'after' },
  );
  if (!doc) {
    const now = await LegalInbound.findById(id).select('match').lean();
    if (!now) throw notFound('الرسالة غير موجودة');
    throw conflict(`الرسالة «${LEGAL_INBOUND_MATCH_AR[now.match as LegalInboundMatch]}» ولا تُقرَّر مرة أخرى`);
  }
  await auditInbound(actorFrom(req), 'update', doc, { decision: to });
  return { doc, by };
}

/** «إرفاق بطلب» [answer c]: the officer reads the mail and attaches it to the request he names (never automatic). */
export async function attachInbound(req: AuthedRequest, id: string, input: { requestNumber: string; note?: string }) {
  await requireOfficer(req, 'إرفاق الرد بطلب');
  const request = (await LegalRequest.findOne({ number: input.requestNumber }).lean()) as (LegalRequestDoc & { _id: Types.ObjectId }) | null;
  if (!request) throw refuse([{ path: 'requestNumber', message: `لا يوجد طلب قانوني بالرقم ${input.requestNumber}` }]);
  const { doc, by } = await decide(req, id, 'attached', { requestId: request._id, decisionNote: input.note?.trim() ?? '' });
  await recordRepresentativeReply(request, doc, by);
  return inboundView((await LegalInbound.findById(id).lean()) as never);
}

/** «استبعاد» with a reason: the mail stays in the register, attached to nothing. */
export async function discardInbound(req: AuthedRequest, id: string, input: { reason: string }) {
  await requireOfficer(req, 'استبعاد الرد');
  await decide(req, id, 'discarded', { decisionNote: input.reason.trim() });
  return inboundView((await LegalInbound.findById(id).lean()) as never);
}

/** Record access for the files of an inbound mail: Legal always; the request's circle once it is attached or matched. */
export async function canReadInboundFiles(req: AuthedRequest, inboundId: string): Promise<boolean> {
  if (!OID.test(inboundId)) return false;
  const r = await legalReach(req);
  if (r.officer) return true;
  const d = await LegalInbound.findById(inboundId).select('match requestId').lean();
  if (!d?.requestId || (d.match !== 'matched' && d.match !== 'attached')) return false;
  const doc = await LegalRequest.findById(d.requestId).select('requesterUserId departmentId').lean();
  return !!doc && inCircle(r, doc);
}
