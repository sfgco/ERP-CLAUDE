import { Types } from 'mongoose';
import { COLLECTION_STATE_AR } from '@eayni/shared';
import { FinCase } from './cases.model';
import { syncCases } from './cases.service';
import { ISSUED, Invoice } from './invoices.model';
import { HR_SOURCES, PAID_EXPR } from './payments.service';

/**
 * What Finance lets Customer Service see of a customer's invoices [CS §6.6 «آخر فاتورة وحالتها»; DECISIONS §27 Q3]:
 * number, issue and due dates, total and collection state. Lines, payments, the legal snapshot, tax data and the ZATCA
 * record stay in Finance. Called by `modules/cs` only, after its policy check.
 */
/**
 * Procurement P3 [PRC §5; docs/PRC_PLAN.md §7.3]: the amount Finance approved on a source's file — the ceiling of its
 * purchase order. Null while Finance has not approved it.
 */
export async function approvedFigure(sourceType: string, sourceId: unknown): Promise<number | null> {
  const c = await FinCase.findOne({ sourceType, sourceId: String(sourceId), approvedAt: { $ne: null } }).select('figuresFrom figures sourceAmountHalalas').lean();
  if (!c) return null;
  return c.figuresFrom === 'source' ? (c.sourceAmountHalalas ?? null) : (c.figures?.totalHalalas ?? null);
}

export async function lastInvoiceForShare(customerId: unknown) {
  const i = await Invoice.findOne({ customerId, deletedAt: null, ...ISSUED, docType: { $nin: ['credit_note', 'debit_note'] } }).sort({ issueDateTime: -1 }).lean();
  if (!i) return null;
  return {
    _id: String(i._id),
    number: i.number,
    externalNumber: i.externalNumber,
    issueDateTime: i.issueDateTime,
    dueDate: i.dueDate,
    totalHalalas: i.totalHalalas,
    collectionState: i.collectionState,
    collectionStateAr: COLLECTION_STATE_AR[i.collectionState as keyof typeof COLLECTION_STATE_AR] ?? i.collectionState,
    hasFile: !!i.pdfAttachmentId,
  };
}
/** The issued invoice file — only for a caller the policy allows (`invoice_file`). */
export async function invoiceFileForShare(customerId: unknown, invoiceId: string): Promise<{ attachmentIds: string[]; number: string } | null> {
  const i = await Invoice.findOne({ _id: invoiceId, customerId, deletedAt: null, ...ISSUED }).select('number pdfAttachmentId').lean();
  return i ? { number: i.number, attachmentIds: i.pdfAttachmentId ? [String(i.pdfAttachmentId)] : [] } : null;
}

/** The latest invoice issued to each customer — «فاتورة صادرة» counts as activity [CS §6.2; DECISIONS §27 Q8]. */
export async function invoiceActivity(customerIds: readonly unknown[]): Promise<{ customerId: string; at: Date; kind: 'invoice' }[]> {
  if (!customerIds.length) return [];
  // `aggregate` does not cast like `find`: the ids must be ObjectIds.
  customerIds = customerIds.map((id) => new Types.ObjectId(String(id)));
  const rows = await Invoice.aggregate<{ _id: unknown; at: Date }>([{ $match: { customerId: { $in: customerIds }, deletedAt: null, ...ISSUED } }, { $group: { _id: '$customerId', at: { $max: '$issueDateTime' } } }]);
  return rows.map((r) => ({ customerId: String(r._id), at: r.at, kind: 'invoice' as const }));
}

/**
 * What Finance approved and paid for a department or for one project [SAL §8.3 «المبالغ المصروفة», SUS §12
 * «المصروفات», MKT §8.2; golden rule 5; DECISIONS §29 Q19] — the expense register's own rule, so the figure another
 * department shows is the total Finance's register shows with the same filter: files approved for payment, a custody
 * hand-over is not an expense, and payroll, settlements and advances are never part of a department's figure.
 * `null` when Finance has nothing approved for it — the caller shows «لا توجد بيانات» rather than a zero it cannot stand behind.
 */
export async function spentFacts(q: { departmentId?: string; projectRef?: { type: string; id: string }; from?: string; to?: string }): Promise<{ count: number; approvedHalalas: number; paidHalalas: number } | null> {
  if (!q.departmentId && !q.projectRef) return null;
  await syncCases();
  const [t] = await FinCase.aggregate<{ count: number; approved: number; paid: number }>([
    {
      $match: {
        kind: 'payable',
        approvedHalalas: { $ne: null },
        finState: { $in: ['approved', 'awaiting_payment', 'paid', 'closed'] },
        requestTypeCode: { $ne: 'custody' },
        sourceType: { $nin: HR_SOURCES },
        // An aggregation does not cast: the id is given as the id it is.
        ...(q.departmentId ? { departmentId: new Types.ObjectId(q.departmentId) } : {}),
        ...(q.projectRef ? { 'projectRef.type': q.projectRef.type, 'projectRef.id': q.projectRef.id } : {}),
        ...(q.from || q.to ? { approvedAt: { ...(q.from ? { $gte: new Date(`${q.from}T00:00:00+03:00`) } : {}), ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999+03:00`) } : {}) } } : {}),
      },
    },
    { $group: { _id: null, count: { $sum: 1 }, approved: { $sum: '$approvedHalalas' }, paid: { $sum: { $min: [PAID_EXPR, '$approvedHalalas'] } } } },
  ]);
  return t ? { count: t.count, approvedHalalas: t.approved, paidHalalas: t.paid } : null;
}

/**
 * F8 [SUS §13; FIN §7 أ; DECISIONS §30 Q15]: how much of an invoice Finance has collected — what Sustainability shows
 * beside an initiative's approved revenue. The amounts and state only; the receipts, proofs and payer stay in Finance.
 */
export async function collectionForShare(invoiceIds: readonly unknown[]): Promise<Map<string, { collectedHalalas: number; remainingHalalas: number; stateAr: string }>> {
  const ids = [...new Set(invoiceIds.filter(Boolean).map(String))].filter((id) => /^[0-9a-f]{24}$/i.test(id));
  if (!ids.length) return new Map();
  const rows = await Invoice.find({ _id: { $in: ids }, deletedAt: null, ...ISSUED }).select('collectedHalalas remainingHalalas collectionState').lean();
  return new Map(rows.map((i) => [String(i._id), { collectedHalalas: i.collectedHalalas ?? 0, remainingHalalas: i.remainingHalalas ?? 0, stateAr: COLLECTION_STATE_AR[i.collectionState as keyof typeof COLLECTION_STATE_AR] ?? '' }]));
}
