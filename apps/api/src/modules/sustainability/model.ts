import { Schema, model, type InferSchemaType } from 'mongoose';
import { SUS_HOLDERS, SUS_REQUEST_STATES } from '@eayni/shared';

/**
 * Sustainability & Partnerships collections [SUS; docs/SUS_PLAN.md §3]. Only this module writes them. An outside
 * organization is a party (FIN §8) with a Sustainability profile here; legal data is never copied (golden rule 2).
 * Logs and receipts are append-only (golden rule 3).
 */
const oid = Schema.Types.ObjectId;
const contact = new Schema({ name: { type: String, required: true }, mobile: { type: String, required: true }, altPhone: String, jobTitle: String }, { _id: false });

/** الجهة: the Sustainability profile of a party — beneficiary entity, partner or funder [SUS §2.2, §6.1; DECISIONS §26 Q9]. */
const entitySchema = new Schema(
  {
    partyId: { type: oid, ref: 'Party', required: true, unique: true },
    sector: { type: String, required: true, index: true },
    region: { type: String, required: true, index: true },
    city: String,
    contacts: { type: [contact], default: [] },
    notes: String,
    createdByUserId: { type: oid, ref: 'User' },
    deletedAt: Date,
  },
  { timestamps: true },
);
export type SusEntityDoc = InferSchemaType<typeof entitySchema>;
export const SusEntity = model('SusEntity', entitySchema);

/** قائمة المواد [SUS §6.1, §9, §11; Q10]. */
const materialSchema = new Schema(
  {
    code: { type: String, required: true, unique: true },
    nameAr: { type: String, required: true },
    active: { type: Boolean, default: true },
    salesPriceItemId: { type: oid },
    order: { type: Number, default: 0 },
  },
  { timestamps: true },
);
export const SusMaterial = model('SusMaterial', materialSchema);

const workflowFields = {
  state: { type: String, enum: SUS_REQUEST_STATES, required: true, index: true },
  stateEnteredAt: { type: Date, required: true },
  dueAt: Date,
  closedAt: Date,
  /** The department that must act now; `holdersInvolved` keeps every department that ever held the record. */
  holder: { type: String, enum: SUS_HOLDERS, required: true, index: true },
  holdersInvolved: { type: [String], default: [] },
};
const opsStage = {
  scheduledAt: Date,
  assigneeUserId: { type: oid, ref: 'User' },
  scheduledByUserId: { type: oid, ref: 'User' },
  photoAttachmentIds: { type: [oid], default: [] },
  completedAt: Date,
  completedByUserId: { type: oid, ref: 'User' },
  lastReason: String,
};
const common = {
  number: { type: String, required: true, unique: true },
  departmentId: { type: oid, ref: 'Department', required: true },
  entityId: { type: oid, ref: 'SusEntity', required: true, index: true },
  contact: { type: contact, required: true },
  location: String,
  locationUrl: String,
  region: { type: String, required: true, index: true },
  materialCodes: { type: [String], default: [] },
  notes: String,
  attachmentIds: { type: [oid], default: [] },
  requesterUserId: { type: oid, ref: 'User', required: true, index: true },
  requesterName: String,
  /** Total received on this record (kg) — a read copy of its receipt rows, rewritten whenever one is added. */
  receivedKg: { type: Number, default: 0 },
  deletedAt: Date,
  ...workflowFields,
};

/** المبادرة [SUS §6.1] with its thin Operations stage [SUS §6.2; Q1]. */
const initiativeSchema = new Schema(
  {
    ...common,
    nameAr: { type: String, required: true },
    vehicleRequested: { type: Boolean, default: false },
    /** «تاريخ الزيارة» the entity asked for (a Riyadh day); the appointment Operations sets is `ops.scheduledAt`. */
    visitDate: { type: String, required: true },
    entityWorkingHours: String,
    ops: opsStage,
    /** «إذا طلبت الجهة توفير حاوية للتجميع» → a lead for Sales on the shared CRM record [SUS §6.2]. */
    containerRequest: { containerType: String, count: Number, note: String, leadId: { type: oid }, leadNumber: String, byUserId: { type: oid }, at: Date },
    partnershipId: { type: oid },
  },
  { timestamps: true },
);
initiativeSchema.index({ holder: 1, state: 1 });
export type SusInitiativeDoc = InferSchemaType<typeof initiativeSchema>;
export const SusInitiative = model('SusInitiative', initiativeSchema);

/** طلب إتلاف المواد مجاناً [SUS §9] — no serial-number field (Q12). */
const destructionSchema = new Schema(
  {
    ...common,
    estimatedQuantityKg: { type: Number, required: true },
    requestedPickupDate: { type: String, required: true },
    ops: { ...opsStage, assessmentNote: String, pickupMethod: String },
  },
  { timestamps: true },
);
destructionSchema.index({ holder: 1, state: 1 });
export type SusDestructionDoc = InferSchemaType<typeof destructionSchema>;
export const SusDestruction = model('SusDestruction', destructionSchema);

/**
 * The one store of weights [SUS §6.2.4, §10] — append-only. A correction is a new row pointing at the one it replaces;
 * totals read the rows nobody superseded.
 */
const receiptSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    /** Riyadh day of the receipt, `YYYY-MM-DD`, and its month `YYYY-MM` for the monthly totals. */
    receivedOn: { type: String, required: true, index: true },
    period: { type: String, required: true },
    sourceType: { type: String, enum: ['initiative', 'destruction', 'entity'], required: true },
    sourceId: { type: oid, index: true },
    sourceNumber: String,
    sourceLabel: String,
    entityId: { type: oid, ref: 'SusEntity', required: true, index: true },
    region: { type: String, required: true, index: true },
    lines: { type: [new Schema({ materialCode: { type: String, required: true }, weightKg: { type: Number, required: true } }, { _id: false })], default: [] },
    totalKg: { type: Number, required: true },
    photoAttachmentIds: { type: [oid], default: [] },
    notes: String,
    origin: { type: String, enum: ['form', 'ops_stage', 'ops_module'], default: 'form' },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: String,
    at: { type: Date, default: () => new Date() },
    supersedesId: { type: oid },
    correctionReason: String,
    /** Set once, on the row a correction replaced; the row itself is never edited otherwise. */
    supersededById: { type: oid },
  },
  { versionKey: false },
);
receiptSchema.index({ period: 1, supersededById: 1 });
export type SusReceiptDoc = InferSchemaType<typeof receiptSchema>;
export const SusReceipt = model('SusReceipt', receiptSchema);

/** سجل الإجراءات — append-only log of every Sustainability record [SUS §13 «حفظ سجل التعديلات والمرفقات»]. */
const eventSchema = new Schema(
  {
    recordType: { type: String, required: true },
    recordId: { type: oid, required: true },
    type: { type: String, required: true },
    from: String,
    to: String,
    note: String,
    fields: { type: [String], default: undefined },
    byUserId: { type: oid, ref: 'User' },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
eventSchema.index({ recordType: 1, recordId: 1, at: 1 });
export const SusEvent = model('SusEvent', eventSchema);

// ====================================================================================================
// SU2 — impact, KPI targets, certificates, initiative revenue [SUS §3, §6.2, §11]
// ====================================================================================================

/** مؤشرات الأثر [SUS §2.1]: what a factor converts tons into. The unit is the owner's (Q4) — empty until it is given. */
const indicatorSchema = new Schema(
  { code: { type: String, required: true, unique: true }, nameAr: { type: String, required: true }, unit: String, active: { type: Boolean, default: true }, order: { type: Number, default: 0 } },
  { timestamps: true },
);
export const SusIndicator = model('SusIndicator', indicatorSchema);

/** معاملات الأثر [SUS §11] — append-only versions; the factor of a month is the latest version in force on its last day. */
const factorSchema = new Schema(
  {
    materialCode: { type: String, required: true },
    indicatorCode: { type: String, required: true },
    value: { type: Number, required: true },
    unit: { type: String, required: true },
    source: { type: String, required: true },
    methodology: { type: String, required: true },
    /** Riyadh day `YYYY-MM-DD`. */
    effectiveFrom: { type: String, required: true },
    version: { type: Number, required: true },
    previousValue: Number,
    reason: String,
    byUserId: { type: oid, ref: 'User', required: true },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
factorSchema.index({ materialCode: 1, indicatorCode: 1, version: 1 }, { unique: true });
export type SusFactorDoc = InferSchemaType<typeof factorSchema>;
export const SusImpactFactor = model('SusImpactFactor', factorSchema);

/** مستهدفات المؤشرات «حسب الخطة» [SUS §3] — append-only versions with reason and editor. */
const targetSchema = new Schema(
  {
    kpiCode: { type: String, required: true },
    period: { type: String, required: true },
    value: { type: Number, required: true },
    version: { type: Number, required: true },
    previousValue: Number,
    reason: String,
    byUserId: { type: oid, ref: 'User', required: true },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
targetSchema.index({ kpiCode: 1, period: 1, version: 1 }, { unique: true });
export const SusTarget = model('SusTarget', targetSchema);

/** شهادة للجهة [SUS §6.2] — an issued document: its figures are a snapshot (golden rule 2). */
const certificateSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    initiativeId: { type: oid, ref: 'SusInitiative', required: true, unique: true },
    initiativeNumber: String,
    initiativeName: String,
    entityId: { type: oid, ref: 'SusEntity', required: true, index: true },
    entityName: String,
    weightKg: { type: Number, required: true },
    lines: { type: [new Schema({ materialCode: String, materialName: String, weightKg: Number }, { _id: false })], default: [] },
    /** The approved weight condition in force when issued; null = none was configured (Q3). */
    criterionKg: Number,
    attachmentId: { type: oid, required: true },
    issuedByUserId: { type: oid, ref: 'User', required: true },
    issuedByName: String,
    issuedAt: { type: Date, required: true },
    sendLog: { type: [new Schema({ at: Date, to: String, note: String, byUserId: oid, byName: String }, { _id: false })], default: [] },
  },
  { timestamps: true },
);
export const SusCertificate = model('SusCertificate', certificateSchema);

/**
 * إيراد المبادرة [SUS §6.2, §13] — entered and approved by Finance only (golden rule 5; FIN §12). Append-only entries:
 * a rejected entry stays, a new one is entered; the initiative's revenue is its approved entry.
 */
const revenueSchema = new Schema(
  {
    initiativeId: { type: oid, ref: 'SusInitiative', required: true, index: true },
    initiativeNumber: String,
    amountHalalas: { type: Number, required: true },
    basis: { type: String, required: true },
    invoiceNumber: String,
    state: { type: String, enum: ['awaiting_approval', 'approved', 'rejected'], required: true, index: true },
    enteredByUserId: { type: oid, ref: 'User', required: true },
    enteredByName: String,
    enteredAt: { type: Date, required: true },
    decidedByUserId: { type: oid, ref: 'User' },
    decidedByName: String,
    decidedAt: Date,
    rejectionReason: String,
  },
  { timestamps: true },
);
export const SusRevenue = model('SusRevenue', revenueSchema);
