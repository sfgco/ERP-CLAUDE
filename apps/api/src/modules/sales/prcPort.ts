import { Types } from 'mongoose';
import { SALES_REQUEST_STATE_AR, SALES_SERVICE_TYPE_AR, type PrcActionDescriptor, type PrcActionField, type PrcPhase, type SalesServiceType } from '@eayni/shared';
import { badRequest, forbidden } from '../../core/http/errors';
import { getWorkflow } from '../../core/workflow/engine';
import type { PrcLegacyQuote, PrcSourceDetail, PrcSourcePort, PrcSourceRow } from '../procurement/ports';
import { recommendationOf } from '../procurement/share';
import { approvedFigure } from '../finance/share';
import { SalesRequest, SalesRequestAction, type SalesRequestDoc } from './requests.model';
import { getRequest, transitionRequest, waitsForFinance } from './requests.service';

/**
 * The Sales side of the Procurement takeover [PRC §1; SAL §6.1 «المرحلة الثانية» and «الرابعة»; DECISIONS §20, §31 Q1].
 * The Sales request keeps its state, number and stage log; this port lets the Procurement module read it as one row and
 * apply the Procurement transitions of its workflow (those that allow `procurement_staff` / `procurement_manager`)
 * through `transitionRequest`, which keeps every Sales rule (relations, payload, events, notifications).
 */
const PRC_RELATIONS = ['procurement_staff', 'procurement_manager'];

/** Where the request stands for Procurement (PRC_PHASES; plan §4.4). */
export function salesPrcPhase(state: string, executionDone: boolean): PrcPhase {
  switch (state) {
    case 'at_procurement':
      return 'review';
    case 'at_finance':
      return 'at_finance';
    case 'finance_needs_info':
      return 'needs_info';
    case 'finance_rejected':
    case 'execution_rejected':
      return 'rejected';
    case 'execution_started':
      return 'approved';
    case 'execution_in_progress':
      return 'in_supply';
    case 'execution_done':
      return 'received';
    case 'execution_cancelled':
      return 'cancelled';
    default:
      // Back with Sales or on to Operations: received when Procurement finished its part; the project cancelled.
      if (executionDone) return 'received';
      if (state === 'cancelled') return 'cancelled';
      return 'elsewhere';
  }
}

const details = (r: SalesRequestDoc) => (r.details ?? {}) as Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' ? v : null);

async function toRows(docs: (SalesRequestDoc & { _id: Types.ObjectId })[]): Promise<PrcSourceRow[]> {
  if (!docs.length) return [];
  const ids = docs.map((d) => d._id);
  const [arrivals, done] = await Promise.all([
    SalesRequestAction.aggregate<{ _id: Types.ObjectId; at: Date }>([{ $match: { requestId: { $in: ids }, holderTo: 'procurement' } }, { $group: { _id: '$requestId', at: { $min: '$at' } } }]),
    SalesRequestAction.distinct('requestId', { requestId: { $in: ids }, action: 'execution_done' }),
  ]);
  const arrived = new Map(arrivals.map((x) => [String(x._id), x.at]));
  const doneSet = new Set(done.map(String));
  return docs.map((r) => {
    const id = String(r._id);
    const d = details(r);
    const needed = str(d.requestedDeliveryDate).slice(0, 10) || null;
    return {
      sourceType: 'sales_request',
      sourceId: id,
      number: r.number,
      departmentId: r.departmentId ? String(r.departmentId) : null,
      departmentCode: 'sales',
      title: r.title ?? '',
      typeAr: SALES_SERVICE_TYPE_AR[r.type as SalesServiceType] ?? r.type,
      neededBy: needed,
      priority: null,
      estimatedBudgetHalalas: null,
      state: r.state,
      stateAr: SALES_REQUEST_STATE_AR[r.state] ?? r.state,
      phase: salesPrcPhase(r.state, doneSet.has(id)),
      arrivedAt: arrived.get(id) ?? null,
      dueAt: r.holder === 'procurement' ? (r.dueAt ?? null) : null,
      requesterUserIds: [...new Set([String(r.ownerUserId), ...(r.createdByUserId ? [String(r.createdByUserId)] : [])])],
      followerUserIds: [String(r.ownerUserId)],
      returnedByFinance: r.state === 'finance_needs_info',
      financeDecision: r.finance?.decision === 'approved' || r.finance?.decision === 'rejected' ? r.finance.decision : null,
      financeAt: r.finance?.decidedAt ?? null,
      updatedAt: (r as unknown as { updatedAt: Date }).updatedAt,
    };
  });
}

const F = (key: string, kind: PrcActionField['kind'], labelAr: string, required = false): PrcActionField => ({ key, kind, labelAr, required });
/**
 * The fields each Procurement transition asks for (the Sales procurement payload keys). P2: once the file has a
 * recommended quote the hand-over carries it — supplier, quote file — and asks only for Procurement's notes; without one
 * the P1 fields stay (the supplier from the register or by name, the quote files), as on Sales' own page.
 */
function fieldsFor(code: string, recommended: boolean): PrcActionField[] {
  switch (code) {
    case 'procurement_to_finance':
      if (recommended) return [F('notes', 'textarea', 'ملاحظات المشتريات')];
      return [F('supplierPartyId', 'party', 'المورد من السجل'), F('supplierName', 'text', 'اسم المورد المقترح'), F('supplierQuoteAttachmentIds', 'files', 'عروض أسعار الموردين'), F('notes', 'textarea', 'ملاحظات المشتريات')];
    case 'execution_done':
      return [F('receiptFormAttachmentId', 'file', 'نموذج الاستلام'), F('deliveryDate', 'date', 'تاريخ التسليم'), F('notes', 'textarea', 'ملاحظات المشتريات')];
    case 'send_to_operations':
      return [];
    default:
      return [F('notes', 'textarea', 'ملاحظات المشتريات')];
  }
}
const PAYLOAD_KEYS = ['supplierPartyId', 'supplierName', 'supplierQuoteAttachmentIds', 'receiptFormAttachmentId', 'deliveryDate', 'notes'];

export const salesPrcPort: PrcSourcePort = {
  sourceType: 'sales_request',
  /** P5: the last «تحويل إلى المالية» from Sales' own action log. */
  async financeSentAt(ids) {
    const rows = await SalesRequestAction.aggregate<{ _id: Types.ObjectId; at: Date }>([{ $match: { requestId: { $in: ids.filter((x) => Types.ObjectId.isValid(x)).map((x) => new Types.ObjectId(x)) }, action: 'procurement_to_finance' } }, { $group: { _id: '$requestId', at: { $max: '$at' } } }]);
    return new Map(rows.map((x) => [String(x._id), x.at]));
  },
  attachmentOwnerType: 'sales_request',
  /**
   * Q23: the quote files attached on the Sales page before this module — each becomes a quote with no amount (Sales
   * never recorded one); Procurement enters it again with its value to recommend it.
   */
  async legacyQuotes(id): Promise<PrcLegacyQuote[]> {
    const r = await SalesRequest.findById(id).select('procurement').lean();
    const p = r?.procurement;
    return (p?.supplierQuoteAttachmentIds ?? []).map((a) => ({
      key: `sales:${String(a)}`,
      supplierName: p?.supplierName || 'مورد غير مسمى',
      partyId: p?.supplierPartyId ? String(p.supplierPartyId) : null,
      totalHalalas: null,
      attachmentId: String(a),
    }));
  },
  async rows({ since, ids, limit = 500 }) {
    const f: Record<string, unknown> = { holdersInvolved: 'procurement' };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    if (since) f.updatedAt = { $gte: since };
    const docs = await SalesRequest.find(f).sort({ updatedAt: 1 }).limit(limit).lean();
    return toRows(docs as unknown as (SalesRequestDoc & { _id: Types.ObjectId })[]);
  },
  async detail(req, id): Promise<PrcSourceDetail> {
    const r = (await getRequest(req, id)) as unknown as SalesRequestDoc & {
      _id: Types.ObjectId;
      typeAr: string;
      customerName?: string;
      ownerName: string;
      relations: string[];
      history: { at: Date; action: string; actorName?: string; note?: string; toState?: string }[];
      states: Record<string, { labelAr: string }>;
    };
    const def = await getWorkflow(r.workflowType);
    const [row] = await toRows([r]);
    const d = details(r);
    const rel = r.relations;
    const recommended = !!(await recommendationOf('sales_request', id));
    const actions: PrcActionDescriptor[] = def.transitions
      .filter((t) => t.from.includes(r.state) && t.allow.some((a) => PRC_RELATIONS.includes(a)) && t.allow.some((a) => rel.includes(a)))
      .filter((t, i, all) => all.findIndex((x) => x.code === t.code) === i)
      // FLW-1: the page shows no «إحالة إلى التشغيل» the API would refuse while Finance's approval is awaited.
      .filter((t) => !waitsForFinance(def, r, t.code))
      .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason, fields: fieldsFor(t.code, recommended) }));
    const facts: { labelAr: string; value: string }[] = [
      { labelAr: 'نوع الخدمة', value: r.typeAr },
      { labelAr: 'العميل', value: r.customerName ?? '' },
      { labelAr: 'الموظف المسؤول في المبيعات', value: r.ownerName },
    ];
    const show = (labelAr: string, v: unknown) => {
      if (v !== undefined && v !== null && v !== '') facts.push({ labelAr, value: Array.isArray(v) ? v.join('، ') : String(v) });
    };
    show('نوع الحاوية', d.containerType);
    show('حجم الحاوية', d.containerSize ?? d.size);
    show('عدد الحاويات', d.containerCount ?? d.count);
    show('تاريخ التسليم المطلوب', d.requestedDeliveryDate);
    show('المورد المقترح', r.procurement?.supplierName);
    show('ملاحظات المشتريات', r.procurement?.notes);
    if (r.finance?.decision) show('قرار المالية', r.finance.decision === 'approved' ? 'معتمد' : r.finance.decision === 'rejected' ? 'مرفوض' : 'يحتاج استكمال بيانات');
    const count = num(d.containerCount) ?? num(d.count);
    const items = [{ description: [str(d.containerType), str(d.containerSize) || str(d.size)].filter(Boolean).join(' — ') || r.title, quantity: count, unit: count != null ? 'حاوية' : '', specifications: str(d.notes) }];
    return {
      row,
      facts,
      items,
      attachmentIds: [...(r.attachmentIds ?? []), ...(r.procurement?.supplierQuoteAttachmentIds ?? []), ...(r.procurement?.receiptFormAttachmentId ? [r.procurement.receiptFormAttachmentId] : [])].map(String),
      log: r.history.map((h) => ({ at: h.at, byName: h.actorName ?? '', labelAr: (h.toState && r.states[h.toState]?.labelAr) || SALES_REQUEST_STATE_AR[h.toState ?? ''] || h.action, note: h.note ?? '' })),
      actions,
      sourceLink: `/sales/requests/${id}`,
      extra: {
        procurement: r.procurement ?? null,
        returnedByFinance: r.state === 'finance_needs_info',
        approvedQuoteId: null,
      },
    };
  },
  async act(req, id, input) {
    const r = await SalesRequest.findOne({ _id: Types.ObjectId.isValid(id) ? id : undefined, deletedAt: null }).select('workflowType').lean();
    if (!r) throw badRequest('الطلب غير موجود');
    const def = await getWorkflow(r.workflowType);
    const defs = def.transitions.filter((t) => t.code === input.action);
    if (!defs.length) throw badRequest('إجراء غير معروف');
    // Only the Procurement transitions go through this port; Sales' own steps stay on the Sales page.
    if (!defs.some((t) => t.allow.some((a) => PRC_RELATIONS.includes(a)))) throw forbidden('هذا الإجراء من صلاحيات المبيعات');
    const payload: Record<string, unknown> = Object.fromEntries(Object.entries(input.values).filter(([k, v]) => PAYLOAD_KEYS.includes(k) && v !== '' && v !== null && !(Array.isArray(v) && !v.length)));
    if (input.note?.trim() && payload.notes === undefined) payload.notes = input.note.trim();
    // P2: the recommended quote fills the hand-over — its supplier (the party when there is one) and its file.
    if (input.action === 'procurement_to_finance') {
      const rec = await recommendationOf('sales_request', id);
      if (rec) {
        Object.assign(payload, { supplierName: rec.supplierName, supplierQuoteAttachmentIds: rec.attachmentIds });
        if (rec.partyId) payload.supplierPartyId = rec.partyId;
        else delete payload.supplierPartyId;
      }
    }
    await transitionRequest(req, id, { transition: input.action, payload, reason: input.reason, note: input.note, attachmentIds: [] });
  },
  /**
   * P3 [SAL §6.1 «المرحلة الرابعة»; PRC §5; plan §4.4]: Finance's approval puts the request «بدأ التنفيذ»; the order is
   * issued to the recommended supplier for no more than Finance's figure; the first delivery (or «قيد التوريد») is «قيد
   * المعالجة» and the full receipt «تم الإنجاز» with its document and day as the receipt form and delivery date. The
   * containers of a sale go to the customer: never into the Operations registry.
   */
  supply: {
    registryAllowed: false,
    confirmsOnSource: false,
    afterCommit: true,
    async approval(id) {
      const r = await SalesRequest.findById(id).select('state finance procurement').lean();
      const approved = r?.finance?.decision === 'approved' && ['execution_started', 'execution_in_progress', 'execution_done'].includes(r.state);
      const rec = await recommendationOf('sales_request', id);
      const figure = await approvedFigure('sales_request', id);
      return {
        approved: !!approved,
        partyId: r?.procurement?.supplierPartyId ? String(r.procurement.supplierPartyId) : (rec?.partyId ?? null),
        supplierName: r?.procurement?.supplierName || rec?.supplierName || '',
        amountHalalas: figure ?? rec?.totalHalalas ?? null,
        quoteId: rec?.quoteId ?? null,
      };
    },
    async orderIssued() {
      // «بدأ التنفيذ» is Finance's approval itself.
    },
    async supplyStarted(req, id) {
      const r = await SalesRequest.findById(id).select('state').lean();
      if (r?.state === 'execution_started') await transitionRequest(req, id, { transition: 'execution_progress', payload: {}, attachmentIds: [] });
    },
    async supplyChanged(req, id, s) {
      const r = await SalesRequest.findById(id).select('state').lean();
      if (!r) return;
      if (s.to === 'received' && ['execution_started', 'execution_in_progress'].includes(r.state))
        await transitionRequest(req, id, { transition: 'execution_done', payload: { ...(s.documentAttachmentId ? { receiptFormAttachmentId: s.documentAttachmentId } : {}), ...(s.day ? { deliveryDate: new Date(`${s.day}T12:00:00+03:00`).toISOString() } : {}) }, attachmentIds: [] });
      else if (s.to === 'partially_received' && r.state === 'execution_started') await transitionRequest(req, id, { transition: 'execution_progress', payload: {}, attachmentIds: [] });
    },
  },
};
