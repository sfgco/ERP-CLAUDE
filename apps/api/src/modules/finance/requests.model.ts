import { Schema, model, type InferSchemaType } from 'mongoose';
import { FIN_ATTACHMENT_KINDS, FIN_PAYEE_KINDS, FIN_PRIORITIES, FIN_REQUEST_STATES, FIN_STATEMENT_PERIODS, FIN_STATEMENT_STATES } from '@eayni/shared';

/**
 * The department financial request [FIN §3, §5; DECISIONS §29]. One record from the draft to the archive: it keeps its
 * number, attachments and approval log when it moves to Finance (golden rule 6). The figures here are «حسب الفاتورة»,
 * typed by the department (Q6); Finance's verified figures live on its own file (F2), never in these fields.
 * Days (`invoiceDate`, `dueDate`) are Riyadh calendar days, `YYYY-MM-DD`.
 */
const oid = Schema.Types.ObjectId;
const finRequestSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    departmentId: { type: oid, ref: 'Department', required: true, index: true },
    /** «مقدم الطلب»: who prepared it — the department manager or a delegate (Q5). */
    requesterUserId: { type: oid, ref: 'User', required: true, index: true },
    // F2: the delegates who answered «طلب استكمال» keep following the request they answered (Q5).
    answeredByUserIds: { type: [oid], default: [] },
    sentByUserId: { type: oid, ref: 'User' },
    sentAt: { type: Date },
    typeCode: { type: String },
    supplier: {
      partyId: { type: oid, ref: 'Party' },
      /** A supplier Finance has not added to the party master yet (Q9). */
      proposed: { name: String, normalizedName: String, vatNumber: String, crNumber: String },
      nameSnapshot: { type: String, default: '' },
    },
    payee: {
      kind: { type: String, enum: FIN_PAYEE_KINDS, default: 'supplier' },
      employeeId: { type: oid },
      nameSnapshot: { type: String, default: '' },
    },
    supplierInvoiceNumber: { type: String, default: '' },
    invoiceNumberNorm: { type: String, default: '' },
    invoiceDate: { type: String },
    dueDate: { type: String },
    description: { type: String, default: '' },
    claimed: { netHalalas: Number, vatRateBp: Number, vatHalalas: Number, totalHalalas: Number },
    /** «المشروع أو العقد»: a link to another module's record; the label is what the sender saw when linking. */
    projectRef: { type: { type: String }, id: String, label: String },
    costCentreId: { type: oid, ref: 'FinCostCentre' },
    /** F3 «تُسدَّد من العهدة» (Q13): the open custody of the department this invoice was paid from. */
    custodyId: { type: oid, ref: 'FinCustody' },
    attachments: [{ _id: false, attachmentId: { type: oid, ref: 'Attachment', required: true }, kind: { type: String, enum: FIN_ATTACHMENT_KINDS, required: true }, addedByUserId: { type: oid }, addedAt: Date }],
    priority: { type: String, enum: FIN_PRIORITIES, default: 'normal' },
    notes: { type: String, default: '' },
    statementId: { type: oid, ref: 'FinStatement', index: true },
    /** «نفس المورد ونفس المبلغ»: what the sender was shown and why they went on [FIN §13]. */
    duplicate: { matchIds: [{ type: oid }], confirmedReason: String },
    /** Supplier + normalised invoice number while the request is live — the database refuses a second one [FIN §4]. */
    dupKey: { type: String },
    /** The supplier as compared for duplicates (`p:<partyId>` or `n:<normalised name>`), set when the request is sent. */
    supplierKey: { type: String, index: true },
    flags: { type: [String], default: [] },
    lateReason: { type: String },
    withdrawal: { reason: String, at: Date, byUserId: { type: oid } },
    /**
     * Procurement P4 [PRC §6; DECISIONS §31 Q13–Q15]: the purchase order this supplier invoice was raised from
     * (`raised`) or linked to, the receipts it covers, Procurement's notes and the match as it stood when it was sent.
     */
    purchaseRef: {
      type: new Schema(
        {
          orderId: { type: oid, ref: 'PrcOrder' },
          orderNumber: String,
          sourceType: String,
          sourceId: { type: oid },
          sourceNumber: String,
          raised: { type: Boolean, default: false },
          receiptIds: { type: [oid], default: [] },
          notes: { type: String, default: '' },
          unmatchedReason: { type: String, default: '' },
          matchedAtSend: { type: Boolean, default: null },
          matchStateAtSend: { type: String, default: null },
          differencesAtSend: { type: [String], default: [] },
          linkedByUserId: { type: oid },
          linkedAt: Date,
        },
        { _id: false },
      ),
      default: null,
    },
    state: { type: String, enum: FIN_REQUEST_STATES, required: true, index: true },
    stateEnteredAt: { type: Date, required: true },
    dueAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
finRequestSchema.index({ dupKey: 1 }, { unique: true, partialFilterExpression: { dupKey: { $type: 'string' } } });
finRequestSchema.index({ departmentId: 1, state: 1, createdAt: -1 });
finRequestSchema.index({ departmentId: 1, invoiceDate: 1 });
finRequestSchema.index({ 'purchaseRef.orderId': 1 }, { sparse: true });
export type FinRequestDoc = InferSchemaType<typeof finRequestSchema>;
// «الطلبات الواقفة» reads by state and the time it entered it [INSIGHTS_PLAN §3.5].
finRequestSchema.index({ state: 1, stateEnteredAt: 1 });
export const FinRequest = model('FinRequest', finRequestSchema);

/** «مع الاحتفاظ بسجل التعديلات» [FIN §5] — append-only; the state changes themselves are the core stage log. */
const finRequestEventSchema = new Schema(
  {
    requestId: { type: oid, ref: 'FinRequest', required: true, index: true },
    type: { type: String, required: true },
    fields: { type: [String], default: [] },
    note: { type: String },
    byUserId: { type: oid, ref: 'User' },
    byName: { type: String },
    at: { type: Date, required: true },
  },
  { timestamps: false },
);
export const FinRequestEvent = model('FinRequestEvent', finRequestEventSchema);

/** «كشف فواتير مجمع» [FIN §4 ب]: count and total are computed from the member requests, never stored as typed values. */
const finStatementSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    departmentId: { type: oid, ref: 'Department', required: true, index: true },
    periodType: { type: String, enum: FIN_STATEMENT_PERIODS, required: true },
    from: { type: String, required: true },
    to: { type: String, required: true },
    /** «مسؤول الرفع». */
    uploaderUserId: { type: oid, ref: 'User', required: true },
    fileAttachmentId: { type: oid, ref: 'Attachment' },
    notes: { type: String, default: '' },
    declaredEmpty: { type: Boolean, default: false },
    state: { type: String, enum: FIN_STATEMENT_STATES, required: true, default: 'draft', index: true },
    sentAt: { type: Date },
    sentByUserId: { type: oid, ref: 'User' },
    completedAt: { type: Date },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
// One statement per department and period.
finStatementSchema.index({ departmentId: 1, periodType: 1, from: 1 }, { unique: true, partialFilterExpression: { deletedAt: null } });
export type FinStatementDoc = InferSchemaType<typeof finStatementSchema>;
export const FinStatement = model('FinStatement', finStatementSchema);

/** «الموظف المفوض» [FIN §12; Q5]. A row is never edited: ending a delegation stamps `revokedAt`. */
const finDelegateSchema = new Schema(
  {
    departmentId: { type: oid, ref: 'Department', required: true, index: true },
    userId: { type: oid, ref: 'User', required: true, index: true },
    byUserId: { type: oid, ref: 'User', required: true },
    from: { type: Date, required: true },
    until: { type: String },
    revokedAt: { type: Date, default: null },
    revokedByUserId: { type: oid, ref: 'User' },
  },
  { timestamps: true },
);
export type FinDelegateDoc = InferSchemaType<typeof finDelegateSchema>;
export const FinDelegate = model('FinDelegate', finDelegateSchema);

/** «مركز التكلفة» [FIN §3; Q7]: a Finance list; `externalCode` waits for the accounting program (Q1). */
const finCostCentreSchema = new Schema(
  {
    code: { type: String, required: true, unique: true },
    nameAr: { type: String, required: true },
    departmentId: { type: oid, ref: 'Department' },
    externalCode: { type: String, default: '' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export type FinCostCentreDoc = InferSchemaType<typeof finCostCentreSchema>;
export const FinCostCentre = model('FinCostCentre', finCostCentreSchema);
