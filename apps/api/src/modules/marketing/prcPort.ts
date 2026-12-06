import { Types } from 'mongoose';
import { MKT_TICKET_STATE_AR, type MktTicketAction, type MktTicketState, type PrcActionDescriptor, type PrcActionField, type PrcPhase } from '@eayni/shared';
import { badRequest, forbidden } from '../../core/http/errors';
import { quoteSupplierOf, recommendationOf } from '../procurement/share';
import type { PrcLegacyQuote, PrcSourceDetail, PrcSourcePort, PrcSourceRow } from '../procurement/ports';
import { MktEvent, MktTicket, type MktTicketDoc } from './model';
import { getTicket, ticketAction } from './requests.service';

/**
 * The Marketing side of the Procurement takeover [PRC §1; MKT §10.2; DECISIONS §25, §31 Q1]. The ticket keeps its
 * `PRQ-…` number, its MKT §10.2 states and its log; this port lets the Procurement module read it as one row and apply
 * Procurement's steps of the ticket's workflow through `ticketAction`, which keeps every Marketing rule. Since P2 the
 * quotes live in Procurement's store: a quote added on Procurement's page is copied onto the ticket under the same id
 * (Marketing's page and Finance's approval read the copy), and the quotes the ticket held before are adopted once.
 */
const PRC_ACTIONS: MktTicketAction[] = ['send_to_finance', 'procurement_reject', 'start_execution', 'mark_processing', 'deliver'];

/** Where the ticket stands for Procurement (PRC_PHASES; plan §4.4). */
export const MKT_PRC_PHASE: Record<MktTicketState, PrcPhase> = {
  new: 'elsewhere',
  under_review: 'review',
  at_finance: 'at_finance',
  approved: 'approved',
  executing: 'awaiting_supply',
  processing: 'in_supply',
  delivered: 'received',
  rejected: 'rejected',
  cancelled: 'cancelled',
};

/** The ticket log's words (the same as Marketing's page). */
const LOG_AR: Record<string, string> = {
  created: 'إنشاء الطلب',
  updated: 'تعديل البيانات',
  submit: 'إرسال',
  cancel: 'إلغاء',
  finance_return: 'طلب استكمال من المالية',
  finance_approve: 'اعتماد المالية',
  finance_reject: 'رفض المالية',
  quote_added: 'إضافة عرض سعر',
  send_to_finance: 'تحويل العروض إلى المالية',
  procurement_reject: 'رفض المشتريات',
  start_execution: 'بدء التنفيذ',
  mark_processing: 'قيد المعالجة',
  deliver: 'التسليم لقسم التسويق',
  receipt_confirmed: 'تأكيد الاستلام',
};

type Doc = MktTicketDoc & { _id: Types.ObjectId; updatedAt: Date };
function toRows(docs: Doc[]): PrcSourceRow[] {
  return docs.map((t) => ({
    sourceType: 'mkt_ticket',
    sourceId: String(t._id),
    number: t.number,
    departmentId: t.departmentId ? String(t.departmentId) : null,
    departmentCode: 'marketing',
    title: t.description,
    typeAr: t.requestType,
    neededBy: t.neededBy ?? null,
    priority: null,
    estimatedBudgetHalalas: null,
    state: t.state,
    stateAr: MKT_TICKET_STATE_AR[t.state as MktTicketState] ?? t.state,
    phase: MKT_PRC_PHASE[t.state as MktTicketState] ?? 'elsewhere',
    arrivedAt: t.submittedAt ?? null,
    dueAt: t.holder === 'procurement' ? (t.dueAt ?? null) : null,
    requesterUserIds: [...new Set([String(t.requesterUserId), ...(t.submittedByUserId ? [String(t.submittedByUserId)] : [])])],
    followerUserIds: [String(t.requesterUserId)],
    returnedByFinance: t.state === 'under_review' && !!t.finance?.completionRequest,
    financeDecision: (t.finance?.decision ?? null) as 'approved' | 'rejected' | null,
    financeAt: t.finance?.decidedAt ?? null,
    updatedAt: t.updatedAt,
  }));
}

const F = (key: string, kind: PrcActionField['kind'], labelAr: string, required = false): PrcActionField => ({ key, kind, labelAr, required });
function fieldsFor(code: string): PrcActionField[] {
  switch (code) {
    // The quote sent is the file's recommendation (P2 «تحديد العرض الأنسب»); the form keeps Procurement's notes.
    case 'send_to_finance':
      return [F('notes', 'textarea', 'ملاحظات المشتريات')];
    case 'procurement_reject':
      return [];
    default:
      return [F('notes', 'textarea', 'ملاحظات المشتريات')];
  }
}

export const mktPrcPort: PrcSourcePort = {
  sourceType: 'mkt_ticket',
  /** P5: the last «تحويل العروض إلى المالية» from Marketing's own event log. */
  async financeSentAt(ids) {
    const rows = await MktEvent.aggregate<{ _id: Types.ObjectId; at: Date }>([{ $match: { recordType: 'ticket', recordId: { $in: ids.filter((x) => Types.ObjectId.isValid(x)).map((x) => new Types.ObjectId(x)) }, type: 'send_to_finance' } }, { $group: { _id: '$recordId', at: { $max: '$at' } } }]);
    return new Map(rows.map((x) => [String(x._id), x.at]));
  },
  attachmentOwnerType: 'marketing_ticket',
  /** Q23: the quotes on the ticket from before P2 — adopted once, each keeping its id and amount. */
  async legacyQuotes(id): Promise<PrcLegacyQuote[]> {
    const t = await MktTicket.findById(id).select('quotes').lean();
    return (t?.quotes ?? []).map((q) => ({
      key: `mkt:${String(q._id)}`,
      _id: q._id as Types.ObjectId,
      supplierName: q.supplierName,
      totalHalalas: q.amountHalalas,
      deliveryDays: q.deliveryDays ?? null,
      attachmentId: String(q.attachmentId),
      notes: q.notes ?? '',
      addedByUserId: q.addedByUserId,
      addedByName: q.addedByName ?? '',
      at: q.at ?? null,
    }));
  },
  /** A quote entered on Procurement's page: the ticket keeps a read copy under the same id (MKT §10.2.2). */
  async quoteAdded(req, id, q, session) {
    const copy = { _id: new Types.ObjectId(q._id), supplierName: q.supplierName, amountHalalas: q.totalHalalas, attachmentId: new Types.ObjectId(q.attachmentId), deliveryDays: q.deliveryDays ?? undefined, notes: q.notes, supersedesId: q.supersedesId ? new Types.ObjectId(q.supersedesId) : undefined, addedByUserId: req.auth.user._id, addedByName: req.auth.user.displayNameAr, at: new Date() };
    await MktTicket.updateOne({ _id: id }, { $push: { quotes: copy } }, { session });
  },
  async rows({ since, ids, limit = 500 }) {
    const f: Record<string, unknown> = { holdersInvolved: 'procurement' };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    if (since) f.updatedAt = { $gte: since };
    const docs = await MktTicket.find(f).sort({ updatedAt: 1 }).limit(limit).lean();
    return toRows(docs as unknown as Doc[]);
  },
  async detail(req, id): Promise<PrcSourceDetail> {
    const t = await getTicket(req, id);
    const doc = await MktTicket.findById(id).lean();
    if (!doc) throw badRequest('التذكرة غير موجودة');
    const [row] = toRows([doc as unknown as Doc]);
    const actions: PrcActionDescriptor[] = t.actions.filter((a) => (PRC_ACTIONS as string[]).includes(a.code)).map((a) => ({ ...a, fields: fieldsFor(a.code) }));
    const facts: { labelAr: string; value: string }[] = [
      { labelAr: 'اسم المشروع أو المناسبة', value: t.subjectLabel },
      { labelAr: 'نوع الطلب', value: t.requestType },
      { labelAr: 'مقدم الطلب', value: t.requesterName },
      { labelAr: 'تاريخ الحاجة', value: t.neededBy },
    ];
    if (t.notes) facts.push({ labelAr: 'ملاحظات', value: t.notes });
    if (t.procurement.notes) facts.push({ labelAr: 'ملاحظات المشتريات', value: t.procurement.notes });
    if (t.finance.decision) facts.push({ labelAr: 'قرار المالية', value: t.finance.decision === 'approved' ? 'معتمد' : t.finance.decision === 'rejected' ? 'مرفوض' : t.finance.decision });
    if (t.finance.completionRequest) facts.push({ labelAr: 'طلب الاستكمال من المالية', value: t.finance.completionRequest });
    if (t.receipt.confirmedAt) facts.push({ labelAr: 'تأكيد التسويق للاستلام', value: t.receipt.confirmedByName ?? '' });
    return {
      row,
      facts,
      items: [{ description: t.description, quantity: t.quantity, unit: t.unit, specifications: t.specifications }],
      attachmentIds: t.attachmentIds,
      log: t.log.map((e) => ({ at: e.at, byName: e.byName, labelAr: LOG_AR[e.type] ?? e.type, note: [e.from && e.to ? `${e.from} ← ${e.to}` : e.to, e.note].filter(Boolean).join(' — ') })),
      actions,
      sourceLink: `/marketing/procurement/${id}`,
      extra: {
        canAddQuote: t.can.addQuote,
        // Finance returned the ticket: MKT §10.2 sends it back «قيد المراجعة» with the completion request.
        returnedByFinance: t.state === 'under_review' && !!t.finance.completionRequest,
        approvedQuoteId: doc.finance?.approvedQuoteId ? String(doc.finance.approvedQuoteId) : null,
      },
    };
  },
  async act(req, id, input) {
    if (!(PRC_ACTIONS as string[]).includes(input.action)) throw forbidden('هذا الإجراء من صلاحيات قسم التسويق أو المالية');
    // The quote sent to Finance is the file's recommendation unless a value names one.
    const named = typeof input.values.quoteId === 'string' && input.values.quoteId ? input.values.quoteId : undefined;
    const quoteId = named ?? (input.action === 'send_to_finance' ? (await recommendationOf('mkt_ticket', id))?.quoteId : undefined);
    const notes = (typeof input.values.notes === 'string' ? input.values.notes : input.note)?.trim() || undefined;
    await ticketAction(req, id, { action: input.action as MktTicketAction, reason: input.reason, notes, quoteId });
  },
  /**
   * P3 [MKT §10.2 steps 4–7; PRC §5; plan §4.4]: the order is issued from the quote Finance approved — «قيد التنفيذ»;
   * «قيد التوريد» or a first delivery — «قيد المعالجة»; the full receipt — «تم التسليم لقسم التسويق». Marketing then
   * confirms receipt on its ticket, as it does today.
   */
  supply: {
    registryAllowed: false,
    confirmsOnSource: true,
    afterCommit: true,
    async approval(id) {
      const t = await MktTicket.findById(id).select('state finance').lean();
      const approved = t?.finance?.decision === 'approved' && ['approved', 'executing', 'processing', 'delivered'].includes(t.state);
      const quoteId = t?.finance?.approvedQuoteId ? String(t.finance.approvedQuoteId) : null;
      const s = quoteId ? await quoteSupplierOf(quoteId) : null;
      return { approved: !!approved, partyId: s?.partyId ?? null, supplierName: s?.supplierName ?? '', amountHalalas: t?.finance?.approvedAmountHalalas ?? null, quoteId };
    },
    async orderIssued(req, id) {
      const t = await MktTicket.findById(id).select('state').lean();
      if (t?.state === 'approved') await ticketAction(req, id, { action: 'start_execution' });
    },
    async supplyStarted(req, id) {
      const t = await MktTicket.findById(id).select('state').lean();
      if (t?.state === 'approved' || t?.state === 'executing') await ticketAction(req, id, { action: 'mark_processing' });
    },
    async supplyChanged(req, id, s) {
      const t = await MktTicket.findById(id).select('state').lean();
      if (!t) return;
      if (s.to === 'received' && (t.state === 'executing' || t.state === 'processing')) await ticketAction(req, id, { action: 'deliver' });
      else if (s.to === 'partially_received' && (t.state === 'approved' || t.state === 'executing')) await ticketAction(req, id, { action: 'mark_processing' });
    },
  },
};
