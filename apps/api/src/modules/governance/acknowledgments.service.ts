import { conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { withTransaction, type Id } from '../../db';
import { OID, govReach, logEvent, type GovReach } from './access';
import { GovAcknowledgment, GovNote, GovTask } from './model';

/**
 * R13 «مقروء — تم الاطلاع» [DECISIONS §42 Q45 (a), Q46 (a)]: a manager of the department a Governance task, oversight
 * note or corrective action is addressed to records, once, that he has seen it — his name and the time, in an append-only
 * log that Governance reads («اطّلع (الاسم) في (التاريخ والوقت)»). It is the receipt only: the named employee still
 * answers the task (with its proof) or the action, and nothing closes by it. Nobody else signs, and nothing undoes it.
 */
export type AckRecord = 'task' | 'note';
export interface AckRow {
  actionSeq: number | null;
  userId: string;
  nameAr: string;
  at: Date;
}

/** Is the caller a manager of the department the record is addressed to? */
export const managesDepartment = (r: GovReach, departmentId: unknown) => r.managedDepartmentIds.includes(String(departmentId));

export async function acknowledgmentsOf(recordType: AckRecord, recordId: Id): Promise<AckRow[]> {
  const rows = await GovAcknowledgment.find({ recordType, recordId }).sort({ at: 1 }).lean();
  return rows.map((a) => ({ actionSeq: a.actionSeq ?? null, userId: String(a.userId), nameAr: a.nameAr ?? '', at: a.at }));
}

export async function acknowledge(req: AuthedRequest, recordType: AckRecord, id: string, actionSeq?: number) {
  if (!OID.test(id)) throw notFound();
  const r = govReach(req);
  const doc =
    recordType === 'task'
      ? await GovTask.findById(id).select('number departmentId').lean()
      : await GovNote.findById(id).select('number departmentId actions.seq').lean();
  if (!doc) throw notFound();
  if (!managesDepartment(r, doc.departmentId)) throw forbidden('«مقروء — تم الاطلاع» لمدير الإدارة المعنية');
  if (recordType === 'task' && actionSeq) throw notFound();
  if (actionSeq && !((doc as { actions?: { seq: number }[] }).actions ?? []).some((a) => a.seq === actionSeq)) throw notFound('الإجراء غير موجود');
  if (await GovAcknowledgment.exists({ recordType, recordId: doc._id, actionSeq: actionSeq ?? null, userId: r.userId })) throw conflict('سبق تسجيل اطلاعك');
  await withTransaction(async (session) => {
    try {
      await GovAcknowledgment.create([{ recordType, recordId: doc._id, actionSeq: actionSeq ?? null, userId: r.userId, nameAr: r.nameAr, departmentId: doc.departmentId }], session ? { session } : {});
    } catch (e) {
      if ((e as { code?: number }).code === 11000) throw conflict('سبق تسجيل اطلاعك');
      throw e;
    }
    await logEvent({ recordType, recordId: doc._id, type: actionSeq ? 'action_acknowledged' : 'acknowledged', actionSeq, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'create', resource: `governance.${recordType}s`, resourceId: id, after: { acknowledged: true, actionSeq: actionSeq ?? null } }, session ?? undefined);
  });
  return acknowledgmentsOf(recordType, doc._id);
}
