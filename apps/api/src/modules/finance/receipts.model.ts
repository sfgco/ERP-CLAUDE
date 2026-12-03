import { Schema, model, type InferSchemaType } from 'mongoose';
import { FIN_RECEIPT_KINDS, FIN_RECEIPT_TARGETS, PAYMENT_METHODS } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * «سندات القبض» — the receipts ledger [FIN §7 أ «المبلغ المحصل»; DECISIONS §30 Q5, Q6, Q18], append-only, beside the
 * payments ledger of phase 1. One row per receipt `RCT-YYYY-#####`, settled against one customer's issued invoices
 * (every halala allocated — no unallocated advance, «مؤقت»). A mistake is undone by a reversal row that names the row it
 * reverses; a row is never edited or deleted (golden rule 3). The invoice keeps a read copy (`payments[]`,
 * `collectedHalalas`) written in the same transaction.
 */
const allocationSchema = new Schema(
  {
    targetType: { type: String, enum: FIN_RECEIPT_TARGETS, required: true },
    targetId: { type: oid, required: true },
    /** The target's own numbers, kept for the ledger's list and search. */
    number: { type: String, default: '' },
    externalNumber: { type: String, default: '' },
    amountHalalas: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);
const finReceiptSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    kind: { type: String, enum: FIN_RECEIPT_KINDS, required: true },
    customerId: { type: oid, index: true },
    partyId: { type: oid },
    payerName: { type: String, default: '' },
    /** Always positive; a reversal takes it back. */
    amountHalalas: { type: Number, required: true, min: 1 },
    /** The day the money arrived — a Riyadh day `YYYY-MM-DD`. */
    receivedAt: { type: String, required: true, index: true },
    /** Empty only on a row adopted from a phase-0 invoice that had no method. */
    method: { type: String, enum: [...PAYMENT_METHODS, ''], default: '' },
    reference: { type: String, default: '' },
    proofAttachmentId: { type: oid, ref: 'Attachment' },
    /** A label of `finance.payingAccounts` — never an IBAN (Q5). */
    accountCode: { type: String, default: '' },
    accountAr: { type: String, default: '' },
    allocations: { type: [allocationSchema], default: [] },
    /** F7 [DECISIONS §30 Q9]: a donation — the donor party or «متبرع غير مسمى», its purpose, and the initiative it is for (optional). */
    donation: { donorPartyId: { type: oid, ref: 'Party' }, donorName: String, purpose: String, initiativeId: { type: oid }, initiativeLabel: String },
    notes: { type: String, default: '' },
    reverses: { receiptId: { type: oid, ref: 'FinReceipt' }, number: String, reason: String },
    /** Q18: adopted once from a collection recorded inside a phase-0 invoice; `index` is its row on the invoice. */
    adopted: { invoiceId: { type: oid }, index: Number },
    byUserId: { type: oid, ref: 'User' },
    byName: { type: String, default: '' },
    at: { type: Date, required: true },
  },
  { timestamps: false },
);
finReceiptSchema.index({ 'reverses.receiptId': 1 }, { unique: true, partialFilterExpression: { kind: 'reversal' } });
finReceiptSchema.index({ 'adopted.invoiceId': 1, 'adopted.index': 1 }, { unique: true, partialFilterExpression: { 'adopted.invoiceId': { $exists: true } } });
finReceiptSchema.index({ 'allocations.targetId': 1 });
finReceiptSchema.index({ receivedAt: -1, at: -1 });
export type FinReceiptDoc = InferSchemaType<typeof finReceiptSchema>;
export const FinReceipt = model('FinReceipt', finReceiptSchema);
