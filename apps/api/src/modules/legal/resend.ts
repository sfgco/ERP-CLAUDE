import { LEGAL_DELIVERY_AR, type LegalResendInput } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { conflict, forbidden } from '../../core/http/errors';
import { claimAttachments } from '../../core/files/service';
import { withTransaction } from '../../db';
import { canResend, legalUserIds, loadInCircle, logLegalEvent } from './access';
import { LegalRequest, LegalVersion } from './model';
import { audit, checkFileSizes, mailRepresentative, requestView, searchTextOf, tell } from './service';

/**
 * «تعديل وإعادة إرسال» [LEG §1.5, §1.6, §3 «التعديلات» «إعادة الإرسال» «سجل التعديلات»; DECISIONS §33 Q8, Q22]: the
 * sender or a manager of his department writes the whole new version and says what was changed; version n+1 is added
 * (version n stays as it was, with its files), the request returns to «مرسل», and the modified version is emailed to the
 * representative with the same number and reply token. Legal never edits a department's text (plan §5.3 rule 1).
 */
export const RESEND_REFUSAL = 'تعديل الطلب وإعادة إرساله للإدارة المرسلة: مقدم الطلب أو مدير إدارته';

/** The route's gate (403 before 400): the request must be the caller's own or his department's. */
export async function requireResender(req: AuthedRequest, id: string) {
  const { r, doc } = await loadInCircle(req, id);
  if (!canResend(r, doc)) throw forbidden(RESEND_REFUSAL);
  return { r, doc };
}

export async function resendRequest(req: AuthedRequest, id: string, input: LegalResendInput) {
  const { r, doc } = await requireResender(req, id);
  if (doc.state === 'completed') throw conflict(`الطلب ${doc.number} «مكتمل»، والحالة نهائية: لا يُعدَّل ولا يُعاد إرساله`);
  const attachmentIds = [...new Set(input.attachmentIds)];
  // Files already on this request (any earlier version) are kept as they are; only new uploads are claimed — so a
  // department manager may resend his employee's request with the employee's files.
  const versions = await LegalVersion.find({ requestId: doc._id }).select('attachmentIds').lean();
  const known = new Set(versions.flatMap((v) => (v.attachmentIds ?? []).map(String)));
  const fresh = attachmentIds.filter((x) => !known.has(x));
  await checkFileSizes(fresh);
  const typeOther = input.type === 'other' ? (input.typeOther ?? '').trim() : '';
  const from = doc.state;
  const version = doc.version + 1;
  const now = new Date();
  const updated = await withTransaction(async (session) => {
    const opts = session ? { session } : {};
    const moved = await LegalRequest.findOneAndUpdate(
      { _id: doc._id, version: doc.version, state: { $ne: 'completed' } },
      {
        $set: {
          type: input.type,
          typeOther,
          title: input.title,
          details: input.details,
          priority: input.priority,
          attachmentIds,
          version,
          state: 'sent',
          lastSentAt: now,
          // The archive finds a request by any of its versions (§1.8).
          searchText: `${doc.searchText ?? ''} ${searchTextOf([input.title, input.details, typeOther])}`.slice(0, 200_000),
        },
      },
      { returnDocument: 'after', ...opts },
    );
    if (!moved) throw conflict('تغيّر الطلب للتو؛ حدّث الصفحة');
    await claimAttachments(fresh, 'legal_request', String(doc._id), r.userId, session ?? undefined);
    await LegalVersion.create(
      [{ requestId: doc._id, version, kind: 'resend', type: input.type, typeOther, title: input.title, details: input.details, priority: input.priority, attachmentIds, changeNote: input.changeNote, byUserId: r.userId, byNameAr: r.nameAr, at: now }],
      opts,
    );
    await logLegalEvent({ requestId: doc._id, type: 'resent', from, to: 'sent', version, note: input.changeNote, byUserId: r.userId, byNameAr: r.nameAr }, session ?? undefined);
    await audit(req, 'update', moved, { from, files: attachmentIds.length, newFiles: fresh.length }, session ?? undefined);
    return moved;
  });
  await tell(await legalUserIds(), 'legal.request.resent', updated, `النسخة ${version}`);
  const mail = await mailRepresentative(req, updated.toObject() as never, 'resend', input.changeNote);
  return { ...(await requestView(r, updated.toObject() as never)), mail: { delivery: mail.delivery, deliveryAr: LEGAL_DELIVERY_AR[mail.delivery] } };
}
