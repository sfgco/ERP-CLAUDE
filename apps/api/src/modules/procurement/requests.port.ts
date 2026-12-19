import { Types } from 'mongoose';
import { PRC_EVENT_AR, PRC_PRIORITY_AR, PRC_REQUEST_STATE_AR, SALES_SERVICE_TYPE_AR, type PrcPhase, type PrcPriority, type PrcRequestState, type SalesServiceType } from '@eayni/shared';
import { departmentNames } from './access';
import { PrcRequest, type PrcRequestDoc } from './model';
import type { PrcSourceDetail, PrcSourcePort, PrcSourceRow } from './ports';
import { getRequest, loadRequest, procurementActionsFor, procurementStep, requestApproval, supplyStep, typesList } from './requests.service';

/** The module's own purchase request as a source of the inbox [PRC §2; plan §3.11]. */
const PHASE: Record<PrcRequestState, PrcPhase> = {
  draft: 'elsewhere',
  new: 'new',
  under_review: 'review',
  needs_info: 'needs_info',
  at_finance: 'at_finance',
  approved: 'approved',
  rejected: 'rejected',
  awaiting_supply: 'awaiting_supply',
  in_supply: 'in_supply',
  partially_received: 'partial',
  received: 'received',
  cancelled: 'cancelled',
};
type Doc = PrcRequestDoc & { _id: Types.ObjectId; updatedAt: Date };

async function toRows(docs: Doc[]): Promise<PrcSourceRow[]> {
  if (!docs.length) return [];
  const [depts, types] = await Promise.all([departmentNames(docs.map((d) => d.departmentId)), typesList()]);
  const typeAr = new Map(types.map((t) => [t.code, t.nameAr]));
  return docs.map((d) => ({
    sourceType: 'prc_request',
    sourceId: String(d._id),
    number: d.number,
    departmentId: String(d.departmentId),
    departmentCode: depts.get(String(d.departmentId))?.code ?? '',
    title: d.items?.[0]?.description ?? '',
    // R7: a Sales request for a supplier names the Sales service it serves beside its type.
    typeAr: [d.typeCode ? (typeAr.get(d.typeCode) ?? d.typeCode) : '', d.salesServiceType ? SALES_SERVICE_TYPE_AR[d.salesServiceType as SalesServiceType] : ''].filter(Boolean).join(' — '),
    neededBy: d.neededBy ?? null,
    priority: (d.priority ?? null) as PrcPriority | null,
    estimatedBudgetHalalas: d.estimatedBudgetHalalas ?? null,
    state: d.state,
    stateAr: PRC_REQUEST_STATE_AR[d.state as PrcRequestState],
    phase: PHASE[d.state as PrcRequestState],
    arrivedAt: d.sentAt ?? null,
    dueAt: null,
    requesterUserIds: [...new Set([String(d.requesterUserId), ...(d.sentByUserId ? [String(d.sentByUserId)] : [])])],
    followerUserIds: [String(d.requesterUserId)],
    returnedByFinance: d.state === 'needs_info' && d.completion?.askedBy === 'finance',
    financeDecision: (d.finance?.decision ?? null) as 'approved' | 'rejected' | null,
    financeAt: d.finance?.decidedAt ?? d.finance?.sentAt ?? null,
    updatedAt: d.updatedAt,
  }));
}

export const prcRequestPort: PrcSourcePort = {
  sourceType: 'prc_request',
  async financeSentAt(ids) {
    const rows = await PrcRequest.find({ _id: { $in: ids.filter((x) => Types.ObjectId.isValid(x)) }, 'finance.sentAt': { $ne: null } }).select('finance.sentAt').lean();
    return new Map(rows.map((d) => [String(d._id), d.finance!.sentAt as Date]));
  },
  // Quote files are the request's files: its readers (the department, Procurement, Finance once sent) open them.
  attachmentOwnerType: 'prc_request',
  async rows({ since, ids, limit = 500 }) {
    // A draft is the department's alone: it reaches the inbox once it was sent.
    const f: Record<string, unknown> = { sentAt: { $ne: null } };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    if (since) f.updatedAt = { $gte: since };
    const docs = await PrcRequest.find(f).sort({ updatedAt: 1 }).limit(limit).lean();
    return toRows(docs as unknown as Doc[]);
  },
  async detail(req, id): Promise<PrcSourceDetail> {
    const { r, d } = await loadRequest(req, id);
    const view = await getRequest(req, id);
    const [row] = await toRows([d as unknown as Doc]);
    const facts: { labelAr: string; value: string }[] = [
      { labelAr: 'القسم مقدم الطلب', value: view.departmentAr },
      { labelAr: 'اسم الموظف مقدم الطلب', value: view.requesterName },
      ...(view.sentByName && view.sentByName !== view.requesterName ? [{ labelAr: 'أرسله', value: view.sentByName }] : []),
      { labelAr: 'نوع الطلب', value: view.typeAr || '—' },
      { labelAr: 'تاريخ الحاجة', value: view.neededBy ?? '—' },
      { labelAr: 'الأولوية', value: view.priority ? PRC_PRIORITY_AR[view.priority] : '—' },
    ];
    if (view.salesServiceAr) facts.push({ labelAr: 'الخدمة البيعية', value: view.salesServiceAr });
    if (view.salesRequest) facts.push({ labelAr: 'طلب المبيعات المرتبط', value: view.salesRequest.label || view.salesRequest.id });
    if (view.projectRef) facts.push({ labelAr: view.projectRef.typeAr, value: view.projectRef.label || view.projectRef.id });
    if (view.notes) facts.push({ labelAr: 'ملاحظات', value: view.notes });
    if (view.completion) facts.push({ labelAr: 'طلب الاستكمال', value: [view.completion.reason, view.completion.answerNote ? `الرد: ${view.completion.answerNote}` : ''].filter(Boolean).join(' — ') });
    if (view.rejection) facts.push({ labelAr: 'سبب الرفض', value: view.rejection.reason });
    if (view.withdrawal) facts.push({ labelAr: 'سبب السحب', value: view.withdrawal.reason });
    if (d.finance?.completionRequest && d.completion?.askedBy === 'finance') facts.push({ labelAr: 'طلب الاستكمال من المالية', value: d.finance.completionRequest });
    if (d.finance?.decision === 'approved') facts.push({ labelAr: 'قرار المالية', value: `معتمد — ${d.finance.supplierName ?? ''} — ${((d.finance.approvedHalalas ?? 0) / 100).toFixed(2)} ريال` });
    if (d.finance?.decision === 'rejected') facts.push({ labelAr: 'قرار المالية', value: `مرفوض — ${d.finance.rejectionReason ?? ''}` });
    return {
      row,
      facts,
      items: view.items as PrcSourceDetail['items'],
      attachmentIds: view.attachmentIds,
      log: view.log.map((e) => ({ at: e.at, byName: e.byName, labelAr: PRC_EVENT_AR[e.type] ?? e.type, note: [e.to && e.from ? `${e.from} ← ${e.to}` : e.to, e.note].filter(Boolean).join(' — ') })),
      actions: await procurementActionsFor(r, d as unknown as Parameters<typeof procurementActionsFor>[1]),
      sourceLink: `/purchase-requests/${id}`,
      extra: {
        estimatedBudgetHalalas: view.estimatedBudgetHalalas,
        estimateNote: 'تقدير مقدم الطلب — لا يُحسب صرفاً',
        returnedByFinance: d.state === 'needs_info' && d.completion?.askedBy === 'finance',
        approvedQuoteId: d.finance?.approvedQuoteId ? String(d.finance.approvedQuoteId) : null,
      },
    };
  },
  async act(req, id, input) {
    // Procurement's relation, segregation and the workflow are all checked inside the step.
    await procurementStep(req, id, input);
  },
  // P3: the request follows its order step by step; containers for the Operations registry are ordered here (Q18).
  supply: {
    registryAllowed: true,
    confirmsOnSource: false,
    afterCommit: false,
    approval: (id) => requestApproval(id),
    orderIssued: (req, id, session) => supplyStep(req, id, 'issue_order', session),
    supplyStarted: (req, id, session) => supplyStep(req, id, 'start_supply', session),
    async supplyChanged(req, id, s, session) {
      if (s.to === 'received') await supplyStep(req, id, 'receive_full', session);
      else if (s.to === 'partially_received') await supplyStep(req, id, 'receive_partial', session);
    },
  },
};
