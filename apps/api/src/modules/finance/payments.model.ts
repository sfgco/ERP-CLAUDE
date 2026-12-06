import { Schema, model, type InferSchemaType } from 'mongoose';
import { FIN_CUSTODY_STATES, FIN_SOURCE_TYPES } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * The payments ledger [FIN §6 ب «المدفوعات والمستحقات»; DECISIONS §29 Q8] — append-only. Every payment Finance makes
 * on any source is one row here, numbered `PMT-YYYY-#####`; a partial payment is its own row; a mistake is undone by
 * a reversal row that names the row it reverses — a row is never edited or deleted (golden rule 3). «ربط كل دفعة
 * بالفاتورة الأصلية لمنع تكرار السداد» [FIN §13]: the row carries its file and the source's own number.
 */
const finPaymentSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    caseId: { type: oid, ref: 'FinCase', required: true, index: true },
    sourceType: { type: String, enum: FIN_SOURCE_TYPES, required: true },
    sourceId: { type: String, required: true },
    /** Snapshots for the ledger's own list and search (the file keeps the live values). */
    sourceNumber: { type: String, required: true },
    departmentCode: { type: String, default: '' },
    payeeName: { type: String, default: '' },
    supplierInvoiceNumber: { type: String, default: '' },
    kind: { type: String, enum: ['payment', 'reversal'], required: true },
    /** Always positive; a reversal takes it back. */
    amountHalalas: { type: Number, required: true, min: 1 },
    /** «تاريخ السداد الفعلي» — a Riyadh day. */
    paidAt: { type: String, required: true },
    /** «طريقة الدفع»; empty only on a payment the source recorded before the ledger existed. */
    method: { type: String, default: '' },
    reference: { type: String, default: '' },
    /** A label of `finance.payingAccounts` — never an IBAN (Q8). */
    payingAccountCode: { type: String, default: '' },
    payingAccountAr: { type: String, default: '' },
    proofAttachmentId: { type: oid, ref: 'Attachment' },
    note: { type: String, default: '' },
    /** P4 «دفعة مقدمة للمورد» [DECISIONS §31 Q13]: paid before anything was accepted on the purchase order — and why. */
    advance: { reason: { type: String } },
    reverses: { paymentId: { type: oid, ref: 'FinPayment' }, number: String, reason: String },
    /** Recorded on the source's own page before the ledger took the payments over: adopted once, as it was. */
    adopted: { type: Boolean, default: false },
    byUserId: { type: oid, ref: 'User' },
    byName: { type: String, default: '' },
    at: { type: Date, required: true },
  },
  { timestamps: false },
);
// A payment is reversed once; a source's own payment is adopted once.
finPaymentSchema.index({ 'reverses.paymentId': 1 }, { unique: true, partialFilterExpression: { kind: 'reversal' } });
finPaymentSchema.index({ caseId: 1, adopted: 1 }, { unique: true, partialFilterExpression: { adopted: true } });
finPaymentSchema.index({ paidAt: -1, at: -1 });
export type FinPaymentDoc = InferSchemaType<typeof finPaymentSchema>;
export const FinPayment = model('FinPayment', finPaymentSchema);

/**
 * «عهدة» [FIN §3 «نوع الطلب», §11 «مطالبات الموظفين»; DECISIONS §29 Q13]: money handed to an employee, not yet an
 * expense. Opened when its request is paid; reduced by the department's later invoices marked «تُسدَّد من العهدة» when
 * Finance approves them, and by what the employee hands back. It is known by its request's number (Q22). Not HR's
 * custody register of devices (DECISIONS §11 item 8) — a different thing.
 */
const finCustodySchema = new Schema(
  {
    requestId: { type: oid, ref: 'FinRequest', required: true, unique: true },
    number: { type: String, required: true },
    departmentId: { type: oid, ref: 'Department', required: true, index: true },
    departmentCode: { type: String, default: '' },
    holderEmployeeId: { type: oid, ref: 'Employee' },
    holderName: { type: String, default: '' },
    purpose: { type: String, default: '' },
    amountHalalas: { type: Number, required: true },
    settledHalalas: { type: Number, default: 0 },
    returnedHalalas: { type: Number, default: 0 },
    state: { type: String, enum: FIN_CUSTODY_STATES, default: 'open', index: true },
    openedAt: { type: Date, required: true },
    /** The settlement deadline — only while `finance.custodySettleWithinDays` has a value (Q13). */
    dueAt: { type: Date, default: null },
    overdueNotifiedAt: { type: Date, default: null },
    settledAt: { type: Date, default: null },
  },
  { timestamps: true },
);
export type FinCustodyDoc = InferSchemaType<typeof finCustodySchema>;
export const FinCustody = model('FinCustody', finCustodySchema);

/** What happened to a custody — append-only. */
const finCustodyEventSchema = new Schema(
  {
    custodyId: { type: oid, ref: 'FinCustody', required: true, index: true },
    type: { type: String, enum: ['opened', 'increased', 'decreased', 'settled_by_request', 'returned', 'closed'], required: true },
    amountHalalas: { type: Number, default: 0 },
    /** The invoice settled from it, or the payment that handed the money over. */
    refNumber: { type: String, default: '' },
    refId: { type: String, default: '' },
    proofAttachmentId: { type: oid, ref: 'Attachment' },
    day: { type: String, default: '' },
    note: { type: String, default: '' },
    byUserId: { type: oid, ref: 'User' },
    byName: { type: String, default: '' },
    at: { type: Date, required: true },
  },
  { timestamps: false },
);
export const FinCustodyEvent = model('FinCustodyEvent', finCustodyEventSchema);
