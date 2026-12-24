import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { BD_PROJECT_STATES } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * «سجل التعديلات والإجراءات والاعتمادات» [BD §1.6; plan §5.9]: every step on every BD record, append-only — created,
 * updated (with the fields before and after), state changes, approvals, obstacles, hand-overs. Never updated or deleted.
 */
const bdEventSchema = new Schema(
  {
    recordType: { type: String, required: true, index: true },
    recordId: { type: oid, required: true },
    type: { type: String, required: true },
    note: { type: String, default: '' },
    data: { type: Schema.Types.Mixed, default: null },
    byUserId: { type: oid, ref: 'User', default: null },
    byName: { type: String, default: '' },
    at: { type: Date, default: () => new Date(), index: true },
  },
  { versionKey: false },
);
bdEventSchema.index({ recordType: 1, recordId: 1, at: 1 });
export const BdEvent = model('BdEvent', bdEventSchema);

// ---- «إدارة المشاريع التطويرية» [BD §4; plan §5.1, §7] ------------------------------------------------------------------
const obstacleSchema = new Schema(
  {
    seq: { type: Number, required: true },
    text: { type: String, required: true },
    /** An obstacle that stops the project makes it «متعثر» until it is resolved (Q16). */
    stops: { type: Boolean, default: true },
    openedAt: { type: Date, required: true },
    openedBy: { type: oid, ref: 'User', required: true },
    openedByName: { type: String, default: '' },
    resolvedAt: { type: Date, default: null },
    resolvedByName: { type: String, default: '' },
    resolution: { type: String, default: '' },
  },
  { _id: false },
);
const bdProjectSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    /** «اسم المشروع — المشروع التطويري». */
    nameAr: { type: String, required: true },
    /** «الهدف — النتيجة المطلوبة». */
    goal: { type: String, required: true },
    /** «الإدارة المعنية — تحديد الإدارة» (one department — Q13). */
    departmentId: { type: oid, ref: 'Department', required: true, index: true },
    /** «المسؤول — الموظف المسؤول عن التنفيذ»: of the concerned department or of BD (Q13). */
    responsibleUserId: { type: oid, ref: 'User', required: true, index: true },
    responsibleName: { type: String, default: '' },
    /** The BD member who follows the project (its creator). */
    followerUserId: { type: oid, ref: 'User', required: true },
    followerName: { type: String, default: '' },
    /** «الجدول الزمني — تاريخ البداية والنهاية» (Riyadh days). */
    startDate: { type: String, required: true },
    endDate: { type: String, required: true, index: true },
    /** «الميزانية المخططة» — planning information (Q14); the approved cost and spending are read from Finance, never stored. */
    plannedBudgetHalalas: { type: Number, default: null },
    /** A typed «نسبة الإنجاز» with its reason, allowed only while the project has no stage tasks (Q15). */
    manualProgress: { type: { percent: Number, reason: String, byName: String, at: Date }, default: null },
    /** «المعوقات — أسباب التأخير», appended and resolved, never deleted. */
    obstacles: { type: [obstacleSchema], default: [] },
    /** «المرفقات — الدراسات والملفات». */
    attachmentIds: { type: [oid], ref: 'Attachment', default: [] },
    /** «حالة المشروع — جديد – جارٍ – متعثر – مكتمل» (Q16). */
    state: { type: String, enum: BD_PROJECT_STATES, default: 'new', index: true },
    stateAt: { type: Date, default: () => new Date() },
    completedAt: { type: Date, default: null },
    completionApprovedByName: { type: String, default: '' },
    /** Where it came from: a plan activity, a development opportunity or a growth opportunity (b4, b5). */
    origin: { type: { kind: String, id: String }, default: null },
    searchText: { type: String, default: '' },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
export const BdProject = model('BdProject', bdProjectSchema);
export type BdProjectDoc = InferSchemaType<typeof bdProjectSchema> & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date };

// ---- b4 [BD §1.4, §1.7; plan §5.2–§5.6] — the registers BD keeps ---------------------------------------------------------
/** Fields every BD register record carries: its number, state, department, people, files, search text and author. */
const registerFields = {
  number: { type: String, required: true, unique: true },
  state: { type: String, required: true, index: true },
  stateAt: { type: Date, default: () => new Date() },
  departmentId: { type: oid, ref: 'Department', default: null, index: true },
  attachmentIds: { type: [oid], ref: 'Attachment', default: [] },
  searchText: { type: String, default: '' },
  createdBy: { type: oid, ref: 'User', required: true },
  createdByName: { type: String, default: '' },
  deletedAt: { type: Date, default: null },
};

const activitySchema = new Schema(
  {
    seq: { type: Number, required: true },
    title: { type: String, required: true },
    departmentId: { type: oid, ref: 'Department', required: true },
    responsibleUserId: { type: oid, ref: 'User', required: true },
    responsibleName: { type: String, default: '' },
    startDate: { type: String, required: true },
    endDate: { type: String, required: true },
    weight: { type: Number, default: 1 },
    /** Cells of the one target store the activity serves — read-only links (Q20). */
    targetIds: { type: [oid], default: [] },
    projectId: { type: oid, default: null },
    state: { type: String, default: 'planned' },
    doneAt: { type: Date, default: null },
    note: { type: String, default: '' },
  },
  { _id: false },
);
/** «الخطط التشغيلية — إعداد ومتابعة الخطط» [BD §1.7; Q20, Q21]: a header and its activities. */
export const BdPlan = model(
  'BdPlan',
  new Schema(
    {
      ...registerFields,
      year: { type: Number, required: true, index: true },
      /** The plan's scope: one department, or the whole association (null). */
      scopeDepartmentId: { type: oid, ref: 'Department', default: null },
      title: { type: String, required: true },
      summary: { type: String, default: '' },
      approvedByName: { type: String, default: '' },
      approvedAt: { type: Date, default: null },
      activities: { type: [activitySchema], default: [] },
    },
    { timestamps: true },
  ),
);

/** «فرص التطوير — التحسين والابتكار» [BD §1.4, §1.7; Q23]. */
export const BdImprovement = model(
  'BdImprovement',
  new Schema(
    {
      ...registerFields,
      title: { type: String, required: true },
      description: { type: String, required: true },
      kind: { type: String, required: true },
      source: { type: String, required: true },
      expectedBenefit: { type: String, default: '' },
      /** A procedure's measured duration before and after, in days, with where it was measured (§6 «نسبة تقليل مدة الإجراءات»). */
      durationBeforeDays: { type: Number, default: null },
      durationAfterDays: { type: Number, default: null },
      durationSource: { type: String, default: '' },
      /** A saving estimate and Finance's confirmation (b6, port P9 — Q31); only a confirmed saving counts in §6. */
      savingEstimateHalalas: { type: Number, default: null },
      savingConfirmation: { type: { state: String, confirmedHalalas: Number, byName: String, at: Date, note: String }, default: null },
      projectId: { type: oid, default: null },
      decidedByName: { type: String, default: '' },
      implementedAt: { type: Date, default: null },
    },
    { timestamps: true },
  ),
);

/** «المخاطر والتحديات — رصد ومعالجة المعوقات» [BD §1.4, §1.7; Q24]. */
export const BdRisk = model(
  'BdRisk',
  new Schema(
    {
      ...registerFields,
      kind: { type: String, required: true },
      title: { type: String, required: true },
      description: { type: String, required: true },
      likelihood: { type: String, required: true },
      impact: { type: String, required: true },
      ownerUserId: { type: oid, ref: 'User', required: true, index: true },
      ownerName: { type: String, default: '' },
      treatment: { type: String, default: '' },
      deadline: { type: String, default: null },
      projectId: { type: oid, default: null },
      treatedAt: { type: Date, default: null },
    },
    { timestamps: true },
  ),
);

/** «التوصيات ومتابعة تنفيذها» [BD §1.4, §4 «التوصيات»; Q25]. */
export const BdRecommendation = model(
  'BdRecommendation',
  new Schema(
    {
      ...registerFields,
      text: { type: String, required: true },
      source: { type: String, required: true },
      sourceId: { type: String, default: null },
      responsibleUserId: { type: oid, ref: 'User', required: true, index: true },
      responsibleName: { type: String, default: '' },
      dueDate: { type: String, required: true },
      approvedByName: { type: String, default: '' },
      approvedAt: { type: Date, default: null },
      implementedAt: { type: Date, default: null },
    },
    { timestamps: true },
  ),
);

/**
 * «الفرص والشراكات — فرص نمو الجمعية» [BD §1.7; Q22]: BD's study of a growth opportunity until it is handed over; then
 * the owner's record (Sales' lead, Sustainability's partnership) is the one record, and this keeps the link only.
 */
export const BdGrowth = model(
  'BdGrowth',
  new Schema(
    {
      ...registerFields,
      kind: { type: String, required: true, index: true },
      title: { type: String, required: true },
      description: { type: String, required: true },
      partyName: { type: String, required: true },
      /** The entity's name normalized (Arabic letters, spaces, case) — to warn of another opportunity for it (owner's walk). */
      partyKey: { type: String, default: '', index: true },
      expectedValueHalalas: { type: Number, default: null },
      feasibility: { type: String, default: '' },
      decidedByName: { type: String, default: '' },
      handover: {
        type: new Schema({ to: String, refType: String, refId: String, refNumber: String, at: Date, byName: String }, { _id: false }),
        default: null,
      },
    },
    { timestamps: true },
  ),
);

/**
 * «الأرشيف — الدراسات والمستندات» [BD §1.7; Q26]: a document's card; each version is a `core/documents` record
 * (`ownerType: bd_document`), added and never replaced.
 */
export const BdDocument = model(
  'BdDocument',
  new Schema(
    {
      ...registerFields,
      title: { type: String, required: true },
      kind: { type: String, required: true, index: true },
      year: { type: Number, required: true, index: true },
      summary: { type: String, default: '' },
      linkedType: { type: String, default: null },
      linkedId: { type: String, default: null },
    },
    { timestamps: true },
  ),
);

/**
 * «التنبيهات الذكية» register [BD §5; plan §13; Q27, Q28]: one row per rule, period and scope — the unique index is what
 * makes a rule tell BD once. Append-only.
 */
const bdAlertSchema = new Schema(
  {
    rule: { type: String, required: true, index: true },
    period: { type: String, required: true, index: true },
    scope: { type: String, required: true },
    scopeLabel: { type: String, default: '' },
    departmentId: { type: oid, ref: 'Department', default: null },
    value: { type: Number, default: null },
    threshold: { type: Number, default: null },
    unit: { type: String, default: '' },
    messageAr: { type: String, required: true },
    link: { type: String, default: '' },
    at: { type: Date, required: true, index: true },
  },
  { timestamps: false },
);
bdAlertSchema.index({ rule: 1, period: 1, scope: 1 }, { unique: true });
export const BdAlert = model('BdAlert', bdAlertSchema);
