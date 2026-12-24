import { Types } from 'mongoose';
import { PRC_EVENT_AR, PRC_PRIORITY_AR, PRC_REQUEST_STATE_AR, type FinActionDescriptor, type FinPriority, type FinRequestState, type PrcPriority, type PrcRequestState } from '@eayni/shared';
import { forbidden } from '../../core/http/errors';
import type { FinSourceDetail, FinSourcePort, FinSourceRow } from '../finance/ports';
import { departmentNames } from './access';
import { PrcRequest, type PrcRequestDoc } from './model';
import { quoteViews, quotesOf } from './quotes.service';
import { recommendationOf } from './share';
import { financeActionsFor, financeStep, getRequest, loadRequestForFinance, PRC_FINANCE_ACTIONS } from './requests.service';

/**
 * The purchase request towards Finance [PRC §4; FIN §11; docs/PRC_PLAN.md §3.11; DECISIONS §31 Q7, Q14, §29 Q20].
 * Finance reads the request with Procurement's recommendation and the comparison, and approves one quote, rejects it or
 * returns it to Procurement — through the module's own workflow, under the one guard `assertFinanceStep`. The request
 * keeps its `PRQ-…` number, files and log (golden rule 6). Kind `approval_only`: the money is paid later against the
 * supplier's invoice (P4), never against the request.
 */
type Doc = PrcRequestDoc & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

/**
 * A purchase request's priority [PRC §2: عاجل / متوسط / منخفض] in Finance's table [FIN §3: عادي / عاجل / عاجل جداً]
 * (ERP-011; DECISIONS §41.3, provisional until the owner approves): «عاجل» stays urgent, the two others are «عادي» at Finance.
 */
export const PRC_TO_FIN_PRIORITY: Record<PrcPriority, FinPriority> = { urgent: 'urgent', medium: 'normal', low: 'normal' };

function finState(d: Doc): FinRequestState {
  switch (d.state as PrcRequestState) {
    case 'at_finance':
      return 'under_review';
    case 'needs_info':
      return 'needs_completion';
    case 'approved':
    case 'awaiting_supply':
    case 'in_supply':
    case 'partially_received':
    case 'received':
      return 'approved';
    case 'rejected':
      return d.finance?.decision === 'rejected' ? 'rejected' : 'cancelled';
    case 'cancelled':
      return 'cancelled';
    default:
      // Back at Procurement after Finance returned it, before it is sent again.
      return 'needs_completion';
  }
}
const STEP: Record<string, 'review' | 'approve' | 'reject'> = { finance_return: 'review', finance_approve: 'approve', finance_reject: 'reject' };
const sar = (h: number | null | undefined) => (typeof h === 'number' ? `${(h / 100).toFixed(2)} ريال` : '—');

async function toRows(docs: Doc[]): Promise<FinSourceRow[]> {
  if (!docs.length) return [];
  const depts = await departmentNames(docs.map((d) => d.departmentId));
  const out: FinSourceRow[] = [];
  for (const d of docs) {
    const rec = await recommendationOf('prc_request', String(d._id));
    const f = d.finance ?? ({} as NonNullable<Doc['finance']>);
    const dept = depts.get(String(d.departmentId));
    out.push({
      sourceType: 'prc_request',
      sourceId: String(d._id),
      number: d.number,
      departmentCode: dept?.code ?? '',
      departmentId: String(d.departmentId),
      title: (d.items?.[0]?.description ?? '').slice(0, 120),
      state: d.state,
      stateAr: PRC_REQUEST_STATE_AR[d.state as PrcRequestState],
      finState: finState(d),
      kind: 'approval_only',
      priority: d.priority ? PRC_TO_FIN_PRIORITY[d.priority as PrcPriority] : undefined,
      receivedAt: f.sentAt ?? d.updatedAt,
      amountHalalas: f.approvedHalalas ?? rec?.totalHalalas ?? null,
      payee: { kind: 'supplier', partyId: f.decision === 'approved' ? (f.partyId ? String(f.partyId) : null) : (rec?.partyId ?? null), name: f.decision === 'approved' ? (f.supplierName ?? '') : (rec?.supplierName ?? '') },
      // The department's requester and sender, the Procurement manager who sent it, and whoever entered its quotes or
      // the recommendation: none of them decides it at Finance (plan §5.3 rules 1 and 3).
      creatorUserIds: [...new Set([d.requesterUserId, d.sentByUserId, f.sentByUserId, ...(f.quotePeopleIds ?? [])].filter(Boolean).map(String))],
      figuresFrom: 'source',
      flags: rec && !rec.partyId && d.state === 'at_finance' ? ['supplier_proposed'] : [],
      decision: f.decision ? { decision: f.decision, byUserId: f.decidedByUserId ? String(f.decidedByUserId) : null, at: f.decidedAt ?? null, approvedHalalas: f.decision === 'approved' ? (f.approvedHalalas ?? null) : null } : null,
      projectLabel: d.projectRef?.label ?? '',
      projectRef: d.projectRef?.id ? { type: d.projectRef.type as string, id: d.projectRef.id } : null,
      // FLW-3 [PRC §5; DECISIONS §50]: «تم الاستلام» completes the purchase — the event `move` publishes with `receive_full`.
      sourceClosed: d.state === 'received' ? { event: 'procurement.request.updated', transition: 'receive_full', at: d.stateEnteredAt ?? d.updatedAt } : null,
      updatedAt: d.updatedAt,
    });
  }
  return out;
}

export const prcRequestFinancePort: FinSourcePort = {
  sourceType: 'prc_request',
  async rows({ since, ids, limit = 500 }) {
    const f: Record<string, unknown> = { deletedAt: null, 'finance.sentAt': { $ne: null } };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    if (since) f.updatedAt = { $gte: since };
    const docs = await PrcRequest.find(f).sort({ updatedAt: 1 }).limit(limit).lean();
    return toRows(docs as unknown as Doc[]);
  },
  async detail(req, id): Promise<FinSourceDetail> {
    const { r, d } = await loadRequestForFinance(req, id);
    const view = await getRequest(req, id);
    const [row] = await toRows([d as unknown as Doc]);
    const rec = await recommendationOf('prc_request', id);
    const quotes = await quotesOf('prc_request', id);
    const views = (await quoteViews(quotes, { recommendedId: rec?.quoteId ?? null, approvedId: d.finance?.approvedQuoteId ? String(d.finance.approvedQuoteId) : null })).items.filter((q) => q.active);
    const facts: { labelAr: string; value: string }[] = [
      { labelAr: 'القسم مقدم الطلب', value: view.departmentAr },
      { labelAr: 'اسم الموظف مقدم الطلب', value: view.requesterName },
      { labelAr: 'نوع الطلب', value: view.typeAr || '—' },
      { labelAr: 'تاريخ الحاجة', value: view.neededBy ?? '—' },
      { labelAr: 'الأولوية', value: view.priority ? PRC_PRIORITY_AR[view.priority as PrcPriority] : '—' },
      ...view.items.map((i, n) => ({ labelAr: `البند ${n + 1}`, value: `${i.description} — ${i.quantity} ${i.unit}${i.specifications ? ` — ${i.specifications}` : ''}` })),
      ...(view.estimatedBudgetHalalas != null ? [{ labelAr: 'الميزانية التقديرية (تقدير مقدم الطلب)', value: sar(view.estimatedBudgetHalalas) }] : []),
      ...(rec
        ? [
            { labelAr: 'العرض الموصى به', value: `${rec.supplierName} — ${sar(rec.totalHalalas)}${rec.partyId ? '' : ' (مورد غير مسجل — طلب إضافة مورد)'}` },
            { labelAr: 'سبب التوصية', value: rec.reason },
            { labelAr: 'عدد العروض', value: rec.minQuotes != null ? `${rec.quotesCount} من ${rec.minQuotes} تطلبها القاعدة` : `${rec.quotesCount} — قاعدة عدد العروض غير محددة` },
            ...(rec.justification ? [{ labelAr: 'مبرر الاستثناء', value: rec.justification }] : []),
          ]
        : []),
      ...views.map((q) => ({
        labelAr: q.recommended ? 'عرض سعر (توصية المشتريات)' : 'عرض سعر',
        value: `${q.supplierName} — ${sar(q.totalHalalas)}${q.deliveryDays != null ? ` — التوريد خلال ${q.deliveryDays} يوم` : ''}${q.validUntil ? ` — صالح حتى ${q.validUntil}` : ''}${q.proposed ? ' — غير مسجل' : ''}`,
      })),
      ...(d.finance?.completionRequest ? [{ labelAr: 'سبب الإعادة إلى المشتريات', value: d.finance.completionRequest }] : []),
      ...(d.finance?.rejectionReason ? [{ labelAr: 'سبب الرفض', value: d.finance.rejectionReason }] : []),
      ...(d.finance?.otherQuoteReason ? [{ labelAr: 'سبب اعتماد عرض غير الموصى به', value: d.finance.otherQuoteReason }] : []),
    ];
    const quoteOptions = views.filter((q) => !q.noAmount).map((q) => ({ value: q._id, labelAr: `${q.supplierName} — ${sar(q.totalHalalas)}${q.recommended ? ' (توصية المشتريات)' : ''}${q.proposed ? ' — غير مسجل' : ''}` }));
    const actions: FinActionDescriptor[] = (await financeActionsFor(r, d)).map((a) => ({
      code: a.code,
      labelAr: a.labelAr,
      requireReason: a.requireReason,
      kind: a.code === 'finance_return' ? ('review' as const) : ('decision' as const),
      step: STEP[a.code],
      fields:
        a.code === 'finance_approve'
          ? [
              { key: 'quoteId', kind: 'select' as const, labelAr: 'عرض السعر المعتمد', required: false, options: quoteOptions },
              { key: 'otherQuoteReason', kind: 'textarea' as const, labelAr: 'سبب اعتماد عرض غير الموصى به', required: false },
              { key: 'notes', kind: 'textarea' as const, labelAr: 'ملاحظات المالية', required: false },
            ]
          : [],
    }));
    const files = [...view.attachmentIds, ...views.flatMap((q) => [q.attachmentId, ...q.attachmentIds])];
    return {
      row,
      facts,
      attachments: files.map((a) => ({ attachmentId: a, labelAr: view.attachmentIds.includes(a) ? 'مرفق الطلب' : 'عرض سعر' })),
      log: view.log.map((e) => ({ at: e.at, byName: e.byName, labelAr: PRC_EVENT_AR[e.type] ?? e.type, note: [e.to && e.from ? `${e.from} ← ${e.to}` : e.to, e.note].filter(Boolean).join(' — ') })),
      actions,
      sourceLink: `/purchase-requests/${id}`,
      extra: { recommendation: rec, quotes: views },
    };
  },
  async act(req, id, input) {
    // Only the Finance decisions go through this port; Procurement's steps stay on Procurement's pages.
    if (!(PRC_FINANCE_ACTIONS as readonly string[]).includes(input.action)) throw forbidden('هذا الإجراء من صلاحيات قسم المشتريات');
    await financeStep(req, id, {
      action: input.action as (typeof PRC_FINANCE_ACTIONS)[number],
      reason: input.reason,
      note: typeof input.values.notes === 'string' ? input.values.notes : input.note,
      quoteId: typeof input.values.quoteId === 'string' && input.values.quoteId ? input.values.quoteId : undefined,
      otherQuoteReason: typeof input.values.otherQuoteReason === 'string' ? input.values.otherQuoteReason : undefined,
    });
  },
};
