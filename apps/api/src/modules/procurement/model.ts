import { Schema, model, type InferSchemaType } from 'mongoose';
import { FIN_PROJECT_REF_TYPES, PRC_PHASES, PRC_PRIORITIES, PRC_REQUEST_STATES, PRC_SOURCE_TYPES, SALES_SERVICE_TYPES } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * «طلب الشراء» [PRC §2; docs/PRC_PLAN.md §3.1]. One record from the department's draft to the receipt: it keeps its
 * `PRQ-…` number, attachments and stage log while it moves between the department, Procurement and Finance (FIN §11).
 * A draft is the department's; «إرسال» by the department manager hands it to Procurement.
 */
const itemSchema = new Schema(
  {
    description: { type: String, required: true },
    quantity: { type: Number, required: true },
    unit: { type: String, required: true },
    specifications: { type: String },
  },
  { _id: true },
);
const stepSchema = new Schema({ reason: { type: String }, byUserId: { type: oid, ref: 'User' }, byName: { type: String }, at: { type: Date } }, { _id: false });

const prcRequestSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    /** «القسم مقدم الطلب». */
    departmentId: { type: oid, ref: 'Department', required: true, index: true },
    /** «اسم الموظف مقدم الطلب»: who prepared it (the manager or the delegate he named). */
    requesterUserId: { type: oid, ref: 'User', required: true, index: true },
    requesterName: { type: String },
    sentByUserId: { type: oid, ref: 'User' },
    sentByName: { type: String },
    sentAt: { type: Date, index: true },
    typeCode: { type: String },
    items: { type: [itemSchema], default: [] },
    /** «تاريخ الحاجة» — a Riyadh calendar day (YYYY-MM-DD). */
    neededBy: { type: String, default: null },
    priority: { type: String, enum: [...PRC_PRIORITIES, null], default: null },
    attachmentIds: { type: [oid], default: [] },
    /** «الميزانية التقديرية إن وجدت» — the requester's estimate; never summed as spending. */
    estimatedBudgetHalalas: { type: Number, default: null },
    projectRef: { type: { type: String, enum: FIN_PROJECT_REF_TYPES }, id: { type: String }, label: { type: String } },
    notes: { type: String },
    /** R7 «طلب تعاون مع موردين» [SAL §5]: the Sales service a Sales request for a supplier serves, and the Sales request. */
    salesServiceType: { type: String, enum: [...SALES_SERVICE_TYPES, null], default: null },
    salesRequestRef: { id: { type: String }, label: { type: String } },
    state: { type: String, enum: PRC_REQUEST_STATES, default: 'draft', index: true },
    stateEnteredAt: { type: Date, default: () => new Date() },
    dueAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    /** «يحتاج استكمال بيانات» [PRC §4]: who asked (Procurement → the department; Finance → Procurement) and the answer. */
    completion: {
      askedBy: { type: String, enum: ['procurement', 'finance', null], default: null },
      reason: { type: String },
      askedByUserId: { type: oid, ref: 'User' },
      askedByName: { type: String },
      askedAt: { type: Date },
      answeredAt: { type: Date },
      answerNote: { type: String },
    },
    /** Delegates who answered a completion request keep reading the request (the Finance rule, FIN §12). */
    answeredByUserIds: { type: [oid], default: [] },
    rejection: { type: stepSchema, default: undefined },
    withdrawal: { type: stepSchema, default: undefined },
    /**
     * P2 «رفع الطلبات إلى المالية» [PRC §4]: what was sent (the recommended quote, its supplier and total, the cost centre)
     * and Finance's decision on the same record (golden rule 6). The quotes themselves are Procurement's store.
     */
    finance: {
      sentAt: { type: Date, default: null },
      sentByUserId: { type: oid, ref: 'User' },
      sentByName: { type: String },
      notes: { type: String },
      costCentreId: { type: oid },
      /** Whoever entered a quote or the recommendation — none of them decides it at Finance (plan §5.3 rule 3). */
      quotePeopleIds: { type: [oid], default: undefined },
      decision: { type: String, enum: ['approved', 'rejected', null], default: null },
      approvedQuoteId: { type: oid },
      approvedHalalas: { type: Number },
      /** The supplier of the approved quote: always a party (a proposed supplier is never approved — Q8). */
      partyId: { type: oid, ref: 'Party' },
      supplierName: { type: String },
      otherQuoteReason: { type: String },
      decidedByUserId: { type: oid, ref: 'User' },
      decidedByName: { type: String },
      decidedAt: { type: Date },
      notesFinance: { type: String },
      rejectionReason: { type: String },
      completionRequest: { type: String },
    },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
prcRequestSchema.index({ departmentId: 1, state: 1 });
prcRequestSchema.index({ updatedAt: 1 });
export type PrcRequestDoc = InferSchemaType<typeof prcRequestSchema>;
// «الطلبات الواقفة» reads by state and the time it entered it [INSIGHTS_PLAN §3.5].
prcRequestSchema.index({ state: 1, stateEnteredAt: 1 });
export const PrcRequest = model('PrcRequest', prcRequestSchema);

/**
 * Procurement's file over one source [plan §3.2; DECISIONS §31 Q1]: the module's own request, a Sales request or a
 * Marketing ticket. Unique on the source; it has no number and no state of its own — those are the source's, kept as
 * read copies refreshed from the source's port. Procurement writes only its own fields (buyer, notes, files).
 */
const prcCaseSchema = new Schema(
  {
    sourceType: { type: String, enum: PRC_SOURCE_TYPES, required: true },
    sourceId: { type: oid, required: true },
    // ---- read copies of the source --------------------------------------------------------------------
    number: { type: String, required: true, index: true },
    departmentId: { type: oid, ref: 'Department', default: null, index: true },
    departmentCode: { type: String, default: '' },
    title: { type: String, default: '' },
    typeAr: { type: String, default: '' },
    neededBy: { type: String, default: null },
    priority: { type: String, enum: [...PRC_PRIORITIES, null], default: null },
    estimatedBudgetHalalas: { type: Number, default: null },
    state: { type: String, required: true },
    stateAr: { type: String, default: '' },
    phase: { type: String, enum: PRC_PHASES, required: true, index: true },
    arrivedAt: { type: Date, default: null, index: true },
    sourceDueAt: { type: Date, default: null },
    /** «المدة المستهدفة» of the stage the file is in, from `procurement.stageTargetDays` (null while empty — Q17). */
    targetDueAt: { type: Date, default: null },
    requesterUserIds: { type: [oid], default: [] },
    followerUserIds: { type: [oid], default: [] },
    sourceUpdatedAt: { type: Date },
    /** P2: read copies of Finance's side (the to-Finance page filters on them). */
    returnedByFinance: { type: Boolean, default: false },
    financeDecision: { type: String, enum: ['approved', 'rejected', null], default: null },
    financeAt: { type: Date, default: null },
    // ---- Procurement's own fields ---------------------------------------------------------------------
    buyerUserId: { type: oid, ref: 'User', default: null, index: true },
    /**
     * P2 «تحديد العرض الأنسب» [PRC §3]: the recommended quote, why, and «مبرر الاستثناء» when the file has fewer quotes
     * than `procurement.quoteRules` asks (Q5); the rule as read then. Replaced by a new recommendation, never edited.
     */
    recommendation: {
      quoteId: { type: oid, default: null },
      reason: { type: String },
      justification: { type: String },
      minQuotes: { type: Number, default: null },
      quotesCount: { type: Number },
      costCentreId: { type: oid, default: null },
      byUserId: { type: oid, ref: 'User' },
      byName: { type: String },
      at: { type: Date },
    },
    /** «مركز التكلفة إن وجد» [PRC §4] — from Finance's list; Finance may change it on its own file. */
    costCentreId: { type: oid, default: null },
    notes: { type: String, default: '' },
    attachmentIds: { type: [oid], default: [] },
    lateNotifiedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
prcCaseSchema.index({ sourceType: 1, sourceId: 1 }, { unique: true });
export type PrcCaseDoc = InferSchemaType<typeof prcCaseSchema>;
export const PrcCase = model('PrcCase', prcCaseSchema);

/** Watermark per source for the incremental sync (the Operations method). */
const prcSyncStateSchema = new Schema({ sourceType: { type: String, required: true, unique: true }, since: { type: Date }, at: { type: Date } }, { versionKey: false });
export const PrcSyncState = model('PrcSyncState', prcSyncStateSchema);

/**
 * «سجل الإجراءات» [plan §3.9]: append-only log of what was done on a purchase request or on Procurement's file (who,
 * when, what, note) — beside the core stage log of the source. Never updated or deleted.
 */
const prcEventSchema = new Schema(
  {
    sourceType: { type: String, enum: PRC_SOURCE_TYPES, required: true },
    sourceId: { type: oid, required: true },
    type: { type: String, required: true },
    from: { type: String },
    to: { type: String },
    note: { type: String },
    fields: { type: [String], default: undefined },
    byUserId: { type: oid, ref: 'User' },
    byName: { type: String },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
prcEventSchema.index({ sourceType: 1, sourceId: 1, at: 1 });
export const PrcEvent = model('PrcEvent', prcEventSchema);
