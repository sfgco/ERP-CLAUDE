import type { ClientSession, QueryFilter } from 'mongoose';
import type { CreateNewsInput, RoleAssignment } from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type Actor, type Authz, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { effectivePermission } from '../../core/rbac/service';
import { claimAttachments } from '../../core/files/service';
import { withTransaction } from '../../db';
import { Department } from '../../core/org/model';
import { User, type UserDoc } from '../../core/auth/model';
import { News, NewsAction, type NewsDoc } from './model';

async function log(news: NewsDoc, action: string, actor: Actor, note?: string) {
  await NewsAction.create({
    newsId: news._id,
    action,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    note,
  });
}

/** Effective permission on news for this user (implicit grants included). */
async function perm(user: UserDoc, action: 'create' | 'edit' | 'approve' | 'view') {
  return effectivePermission(
    user.roles as RoleAssignment[],
    user.departmentId ? String(user.departmentId) : undefined,
    'news',
    action,
    String(user._id),
  );
}

/**
 * Departments this user may write for: managed departments (approve + publish), all for HR and executive
 * management, or — for plain staff when `news.staffAuthoringDepartments` allows it — their own department,
 * whose manager then approves [EP §12.2 "اسم الموظف الناشر", §12.3.3].
 */
export async function publishableDepartments(user: UserDoc) {
  const eff = await perm(user, 'create');
  if (!eff) return [];
  const filter: Record<string, unknown> = { active: { $ne: false } };
  const approve = await perm(user, 'approve');
  if (approve?.scope === 'all') {
    // HR / executive: any department
  } else if (approve?.scope === 'department' && approve.departmentIds.length)
    filter._id = { $in: approve.departmentIds };
  else {
    if (!user.departmentId) return [];
    const own = await Department.findById(user.departmentId).select('code').lean();
    if (!own) return [];
    const cfg = await getSetting('news.staffAuthoringDepartments');
    if (!(cfg[own.code] ?? true)) return [];
    filter._id = user.departmentId;
  }
  const depts = await Department.find(filter).select('code nameAr').sort({ code: 1 }).lean();
  return depts.map((d) => ({ code: d.code, departmentId: String(d._id), nameAr: d.nameAr }));
}

async function canApprove(user: UserDoc, news: NewsDoc): Promise<boolean> {
  const eff = await perm(user, 'approve');
  if (!eff) return false;
  return (
    eff.scope === 'all' ||
    (eff.scope === 'department' && eff.departmentIds.includes(String(news.departmentId)))
  );
}

async function canEdit(user: UserDoc, news: NewsDoc): Promise<boolean> {
  if (String(news.authorUserId) === String(user._id)) return true;
  const eff = await perm(user, 'edit');
  if (!eff) return false;
  return (
    eff.scope === 'all' ||
    (eff.scope === 'department' && eff.departmentIds.includes(String(news.departmentId)))
  );
}

/**
 * The audience [EP §12.2 «الفئة المستهدفة», §12.3.9; DECISIONS §52 ب]: everyone, or one or more departments (several
 * at once — «اختيار متعدد»), each a real department, each named once. An item for everyone keeps no department list.
 */
async function checkAudience(audienceAll: boolean, ids: string[]): Promise<string[]> {
  if (audienceAll) return [];
  const unique = [...new Set(ids.map(String))];
  if (!unique.length)
    throw badRequest('حدّد الفئة المستهدفة', [{ path: 'audienceDepartmentIds', message: 'اختر قسمًا واحدًا على الأقل' }]);
  if ((await Department.countDocuments({ _id: { $in: unique }, deletedAt: null })) !== unique.length)
    throw badRequest('قسم مستهدف غير موجود', [{ path: 'audienceDepartmentIds', message: 'قسم مستهدف غير موجود' }]);
  return unique;
}

/** EP6 [EP §12.1; DECISIONS §40 Q7 (a)]: «التعاميم فقط من الإدارة العليا» — a circular is the executive's alone. */
export const mayIssueCircular = (req: AuthedRequest) => req.auth.roleCodes.includes('executive');
function assertCircularRight(req: AuthedRequest, kinds: (string | null | undefined)[]) {
  if (kinds.includes('circular') && !mayIssueCircular(req)) throw forbidden('التعاميم من الإدارة العليا فقط؛ انشر خبراً لقسمك');
}

export async function createNews(req: AuthedRequest, input: CreateNewsInput): Promise<NewsDoc> {
  const user = req.auth.user;
  assertCircularRight(req, [input.kind]);
  const allowed = await publishableDepartments(user);
  const code =
    input.departmentCode ??
    (await Department.findById(user.departmentId).select('code').lean())?.code ??
    (allowed.length === 1 ? allowed[0].code : undefined);
  const dept = allowed.find((d) => d.code === code);
  if (!dept) throw forbidden('لا يمكنك النشر باسم هذا القسم');
  const audienceDepartmentIds = await checkAudience(input.audienceAll, input.audienceDepartmentIds);
  const { departmentCode: _c, pinned, ...fields } = input;
  const rest = { ...fields, audienceDepartmentIds };
  const canPin = (await perm(user, 'approve')) !== null; // review E4: only approvers pin
  const ids = [...input.attachmentIds, ...(input.coverAttachmentId ? [input.coverAttachmentId] : [])];
  // Record and attachment claims commit together (review E7).
  const news = await withTransaction(async (session) => {
    const [doc] = await News.create(
      [
        {
          ...rest,
          kind: input.kind ?? 'news',
          pinned: canPin ? pinned : false,
          number: await nextNumber('news', session),
          departmentId: dept.departmentId,
          departmentCode: dept.code,
          authorUserId: user._id,
          authorName: user.displayNameAr,
        },
      ],
      { session },
    );
    if (ids.length) await claimAttachments(ids, 'news', String(doc._id), user._id, session);
    return doc;
  });
  const actor = actorFrom(req);
  await log(news, 'created', actor);
  await recordAudit(actor, {
    action: 'create',
    resource: 'news',
    resourceId: String(news._id),
    after: { number: news.number, title: news.title },
  });
  return news;
}

export async function updateNews(
  req: AuthedRequest,
  news: NewsDoc,
  input: Partial<CreateNewsInput>,
): Promise<NewsDoc> {
  const user = req.auth.user;
  const approver = await canApprove(user, news);
  if (!(await canEdit(user, news))) throw forbidden();
  assertCircularRight(req, [news.kind, input.kind]);
  if (news.state === 'archived') throw badRequest('الخبر مؤرشف');
  // Go-live review E4: authors edit drafts and rejected items; a pending item goes back to draft when edited;
  // a published item is edited only by an approver (and the change is logged with before/after). EP6 (Q6): with
  // approval off, the author edits their own published item too.
  if (news.state === 'published' && !approver && (await getSetting('news.approvalRequired'))) throw forbidden('تعديل خبر منشور من صلاحية معتمِد القسم');
  const before = news.toObject();
  const { departmentCode: _c, pinned, ...rest } = input;
  if (input.audienceAll !== undefined || input.audienceDepartmentIds !== undefined)
    rest.audienceDepartmentIds = await checkAudience(
      input.audienceAll ?? news.audienceAll,
      input.audienceDepartmentIds ?? news.audienceDepartmentIds.map(String),
    );
  Object.assign(news, rest);
  if (pinned !== undefined && approver) news.pinned = pinned; // `pinned` is ignored for non-approvers
  const ids = [...(input.attachmentIds ?? []), ...(input.coverAttachmentId ? [input.coverAttachmentId] : [])];
  if (ids.length) await claimAttachments(ids, 'news', String(news._id), user._id);
  if (news.state === 'rejected' || news.state === 'pending_approval') news.state = 'draft';
  await news.save();
  await log(
    news,
    'updated',
    actorFrom(req),
    news.state === 'published' ? 'published item edited by approver' : undefined,
  );
  await recordAudit(actorFrom(req), {
    action: 'update',
    resource: 'news',
    resourceId: String(news._id),
    before,
    after: news,
  });
  return news;
}

/** Submit for approval; HR and executive circulars (setting) and approvers themselves publish directly [DECISIONS §10]. */
export async function submitNews(req: AuthedRequest, news: NewsDoc): Promise<NewsDoc> {
  if (!(await canEdit(req.auth.user, news))) throw forbidden();
  assertCircularRight(req, [news.kind]);
  if (!['draft', 'rejected'].includes(news.state)) throw badRequest('الخبر ليس مسودة');
  // EP6 [DECISIONS §40 Q6, Q30]: «لا حاجة للاعتمادات» — with approval off, a department's item publishes on submit.
  if (!(await getSetting('news.approvalRequired'))) return publish(news, actorFrom(req), 'direct_publish');
  // Direct publishing needs both a direct-publish department and a role listed in news.directPublishRoles (review E4).
  const directDept = (await getSetting('news.directPublishDepartments')).includes(news.departmentCode);
  const directRole = (await getSetting('news.directPublishRoles')).some((r) =>
    req.auth.roleCodes.includes(r),
  );
  const direct = directDept && directRole;
  if (direct || (await canApprove(req.auth.user, news)))
    return publish(news, actorFrom(req), direct ? 'direct_publish' : 'self_approve');
  const updated = await News.findOneAndUpdate(
    { _id: news._id, state: news.state },
    { $set: { state: 'pending_approval', submittedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!updated) throw conflict('تغيّرت حالة الخبر، حدّث الصفحة');
  await log(updated, 'submitted', actorFrom(req));
  // The department manager(s) approve.
  const { departmentManagerUserIds } = await import('../../core/tasks/jobs');
  const managers = (await departmentManagerUserIds(String(news.departmentId))).filter(
    (id) => id !== String(req.auth.user._id),
  );
  await notify({
    userIds: managers,
    type: 'generic',
    titleAr: 'خبر بانتظار اعتمادك',
    bodyAr: `${updated.number} — ${updated.title}`,
    link: `/news/${updated._id}`,
  });
  return updated;
}

export async function decideNews(
  req: AuthedRequest,
  news: NewsDoc,
  approve: boolean,
  reason?: string,
): Promise<NewsDoc> {
  if (!(await canApprove(req.auth.user, news))) throw forbidden('اعتماد الأخبار من صلاحية مدير القسم الناشر');
  if (String(news.authorUserId) === String(req.auth.user._id) && !approve)
    throw badRequest('لا يمكنك رفض خبرك؛ عدّله أو احذفه');
  if (news.state !== 'pending_approval') throw badRequest('الخبر ليس بانتظار الاعتماد');
  if (!approve) {
    if (!reason?.trim()) throw badRequest('سبب الرفض مطلوب');
    const updated = await News.findOneAndUpdate(
      { _id: news._id, state: 'pending_approval' },
      { $set: { state: 'rejected', rejectReason: reason } },
      { returnDocument: 'after' },
    );
    if (!updated) throw conflict('تغيّرت حالة الخبر، حدّث الصفحة');
    await log(updated, 'rejected', actorFrom(req), reason);
    await notify({
      userIds: [String(news.authorUserId)],
      type: 'generic',
      titleAr: 'لم يُعتمد خبرك',
      bodyAr: `${news.number} — ${reason}`,
      link: `/news/${news._id}`,
    });
    return updated;
  }
  return publish(news, actorFrom(req), 'approved');
}

async function audienceUserIds(news: NewsDoc): Promise<string[]> {
  const filter: Record<string, unknown> = { status: 'active', deletedAt: null };
  if (!news.audienceAll) filter.departmentId = { $in: news.audienceDepartmentIds };
  const users = await User.find(filter).select('_id').lean();
  return users.map((u) => String(u._id));
}

/** Publish now (or schedule when publishFrom is in the future); the audience is told when the window opens [EP §12.3.5]. */
async function publish(news: NewsDoc, actor: Actor, how: string): Promise<NewsDoc> {
  const now = new Date();
  const updated = await News.findOneAndUpdate(
    { _id: news._id, state: { $in: ['draft', 'rejected', 'pending_approval'] } },
    {
      $set: {
        state: 'published',
        publishedAt: now,
        approvedBy: actor.userId,
        approvedAt: now,
        publishFrom: news.publishFrom ?? now,
      },
    },
    { returnDocument: 'after' },
  );
  if (!updated) throw conflict('تغيّرت حالة الخبر، حدّث الصفحة');
  await log(updated, how, actor);
  await recordAudit(actor, {
    action: 'approve',
    resource: 'news',
    resourceId: String(updated._id),
    meta: { how },
  });
  if (!updated.publishFrom || updated.publishFrom <= now) await announce(updated);
  return updated;
}

/**
 * Announce a published item once (review G7): the announcement is claimed with a conditional update
 * (notifiedAt null → now) before anyone is notified, so two workers never notify twice; an item whose
 * window already ended is never announced.
 */
export async function announce(news: NewsDoc, now = new Date()): Promise<boolean> {
  if (news.publishTo && news.publishTo < now) return false;
  const claimed = await News.findOneAndUpdate(
    { _id: news._id, state: 'published', notifiedAt: null, deletedAt: null },
    { $set: { notifiedAt: now } },
    { returnDocument: 'after' },
  );
  if (!claimed) return false;
  const ids = await audienceUserIds(claimed);
  await notify({
    userIds: ids,
    type: 'news.published',
    bodyAr: claimed.title,
    link: `/news/${claimed._id}`,
    data: { newsId: String(claimed._id), departmentCode: claimed.departmentCode },
  });
  return true;
}

export async function archiveNews(req: AuthedRequest, news: NewsDoc): Promise<NewsDoc> {
  if (!(await canEdit(req.auth.user, news))) throw forbidden();
  assertCircularRight(req, [news.kind]);
  // Conditional on the current state and audited (review G7).
  const updated = await News.findOneAndUpdate(
    { _id: news._id, state: news.state, deletedAt: null },
    { $set: { state: 'archived', archivedAt: new Date(), pinned: false } },
    { returnDocument: 'after' },
  );
  if (!updated) throw conflict('تغيّرت حالة الخبر، أعد التحميل');
  await log(updated, 'archived', actorFrom(req));
  await recordAudit(actorFrom(req), {
    action: 'update',
    resource: 'news',
    resourceId: String(updated._id),
    before: { state: news.state, pinned: news.pinned },
    after: { state: 'archived', pinned: false },
  });
  return updated;
}

export async function setPinned(req: AuthedRequest, news: NewsDoc, pinned: boolean): Promise<NewsDoc> {
  if (!(await canApprove(req.auth.user, news))) throw forbidden('تثبيت الأخبار من صلاحية مدير القسم');
  assertCircularRight(req, [news.kind]);
  const updated = await News.findOneAndUpdate(
    { _id: news._id, state: news.state, pinned: !pinned, deletedAt: null },
    { $set: { pinned } },
    { returnDocument: 'after' },
  );
  if (!updated) throw conflict('تغيّرت حالة الخبر، أعد التحميل');
  await log(updated, pinned ? 'pinned' : 'unpinned', actorFrom(req));
  await recordAudit(actorFrom(req), {
    action: 'update',
    resource: 'news',
    resourceId: String(updated._id),
    before: { pinned: !pinned },
    after: { pinned },
  });
  return updated;
}

/** What the viewer may read: published items in their audience and window; plus their department's items when they manage / publish. */
export async function visibilityFilter(
  user: UserDoc,
  authz: Authz,
  now = new Date(),
): Promise<QueryFilter<unknown>> {
  const audience = {
    $or: [
      { audienceAll: true },
      ...(user.departmentId ? [{ audienceDepartmentIds: user.departmentId }] : []),
    ],
  };
  const published = { state: { $in: ['published', 'archived'] }, publishFrom: { $lte: now }, ...audience };
  const or: Record<string, unknown>[] = [published, { authorUserId: user._id }];
  const edit = await perm(user, 'edit');
  if (edit?.scope === 'all') return {};
  if (edit?.scope === 'department') or.push({ departmentId: { $in: edit.departmentIds } });
  void authz;
  return { $or: or };
}

export async function findVisible(req: AuthedRequest, id: string): Promise<NewsDoc> {
  const n = await News.findOne({
    _id: id,
    deletedAt: null,
    ...(await visibilityFilter(req.auth.user, req.authz!)),
  });
  if (!n) throw notFound('الخبر غير موجود');
  return n;
}

export async function history(newsId: string) {
  return NewsAction.find({ newsId }).sort({ at: 1 }).lean();
}

export async function viewerCapabilities(user: UserDoc, news: NewsDoc, req?: AuthedRequest) {
  // EP6: a circular is edited, archived and pinned by the executive only.
  const circularBlocked = news.kind === 'circular' && !!req && !mayIssueCircular(req);
  return { canEdit: !circularBlocked && (await canEdit(user, news)), canApprove: !circularBlocked && (await canApprove(user, news)) };
}

/**
 * Governance g2 [GOV §1.7; DECISIONS §34 Q12]: a «تعميم» from «الحوكمة والرقابة» to a department or to everyone is a
 * News item published at once under Governance's department, linked to its notice. The notice has already notified
 * its recipients, so the item is marked notified (no second notification). Its files stay the notice's: their access
 * rule is the notice's recipients. The only way another module publishes news without the approval cycle.
 *
 * EP6 [DECISIONS §40 Q8 (a)]: Governance and Business Development are not top management. A circular is published in
 * News only when its sender holds the executive role; otherwise nothing is published (`null`) and the notice keeps
 * reaching its recipients with its read state, as before.
 */
export async function publishCircular(
  input: {
    title: string;
    body: string;
    departmentId: string;
    departmentCode: string;
    authorUserId: string;
    authorName: string;
    audienceAll: boolean;
    audienceDepartmentIds: string[];
    attachmentIds: string[];
    actor: Actor;
  },
  session?: ClientSession,
): Promise<string | null> {
  const sender = await User.findById(input.authorUserId).select('roles').lean();
  if (!sender?.roles?.some((r) => r.role === 'executive')) return null;
  const now = new Date();
  const opts = session ? { session } : {};
  const [doc] = await News.create(
    [
      {
        number: await nextNumber('news', session),
        kind: 'circular',
        title: input.title,
        body: input.body,
        departmentId: input.departmentId,
        departmentCode: input.departmentCode,
        authorUserId: input.authorUserId,
        authorName: input.authorName,
        audienceAll: input.audienceAll,
        audienceDepartmentIds: input.audienceDepartmentIds,
        attachmentIds: input.attachmentIds,
        state: 'published',
        approvedBy: input.authorUserId,
        approvedAt: now,
        // Visible at once: News shows a published item from its publish date (visibilityFilter).
        publishFrom: now,
        publishedAt: now,
        notifiedAt: now,
      },
    ],
    opts,
  );
  await NewsAction.create([{ newsId: doc._id, action: 'published', actorUserId: input.actor.userId, actorEmail: input.actor.email, note: 'تعميم من الحوكمة والرقابة' }], opts);
  await recordAudit(input.actor, { action: 'create', resource: 'news', resourceId: String(doc._id), after: { number: doc.number, title: doc.title, circular: true } }, session);
  return String(doc._id);
}
