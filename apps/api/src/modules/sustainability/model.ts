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

// The materials list and the weights store moved to Operations in O2 (`modules/ops/weights`, DECISIONS §28 Q8).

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
// «الطلبات الواقفة» reads by state and the time it entered it [INSIGHTS_PLAN §3.5].
initiativeSchema.index({ state: 1, stateEnteredAt: 1 });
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
// «الطلبات الواقفة» reads by state and the time it entered it [INSIGHTS_PLAN §3.5].
destructionSchema.index({ state: 1, stateEnteredAt: 1 });
export const SusDestruction = model('SusDestruction', destructionSchema);

// The weights store (`SusReceipt`, `WGT-…`) is Operations' since O2: `modules/ops/weights/model.ts`.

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
    // «تحديد الموعد»: the appointment as a date, shown by the page in its own format (QA-e SUS-2), never as text in the note.
    scheduledAt: Date,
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
    /** The record's number `CRT-…`: its internal reference. */
    number: { type: String, required: true, unique: true },
    /** POL-ADM-001 [DECISIONS §47 NUM2]: the official code `CRT-CMP-YYYY-NNN`, issued with the certificate; none before the policy. */
    code: { type: String, unique: true, sparse: true },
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
    /** Finance phase 2 [DECISIONS §30 Q9]: the issued invoice this revenue was billed on — set by Finance through `financePort.ts`. */
    invoiceId: { type: oid, index: true },
    /** F7 [DECISIONS §30 Q9]: revenue collected without an invoice — a read copy of Finance's receipts (never typed here). */
    receivedHalalas: { type: Number, default: 0 },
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

// ====================================================================================================
// SU3 — partnerships, agreements, six-month reviews, grants [SUS §2.2]
// ====================================================================================================

/** الشراكة [SUS §2.2]: a partner entity, the feasibility study, the follow-up owner; its action plan is its tasks. */
const partnershipSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    departmentId: { type: oid, ref: 'Department', required: true },
    entityId: { type: oid, ref: 'SusEntity', required: true, index: true },
    titleAr: { type: String, required: true },
    kind: String,
    state: { type: String, required: true, index: true },
    /** «مسؤول متابعة» */
    ownerUserId: { type: oid, ref: 'User', required: true, index: true },
    /** «دراسة جدوى الشراكة والقيمة المضافة» — the current study; every save is logged. */
    feasibility: { summary: String, addedValue: String, attachmentIds: { type: [oid], default: undefined }, byUserId: oid, byName: String, at: Date },
    startDate: String,
    endDate: String,
    /** «تقييم الشراكات كل 6 أشهر»: next review day; the job raises the task once per due date. */
    /** Days the partnership was «فعالة» from / to — what «عدد الشراكات الفعالة» counts for a past period. */
    activeFrom: String,
    activeTo: String,
    nextReviewOn: { type: String, index: true },
    lastReviewOn: String,
    reviewTaskFor: String,
    reviewOverdueFor: String,
    notes: String,
    attachmentIds: { type: [oid], default: [] },
    requesterUserId: { type: oid, ref: 'User', required: true },
    requesterName: String,
    /** The other department's record the prospect came from (Business Development's growth opportunity — BD P8). */
    originType: { type: String, index: true },
    originId: { type: String, index: true },
    originLabel: String,
    deletedAt: Date,
  },
  { timestamps: true },
);
export type SusPartnershipDoc = InferSchemaType<typeof partnershipSchema>;
export const SusPartnership = model('SusPartnership', partnershipSchema);

/** مذكرة تفاهم / اتفاقية [SUS §2.2]: approved «حسب الصلاحيات»; an approved document is read-only, a change is a new version. */
const agreementSchema = new Schema(
  {
    /** A new version of an approved document keeps its number; number + version is the unique key. */
    number: { type: String, required: true },
    partnershipId: { type: oid, ref: 'SusPartnership', required: true, index: true },
    kind: { type: String, enum: ['mou', 'agreement'], required: true },
    title: { type: String, required: true },
    version: { type: Number, default: 1 },
    supersedesId: { type: oid },
    /**
     * POL-ADM-001 [DECISIONS §47 NUM2]: the classification of the official code (`CTR-*` for an agreement, `MOU-*` for an
     * MoU), chosen in the draft; the code itself is issued at the executive's approval — a new version's as «إصدار معدّل».
     */
    codeClassification: String,
    code: { type: String, index: true, sparse: true },
    fileAttachmentId: { type: oid, required: true },
    signedAttachmentId: { type: oid },
    startDate: String,
    endDate: String,
    notes: String,
    state: { type: String, required: true, index: true },
    stateEnteredAt: { type: Date, required: true },
    dueAt: Date,
    closedAt: Date,
    authorUserId: { type: oid, ref: 'User', required: true },
    authorName: String,
    submittedByUserId: { type: oid, ref: 'User' },
    submittedAt: Date,
    decidedByUserId: { type: oid, ref: 'User' },
    decidedByName: String,
    decidedAt: Date,
    returnReason: String,
    signedAt: Date,
    terminationReason: String,
    expiryNotified: { type: [Number], default: [] },
    deletedAt: Date,
  },
  { timestamps: true },
);
agreementSchema.index({ number: 1, version: 1 }, { unique: true });
export type SusAgreementDoc = InferSchemaType<typeof agreementSchema>;
export const SusAgreement = model('SusAgreement', agreementSchema);

/** تقييم الشراكة نصف السنوي [SUS §2.2, §4] — append-only. */
const reviewSchema = new Schema(
  {
    partnershipId: { type: oid, ref: 'SusPartnership', required: true, index: true },
    periodFrom: { type: String, required: true },
    periodTo: { type: String, required: true },
    summary: { type: String, required: true },
    achievements: String,
    obstacles: String,
    recommendation: { type: String, required: true },
    attachmentIds: { type: [oid], default: [] },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
export const SusPartnershipReview = model('SusPartnershipReview', reviewSchema);

/** فرص المنح والدعم وطلبات التقديم [SUS §2.2]. The awarded amount is the award letter's (Q11); collected money is Finance's. */
const grantSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    funderEntityId: { type: oid, ref: 'SusEntity', required: true, index: true },
    programName: { type: String, required: true },
    description: String,
    deadline: String,
    ownerUserId: { type: oid, ref: 'User', required: true, index: true },
    state: { type: String, required: true, index: true },
    requestedHalalas: Number,
    application: { submittedOn: String, reference: String, attachmentIds: { type: [oid], default: undefined } },
    awardedHalalas: Number,
    awardDocumentId: { type: oid },
    decidedOn: String,
    rejectionNote: String,
    notes: String,
    attachmentIds: { type: [oid], default: [] },
    deadlineNotifiedFor: String,
    requesterUserId: { type: oid, ref: 'User', required: true },
    deletedAt: Date,
  },
  { timestamps: true },
);
export type SusGrantDoc = InferSchemaType<typeof grantSchema>;
export const SusGrant = model('SusGrant', grantSchema);

// ====================================================================================================
// SU4 — volunteering, plan files, typed KPI figures, annual report [SUS §4, §5.5, §12]
// ====================================================================================================

/**
 * الفرصة التطوعية [SUS §12]. Registration happens on the national volunteering platform: this record keeps the
 * follow-up data, the platform's name, reference and link, and **counts only** — no volunteer names or identity numbers
 * (DECISIONS §26 Q8). «المصروفات» has no field: the figure is Finance's (Q19).
 */
const volunteeringSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    nameAr: { type: String, required: true },
    idea: { type: String, required: true },
    description: String,
    platform: { type: String, required: true },
    platformReference: String,
    platformUrl: String,
    startDate: { type: String, required: true, index: true },
    endDate: { type: String, required: true },
    targetVolunteers: { type: Number, required: true },
    /** «عدد المتطوعين» — registered on the platform; «العدد الفعلي للمشاركين» — attended (Q14). */
    registeredVolunteers: Number,
    actualParticipants: Number,
    departmentIds: { type: [oid], default: [] },
    state: { type: String, required: true, index: true },
    expectedResult: String,
    actualResult: String,
    beneficiaries: Number,
    region: { type: String, required: true, index: true },
    notes: String,
    cancelReason: String,
    attachmentIds: { type: [oid], default: [] },
    requesterUserId: { type: oid, ref: 'User', required: true },
    requesterName: String,
    deletedAt: Date,
  },
  { timestamps: true },
);
export type SusVolunteeringDoc = InferSchemaType<typeof volunteeringSchema>;
export const SusVolunteering = model('SusVolunteering', volunteeringSchema);

/** ملفات الخطة التشغيلية والاستراتيجية [SUS §5.5; Q15] — every upload is a new version row; nothing is overwritten. */
const planSchema = new Schema(
  {
    kind: { type: String, enum: ['operating', 'strategic'], required: true },
    title: { type: String, required: true },
    fromYear: { type: Number, required: true },
    toYear: { type: Number, required: true },
    version: { type: Number, required: true },
    fileAttachmentId: { type: oid, required: true },
    notes: String,
    byUserId: { type: oid, ref: 'User', required: true },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
planSchema.index({ kind: 1, fromYear: 1, toYear: 1, version: 1 }, { unique: true });
export const SusPlan = model('SusPlan', planSchema);

/** أرقام مؤشرات لا يحسبها النظام [SUS §3; Q16] — append-only, with the source of each figure. */
const kpiActualSchema = new Schema(
  {
    kpiCode: { type: String, required: true },
    period: { type: String, required: true },
    value: { type: Number, required: true },
    source: { type: String, required: true },
    note: String,
    previousValue: Number,
    byUserId: { type: oid, ref: 'User', required: true },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
kpiActualSchema.index({ kpiCode: 1, period: 1, at: -1 });
export const SusKpiActual = model('SusKpiActual', kpiActualSchema);

/** تقرير الاستدامة السنوي [SUS §4]: the manager's text sections per year; every figure is computed when the report is read. */
const annualSchema = new Schema(
  { year: { type: Number, required: true, unique: true }, sections: { intro: String, highlights: String, challenges: String, outlook: String }, updatedByUserId: { type: oid, ref: 'User' }, updatedByName: String },
  { timestamps: true },
);
export const SusAnnualReport = model('SusAnnualReport', annualSchema);

/**
 * «ملاحظات» and the typed reference beside «موقع الشاهد» of «التقرير الشهري» [SUS §11; DECISIONS §43 Q10–Q17]: one row
 * and month, written by the department's manager as append-only versions — never edited or deleted (golden rule 3).
 */
const reportNoteSchema = new Schema(
  {
    report: { type: String, enum: ['monthly'], required: true },
    period: { type: String, required: true },
    rowKey: { type: String, required: true },
    kind: { type: String, enum: ['note', 'evidence'], required: true },
    text: { type: String, default: '' },
    version: { type: Number, required: true },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: String,
    at: { type: Date, required: true },
  },
  { versionKey: false },
);
reportNoteSchema.index({ report: 1, period: 1, rowKey: 1, kind: 1, version: 1 }, { unique: true });
export const SusReportNote = model('SusReportNote', reportNoteSchema);

/**
 * «إصدار نهائي» of the computed reports [SUS §2.1, §4, §11; POL-ADM-001; DECISIONS §47 NUM2]: «التقرير الشهري» and «تقرير
 * الاستدامة السنوي» are computed every time they are opened; an issued copy is a snapshot of one period's report that never
 * changes, with its official code (`RPT-MON` / `RPT-ANN`). A re-issue is a new version (an amended code) and the earlier one
 * becomes «مستبدل»; a cancelled copy keeps its code. Never deleted.
 */
const issuedReportSchema = new Schema(
  {
    kind: { type: String, enum: ['monthly', 'annual'], required: true, immutable: true },
    /** `YYYY-MM` for the monthly report, `YYYY` for the annual one. */
    period: { type: String, required: true, immutable: true },
    version: { type: Number, required: true, immutable: true },
    code: { type: String, required: true, unique: true, immutable: true },
    state: { type: String, enum: ['issued', 'superseded', 'cancelled'], required: true },
    /** The report as it was at the issue: the same shape the page reads. */
    snapshot: { type: Schema.Types.Mixed, required: true, immutable: true },
    departmentId: { type: oid, ref: 'Department', required: true, immutable: true },
    amendsId: { type: oid, immutable: true },
    amendsCode: { type: String, immutable: true },
    amendmentReason: { type: String, immutable: true },
    supersededById: oid,
    supersededByCode: String,
    supersededAt: Date,
    issuedByUserId: { type: oid, ref: 'User', required: true, immutable: true },
    issuedByName: { type: String, immutable: true },
    issuedAt: { type: Date, required: true, immutable: true },
    cancelReason: String,
    cancelledAt: Date,
    cancelledByUserId: { type: oid, ref: 'User' },
    cancelledByName: String,
  },
  { versionKey: false, minimize: false },
);
issuedReportSchema.index({ kind: 1, period: 1, version: 1 }, { unique: true });
/** One live issued copy per report and period. */
issuedReportSchema.index({ kind: 1, period: 1 }, { unique: true, partialFilterExpression: { state: 'issued' } });
/**
 * Belt and braces at the model (as the coding core's own rows): an issued copy is never deleted, never replaced, and only
 * its state and the marks of its replacement or cancellation are written after it is inserted.
 */
const ISSUED_REPORT_WRITABLE = new Set([
  'state',
  'supersededById',
  'supersededByCode',
  'supersededAt',
  'cancelReason',
  'cancelledAt',
  'cancelledByUserId',
  'cancelledByName',
]);
const ISSUED_REPORT = 'النسخ الصادرة من التقارير';
const refuseIssuedDelete = () => {
  throw new Error(`${ISSUED_REPORT}: لا يُحذف شيء من هذا السجل`);
};
issuedReportSchema.pre(['deleteOne', 'deleteMany', 'findOneAndDelete'], { document: false, query: true }, refuseIssuedDelete);
issuedReportSchema.pre('deleteOne', { document: true, query: false }, refuseIssuedDelete);
// mongoose 9 hooks have no `next()`: a hook refuses by throwing (DECISIONS §48).
issuedReportSchema.pre('save', function () {
  if (this.isNew) return;
  const bad = this.modifiedPaths().filter((p) => !ISSUED_REPORT_WRITABLE.has(p.split('.')[0]!));
  if (bad.length) throw new Error(`${ISSUED_REPORT}: لا يُعدَّل ${bad.join('، ')} بعد الإصدار`);
});
issuedReportSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace'],
  { document: false, query: true },
  function () {
    const update = this.getUpdate() as Record<string, unknown> | unknown[] | null;
    const options = this.getOptions() as { overwriteImmutable?: boolean };
    if (!update || Array.isArray(update) || options.overwriteImmutable || !Object.keys(update).every((k) => k.startsWith('$')))
      throw new Error(`${ISSUED_REPORT}: لا يُستبدل السجل ولا تُتجاوز حمايته`);
    // `$rename: { a: 'b' }` writes `b` too.
    const paths = Object.entries(update).flatMap(([op, body]) => (op === '$setOnInsert' || !body || typeof body !== 'object' ? [] : [...Object.keys(body as Record<string, unknown>), ...(op === '$rename' ? Object.values(body as Record<string, unknown>).map(String) : [])]));
    const bad = paths.filter((p) => !ISSUED_REPORT_WRITABLE.has(p.split('.')[0]!));
    if (bad.length) throw new Error(`${ISSUED_REPORT}: لا يُعدَّل ${bad.join('، ')} بعد الإصدار`);
  },
);
issuedReportSchema.pre('bulkWrite', function () {
  throw new Error(`${ISSUED_REPORT}: لا تُكتب السجلات دفعة واحدة`);
});
export type SusIssuedReportDoc = InferSchemaType<typeof issuedReportSchema>;
export const SusIssuedReport = model('SusIssuedReport', issuedReportSchema);
