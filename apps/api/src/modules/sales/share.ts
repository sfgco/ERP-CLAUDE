import { SALES_CONTRACT_STATE_AR, SALES_SERVICE_TYPE_AR, type SalesServiceType } from '@eayni/shared';
import { getWorkflow } from '../../core/workflow/engine';
import { ContractEvent, CooperationCertificate, SalesContract } from './contracts.model';
import { SalesRequest } from './requests.model';

/**
 * What Sales lets Customer Service see of a customer [CS §6.6; DECISIONS §27 Q3]. Called by `modules/cs` only, after
 * its own policy check; each function returns a share DTO with the listed fields and nothing else — no prices, no
 * discounts, no internal notes, no department discussions (SAL §7.3 «متطلب مهم», golden rule 2).
 */
export async function contractsForShare(customerId: unknown) {
  const rows = await SalesContract.find({ customerId, deletedAt: null, state: { $ne: 'draft' } }).sort({ startDate: -1 }).limit(20).lean();
  return rows.map((c) => ({
    _id: String(c._id),
    number: c.number,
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
export async function contractFileForShare(customerId: unknown, contractId: string): Promise<{ attachmentIds: string[]; number: string } | null> {
  const c = await SalesContract.findOne({ _id: contractId, customerId, deletedAt: null }).select('number signedFileAttachmentId').lean();
  if (!c) return null;
  // «العقد المتفق عليه ومرفقاته»: the signed file and the files attached to the contract's history.
  const events = await ContractEvent.find({ contractId: c._id }).select('data').lean();
  const attached = events.flatMap((e) => ((e.data as { attachmentIds?: unknown[] } | undefined)?.attachmentIds ?? []).map(String));
  return { number: c.number, attachmentIds: [...new Set([...(c.signedFileAttachmentId ? [String(c.signedFileAttachmentId)] : []), ...attached])] };
}

/** «طلبات الجمع السابقة والحالية»، «آخر زيارة ميدانية ونتيجتها»، «حالة الطلب أو الخدمة». */
export async function requestsForShare(customerId: unknown) {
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
export async function certificatesForShare(customerId: unknown) {
  const rows = await CooperationCertificate.find({ customerId }).sort({ issuedAt: -1 }).limit(20).lean();
  return rows.map((c) => ({ _id: String(c._id), number: c.number, kindAr: 'شهادة تعاون', issuedAt: c.issuedAt, attachmentId: String(c.attachmentId) }));
}
