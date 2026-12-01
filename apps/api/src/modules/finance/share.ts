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
