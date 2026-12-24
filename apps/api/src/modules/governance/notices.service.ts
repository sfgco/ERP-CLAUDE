import {
  GOV_NOTICE_TYPE_AR,
  GOV_READ_AR,
  GOV_RECIPIENT_KIND_AR,
  normalizeArabic,
  type GovNoticeInput,
  type GovNoticeListQuery,
  type GovNoticeType,
  type GovRecipientKind,
} from '@eayni/shared';
import type { FilterQuery } from 'mongoose';
import { withTransaction } from '../../db';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { Attachment } from '../../core/files/model';
import { nextNumber } from '../../core/numbering/service';
import { issueCode, objectIdsOf } from '../../core/coding';
import { notify } from '../../core/notifications/service';
import { Notification } from '../../core/notifications/model';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { publishCircular } from '../news/service';
import { GovNotice, type GovNoticeDoc } from './model';
import { OID, departmentNames, govReach, logEvent, requireMember, requireReader, type GovReach } from './access';
import { refuse } from './errors';

/**
 * Notices and circulars [GOV §1.7, §2 «إرسال الإشعارات», §4; docs/GOV_PLAN.md §6; DECISIONS §34 Q10–Q13]. A notice is
 * sent once to one or more employees, one or more departments or every active account, and never edited. «حالة
 * القراءة» and «تاريخ ووقت القراءة» are each recipient's notification `readAt` (Q11) — one record, no second copy. A
 * «تعميم» to a department or to everyone is also published in News under «الحوكمة والرقابة» (Q12). A «تعميم» takes its
 * official code `CIR-ADM-YYYY-NNN` from the coding service when it is sent — sending is its publication [POL-ADM-001;
 * DECISIONS §47 NUM2 G5]; the notice's own number stays its internal reference.
 */
export const CIRCULAR_CODE_CLASSIFICATION = 'CIR-ADM';
export const NOTICE_DOCUMENT_TYPE = 'gov.notice';
const NOTICE_PAGE: Record<NoticeDesk['sender'], string> = {
  governance: '/governance/notices',
  business_development: '/bd/notices',
};
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Who sends through this machinery (port P5 of docs/BD_PLAN.md, bd-b3): Governance, or Business Development for
 * «الإشعارات — التواصل مع الإدارات» (DECISIONS §35 Q19). One store; the desk decides who sends and reads the register, the
 * numbers, the notification type (its `readAt` is the read status), the recipient's link and the circular's News category.
 */
export interface NoticeDesk {
  sender: 'governance' | 'business_development';
  senderAr: string;
  requireMember: (req: AuthedRequest, step: string) => GovReach;
  requireReader: (req: AuthedRequest, what: string) => GovReach;
  numberKey: 'govNotice' | 'bdNotice';
  notificationType: 'gov.notice' | 'bd.notice';
  myLink: (id: string) => string;
  auditResource: string;
}
export const GOV_NOTICE_DESK: NoticeDesk = {
  sender: 'governance',
  senderAr: 'الحوكمة والرقابة',
  requireMember,
  requireReader,
  numberKey: 'govNotice',
  notificationType: 'gov.notice',
  myLink: (id) => `/governance/my-notices/${id}`,
  auditResource: 'governance.notices',
};
/** The sending desks by sender: Governance's here, Business Development's from its module (bd/index.ts). */
const DESKS = new Map<NoticeDesk['sender'], NoticeDesk>([[GOV_NOTICE_DESK.sender, GOV_NOTICE_DESK]]);
export function registerNoticeDesk(desk: NoticeDesk): void {
  DESKS.set(desk.sender, desk);
}
/** The desk's own notices: a row from before `senderDepartmentCode` existed is Governance's. */
export const ofDesk = (desk: NoticeDesk): FilterQuery<unknown> => (desk.sender === 'governance' ? { senderDepartmentCode: { $ne: 'business_development' } } : { senderDepartmentCode: desk.sender });

async function fileRows(ids: unknown[]) {
  const uniq = [...new Set((ids ?? []).map(String))];
  if (!uniq.length) return [];
  const rows = await Attachment.find({ _id: { $in: uniq } }).select('originalName size mimeType').lean();
  const byId = new Map(rows.map((a) => [String(a._id), a]));
  return uniq.map((id) => ({ attachmentId: id, fileName: byId.get(id)?.originalName ?? '', size: byId.get(id)?.size ?? 0, mimeType: byId.get(id)?.mimeType ?? '' }));
}

/** The accounts a notice reaches: active, not deleted; the sender is not his own recipient. */
async function resolveRecipients(input: GovNoticeInput, senderId: string) {
  const base = { status: 'active', deletedAt: null, _id: { $ne: senderId } } as FilterQuery<unknown>;
  if (input.recipientKind === 'all') return (await User.find(base).select('_id').lean()).map((u) => String(u._id));
  if (input.recipientKind === 'department') {
    const ids = [...new Set(input.recipientDepartmentIds)];
    const found = await Department.find({ _id: { $in: ids }, deletedAt: null }).select('_id').lean();
    const known = new Set(found.map((d) => String(d._id)));
    const problems = ids.map((id, i) => (known.has(id) ? null : { path: `recipientDepartmentIds.${i}`, message: 'الإدارة غير موجودة' })).filter(Boolean) as { path: string; message: string }[];
    if (problems.length) throw refuse(problems);
    return (await User.find({ ...base, departmentId: { $in: ids } }).select('_id').lean()).map((u) => String(u._id));
  }
  const ids = [...new Set(input.recipientUserIds)];
  const found = await User.find({ _id: { $in: ids }, status: 'active', deletedAt: null }).select('_id').lean();
  const known = new Set(found.map((u) => String(u._id)));
  const problems = ids.map((id, i) => (known.has(id) ? null : { path: `recipientUserIds.${i}`, message: 'الموظف غير موجود أو حسابه غير نشط' })).filter(Boolean) as { path: string; message: string }[];
  if (ids.includes(senderId)) problems.push({ path: 'recipientUserIds', message: 'لا ترسل الإشعار إلى نفسك' });
  if (problems.length) throw refuse(problems);
  return ids;
}

/** Read status per recipient, from the notifications the notice created (Q11). */
async function readsOf(noticeId: unknown, desk: NoticeDesk = GOV_NOTICE_DESK) {
  const rows = await Notification.find({ type: desk.notificationType, 'data.noticeId': String(noticeId) }).select('userId readAt').lean();
  return new Map(rows.map((n) => [String(n.userId), n.readAt ?? null]));
}

function rowOf(n: GovNoticeDoc, reads: Map<string, Date | null>, names: Map<string, string>) {
  const delivered = (n.deliveredUserIds ?? []).map(String);
  const readCount = delivered.filter((u) => reads.get(u)).length;
  return {
    _id: String(n._id),
    number: n.number,
    code: n.code ?? null,
    title: n.title,
    type: n.type,
    typeAr: GOV_NOTICE_TYPE_AR[n.type as GovNoticeType],
    recipientKind: n.recipientKind,
    recipientKindAr: GOV_RECIPIENT_KIND_AR[n.recipientKind as GovRecipientKind],
    recipientDepartmentsAr: (n.recipientDepartmentIds ?? []).map((d) => names.get(String(d)) ?? ''),
    recipientCount: delivered.length,
    readCount,
    sentAt: n.sentAt,
    sentByName: n.sentByName,
    newsId: n.newsId ? String(n.newsId) : null,
  };
}

// ---- «إرسال الإشعارات» [GOV §1.7, §4] -----------------------------------------------------------------------------
export async function sendNotice(req: AuthedRequest, input: GovNoticeInput, desk: NoticeDesk = GOV_NOTICE_DESK) {
  const r = desk.requireMember(req, 'إرسال الإشعارات والتعاميم');
  const recipients = await resolveRecipients(input, r.userId);
  if (!recipients.length) throw refuse([{ path: input.recipientKind === 'department' ? 'recipientDepartmentIds' : 'recipientKind', message: 'لا يوجد موظفون نشطون يصلهم الإشعار' }]);
  const attachmentIds = [...new Set(input.attachmentIds)];
  const now = new Date();
  const gov = await Department.findById(r.departmentId).select('_id code').lean();
  if (input.type === 'circular' && !gov)
    throw refuse([{ path: 'type', message: 'حساب المرسل بلا إدارة؛ لا يصدر رقم التعميم إلا لإدارة مسؤولة عنه' }]);
  const doc = await withTransaction(async (session) => {
    const number = await nextNumber(desk.numberKey, session ?? undefined);
    const [created] = await GovNotice.create(
      [
        {
          number,
          recipientKind: input.recipientKind,
          recipientUserIds: input.recipientKind === 'employee' ? [...new Set(input.recipientUserIds)] : [],
          recipientDepartmentIds: input.recipientKind === 'department' ? [...new Set(input.recipientDepartmentIds)] : [],
          deliveredUserIds: recipients,
          title: input.title,
          body: input.body,
          type: input.type,
          attachmentIds,
          sentAt: now,
          sentBy: r.userId,
          sentByName: r.nameAr,
          searchText: normalizeArabic([number, input.title, input.body].join(' ')).toLowerCase(),
          senderDepartmentCode: desk.sender,
        },
      ],
      session ? { session } : {},
    );
    await claimAttachments(attachmentIds, 'gov_notice', String(created._id), r.userId, session ?? undefined);
    if (input.type === 'circular') {
      const issued = await issueCode(
        {
          classification: CIRCULAR_CODE_CLASSIFICATION,
          documentType: NOTICE_DOCUMENT_TYPE,
          documentId: String(created._id),
          title: input.title,
          departmentId: String(gov!._id),
          link: `${NOTICE_PAGE[desk.sender]}/${created._id}`,
        },
        actorFrom(req),
        session ?? null,
        now,
      );
      created.code = issued.code as never;
      created.searchText = `${created.searchText} ${issued.code.toLowerCase()}`;
      await created.save(session ? { session } : {});
    }
    // Q12: a circular to a department or to everyone is published in News at once, without a second notification.
    if (input.type === 'circular' && input.recipientKind !== 'employee' && gov) {
      const newsId = await publishCircular(
        {
          title: input.title,
          body: input.body,
          departmentId: String(gov._id),
          departmentCode: gov.code ?? desk.sender,
          authorUserId: r.userId,
          authorName: r.nameAr,
          audienceAll: input.recipientKind === 'all',
          audienceDepartmentIds: input.recipientKind === 'department' ? input.recipientDepartmentIds : [],
          attachmentIds,
          actor: actorFrom(req),
        },
        session ?? undefined,
      );
      created.newsId = newsId as never;
      await created.save(session ? { session } : {});
    }
    await logEvent({ recordType: 'notice', recordId: created._id, type: 'sent', note: `${recipients.length}`, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'create', resource: desk.auditResource, resourceId: String(created._id), after: { number, code: created.code ?? null, type: input.type, recipientKind: input.recipientKind, recipients: recipients.length } }, session ?? undefined);
    return created;
  });
  await notify({
    userIds: recipients,
    type: desk.notificationType,
    titleAr: `${GOV_NOTICE_TYPE_AR[input.type]} من ${desk.senderAr}: ${input.title}`,
    bodyAr: input.body.slice(0, 280),
    link: desk.myLink(String(doc._id)),
    data: { noticeId: String(doc._id), number: doc.code ?? doc.number },
  });
  return getNotice(req, String(doc._id), desk);
}

// ---- The register [GOV §1.11, §2] ---------------------------------------------------------------------------------
export async function listNotices(req: AuthedRequest, q: GovNoticeListQuery, desk: NoticeDesk = GOV_NOTICE_DESK) {
  desk.requireReader(req, 'سجل الإشعارات والتعاميم');
  const filter: FilterQuery<unknown> = { ...ofDesk(desk) };
  if (q.type) filter.type = q.type;
  if (q.recipientKind) filter.recipientKind = q.recipientKind;
  if (q.from || q.to) filter.sentAt = { ...(q.from ? { $gte: new Date(`${q.from}T00:00:00+03:00`) } : {}), ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999+03:00`) } : {}) };
  if (q.q) filter.searchText = { $regex: esc(normalizeArabic(q.q).toLowerCase()) };
  const [rows, total] = await Promise.all([GovNotice.find(filter).sort({ sentAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(), GovNotice.countDocuments(filter)]);
  const names = await departmentNames(rows.flatMap((n) => n.recipientDepartmentIds ?? []));
  const items = await Promise.all(rows.map(async (n) => rowOf(n as never, await readsOf(n._id, desk), names)));
  return { items, total, page: q.page, limit: q.limit };
}

/** One notice for Governance and the executive, with «حالة القراءة» and «تاريخ ووقت القراءة» per recipient. */
export async function getNotice(req: AuthedRequest, id: string, desk: NoticeDesk = GOV_NOTICE_DESK) {
  desk.requireReader(req, 'سجل الإشعارات والتعاميم');
  if (!OID.test(id)) throw notFound('الإشعار غير موجود');
  const n = (await GovNotice.findOne({ _id: id, ...ofDesk(desk) }).lean()) as unknown as GovNoticeDoc | null;
  if (!n) throw notFound('الإشعار غير موجود');
  const reads = await readsOf(n._id, desk);
  const names = await departmentNames(n.recipientDepartmentIds ?? []);
  const people = await User.find({ _id: { $in: n.deliveredUserIds ?? [] } }).select('displayNameAr departmentId').lean();
  const deptNames = await departmentNames(people.map((p) => p.departmentId));
  return {
    ...rowOf(n, reads, names),
    body: n.body,
    files: await fileRows(n.attachmentIds ?? []),
    recipients: people
      .map((p) => {
        const at = reads.get(String(p._id)) ?? null;
        return { userId: String(p._id), nameAr: p.displayNameAr, departmentNameAr: deptNames.get(String(p.departmentId)) ?? '', read: !!at, readAr: at ? GOV_READ_AR.read : GOV_READ_AR.unread, readAt: at };
      })
      .sort((a, b) => Number(a.read) - Number(b.read) || a.nameAr.localeCompare(b.nameAr, 'ar')),
  };
}

// ---- The recipient's side ----------------------------------------------------------------------------------------
/** A recipient opens his notice: it is marked read (Q11); anyone else gets 404. */
export async function openMyNotice(req: AuthedRequest, id: string, desk: NoticeDesk = GOV_NOTICE_DESK) {
  const me = String(req.auth.user._id);
  if (!OID.test(id)) throw notFound('الإشعار غير موجود');
  const n = (await GovNotice.findOne({ _id: id, deliveredUserIds: me, ...ofDesk(desk) }).lean()) as unknown as GovNoticeDoc | null;
  if (!n) throw notFound('الإشعار غير موجود');
  await Notification.updateMany({ userId: me, type: desk.notificationType, 'data.noticeId': String(n._id), readAt: null }, { $set: { readAt: new Date() } });
  const readAt = (await readsOf(n._id, desk)).get(me) ?? null;
  return {
    _id: String(n._id),
    number: n.number,
    code: n.code ?? null,
    title: n.title,
    body: n.body,
    type: n.type,
    typeAr: GOV_NOTICE_TYPE_AR[n.type as GovNoticeType],
    sentAt: n.sentAt,
    sentByName: n.sentByName,
    files: await fileRows(n.attachmentIds ?? []),
    readAt,
    newsId: n.newsId ? String(n.newsId) : null,
  };
}
export async function listMyNotices(req: AuthedRequest, desk: NoticeDesk = GOV_NOTICE_DESK) {
  const me = String(req.auth.user._id);
  const rows = await GovNotice.find({ deliveredUserIds: me, ...ofDesk(desk) }).sort({ sentAt: -1 }).limit(100).lean();
  const reads = await Notification.find({ userId: me, type: desk.notificationType }).select('data readAt').lean();
  const readBy = new Map(reads.map((x) => [String((x.data as { noticeId?: string })?.noticeId), x.readAt ?? null]));
  return {
    items: rows.map((n) => {
      const at = readBy.get(String(n._id)) ?? null;
      return { _id: String(n._id), number: n.number, code: n.code ?? null, title: n.title, type: n.type, typeAr: GOV_NOTICE_TYPE_AR[n.type as GovNoticeType], sentAt: n.sentAt, sentByName: n.sentByName, read: !!at, readAr: at ? GOV_READ_AR.read : GOV_READ_AR.unread, readAt: at };
    }),
  };
}

/**
 * «سجل الترميز» [DECISIONS §52 ز]: the page on which the caller opens each of these circulars — the sending desk's page
 * for that desk's readers (its own `requireReader`: its members and the executive), its «تعاميمي» page (`myLink`) for a
 * recipient; a notice that is neither, or gone, is left out. The pages' own checks, two queries for all the rows.
 */
export async function noticePagesFor(req: AuthedRequest, ids: readonly string[]): Promise<Map<string, string>> {
  const valid = objectIdsOf(ids);
  const out = new Map<string, string>();
  if (!valid.length) return out;
  const me = String(req.auth.user._id);
  const [notices, delivered] = await Promise.all([
    GovNotice.find({ _id: { $in: valid } }).select('senderDepartmentCode').lean(),
    GovNotice.find({ _id: { $in: valid }, deliveredUserIds: me }).select('_id').lean(),
  ]);
  const mine = new Set(delivered.map((n) => String(n._id)));
  const reads = new Map<NoticeDesk['sender'], boolean>();
  const readsDesk = (desk: NoticeDesk) => {
    if (!reads.has(desk.sender))
      try {
        desk.requireReader(req, 'سجل الإشعارات والتعاميم');
        reads.set(desk.sender, true);
      } catch {
        reads.set(desk.sender, false);
      }
    return reads.get(desk.sender)!;
  };
  for (const n of notices) {
    const id = String(n._id);
    // As `ofDesk`: a row from before `senderDepartmentCode` existed is Governance's.
    const desk = DESKS.get(n.senderDepartmentCode === 'business_development' ? 'business_development' : 'governance');
    if (!desk) continue;
    if (readsDesk(desk)) out.set(id, `${NOTICE_PAGE[desk.sender]}/${id}`);
    else if (mine.has(id)) out.set(id, desk.myLink(id));
  }
  return out;
}

/** Files of a notice: Governance, the executive and its recipients (a News reader of a circular is a recipient). */
export async function canReadNoticeFiles(req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const r = govReach(req);
  if (r.member || r.executive) return !!(await GovNotice.exists({ _id: id }));
  // A Business Development notice: its sender department reads its files too (bd-b3, P5).
  const codes = req.auth.roleCodes ?? [];
  if (codes.includes('bd_staff') || codes.includes('bd_manager')) return !!(await GovNotice.exists({ _id: id, senderDepartmentCode: 'business_development' }));
  return !!(await GovNotice.exists({ _id: id, deliveredUserIds: r.userId }));
}
