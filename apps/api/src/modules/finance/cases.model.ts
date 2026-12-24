import { Schema, model, type InferSchemaType } from 'mongoose';
import { FIN_CASE_KINDS, FIN_REQUEST_STATES, FIN_SOURCE_TYPES } from '@eayni/shared';

/**
 * Finance's own file over one source record [FIN §11 «قاعدة أساسية», §5; DECISIONS §29 Q2]. It is not a second request:
 * no number of its own (shown and searched by the source's number) and no state of its own (`finState` is the FIN §5
 * name of the source's state, copied when the source changes — for filters and cards only). One file per source record.
 * What Finance itself knows lives here and nowhere else: the verified figures, the classification, the approval steps.
 */
const oid = Schema.Types.ObjectId;
const lineSchema = new Schema(
  {
    expenseTypeCode: { type: String, required: true },
    costCentreId: { type: oid, ref: 'FinCostCentre' },
    taxCategory: { type: String, required: true },
    /** «ضريبة قابلة للاسترداد» (Q6, provisional). */
    vatRecoverable: { type: Boolean, default: true },
    netHalalas: { type: Number, required: true },
    vatHalalas: { type: Number, required: true },
    description: { type: String, default: '' },
    /** The account of the cooperative's accounting program — empty until it is named (Q1). */
    externalAccountCode: { type: String, default: '' },
  },
  { _id: false },
);
const finCaseSchema = new Schema(
  {
    sourceType: { type: String, enum: FIN_SOURCE_TYPES, required: true },
    sourceId: { type: String, required: true },
    /** The source's own number — the only number a case is known by (Q22). */
    number: { type: String, required: true, index: true },
    departmentCode: { type: String, default: '' },
    departmentId: { type: oid, ref: 'Department' },
    kind: { type: String, enum: FIN_CASE_KINDS, required: true },
    title: { type: String, default: '' },
    /** Mirror of the source: its own state and label, and the FIN §5 state Finance reads it as. */
    state: { type: String, default: '' },
    stateAr: { type: String, default: '' },
    finState: { type: String, enum: FIN_REQUEST_STATES, required: true, index: true },
    priority: { type: String, default: 'normal' },
    receivedAt: { type: Date, required: true },
    sourceUpdatedAt: { type: Date },
    /** The amount the source carries (the department's figures, the payroll total, the quote) — never typed here. */
    sourceAmountHalalas: { type: Number, default: null },
    payee: { kind: { type: String, default: 'supplier' }, partyId: { type: oid }, employeeId: { type: oid }, name: { type: String, default: '' } },
    supplierInvoiceNumber: { type: String, default: '' },
    dueDate: { type: String, default: null },
    /** Who raised, prepared, sent or owns the source — they never take a Finance step on it [FIN §12]. */
    creatorUserIds: { type: [String], default: [] },
    /** Whether Finance types the figures (`entered`) or reads them from the source (`source`: payroll, settlement, advance). */
    figuresFrom: { type: String, enum: ['entered', 'source'], default: 'entered' },
    /** «أرقام المالية» (Q6): the only figures that count in the register, the dues and the reports. */
    figures: { netHalalas: Number, vatHalalas: Number, totalHalalas: Number, enteredByUserId: { type: oid }, enteredByName: String, at: Date, differenceReason: String },
    lines: { type: [lineSchema], default: [] },
    reviewerUserId: { type: oid, ref: 'User' },
    reviewerName: { type: String, default: '' },
    approval: {
      /** The role the authority matrix named when the case was sent for approval; empty while the matrix is empty. */
      requiredRole: { type: String, default: '' },
      unset: { type: Boolean, default: true },
      steps: [{ _id: false, role: String, byUserId: { type: oid }, byName: String, at: Date, decision: String, note: String }],
    },
    approvedHalalas: { type: Number, default: null },
    approvedByUserId: { type: oid },
    approvedAt: { type: Date },
    /** Read copy of the payments ledger (F3): payments less reversals. Changed only together with a ledger row. */
    paidHalalas: { type: Number, default: 0 },
    lastPaidAt: { type: String, default: null },
    /** «تُسدَّد من العهدة» (Q13): the custody this invoice is settled from, and what was settled when it was approved. */
    custody: { custodyId: { type: oid, ref: 'FinCustody' }, number: String, settledHalalas: { type: Number, default: 0 } },
    /** «المشروع أو العقد» of the source, as a label (the source keeps the link). */
    projectLabel: { type: String, default: '' },
    /** The record «المشروع أو العقد» links to — a link, never a copy (Q7). */
    projectRef: { type: { type: String, default: '' }, id: { type: String, default: '' } },
    /** «نوع الطلب» of a department request (a custody is not an expense — Q13). */
    requestTypeCode: { type: String, default: '' },
    /** Due alerts already sent: the offsets told, and the one notice after the date passed [FIN §13]. */
    dueAlertsSent: { type: [Number], default: [] },
    overdueNotifiedAt: { type: Date, default: null },
    flags: { type: [String], default: [] },
    reviewDueAt: { type: Date, default: null },
    lateNotifiedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    /**
     * FLW-3: mirror of the port's `sourceClosed` — the source's own closing (transition, event, time); null while open.
     * Finance closes its approval-only file from it, and retries from it if a closing failed.
     */
    sourceClosed: { type: new Schema({ event: String, transition: String, at: Date }, { _id: false }), default: null },
  },
  { timestamps: true },
);
finCaseSchema.index({ sourceType: 1, sourceId: 1 }, { unique: true });
finCaseSchema.index({ finState: 1, receivedAt: -1 });
finCaseSchema.index({ departmentCode: 1, receivedAt: -1 });
finCaseSchema.index({ kind: 1, approvedAt: -1 });
export type FinCaseDoc = InferSchemaType<typeof finCaseSchema>;
export const FinCase = model('FinCase', finCaseSchema);

/** What Finance did on its file — append-only; the stage log stays on the source record. */
const finCaseEventSchema = new Schema(
  {
    caseId: { type: oid, ref: 'FinCase', required: true, index: true },
    type: { type: String, required: true },
    byUserId: { type: oid },
    byName: { type: String, default: '' },
    at: { type: Date, required: true },
    note: { type: String, default: '' },
    data: { type: Schema.Types.Mixed },
  },
  { timestamps: false },
);
export const FinCaseEvent = model('FinCaseEvent', finCaseEventSchema);

/** «طلب استكمال» and its answer on a department request — append-only [FIN §5, §15 step 4]. */
const finCompletionSchema = new Schema(
  {
    requestId: { type: oid, ref: 'FinRequest', required: true, index: true },
    kind: { type: String, enum: ['request', 'answer'], required: true },
    text: { type: String, required: true },
    attachmentIds: { type: [oid], default: [] },
    byUserId: { type: oid, required: true },
    byName: { type: String, default: '' },
    at: { type: Date, required: true },
  },
  { timestamps: false },
);
export const FinCompletion = model('FinCompletion', finCompletionSchema);

/** Watermark of the last read of each source (the Operations method, DECISIONS §28 Q1). */
const finSyncStateSchema = new Schema({ sourceType: { type: String, required: true, unique: true }, since: Date, at: Date });
export const FinSyncState = model('FinSyncState', finSyncStateSchema);
