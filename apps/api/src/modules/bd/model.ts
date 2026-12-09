import { Schema, model, type InferSchemaType } from 'mongoose';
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
export type BdProjectDoc = InferSchemaType<typeof bdProjectSchema> & { _id: unknown; createdAt?: Date; updatedAt?: Date };
