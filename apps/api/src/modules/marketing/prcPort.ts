import { Types } from 'mongoose';
import { MKT_TICKET_STATE_AR, type MktTicketAction, type MktTicketState, type PrcActionDescriptor, type PrcActionField, type PrcPhase } from '@eayni/shared';
import { badRequest, forbidden } from '../../core/http/errors';
import type { PrcSourceDetail, PrcSourcePort, PrcSourceRow } from '../procurement/ports';
import { MktTicket, type MktTicketDoc } from './model';
import { getTicket, ticketAction } from './requests.service';

/**
 * The Marketing side of the Procurement takeover [PRC §1; MKT §10.2; DECISIONS §25, §31 Q1]. The ticket keeps its
 * `PRQ-…` number, its MKT §10.2 states and its log; this port lets the Procurement module read it as one row and apply
 * Procurement's steps of the ticket's workflow through `ticketAction`, which keeps every Marketing rule. Quotes are
 * still added on Marketing's page in this slice (P2 moves them to Procurement's store).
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
    updatedAt: t.updatedAt,
  }));
}

const F = (key: string, kind: PrcActionField['kind'], labelAr: string, required = false): PrcActionField => ({ key, kind, labelAr, required });
function fieldsFor(code: string, quotes: number): PrcActionField[] {
  switch (code) {
    case 'send_to_finance':
      return [F('quoteId', 'quote', 'العرض الموصى به', quotes > 1), F('notes', 'textarea', 'ملاحظات المشتريات')];
    case 'procurement_reject':
      return [];
    default:
      return [F('notes', 'textarea', 'ملاحظات المشتريات')];
  }
}

export const mktPrcPort: PrcSourcePort = {
  sourceType: 'mkt_ticket',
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
    const actions: PrcActionDescriptor[] = t.actions.filter((a) => (PRC_ACTIONS as string[]).includes(a.code)).map((a) => ({ ...a, fields: fieldsFor(a.code, t.quotes.length) }));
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
      extra: { quotes: t.quotes, canAddQuote: t.can.addQuote },
    };
  },
  async act(req, id, input) {
    if (!(PRC_ACTIONS as string[]).includes(input.action)) throw forbidden('هذا الإجراء من صلاحيات قسم التسويق أو المالية');
    const quoteId = typeof input.values.quoteId === 'string' && input.values.quoteId ? input.values.quoteId : undefined;
    const notes = (typeof input.values.notes === 'string' ? input.values.notes : input.note)?.trim() || undefined;
    await ticketAction(req, id, { action: input.action as MktTicketAction, reason: input.reason, notes, quoteId });
  },
};
