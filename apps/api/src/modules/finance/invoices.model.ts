import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { COLLECTION_STATES, INVOICE_DOC_TYPES, INVOICE_ISSUERS, INVOICE_KINDS, INVOICE_SOURCES, INVOICE_STATUSES, PAYMENT_METHODS, ZATCA_STATES } from '@eayni/shared';

/**
 * Invoice register — owned by Finance from day one (DECISIONS §20 Q14) [SAL §7.3, FIN §7, §10].
 * Q4 option A: Finance records the invoice issued in the current accounting system against an approved sales order
 * (several invoices per order, their sum ≤ the order total) or a periodic contract (per period / per completed schedule
 * entries); lines, customer and totals are prefilled from the source (no re-entry, FIN §7) and Finance records the
 * issued invoice's actual figures — a difference from the prefilled ones carries a reason that Sales sees (S3 fix 1).
 * Every ZATCA field is stored (golden rule 8); no signing or XML until the route is decided. Payments are append-only;
 * the collection state is derived.
 *
 * Phase 2 (F5, DECISIONS §30 Q1, Q2): the same record is first a draft («مسودة فاتورة») prepared from its source, with no
 * `INV` number and no ZATCA sequence; issuing it in the current program and recording the program's number gives both.
 * A draft may be discarded with a reason (it stays, numberless); an issued invoice is never edited or deleted. `issuer`
 * says who issued it, so phase 3 can make this system the issuer without a second record.
 */
const invoiceSchema = new Schema(
  {
    /** Given at issue; a draft has none (Q2). */
    number: { type: String },
    status: { type: String, enum: INVOICE_STATUSES, default: 'issued', index: true },
    issuer: { type: String, enum: INVOICE_ISSUERS, default: 'external_program' },
    docType: { type: String, enum: INVOICE_DOC_TYPES, default: 'invoice', index: true },
    kind: { type: String, enum: INVOICE_KINDS, default: 'tax' },
    /** The program's own number — required once issued while the program is the issuer (Q1). */
    externalNumber: { type: String },
    source: { type: String, enum: INVOICE_SOURCES, required: true },
    /** The source record named by type, id and number (initiative revenue, «أخرى»; orders and contracts keep their ids below). */
    sourceRef: { type: { type: String }, id: Schema.Types.ObjectId, number: String },
    /** «أخرى»: why there is no source, and the Finance manager's approval before issue (Q3). */
    otherReason: { type: String },
    otherApproval: { byUserId: Schema.Types.ObjectId, byName: String, at: Date, decision: { type: String, enum: ['approved', 'rejected'] }, note: String },
    /** The operations jobs whose weights gave quantities on this invoice (one job is invoiced once). */
    opsJobIds: { type: [Schema.Types.ObjectId], default: [], index: true },
    /** Number of the order / contract the invoice was registered against (display only; the id is the link). */
    sourceNumber: { type: String },
    salesOrderId: { type: Schema.Types.ObjectId, ref: 'SalesOrder', index: true },
    contractId: { type: Schema.Types.ObjectId, ref: 'SalesContract', index: true },
    /** Contract invoices: the invoiced period and the schedule entries it covers (each entry is invoiced once). */
    periodFrom: { type: Date },
    periodTo: { type: Date },
    scheduleEntryIds: { type: [Schema.Types.ObjectId], default: [] },
    /** The CRM customer; an initiative's entity may be billed through its party only (SusEntity → Party). */
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', index: true },
    partyId: { type: Schema.Types.ObjectId, ref: 'Party', index: true },
    salesOwnerUserId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    /** The Sales service the invoice belongs to, snapshot at registration (KPI filter «نوع الخدمة», SAL §11.2). */
    serviceType: { type: String, index: true },
    salesDepartmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    issueDateTime: { type: Date, index: true },
    dueDate: { type: Date, index: true },
    /** «تاريخ التوريد» (the owner's layout, FINANCE_PLAN §12). */
    supplyDate: { type: Date },
    /** Snapshot of the customer's legal data at issue time (FIN §7 content). */
    customer: {
      nameAr: String,
      legalNameAr: String,
      vatNumber: String,
      crNumber: String,
      nationalAddress: String,
      phone: String,
    },
    /** «البيانات الرسمية للجمعية» frozen when the invoice is recorded (Q10); empty while the Finance manager has not entered them. */
    seller: {
      legalNameAr: String,
      legalNameEn: String,
      vatNumber: String,
      crNumber: String,
      nationalAddress: String,
      phone: String,
      email: String,
    },
    lines: {
      type: [
        new Schema(
          {
            /** Price-list item, kept so KPIs group tons and price per material (SAL §11, DECISIONS §20 change 6). */
            itemId: Schema.Types.ObjectId,
            productCode: String,
            descriptionAr: String,
            unit: String,
            quantity: Number,
            unitPriceHalalas: Number,
            lineTotalHalalas: Number,
            vatRateBp: Number,
            vatHalalas: Number,
            taxCategory: String,
            opsJobId: Schema.Types.ObjectId,
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    subtotalHalalas: { type: Number, required: true },
    vatTotalHalalas: { type: Number, required: true },
    totalHalalas: { type: Number, required: true },
    /** Drafts: what the source would still allow when the draft was prepared (an order's remainder); checked again at issue. */
    sourceRemainingHalalas: { type: Number },
    /** What the order / contract said before Finance entered the issued invoice's actual figures. */
    prefilled: {
      subtotalHalalas: Number,
      vatTotalHalalas: Number,
      totalHalalas: Number,
    },
    /** Set when the actual total differs from the prefilled one; the reason is audited and shown to Sales. */
    difference: {
      halalas: Number,
      reason: String,
      byUserId: Schema.Types.ObjectId,
    },
    collectedHalalas: { type: Number, default: 0 },
    remainingHalalas: { type: Number, required: true },
    collectionState: { type: String, enum: COLLECTION_STATES, default: 'due', index: true },
    payments: {
      type: [
        new Schema({
          amountHalalas: { type: Number, required: true },
          paidAt: { type: Date, required: true },
          method: { type: String, enum: PAYMENT_METHODS, required: true },
          reference: String,
          proofAttachmentId: Schema.Types.ObjectId,
          byUserId: Schema.Types.ObjectId,
          at: { type: Date, default: () => new Date() },
          /** F6: a read copy of the receipts ledger — the receipt this row mirrors (DECISIONS §30 Q5, Q18). */
          receiptId: Schema.Types.ObjectId,
          receiptNumber: String,
        }),
      ],
      default: [],
    },
    /**
     * F7 [DECISIONS §30 Q7] — a note names the invoice it corrects; its reason, and the manager's approval before issue
     * (`otherApproval` serves both «أخرى» and notes: a Finance manager who did not prepare it).
     */
    originalInvoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', index: true },
    originalNumber: String,
    originalExternalNumber: String,
    noteReason: String,
    /**
     * Adjustments other than cash on this invoice, append-only: a credit note that reduced what remained, or a customer
     * credit set against it. `remainingHalalas = total − collected − Σ adjustments`.
     */
    adjustments: {
      type: [new Schema({ type: { type: String, enum: ['credit_note', 'credit_applied'] }, noteId: Schema.Types.ObjectId, noteNumber: String, amountHalalas: Number, at: Date, byUserId: Schema.Types.ObjectId }, { _id: false })],
      default: [],
    },
    /** A credit note above what remained: the customer's credit, set against another invoice or refunded (Q7). */
    creditAvailableHalalas: { type: Number },
    creditApplications: {
      type: [new Schema({ invoiceId: Schema.Types.ObjectId, number: String, externalNumber: String, amountHalalas: Number, at: Date, byUserId: Schema.Types.ObjectId, byName: String }, { _id: false })],
      default: [],
    },
    /** The refund of a customer credit through the payments ledger: requested here, approved and paid as `customer_refund`. */
    refund: {
      requestedHalalas: Number,
      note: String,
      requestedByUserId: Schema.Types.ObjectId,
      requestedAt: Date,
      decision: { type: String, enum: ['approved', 'rejected'] },
      decidedByUserId: Schema.Types.ObjectId,
      decidedAt: Date,
      reason: String,
      paidHalalas: { type: Number, default: 0 },
      paidAt: String,
    },
    /** F6 [Q12]: the due-soon offsets already notified, so each notice is sent once. */
    dueSoonNotifiedDays: { type: [Number], default: [] },
    /** ZATCA readiness [FIN §10]: stored from day one; the integration fills them in Finance phase 3. */
    zatca: {
      /** Given at issue with the number (Q2). */
      uuid: { type: String },
      sequence: { type: Number },
      state: { type: String, enum: ZATCA_STATES, default: 'pending' },
      qr: String,
      xml: String,
      response: Schema.Types.Mixed,
      error: String,
      submittedAt: Date,
    },
    pdfAttachmentId: { type: Schema.Types.ObjectId },
    notes: { type: String },
    overdueNotifiedAt: { type: Date },
    /** Who recorded the issued invoice. */
    issuedByUserId: { type: Schema.Types.ObjectId },
    /** Who prepared the draft (the one-call registration prepares and issues at once). */
    preparedByUserId: { type: Schema.Types.ObjectId },
    discarded: { reason: String, byUserId: Schema.Types.ObjectId, byName: String, at: Date },
    /** «إرسال للعميل» [Q11]: every send is logged; `state` is the e-mail's own («مسوّدة لم تُرسل» until confirmed). */
    sendLog: {
      type: [
        new Schema(
          { at: Date, to: [String], byUserId: Schema.Types.ObjectId, byName: String, emailMessageId: Schema.Types.ObjectId, note: String },
          { _id: false },
        ),
      ],
      default: [],
    },
    /** Append-only history of the record: prepared, edited, approved («أخرى»), issued, discarded, sent. */
    history: {
      type: [new Schema({ at: Date, type: String, byUserId: Schema.Types.ObjectId, byName: String, note: String }, { _id: false })],
      default: [],
    },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
// Unique once given: drafts carry neither number (Q2), so the indexes are partial (plan §2.1 item 5).
invoiceSchema.index({ number: 1 }, { unique: true, partialFilterExpression: { number: { $type: 'string' } } });
invoiceSchema.index({ externalNumber: 1 }, { unique: true, partialFilterExpression: { externalNumber: { $type: 'string' } } });
// One finished operations job is invoiced once (its weights), whatever draft reaches issue first.
invoiceSchema.index({ opsJobIds: 1, status: 1 }, { unique: true, partialFilterExpression: { status: 'issued', 'opsJobIds.0': { $exists: true } } });
type InvoiceRaw = InferSchemaType<typeof invoiceSchema>;
/**
 * The record as every reader of revenue and collection sees it: an issued invoice always carries its number, the
 * program's number, its dates and its customer. Drafts (no number yet, Q2) are written and read only by the draft code,
 * and every other reader filters with `ISSUED`, so the type states what an issued record holds.
 */
export type InvoiceDoc = Omit<InvoiceRaw, 'number' | 'externalNumber' | 'issueDateTime' | 'dueDate' | 'customerId'> & {
  number: string;
  externalNumber: string;
  issueDateTime: Date;
  dueDate: Date;
  customerId: Types.ObjectId;
};
/** Every reader of revenue, collection and the customer's file reads issued records only — a draft is not an invoice yet. */
export const ISSUED = { status: { $nin: ['draft', 'discarded'] } } as const;
export const Invoice = model<InvoiceDoc>('Invoice', invoiceSchema as unknown as Schema<InvoiceDoc>);
