import { LEGAL_STATE_AR, type LegalReplyInput, type LegalState, type NotificationType } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { conflict } from '../../core/http/errors';
import { claimAttachments } from '../../core/files/service';
import { withTransaction } from '../../db';
import { departmentSideUserIds, loadInCircle, logLegalEvent } from './access';
import { LegalMessage, LegalRequest } from './model';
import { audit, checkFileSizes, requestView, requireOfficer, searchTextOf, tell } from './service';

/**
 * «حالة الطلب» moves [LEG §3; docs/LEGAL_PLAN.md §4; DECISIONS §33 a, Q9–Q11, Q16]. The internal officer starts the
 * review, replies inside the platform with documents, records «يتطلب تعديلًا» (always with the changes required) and
 * «مكتمل» (only once a legal reply exists, or with the final reply in the same step). «مكتمل» is final. The department
 * never moves a state; it edits and resends (l3).
 */
const stateAr = (s: string) => LEGAL_STATE_AR[s as LegalState] ?? s;

async function loadOpen(req: AuthedRequest, id: string, step: string) {
  const { r, doc } = await loadInCircle(req, id);
  if (doc.state === 'completed') throw conflict(`الطلب ${doc.number} «مكتمل»، والحالة نهائية: لا يقبل ${step}`);
  return { r, doc };
}

/** «بدء المراجعة»: «مرسل» → «قيد المراجعة». */
export async function startReview(req: AuthedRequest, id: string) {
  await requireOfficer(req, 'بدء المراجعة');
  const { r, doc } = await loadOpen(req, id, 'بدء المراجعة');
  if (doc.state !== 'sent') throw conflict(`بدء المراجعة لطلب «مرسل» فقط؛ الطلب الآن «${stateAr(doc.state)}»`);
  const moved = await LegalRequest.findOneAndUpdate({ _id: doc._id, state: 'sent' }, { $set: { state: 'under_review', reviewerUserId: r.userId } }, { returnDocument: 'after' });
  if (!moved) throw conflict('تغيّرت حالة الطلب للتو؛ حدّث الصفحة');
  await logLegalEvent({ requestId: doc._id, type: 'review_started', from: 'sent', to: 'under_review', version: doc.version, byUserId: r.userId, byNameAr: r.nameAr });
  await audit(req, 'transition', moved, { from: 'sent' });
  return requestView(r, moved.toObject() as never);
}

const OUTCOME: Record<LegalReplyInput['outcome'], { notice: NotificationType; event: string }> = {
  none: { notice: 'legal.reply.received', event: 'officer_replied' },
  needs_changes: { notice: 'legal.request.changes_requested', event: 'changes_requested' },
  completed: { notice: 'legal.request.completed', event: 'completed' },
};

/**
 * «الرد القانوني» from the internal officer inside the platform, with documents (answer a; Q16). With an outcome the
 * same step records «يتطلب تعديلًا» (the reply is the changes required) or «مكتمل» (the reply is the final one).
 */
export async function officerReply(req: AuthedRequest, id: string, input: LegalReplyInput) {
  await requireOfficer(req, 'الرد القانوني داخل المنصة');
  const { r, doc } = await loadOpen(req, id, 'ردًا جديدًا');
  const attachmentIds = [...new Set(input.attachmentIds)];
  await checkFileSizes(attachmentIds);
  const from = doc.state as LegalState;
  const to: LegalState = input.outcome === 'needs_changes' ? 'needs_changes' : input.outcome === 'completed' ? 'completed' : from === 'sent' ? 'under_review' : from;
  const now = new Date();
  const moved = await withTransaction(async (session) => {
    const opts = session ? { session } : {};
    const updated = await LegalRequest.findOneAndUpdate(
      { _id: doc._id, state: from },
      {
        $inc: { replyCount: 1 },
        $set: {
          state: to,
          lastReplyAt: now,
          ...(doc.firstReplyAt ? {} : { firstReplyAt: now }),
          ...(doc.reviewerUserId ? {} : { reviewerUserId: r.userId }),
          ...(to === 'completed' ? { completedAt: now } : {}),
          searchText: `${doc.searchText ?? ''} ${searchTextOf([input.body])}`.slice(0, 200_000),
        },
      },
      { returnDocument: 'after', ...opts },
    );
    if (!updated) throw conflict('تغيّرت حالة الطلب للتو؛ حدّث الصفحة');
    // The officer's documents belong to the request: its circle reads them; they are never deleted.
    await claimAttachments(attachmentIds, 'legal_request', String(doc._id), r.userId, session ?? undefined);
    await LegalMessage.create(
      [
        {
          requestId: doc._id,
          number: doc.number,
          version: doc.version,
          direction: 'in',
          kind: 'officer_reply',
          from: '',
          to: [],
          subject: '',
          bodyText: input.body,
          attachmentIds,
          byUserId: r.userId,
          byNameAr: r.nameAr,
          delivery: 'recorded',
          at: now,
        },
      ],
      opts,
    );
    await logLegalEvent({ requestId: doc._id, type: OUTCOME[input.outcome].event, from: from !== to ? from : null, to: from !== to ? to : null, version: doc.version, byUserId: r.userId, byNameAr: r.nameAr }, session ?? undefined);
    await audit(req, 'transition', updated, { reply: 'officer', outcome: input.outcome, from, files: attachmentIds.length }, session ?? undefined);
    return updated;
  });
  await tell(await departmentSideUserIds(doc), OUTCOME[input.outcome].notice, doc);
  return requestView(r, moved.toObject() as never);
}

/** «مكتمل» after a legal reply already arrived (Q10): final; refused before any reply. */
export async function completeRequest(req: AuthedRequest, id: string, input: { note?: string }) {
  await requireOfficer(req, 'إكمال الطلب');
  const { r, doc } = await loadOpen(req, id, 'الإكمال مرة أخرى');
  if (!doc.replyCount) throw conflict('لا يكتمل الطلب قبل وجود رد قانوني: انتظر رد الممثل القانوني، أو اكتب الرد النهائي واختر «مكتمل»');
  const from = doc.state as LegalState;
  const now = new Date();
  const moved = await LegalRequest.findOneAndUpdate({ _id: doc._id, state: from }, { $set: { state: 'completed', completedAt: now, ...(doc.reviewerUserId ? {} : { reviewerUserId: r.userId }) } }, { returnDocument: 'after' });
  if (!moved) throw conflict('تغيّرت حالة الطلب للتو؛ حدّث الصفحة');
  await logLegalEvent({ requestId: doc._id, type: 'completed', from, to: 'completed', version: doc.version, note: input.note?.trim() ?? '', byUserId: r.userId, byNameAr: r.nameAr });
  await audit(req, 'transition', moved, { from });
  await tell(await departmentSideUserIds(doc), 'legal.request.completed', doc);
  return requestView(r, moved.toObject() as never);
}
