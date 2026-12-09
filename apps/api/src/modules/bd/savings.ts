import { BD_SAVING_STATE_AR, type BdSavingDecision } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { financeUserIds } from '../finance/access';
import { bdReach, bdUserIds, OID } from './access';
import { BdImprovement } from './model';
import { logBdEvent } from './records';
import { refuse } from './errors';

/**
 * Port P9 [BD §6 «الوفورات الناتجة عن تحسين الإجراءات»; plan §5.3, §9.2; DECISIONS §35 Q31; golden rule 5]: a saving BD
 * records on an implemented development opportunity is a thin Finance stage on the same record — Finance confirms the
 * figure (it may differ from BD's estimate) or declines it with a reason; only a confirmed saving counts in §6. BD and
 * Finance see the stage; only Finance decides; the decision is final and logged.
 */
const FINANCE = ['finance_staff', 'finance_manager'];
const str = (v: unknown) => (v == null ? '' : String(v));
const isFinance = (req: AuthedRequest) => (req.auth.roleCodes ?? []).some((c) => FINANCE.includes(c));
/** Only Finance decides a saving (checked before the body — 403 before 400). */
export function requireFinance(req: AuthedRequest) {
  if (!isFinance(req)) throw forbidden('تأكيد الوفورات للمالية فقط');
}

function requireSavingsReader(req: AuthedRequest) {
  const r = bdReach(req);
  if (!r.member && !r.executive && !isFinance(req)) throw forbidden('وفورات تطوير الأعمال للمالية وقسم تطوير الأعمال والإدارة التنفيذية فقط');
  return r;
}

/** Tell Finance that a saving waits for its confirmation (after BD records «تسجيل التنفيذ» with an estimate). */
export async function savingRecorded(d: Record<string, unknown>) {
  if (d.savingConfirmation && (d.savingConfirmation as { state?: string }).state === 'pending')
    await notify({ userIds: await financeUserIds(), type: 'bd.saving.to_confirm', bodyAr: `${str(d.number)} — ${str(d.title)}`, link: '/bd/savings', data: { improvementId: str(d._id) } });
}

/** «وفورات بانتظار تأكيد المالية» and the decided ones. */
export async function listSavings(req: AuthedRequest, q: { state?: string | null; page: number; limit: number }) {
  requireSavingsReader(req);
  const f: Record<string, unknown> = { deletedAt: null, savingConfirmation: { $ne: null } };
  if (q.state) f['savingConfirmation.state'] = q.state;
  const [rows, total, pending] = await Promise.all([
    BdImprovement.find(f).sort({ implementedAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    BdImprovement.countDocuments(f),
    BdImprovement.countDocuments({ deletedAt: null, 'savingConfirmation.state': 'pending' }),
  ]);
  return {
    canDecide: isFinance(req),
    pending,
    items: rows.map((d) => {
      const c = d.savingConfirmation as { state: keyof typeof BD_SAVING_STATE_AR; confirmedHalalas?: number; byName?: string; at?: Date; note?: string };
      return { _id: str(d._id), number: d.number, title: d.title, kind: d.kind, implementedAt: d.implementedAt, estimateHalalas: d.savingEstimateHalalas ?? null, state: c.state, stateAr: BD_SAVING_STATE_AR[c.state] ?? c.state, confirmedHalalas: c.confirmedHalalas ?? null, byName: c.byName ?? '', at: c.at ?? null, note: c.note ?? '' };
    }),
    total,
    page: q.page,
    limit: q.limit,
  };
}

/** Finance decides: confirms an amount or declines with a reason. Finance only — 403 before 400; once only. */
export async function decideSaving(req: AuthedRequest, id: string, input: BdSavingDecision) {
  requireFinance(req);
  if (!OID.test(id)) throw notFound('فرصة التطوير غير موجودة');
  const d = await BdImprovement.findOne({ _id: id, deletedAt: null }).lean();
  if (!d || !d.savingConfirmation) throw notFound('لا يوجد وفر مسجل على فرصة التطوير هذه');
  if (d.savingConfirmation.state !== 'pending') throw refuse([{ path: 'decision', message: 'قررت المالية في هذا الوفر من قبل' }]);
  const user = req.auth.user;
  const set = { state: input.decision, confirmedHalalas: input.decision === 'confirmed' ? (input.confirmedHalalas as number) : 0, byName: user.displayNameAr ?? '', at: new Date(), note: input.note ?? '' };
  const res = await BdImprovement.updateOne({ _id: id, 'savingConfirmation.state': 'pending' }, { $set: { savingConfirmation: set } });
  if (!res.modifiedCount) throw refuse([{ path: 'decision', message: 'قررت المالية في هذا الوفر من قبل' }]);
  await logBdEvent({ recordType: 'improvement', recordId: d._id, type: input.decision === 'confirmed' ? 'saving_confirmed' : 'saving_rejected', note: set.note, data: { estimateHalalas: d.savingEstimateHalalas ?? null, confirmedHalalas: set.confirmedHalalas }, byUserId: user._id, byName: set.byName });
  await recordAudit(actorFrom(req), { action: 'approve', resource: 'bd.savings', resourceId: id, before: { state: 'pending' }, after: { state: input.decision, confirmedHalalas: set.confirmedHalalas } });
  const people = [...new Set([...(await bdUserIds()), str(d.createdBy)])].filter(Boolean);
  await notify({ userIds: people, type: 'bd.saving.decided', bodyAr: `${d.number} — ${d.title}: ${BD_SAVING_STATE_AR[input.decision]}`, link: `/bd/improvements/${id}`, data: { improvementId: id } });
  return { ok: true, state: input.decision, stateAr: BD_SAVING_STATE_AR[input.decision], confirmedHalalas: set.confirmedHalalas };
}
