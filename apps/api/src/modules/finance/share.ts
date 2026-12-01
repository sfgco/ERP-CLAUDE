import { Types } from 'mongoose';
import { COLLECTION_STATE_AR } from '@eayni/shared';
import { Invoice } from './invoices.model';

/**
 * What Finance lets Customer Service see of a customer's invoices [CS §6.6 «آخر فاتورة وحالتها»; DECISIONS §27 Q3]:
 * number, issue and due dates, total and collection state. Lines, payments, the legal snapshot, tax data and the ZATCA
 * record stay in Finance. Called by `modules/cs` only, after its policy check.
 */
export async function lastInvoiceForShare(customerId: unknown) {
  const i = await Invoice.findOne({ customerId, deletedAt: null }).sort({ issueDateTime: -1 }).lean();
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
  const i = await Invoice.findOne({ _id: invoiceId, customerId, deletedAt: null }).select('number pdfAttachmentId').lean();
  return i ? { number: i.number, attachmentIds: i.pdfAttachmentId ? [String(i.pdfAttachmentId)] : [] } : null;
}

/** The latest invoice issued to each customer — «فاتورة صادرة» counts as activity [CS §6.2; DECISIONS §27 Q8]. */
export async function invoiceActivity(customerIds: readonly unknown[]): Promise<{ customerId: string; at: Date; kind: 'invoice' }[]> {
  if (!customerIds.length) return [];
  // `aggregate` does not cast like `find`: the ids must be ObjectIds.
  customerIds = customerIds.map((id) => new Types.ObjectId(String(id)));
  const rows = await Invoice.aggregate<{ _id: unknown; at: Date }>([{ $match: { customerId: { $in: customerIds }, deletedAt: null } }, { $group: { _id: '$customerId', at: { $max: '$issueDateTime' } } }]);
  return rows.map((r) => ({ customerId: String(r._id), at: r.at, kind: 'invoice' as const }));
}
