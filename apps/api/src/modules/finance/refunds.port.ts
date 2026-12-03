import { Types } from 'mongoose';
import type { FinActionDescriptor, FinRequestState } from '@eayni/shared';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { userNames } from './access';
import { assertFinanceStep } from './authority';
import { ISSUED, Invoice } from './invoices.model';
import type { FinSourceDetail, FinSourcePort, FinSourceRow } from './ports';

/**
 * «رد مبلغ لعميل» [FIN §7 ب; DECISIONS §30 Q7]: a credit note above what its invoice had left is the customer's credit;
 * Finance either sets it against a later invoice or pays it back. Paying it back is an outgoing payment like any other —
 * this port makes the credit note's refund a Finance file (`customer_refund`, the note's own number), approved by the
 * authority matrix and paid from the payments ledger, with the segregation rules of FIN §12: the one who asked never
 * approves, the approver never pays.
 */
type Note = { _id: Types.ObjectId; number: string; externalNumber: string; customer?: { nameAr?: string | null; legalNameAr?: string | null } | null; partyId?: Types.ObjectId | null; totalHalalas: number; updatedAt: Date; originalNumber?: string | null; originalExternalNumber?: string | null; noteReason?: string | null; refund?: { requestedHalalas?: number | null; note?: string | null; requestedByUserId?: Types.ObjectId | null; requestedAt?: Date | null; decision?: string | null; decidedByUserId?: Types.ObjectId | null; decidedAt?: Date | null; reason?: string | null; paidHalalas?: number | null } | null };

function finStateOf(n: Note): FinRequestState {
  if (n.refund?.decision === 'approved') return 'approved';
  if (n.refund?.decision === 'rejected') return 'rejected';
  return 'under_review';
}
const STATE_AR: Record<string, string> = { under_review: 'بانتظار الاعتماد', approved: 'معتمد للرد', rejected: 'مرفوض' };

function toRow(n: Note): FinSourceRow {
  const state = finStateOf(n);
  const name = n.customer?.legalNameAr || n.customer?.nameAr || '';
  return {
    sourceType: 'customer_refund',
    sourceId: String(n._id),
    number: n.number,
    departmentCode: 'finance',
    title: `رد مبلغ لعميل — ${name}`,
    state,
    stateAr: STATE_AR[state],
    finState: state,
    kind: 'payable',
    receivedAt: n.refund?.requestedAt ?? n.updatedAt,
    amountHalalas: n.refund?.requestedHalalas ?? 0,
    payee: { kind: 'supplier', partyId: n.partyId ? String(n.partyId) : null, name },
    supplierInvoiceNumber: n.externalNumber,
    creatorUserIds: n.refund?.requestedByUserId ? [String(n.refund.requestedByUserId)] : [],
    // The amount is the credit Finance asked to refund — read from the note, never typed again.
    figuresFrom: 'source',
    decision: n.refund?.decision === 'approved' || n.refund?.decision === 'rejected' ? { decision: n.refund.decision, byUserId: n.refund.decidedByUserId ? String(n.refund.decidedByUserId) : null, at: n.refund.decidedAt ?? null, approvedHalalas: n.refund.decision === 'approved' ? (n.refund.requestedHalalas ?? null) : null } : null,
    updatedAt: n.updatedAt,
  };
}

async function load(id: string): Promise<Note> {
  if (!Types.ObjectId.isValid(id)) throw notFound();
  const n = (await Invoice.findOne({ _id: id, docType: 'credit_note', ...ISSUED, 'refund.requestedHalalas': { $gt: 0 } }).lean()) as unknown as Note | null;
  if (!n) throw notFound();
  return n;
}
const isFinanceOrExec = (req: AuthedRequest) => req.auth.roleCodes.some((c) => ['finance_staff', 'finance_manager', 'executive'].includes(c));

export const customerRefundPort: FinSourcePort = {
  sourceType: 'customer_refund',
  async rows({ since, ids, limit = 500 }) {
    const f: Record<string, unknown> = { docType: 'credit_note', ...ISSUED, 'refund.requestedHalalas': { $gt: 0 } };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    if (since) f.updatedAt = { $gte: since };
    const docs = (await Invoice.find(f).sort({ updatedAt: 1 }).limit(limit).lean()) as unknown as Note[];
    return docs.map(toRow);
  },
  async detail(req, id): Promise<FinSourceDetail> {
    if (!isFinanceOrExec(req)) throw forbidden();
    const n = await load(id);
    const names = await userNames([n.refund?.requestedByUserId, n.refund?.decidedByUserId]);
    const open = finStateOf(n) === 'under_review';
    const mine = String(n.refund?.requestedByUserId ?? '') === String(req.auth.user._id);
    const actions: FinActionDescriptor[] =
      open && !mine && req.auth.roleCodes.some((c) => ['finance_manager', 'executive'].includes(c))
        ? [
            { code: 'approve', labelAr: 'اعتماد الرد', requireReason: false, kind: 'decision', step: 'approve', fields: [] },
            { code: 'reject', labelAr: 'رفض الرد', requireReason: true, kind: 'decision', step: 'reject', fields: [] },
          ]
        : [];
    const sar = (h?: number | null) => `${((h ?? 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} ر.س`;
    return {
      row: toRow(n),
      facts: [
        { labelAr: 'الإشعار الدائن', value: `${n.number} (${n.externalNumber})` },
        { labelAr: 'على الفاتورة', value: `${n.originalNumber ?? ''} (${n.originalExternalNumber ?? ''})` },
        { labelAr: 'سبب الإشعار', value: n.noteReason ?? '' },
        { labelAr: 'المبلغ المطلوب رده', value: sar(n.refund?.requestedHalalas) },
        { labelAr: 'طلبه', value: names.get(String(n.refund?.requestedByUserId)) ?? '' },
        ...(n.refund?.note ? [{ labelAr: 'ملاحظة', value: n.refund.note }] : []),
        ...(n.refund?.reason ? [{ labelAr: 'سبب الرفض', value: n.refund.reason }] : []),
      ],
      attachments: [],
      log: [
        ...(n.refund?.requestedAt ? [{ at: n.refund.requestedAt, byName: names.get(String(n.refund.requestedByUserId)) ?? '', labelAr: 'طُلب الرد', note: n.refund.note ?? '' }] : []),
        ...(n.refund?.decidedAt ? [{ at: n.refund.decidedAt, byName: names.get(String(n.refund.decidedByUserId)) ?? '', labelAr: STATE_AR[finStateOf(n)], note: n.refund.reason ?? '' }] : []),
      ],
      actions,
      sourceLink: `/finance/invoices/${id}`,
      extra: {},
    };
  },
  async act(req, id, input) {
    if (!['approve', 'reject'].includes(input.action)) throw forbidden('هذا الإجراء غير متاح على رد المبلغ');
    const n = await load(id);
    if (finStateOf(n) !== 'under_review') throw badRequest('سبق البت في طلب الرد');
    if (input.action === 'reject' && !input.reason?.trim()) throw badRequest('اكتب سبب الرفض', [{ path: 'reason', message: 'السبب مطلوب' }]);
    await assertFinanceStep(req.auth.user, { sourceType: 'customer_refund', sourceId: id, step: input.action as 'approve' | 'reject', creatorUserIds: n.refund?.requestedByUserId ? [String(n.refund.requestedByUserId)] : [] });
    const decision = input.action === 'approve' ? 'approved' : 'rejected';
    const res = await Invoice.updateOne(
      { _id: n._id, 'refund.decision': null },
      {
        $set: { 'refund.decision': decision, 'refund.decidedByUserId': req.auth.user._id, 'refund.decidedAt': new Date(), ...(decision === 'rejected' ? { 'refund.reason': input.reason?.trim() } : {}) },
        // A rejected refund gives the credit back to the customer (it may still be set against an invoice).
        ...(decision === 'rejected' ? { $inc: { creditAvailableHalalas: n.refund?.requestedHalalas ?? 0 } } : {}),
      },
    );
    if (!res.modifiedCount) throw badRequest('سبق البت في طلب الرد');
    await recordAudit(actorFrom(req), { action: decision === 'approved' ? 'approve' : 'reject', resource: 'finance.invoices', resourceId: id, after: { refund: decision, reason: input.reason } });
  },
  async paid(_req, id, info) {
    await Invoice.updateOne({ _id: id }, { $set: { 'refund.paidHalalas': info.paidHalalas, 'refund.paidAt': info.last.paidAt } });
  },
};
