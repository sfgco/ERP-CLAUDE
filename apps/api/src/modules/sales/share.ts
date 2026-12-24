import { Types } from 'mongoose';
import { SALES_CONTRACT_STATE_AR, SALES_SERVICE_TYPE_AR, type SalesServiceType } from '@eayni/shared';
import { getWorkflow } from '../../core/workflow/engine';
import { ContractEvent, CooperationCertificate, SalesContract } from './contracts.model';
import { SalesRequest } from './requests.model';
import type { Id } from '../../db';

/**
 * What Sales lets Customer Service see of a customer [CS §6.6; DECISIONS §27 Q3]. Called by `modules/cs` only, after
 * its own policy check; each function returns a share DTO with the listed fields and nothing else — no prices, no
 * discounts, no internal notes, no department discussions (SAL §7.3 «متطلب مهم», golden rule 2).
 */
export async function contractsForShare(customerId: Id) {
  const rows = await SalesContract.find({ customerId, deletedAt: null, state: { $ne: 'draft' } }).sort({ startDate: -1 }).limit(20).lean();
  return rows.map((c) => ({
    _id: String(c._id),
    number: c.number,
    code: c.code ?? null, // NUM2 [DECISIONS §47]: the official code the customer knows
    contractType: c.contractType ?? '',
    startDate: c.startDate,
    endDate: c.endDate,
    state: c.state,
    stateAr: SALES_CONTRACT_STATE_AR[c.state as keyof typeof SALES_CONTRACT_STATE_AR] ?? c.state,
    schedule: (c.schedule ?? []).map((s) => ({ plannedAt: s.plannedAt, kind: s.kind, status: s.status, doneAt: s.doneAt ?? null })),
    hasSignedFile: !!c.signedFileAttachmentId,
  }));
}
/** The signed file of one contract of this customer — only for a caller the policy allows (`contract_file`). */
export async function contractFileForShare(customerId: Id, contractId: string): Promise<{ attachmentIds: string[]; number: string; code: string | null } | null> {
  const c = await SalesContract.findOne({ _id: contractId, customerId, deletedAt: null }).select('number code signedFileAttachmentId').lean();
  if (!c) return null;
  // «العقد المتفق عليه ومرفقاته»: the signed file and the files attached to the contract's history.
  const events = await ContractEvent.find({ contractId: c._id }).select('data').lean();
  const attached = events.flatMap((e) => ((e.data as { attachmentIds?: unknown[] } | undefined)?.attachmentIds ?? []).map(String));
  return { number: c.number, code: c.code ?? null, attachmentIds: [...new Set([...(c.signedFileAttachmentId ? [String(c.signedFileAttachmentId)] : []), ...attached])] };
}

/** «طلبات الجمع السابقة والحالية»، «آخر زيارة ميدانية ونتيجتها»، «حالة الطلب أو الخدمة». */
export async function requestsForShare(customerId: Id) {
  const rows = await SalesRequest.find({ customerId, deletedAt: null }).sort({ createdAt: -1 }).limit(30).lean();
  const labels = new Map<string, Record<string, string>>();
  for (const type of new Set(rows.map((r) => r.workflowType))) {
    const def = await getWorkflow(type).catch(() => null);
    labels.set(type, def ? Object.fromEntries(Object.entries(def.states).map(([k, v]) => [k, v.labelAr])) : {});
  }
  return rows.map((r) => ({
    _id: String(r._id),
    number: r.number,
    type: r.type,
    typeAr: SALES_SERVICE_TYPE_AR[r.type as SalesServiceType] ?? r.type,
    title: r.title,
    createdAt: (r as { createdAt?: Date }).createdAt ?? null,
    stateAr: labels.get(r.workflowType)?.[r.state] ?? r.state,
    closed: !!r.closedAt,
    visitAt: r.operations?.scheduledVisitAt ?? null,
    completedAt: r.operations?.completedAt ?? null,
    weightKg: r.scrap?.actualWeightKg ?? r.operations?.weightsKg ?? r.operations?.quantitiesKg ?? null,
    closingOutcome: r.closingOutcome ?? null,
  }));
}

/** «الشهادات والتقارير السابقة القابلة للمشاركة» — Sales' cooperation certificates. */
export async function certificatesForShare(customerId: Id) {
  const rows = await CooperationCertificate.find({ customerId }).sort({ issuedAt: -1 }).limit(20).lean();
  return rows.map((c) => ({ _id: String(c._id), number: c.number, code: c.code ?? null, kindAr: 'شهادة تعاون', issuedAt: c.issuedAt, attachmentId: String(c.attachmentId) }));
}

/**
 * The latest operational activity of each customer [CS §6.2; DECISIONS §27 Q8]: a request completed at the Operations
 * stage (`ops_completed`) and a contract schedule entry marked done (`contract_visit`).
 */
export async function salesActivity(customerIds: readonly unknown[]): Promise<{ customerId: string; at: Date; kind: 'ops_completed' | 'contract_visit' | 'weights' }[]> {
  if (!customerIds.length) return [];
  // `aggregate` does not cast like `find`: the ids must be ObjectIds.
  customerIds = customerIds.map((id) => new Types.ObjectId(String(id)));
  const [requests, contracts] = await Promise.all([
    SalesRequest.aggregate<{ _id: unknown; at: Date; weighed: Date | null }>([
      { $match: { customerId: { $in: customerIds }, deletedAt: null, 'operations.completedAt': { $ne: null } } },
      { $group: { _id: '$customerId', at: { $max: '$operations.completedAt' }, weighed: { $max: { $cond: [{ $or: [{ $gt: ['$operations.weightsKg', 0] }, { $gt: ['$scrap.actualWeightKg', 0] }] }, '$operations.completedAt', null] } } } },
    ]),
    SalesContract.aggregate<{ _id: unknown; at: Date }>([
      { $match: { customerId: { $in: customerIds }, deletedAt: null } },
      { $unwind: '$schedule' },
      { $match: { 'schedule.status': 'done', 'schedule.doneAt': { $ne: null } } },
      { $group: { _id: '$customerId', at: { $max: '$schedule.doneAt' } } },
    ]),
  ]);
  return [
    ...requests.map((r) => ({ customerId: String(r._id), at: r.at, kind: 'ops_completed' as const })),
    ...requests.filter((r) => r.weighed).map((r) => ({ customerId: String(r._id), at: r.weighed as Date, kind: 'weights' as const })),
    ...contracts.map((c) => ({ customerId: String(c._id), at: c.at, kind: 'contract_visit' as const })),
  ];
}
