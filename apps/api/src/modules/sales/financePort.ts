import { Types } from 'mongoose';
import { SALES_REQUEST_STATE_AR, SALES_SERVICE_TYPE_AR, type FinActionDescriptor, type FinRequestState, type SalesServiceType } from '@eayni/shared';
import { badRequest, forbidden } from '../../core/http/errors';
import { Attachment } from '../../core/files/model';
import { getWorkflow } from '../../core/workflow/engine';
import type { FinSourceDetail, FinSourcePort, FinSourceRow } from '../finance/ports';
import { customerLabels } from '../crm/service';
import { recommendationOf } from '../procurement/share';
import { SalesRequest, SalesRequestAction, type SalesRequestDoc } from './requests.model';
import { getRequest, transitionRequest } from './requests.service';
import { markScrapTransferred, unmarkScrapTransferred } from './scrapFinance';

/**
 * The Sales side of the Finance takeover [SAL §6.1 «المرحلة الثالثة», PRC §4, FIN §11; DECISIONS §29 Q2, §20 Q3]. The
 * Sales request keeps its state, number and stage log; this port lets the Finance module read it as one row and apply
 * the Finance transitions of its workflow through `transitionRequest`, which keeps every Sales rule. A Sales request
 * carries no amount at this stage: Finance approves the purchase, it does not pay here (`approval_only`). F7 [DECISIONS
 * §30 Q8]: scrap the cooperative buys is the exception — Finance types the amount, approves it and pays it from its
 * ledger (`payable`); the payment moves the request to «تم التحويل».
 */
const FIN_RELATIONS = ['finance_staff', 'finance_manager'];
const FIN_ACTIONS = ['finance_approve', 'finance_reject', 'finance_request_info'];

/** FIN §5 name of the Sales state, as Finance reads it (DECISIONS §25 Q3). */
export function salesFinState(r: Pick<SalesRequestDoc, 'state'> & { finance?: { decision?: string | null } | null }): FinRequestState {
  if (r.state === 'at_finance') return 'under_review';
  if (r.state === 'finance_needs_info') return 'needs_completion';
  if (r.state === 'finance_rejected') return 'rejected';
  if (r.state === 'cancelled') return 'cancelled';
  if (r.finance?.decision === 'approved') return 'approved';
  if (r.finance?.decision === 'rejected') return 'rejected';
  if (r.finance?.decision === 'needs_info') return 'needs_completion';
  return 'under_review';
}

/**
 * FLW-3 [SAL §6.2; DECISIONS §50]: the closings that end a request — and the event `handoffEvents` publishes with each.
 * «تم إيقاف المشروع» is not one (the Sales manager may resume it); «تم إلغاء المشروع» already reads «ملغي» at Finance.
 */
export const SALES_CLOSED_EVENTS: Readonly<Record<string, string>> = { closed_success: 'sales.request.closed_success', closed_incomplete: 'sales.request.closed' };

type Doc = SalesRequestDoc & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

async function toRows(docs: Doc[]): Promise<FinSourceRow[]> {
  if (!docs.length) return [];
  const ids = docs.map((d) => d._id);
  const [customers, firstFinance, recommended] = await Promise.all([
    customerLabels(docs.map((d) => d.customerId)),
    SalesRequestAction.aggregate<{ _id: Types.ObjectId; at: Date }>([{ $match: { requestId: { $in: ids }, holderTo: 'finance' } }, { $group: { _id: '$requestId', at: { $min: '$at' } } }]),
    // P2 [PRC §4]: the quote Procurement recommended is the amount Finance reads (approval only; nothing paid here).
    Promise.all(docs.map((d) => (d.type === 'scrap' && d.scrap?.direction === 'buy' ? null : recommendationOf('sales_request', String(d._id))))),
  ]);
  const received = new Map(firstFinance.map((x) => [String(x._id), x.at]));
  // FLW-3: the transition that closed a closed request (close_incomplete or customer_reject reach the same state).
  const closedIds = docs.filter((d) => SALES_CLOSED_EVENTS[d.state]).map((d) => d._id);
  const closers = closedIds.length
    ? await SalesRequestAction.aggregate<{ _id: Types.ObjectId; action: string }>([
        { $match: { requestId: { $in: closedIds }, toState: { $in: Object.keys(SALES_CLOSED_EVENTS) } } },
        { $sort: { at: -1 } },
        { $group: { _id: '$requestId', action: { $first: '$action' } } },
      ])
    : [];
  const closedBy = new Map(closers.map((x) => [String(x._id), x.action]));
  return docs.map((r, i) => {
    const id = String(r._id);
    const customer = customers.get(String(r.customerId))?.nameAr ?? '';
    const buysScrap = r.type === 'scrap' && r.scrap?.direction === 'buy';
    const rec = recommended[i];
    return {
      sourceType: 'sales_request',
      sourceId: id,
      number: r.number,
      departmentCode: 'sales',
      departmentId: r.departmentId ? String(r.departmentId) : null,
      title: `${SALES_SERVICE_TYPE_AR[r.type as SalesServiceType] ?? r.type} — ${customer}`,
      state: r.state,
      stateAr: SALES_REQUEST_STATE_AR[r.state] ?? r.state,
      finState: salesFinState(r),
      kind: buysScrap ? 'payable' : 'approval_only',
      receivedAt: received.get(id) ?? r.createdAt,
      amountHalalas: typeof rec?.totalHalalas === 'number' ? rec.totalHalalas : null,
      // Buying scrap: the customer is the one paid; Finance types the amount on its file (golden rule 5).
      payee: { kind: 'supplier', name: buysScrap ? customer : (rec?.supplierName ?? '') },
      creatorUserIds: [r.ownerUserId, r.createdByUserId].filter(Boolean).map(String),
      figuresFrom: 'entered',
      // Sales keeps its own record of the decision; no amount on a Sales request — Finance's file carries what it typed.
      decision: r.finance?.decision === 'approved' || r.finance?.decision === 'rejected' ? { decision: r.finance.decision, byUserId: r.finance.decidedByUserId ? String(r.finance.decidedByUserId) : null, at: r.finance.decidedAt ?? null, approvedHalalas: null } : null,
      sourceClosed: SALES_CLOSED_EVENTS[r.state] ? { event: SALES_CLOSED_EVENTS[r.state], transition: closedBy.get(id) ?? (r.state === 'closed_success' ? 'close_success' : 'close_incomplete'), at: r.stateEnteredAt } : null,
      updatedAt: r.updatedAt,
    };
  });
}

export const salesFinancePort: FinSourcePort = {
  sourceType: 'sales_request',
  async rows({ since, ids, limit = 500 }) {
    const f: Record<string, unknown> = { deletedAt: null, holdersInvolved: 'finance' };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    if (since) f.updatedAt = { $gte: since };
    const docs = await SalesRequest.find(f).sort({ updatedAt: 1 }).limit(limit).lean();
    return toRows(docs as unknown as Doc[]);
  },
  async detail(req, id): Promise<FinSourceDetail> {
    const r = (await getRequest(req, id)) as unknown as Doc & {
      typeAr: string;
      title: string;
      ownerName: string;
      customerName?: string;
      relations: string[];
      history: { at: Date; action: string; actorName?: string; note?: string; toState?: string }[];
      states: Record<string, { labelAr: string }>;
    };
    const def = await getWorkflow(r.workflowType);
    const [row] = await toRows([r]);
    const rel = r.relations ?? [];
    const actions: FinActionDescriptor[] = def.transitions
      .filter((t) => FIN_ACTIONS.includes(t.code) && t.from.includes(r.state) && t.allow.some((a) => FIN_RELATIONS.includes(a)) && t.allow.some((a) => rel.includes(a) || (a === 'finance_manager' && rel.includes('executive'))))
      .filter((t, i, all) => all.findIndex((x) => x.code === t.code) === i)
      .map((t) => ({
        code: t.code,
        labelAr: t.labelAr,
        requireReason: t.requireReason,
        kind: t.code === 'finance_request_info' ? ('review' as const) : ('decision' as const),
        step: t.code === 'finance_approve' ? ('approve' as const) : t.code === 'finance_reject' ? ('reject' as const) : ('review' as const),
        fields: t.code === 'finance_approve' ? [{ key: 'notes', kind: 'textarea' as const, labelAr: 'ملاحظات المالية', required: false }, { key: 'purchaseDocumentAttachmentIds', kind: 'files' as const, labelAr: 'مستندات الشراء', required: false }] : [],
      }));
    const files = [
      ...(r.attachmentIds ?? []).map((a) => ({ id: String(a), labelAr: 'مرفقات الطلب' })),
      ...(r.procurement?.supplierQuoteAttachmentIds ?? []).map((a) => ({ id: String(a), labelAr: 'عروض أسعار الموردين' })),
      ...(r.finance?.purchaseDocumentAttachmentIds ?? []).map((a) => ({ id: String(a), labelAr: 'مستندات الشراء' })),
    ];
    const names = new Map((await Attachment.find({ _id: { $in: files.map((f) => f.id) } }).select('originalName').lean()).map((a) => [String(a._id), a.originalName]));
    const d = (r.details ?? {}) as Record<string, unknown>;
    const facts: { labelAr: string; value: string }[] = [
      { labelAr: 'نوع الخدمة', value: r.typeAr },
      { labelAr: 'العنوان', value: r.title },
      { labelAr: 'الموظف المسؤول في المبيعات', value: r.ownerName },
    ];
    const show = (labelAr: string, v: unknown) => {
      if (v !== undefined && v !== null && v !== '') facts.push({ labelAr, value: Array.isArray(v) ? v.join('، ') : String(v) });
    };
    show('المورد المقترح', r.procurement?.supplierName);
    show('ملاحظات المشتريات', r.procurement?.notes);
    show('نوع الحاوية', d.containerType);
    show('عدد الحاويات', d.containerCount ?? d.count);
    show('ملاحظات', d.notes);
    if (r.type === 'scrap') {
      show('اتجاه السكراب', r.scrap?.direction === 'buy' ? 'شراء من العميل — تدفع الجمعية' : r.scrap?.direction === 'sell' ? 'بيع للعميل — يدفع العميل' : '');
      show('الوزن الفعلي (كجم)', r.scrap?.actualWeightKg);
      if (typeof r.scrap?.agreedPriceHalalas === 'number') show('السعر المتفق عليه في المبيعات (ر.س)', (r.scrap.agreedPriceHalalas / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }));
    }
    show('طلب الاستكمال', r.finance?.infoRequest);
    show('سبب الرفض', r.finance?.rejectionReason);
    return {
      row,
      facts,
      attachments: files.map((f) => ({ attachmentId: f.id, labelAr: `${f.labelAr}${names.get(f.id) ? ` — ${names.get(f.id)}` : ''}` })),
      log: r.history.map((h) => ({ at: h.at, byName: h.actorName ?? '', labelAr: (h.toState && r.states?.[h.toState]?.labelAr) || SALES_REQUEST_STATE_AR[h.toState ?? ''] || h.action, note: h.note ?? '' })),
      actions,
      sourceLink: `/sales/requests/${id}`,
      extra: { finance: r.finance ?? null },
    };
  },
  /** Buying scrap: the ledger paid the customer in full → «تم التحويل»; a reversal → back to «بانتظار السداد». */
  async paid(req, id, info) {
    const r = await SalesRequest.findById(id).select('type scrap.direction').lean();
    if (r?.type !== 'scrap' || r.scrap?.direction !== 'buy') return;
    if (info.reversed) {
      if (!info.full) await unmarkScrapTransferred(id, { number: info.last.number, byUserId: req.auth.user._id, reason: 'عكس سداد في دفتر المدفوعات' });
      return;
    }
    if (info.full) await markScrapTransferred(id, { amountHalalas: info.paidHalalas, proofAttachmentId: info.last.proofAttachmentId ?? undefined, at: new Date(`${info.last.paidAt}T12:00:00+03:00`), byUserId: req.auth.user._id, via: 'payment', number: info.last.number });
  },
  async act(req, id, input) {
    if (!Types.ObjectId.isValid(id)) throw badRequest('الطلب غير موجود');
    // Only the Finance transitions go through this port; Sales' own steps stay on the Sales page.
    if (!FIN_ACTIONS.includes(input.action)) throw forbidden('هذا الإجراء من صلاحيات القسم المحيل');
    const payload: Record<string, unknown> = {};
    if (typeof input.values.notes === 'string' && input.values.notes.trim()) payload.notes = input.values.notes.trim();
    if (Array.isArray(input.values.purchaseDocumentAttachmentIds) && input.values.purchaseDocumentAttachmentIds.length) payload.purchaseDocumentAttachmentIds = input.values.purchaseDocumentAttachmentIds;
    await transitionRequest(req, id, { transition: input.action, payload, reason: input.reason, note: input.note, attachmentIds: [] } as never);
  },
};
