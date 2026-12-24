import { Types } from 'mongoose';
import { isCalendarDay, OPS_OPEN_VISIT_STATES, OPS_VISIT_STATE_AR, OPS_VISIT_TYPE_AR, type OpsVisitState, type OpsVisitType } from '@eayni/shared';
import { riyadhDayStartOf } from '../../core/dates/businessDays';
import type { AuthedRequest } from '../../core/http/context';
import { OpsContainer, OpsJob, OpsVisit } from './model';
import { WeightReceipt } from './weights/model';
import { materialNames } from './weights/materials';

/**
 * Read-only facts Operations shares with other modules [OPS §4; DECISIONS §28]. Imports Operations' models and its
 * materials list only — never a service — so a source module can call it without an import cycle.
 */
/** The registered container with this number (SAL §5.5 inspections name containers — O3). */
export async function containerByNumber(number: string): Promise<{ id: string; number: string; statusAr?: string } | null> {
  const c = await OpsContainer.findOne({ number: number.trim().toUpperCase(), deletedAt: null }).select('number').lean();
  return c ? { id: String(c._id), number: c.number } : null;
}

/** Finance reads the files of a source record Operations reported to it as executed (OPS §4; DECISIONS §28 Q9). */
export async function financeMayReadSource(req: AuthedRequest, sourceId: string): Promise<boolean> {
  if (!req.auth.roleCodes.includes('finance_staff') && !req.auth.roleCodes.includes('finance_manager')) return false;
  if (!/^[0-9a-f]{24}$/i.test(sourceId)) return false;
  return !!(await OpsJob.exists({ sourceId, financeNotifiedAt: { $ne: null } }));
}

const transferOids = (ids: readonly unknown[]) => [...new Set(ids.map(String))].filter((i) => /^[0-9a-f]{24}$/i.test(i)).map((i) => new Types.ObjectId(i));

/**
 * QA-f FLW-14 [CS §6.3 «متابعة الكميات والأوزان المجمعة من كل جهة», §6.6 «الأوزان والكميات المسجلة»; DECISIONS §27 Q3,
 * §28 Q8]: the weights Operations recorded for a customer on the requests Customer Service transferred to it — the live rows
 * of the one store that name the customer. Sales' requests and Sustainability's entities give theirs through their own
 * share functions, so only the transfers' rows are read here and no row is counted twice. Called by `modules/cs` only,
 * after its policy check.
 */
export async function transferWeightsForShare(customerId: unknown, transferIds: readonly unknown[] = []): Promise<{ rows: TransferWeightRow[]; totalKg: number }> {
  if (!/^[0-9a-f]{24}$/i.test(String(customerId ?? ''))) return { rows: [], totalKg: 0 };
  // QA owner FLW-15 review: and the rows of the customer's transfers recorded before the conversation was linked to his
  // file (they carry no customer); Customer Service names the transfers.
  const ids = transferOids(transferIds);
  const match = { sourceType: 'cs_transfer' as const, supersededById: null, $or: [{ customerId: new Types.ObjectId(String(customerId)) }, ...(ids.length ? [{ sourceId: { $in: ids } }] : [])] };
  const [rows, total, names] = await Promise.all([
    WeightReceipt.find(match).sort({ receivedOn: -1, at: -1 }).limit(50).lean(),
    // The total is of every row, not only of the 50 listed.
    WeightReceipt.aggregate<{ kg: number }>([{ $match: match }, { $group: { _id: null, kg: { $sum: '$totalKg' } } }]),
    materialNames(),
  ]);
  return {
    rows: rows.map((r) => ({
      _id: String(r._id),
      number: r.number,
      receivedOn: r.receivedOn,
      sourceLabel: r.sourceNumber ?? r.sourceLabel ?? '',
      totalKg: r.totalKg,
      lines: r.lines.map((l) => ({ materialName: names.get(l.materialCode) ?? l.materialCode, weightKg: l.weightKg })),
    })),
    totalKg: total[0]?.kg ?? 0,
  };
}
type TransferWeightRow = { _id: string; number: string; receivedOn: string; sourceLabel: string; totalKg: number; lines: { materialName: string; weightKg: number }[] };

/**
 * QA owner FLW-15 [CS §6.6 «آخر زيارة ميدانية ونتيجتها»; OPS §2.4 «حالات الزيارة»; DECISIONS §50]: the field visits
 * Operations made on these Customer Service transfers, the latest first — the visit's number, type, state (its result)
 * and dates, and the kilograms of the weights recorded on it (the live rows of the one store). Customer Service names
 * the transfers (its own records of one customer), so another customer's visits never reach the file. The reason of a
 * visit «لم تتم», «مؤجلة» or «ملغاة» is part of its result (OPS §2.4 «مع توضيح سبب عدم التنفيذ أو التأجيل»; the follow-up person
 * already reads it in the notice); the employee's notes and recommendations and the findings stay Operations' own.
 * Called by `modules/cs` only, after its policy check.
 */
export async function transferVisitsForShare(transferIds: readonly unknown[]): Promise<TransferVisitRow[]> {
  const ids = transferOids(transferIds);
  if (!ids.length) return [];
  const visits = await OpsVisit.find({ sourceType: 'cs_transfer', sourceId: { $in: ids }, deletedAt: null }).sort({ createdAt: -1, _id: -1 }).limit(30).select('number sourceId sourceNumber type state reason scheduledStart finishedAt createdAt').lean();
  if (!visits.length) return [];
  const kg = new Map(
    (await WeightReceipt.aggregate<{ _id: unknown; kg: number }>([{ $match: { visitId: { $in: visits.map((v) => v._id) }, supersededById: null } }, { $group: { _id: '$visitId', kg: { $sum: '$totalKg' } } }])).map((r) => [String(r._id), r.kg]),
  );
  return visits.map((v) => {
    const state = v.state as OpsVisitState;
    return {
      _id: String(v._id),
      number: v.number,
      transferId: String(v.sourceId),
      transferNumber: v.sourceNumber ?? '',
      typeAr: OPS_VISIT_TYPE_AR[v.type as OpsVisitType] ?? '',
      stateAr: OPS_VISIT_STATE_AR[state] ?? '',
      open: OPS_OPEN_VISIT_STATES.includes(state),
      scheduledStart: v.scheduledStart,
      // Only a visit that took place has an execution date (the Sales rows' «التنفيذ»).
      finishedAt: state === 'done' ? (v.finishedAt ?? null) : null,
      createdAt: (v as { createdAt?: Date }).createdAt ?? null,
      weightKg: kg.get(String(v._id)) || null,
      // Only on a visit that did not take place as planned; a rescheduled visit's old reason is not its result.
      reason: REASONED.includes(state) ? v.reason?.trim() || null : null,
    };
  });
}
const REASONED: readonly OpsVisitState[] = ['not_done', 'postponed', 'cancelled'];
type TransferVisitRow = { _id: string; number: string; transferId: string; transferNumber: string; typeAr: string; stateAr: string; open: boolean; scheduledStart: Date; finishedAt: Date | null; createdAt: Date | null; weightKg: number | null; reason: string | null };

/**
 * QA owner FLW-15 [CS §6.2; DECISIONS §27 Q8, §50]: the latest operational activity on each of these Customer Service
 * transfers, as the inactive-customer rule counts it for the other sources — a visit that took place («تمت», at its
 * finish; «لم تتم», «ملغاة» and an open visit are no activity, as an unfinished Sales request is none) is
 * `ops_completed`, and the weights recorded on the transfer (the live rows, on a visit or from the form) are `weights`,
 * dated by the day of the receipt — the day the material was received, not the day it was typed.
 */
export async function transferActivity(transferIds: readonly unknown[]): Promise<{ transferId: string; at: Date; kind: 'ops_completed' | 'weights' }[]> {
  const ids = transferOids(transferIds);
  if (!ids.length) return [];
  // `aggregate` does not cast like `find`: the ids are ObjectIds.
  const [visits, receipts] = await Promise.all([
    OpsVisit.aggregate<{ _id: unknown; at: Date }>([{ $match: { sourceType: 'cs_transfer', sourceId: { $in: ids }, state: 'done', finishedAt: { $ne: null }, deletedAt: null } }, { $group: { _id: '$sourceId', at: { $max: '$finishedAt' } } }]),
    WeightReceipt.aggregate<{ _id: unknown; day: string }>([{ $match: { sourceType: 'cs_transfer', sourceId: { $in: ids }, supersededById: null } }, { $group: { _id: '$sourceId', day: { $max: '$receivedOn' } } }]),
  ]);
  return [
    ...visits.map((v) => ({ transferId: String(v._id), at: v.at, kind: 'ops_completed' as const })),
    // The start of that Riyadh day.
    ...receipts.filter((r) => isCalendarDay(r.day ?? '')).map((r) => ({ transferId: String(r._id), at: riyadhDayStartOf(r.day), kind: 'weights' as const })),
  ];
}
