import { Types } from 'mongoose';
import type { AuthedRequest } from '../../core/http/context';
import { OpsContainer, OpsJob } from './model';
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

/**
 * QA-f FLW-14 [CS §6.3 «متابعة الكميات والأوزان المجمعة من كل جهة», §6.6 «الأوزان والكميات المسجلة»; DECISIONS §27 Q3,
 * §28 Q8]: the weights Operations recorded for a customer on the requests Customer Service transferred to it — the live rows
 * of the one store that name the customer. Sales' requests and Sustainability's entities give theirs through their own
 * share functions, so only the transfers' rows are read here and no row is counted twice. Called by `modules/cs` only,
 * after its policy check.
 */
export async function transferWeightsForShare(customerId: unknown): Promise<{ rows: TransferWeightRow[]; totalKg: number }> {
  if (!/^[0-9a-f]{24}$/i.test(String(customerId ?? ''))) return { rows: [], totalKg: 0 };
  const match = { customerId: new Types.ObjectId(String(customerId)), sourceType: 'cs_transfer' as const, supersededById: null };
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
