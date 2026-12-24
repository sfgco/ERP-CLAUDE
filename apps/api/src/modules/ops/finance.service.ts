import { OPS_VISIT_TYPE_AR, type OpsSourceType, type OpsVisitType } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { forbidden } from '../../core/http/errors';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { User } from '../../core/auth/model';
import { OID, dayEnd, dayStart, opsReach, riyadhDay } from './access';
import { OpsJob, OpsVisit } from './model';
import { Material, WeightReceipt } from './weights/model';
import { materialNames } from './weights/materials';
import type { Types } from 'mongoose';

const monthBounds = (now = new Date()): { from: string; to: string } => {
  const d = riyadhDay(now);
  const from = `${d.slice(0, 7)}-01`;
  const [y, m] = d.slice(0, 7).split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { from, to: riyadhDay(new Date(dayStart(next).getTime() - 1)) };
};

// ------------------------------------------------------------------------------------------------
// Finance [OPS §4 «المالية: إشعارها بالعمليات المنفذة والأوزان والمستندات المرتبطة بالفواتير والتحصيل والتكاليف»; Q9]
// ------------------------------------------------------------------------------------------------
async function financeUserIds(): Promise<string[]> {
  return (await User.find({ status: 'active', deletedAt: null, 'roles.role': { $in: ['finance_staff', 'finance_manager'] } }).select('_id').lean()).map((u) => String(u._id));
}
const isFinance = (req: AuthedRequest) => req.auth.roleCodes.includes('finance_staff') || req.auth.roleCodes.includes('finance_manager');

/** Told once per request when Operations finished its part: weights and documents, no amount (golden rule 5). */
export async function noticeFinance(jobId: unknown): Promise<boolean> {
  const job = await OpsJob.findOneAndUpdate({ _id: jobId, financeNotifiedAt: null }, { $set: { financeNotifiedAt: new Date() } }, { returnDocument: 'after' }).lean();
  if (!job) return false;
  const kg = (await WeightReceipt.aggregate<{ kg: number }>([{ $match: { supersededById: null, sourceId: job.sourceId } }, { $group: { _id: null, kg: { $sum: '$totalKg' } } }]))[0]?.kg ?? 0;
  await notify({ userIds: await financeUserIds(), type: 'ops.finance.notice', bodyAr: `${job.number} — ${job.serviceAr ?? ''} — ${job.beneficiary?.name ?? ''}${kg ? ` — ${kg} كجم` : ''}`, link: `/ops/finance?number=${encodeURIComponent(job.number)}`, data: { sourceType: job.sourceType, sourceId: String(job.sourceId) } });
  await publish({ type: 'ops.request.completed', aggregateType: 'ops_job', aggregateId: String(job._id), payload: { sourceType: job.sourceType, sourceId: String(job.sourceId), number: job.number, departmentCode: job.departmentCode, totalKg: kg } });
  return true;
}

/** «العمليات المنفذة» for Finance: completed requests with their visits, weights by material and documents — no amount. */
export async function financeOperations(req: AuthedRequest, q: { from?: string; to?: string; number?: string }) {
  const r = await opsReach(req);
  if (!isFinance(req) && !r.reader) throw forbidden('العمليات المنفذة للمالية والتشغيل');
  const { from, to } = q.from && q.to ? { from: q.from, to: q.to } : monthBounds();
  const f: Record<string, unknown> = { phase: 'completed', financeNotifiedAt: { $ne: null } };
  if (q.number) f.number = q.number.toUpperCase();
  else f.financeNotifiedAt = { $gte: dayStart(from), $lt: dayEnd(to) };
  const jobs = await OpsJob.find(f).sort({ financeNotifiedAt: -1 }).limit(300).lean();
  const sourceIds = jobs.map((j) => j.sourceId);
  const [visits, receipts, names] = await Promise.all([
    OpsVisit.find({ sourceId: { $in: sourceIds }, state: 'done', deletedAt: null }).select('sourceId number type finishedAt receiptReportAttachmentId proofAttachmentId').lean(),
    WeightReceipt.find({ sourceId: { $in: sourceIds }, supersededById: null }).select('sourceId number lines totalKg receivedOn').lean(),
    materialNames(),
  ]);
  return {
    period: { from, to },
    items: jobs.map((j) => {
      const vs = visits.filter((v) => String(v.sourceId) === String(j.sourceId));
      const rs = receipts.filter((x) => String(x.sourceId) === String(j.sourceId));
      const byMaterial = new Map<string, number>();
      for (const x of rs) for (const l of x.lines) byMaterial.set(l.materialCode, (byMaterial.get(l.materialCode) ?? 0) + l.weightKg);
      return {
        number: j.number,
        departmentCode: j.departmentCode,
        serviceAr: j.serviceAr ?? '',
        beneficiaryName: j.beneficiary?.name ?? '',
        completedNoticeAt: j.financeNotifiedAt,
        totalKg: rs.reduce((s, x) => s + x.totalKg, 0),
        // The material's name from «نوع المادة», as every other Operations list shows it (ERP-013).
        byMaterial: [...byMaterial.entries()].map(([materialCode, kg]) => ({ materialCode, materialName: names.get(materialCode) ?? materialCode, kg })),
        receipts: rs.map((x) => x.number),
        visits: vs.map((v) => ({ id: String(v._id), number: v.number, typeAr: OPS_VISIT_TYPE_AR[v.type as OpsVisitType], finishedAt: v.finishedAt ?? null, documents: [v.receiptReportAttachmentId, v.proofAttachmentId].filter(Boolean).map(String) })),
      };
    }),
  };
}
/** Finance opens the documents of a finished visit it was told about (nothing else of Operations). */
export async function financeMayReadVisit(req: AuthedRequest, id: string): Promise<boolean> {
  if (!isFinance(req) || !OID.test(id)) return false;
  const v = await OpsVisit.findOne({ _id: id, state: 'done' }).select('jobId').lean();
  return !!v && !!(await OpsJob.exists({ _id: v.jobId, financeNotifiedAt: { $ne: null } }));
}

// ------------------------------------------------------------------------------------------------
// Finance phase 2 [FIN §7 «يفضل ربطه بالمبيعات والعقود حتى لا يعيد الموظف إدخال البيانات»; DECISIONS §30 Q3]: the weights
// of a finished request, by material, with the price-list item each material is linked to (none → Finance types the line).
// ------------------------------------------------------------------------------------------------
export interface JobWeights {
  jobId: string;
  number: string;
  sourceType: string;
  sourceId: string;
  serviceAr: string;
  beneficiaryName: string;
  customerId: string | null;
  completedNoticeAt: Date | null;
  totalKg: number;
  materials: { materialCode: string; nameAr: string; kg: number; salesPriceItemId: string | null }[];
}
async function weightsOf(jobs: { _id: unknown; number: string; sourceType: string; sourceId: Types.ObjectId; serviceAr?: string | null; beneficiary?: { name?: string | null; customerId?: unknown } | null; financeNotifiedAt?: Date | null }[]): Promise<JobWeights[]> {
  if (!jobs.length) return [];
  const [receipts, materials] = await Promise.all([
    WeightReceipt.find({ sourceId: { $in: jobs.map((j) => j.sourceId) }, supersededById: null }).select('sourceId lines').lean(),
    Material.find().select('code nameAr salesPriceItemId').lean(),
  ]);
  const mat = new Map(materials.map((m) => [m.code, m]));
  return jobs.map((j) => {
    const by = new Map<string, number>();
    for (const r of receipts) if (String(r.sourceId) === String(j.sourceId)) for (const l of r.lines) by.set(l.materialCode, (by.get(l.materialCode) ?? 0) + l.weightKg);
    const list = [...by.entries()].map(([materialCode, kg]) => ({ materialCode, nameAr: mat.get(materialCode)?.nameAr ?? materialCode, kg, salesPriceItemId: mat.get(materialCode)?.salesPriceItemId ? String(mat.get(materialCode)!.salesPriceItemId) : null }));
    return { jobId: String(j._id), number: j.number, sourceType: j.sourceType, sourceId: String(j.sourceId), serviceAr: j.serviceAr ?? '', beneficiaryName: j.beneficiary?.name ?? '', customerId: j.beneficiary?.customerId ? String(j.beneficiary.customerId) : null, completedNoticeAt: j.financeNotifiedAt ?? null, totalKg: list.reduce((s, m) => s + m.kg, 0), materials: list };
  });
}
/** Finished requests of a source type that carry weights — what Finance may invoice by weight. */
export async function finishedJobsWithWeights(sourceTypes: readonly OpsSourceType[]): Promise<JobWeights[]> {
  const jobs = await OpsJob.find({ sourceType: { $in: sourceTypes }, phase: 'completed', financeNotifiedAt: { $ne: null } }).sort({ financeNotifiedAt: -1 }).limit(500).lean();
  return (await weightsOf(jobs)).filter((j) => j.totalKg > 0);
}
/** One finished job's weights; null when the job is not finished or has none. */
export async function jobWeights(jobId: string): Promise<JobWeights | null> {
  const job = /^[0-9a-f]{24}$/i.test(jobId) ? await OpsJob.findOne({ _id: jobId, phase: 'completed', financeNotifiedAt: { $ne: null } }).lean() : null;
  if (!job) return null;
  const [w] = await weightsOf([job]);
  return w && w.totalKg > 0 ? w : null;
}
