import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { GOV_ACTION_STATES, GOV_ASSIGNEE_STATES, GOV_NOTE_KINDS, GOV_NOTE_STATES, GOV_NOTICE_TYPES, GOV_PRIORITIES, GOV_RECIPIENT_KINDS } from '@eayni/shared';

/**
 * Governance and Oversight [GOV; docs/GOV_PLAN.md §4; DECISIONS §34]. Governance writes only these records; what it
 * reads of another department comes through that department's own functions (answer b). Events are inserted, never
 * updated or deleted; a Governance record is never deleted.
 */

// ---- «المهام» [GOV §1.8, §3] — one task, one number for every responsible employee (Q3) -----------------------------
const assigneeSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** The name when the task was assigned (a snapshot of the issued task). */
    nameAr: { type: String, required: true },
    state: { type: String, enum: GOV_ASSIGNEE_STATES, required: true, default: 'new' },
    startedAt: { type: Date, default: null },
    /** «رد الموظف — إرفاق الرد وإثبات الإنجاز»: the latest reply (every reply stays in the events). */
    reply: {
      text: { type: String },
      attachmentIds: { type: [Schema.Types.ObjectId], ref: 'Attachment', default: undefined },
      at: { type: Date },
    },
    /** «اعتماد الإنجاز — من قسم الحوكمة». */
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    approvedByName: { type: String },
    approvedAt: { type: Date, default: null },
    returnReason: { type: String },
    /** §1.9: the reminder two working days before and the overdue alert, each sent once. */
    remindedAt: { type: Date, default: null },
    overdueAlertedAt: { type: Date, default: null },
  },
  { _id: false },
);

const govTaskSchema = new Schema(
  {
    /** «رقم المهمة — تلقائي». */
    number: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    /** «الإدارة — قائمة منسدلة». */
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    /** «الموظف المسؤول — اختيار موظف أو أكثر». */
    assignees: { type: [assigneeSchema], required: true },
    details: { type: String, required: true },
    attachmentIds: { type: [Schema.Types.ObjectId], ref: 'Attachment', default: [] },
    priority: { type: String, enum: GOV_PRIORITIES, required: true },
    /** «تاريخ الإسناد — تلقائي». */
    assignedAt: { type: Date, required: true },
    /** «تاريخ التسليم»: a Riyadh date YYYY-MM-DD. */
    dueDate: { type: String, required: true, index: true },
    /**
     * Derived from the responsible employees at every write (plan §5.2): `new` until someone starts, `completed` when
     * every reply is approved. «متأخرة» is never stored — it is computed from the due date when read.
     */
    stage: { type: String, enum: ['new', 'in_progress', 'completed'], required: true, default: 'new', index: true },
    completedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
    searchText: { type: String, default: '' },
  },
  { timestamps: true },
);
govTaskSchema.index({ 'assignees.userId': 1, stage: 1 });
export const GovTask = model('GovTask', govTaskSchema);
export type GovTaskDoc = InferSchemaType<typeof govTaskSchema> & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date };

/** The log of Governance records (tasks, notices, notes): append-only. */
const govEventSchema = new Schema(
  {
    recordType: { type: String, enum: ['task', 'notice', 'note'], required: true },
    recordId: { type: Schema.Types.ObjectId, required: true },
    /** The responsible employee the event concerns (a reply, an approval), when any. */
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    /** The corrective action an event concerns (its sequence on the note). */
    actionSeq: { type: Number, default: null },
    type: { type: String, required: true },
    note: { type: String },
    attachmentIds: { type: [Schema.Types.ObjectId], default: undefined },
    byUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    byName: { type: String },
    at: { type: Date, required: true, default: () => new Date() },
  },
  { versionKey: false },
);
govEventSchema.index({ recordType: 1, recordId: 1, at: 1 });
export const GovEvent = model('GovEvent', govEventSchema);

/**
 * R13 «مقروء — تم الاطلاع» [DECISIONS §42 Q45, Q46]: a department manager's receipt of a Governance task, note or
 * corrective action addressed to his department — written once per person, never changed or removed (append-only). It is
 * not the notification's read mark: opening a page or «تحديد الكل كمقروء» signs nothing.
 */
const govAcknowledgmentSchema = new Schema(
  {
    recordType: { type: String, enum: ['task', 'note'], required: true },
    recordId: { type: Schema.Types.ObjectId, required: true },
    /** The corrective action acknowledged on a note (its sequence), or null for the note or the task itself. */
    actionSeq: { type: Number, default: null },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    nameAr: { type: String },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    at: { type: Date, required: true, default: () => new Date() },
  },
  { versionKey: false },
);
govAcknowledgmentSchema.index({ recordType: 1, recordId: 1, actionSeq: 1, userId: 1 }, { unique: true });
export const GovAcknowledgment = model('GovAcknowledgment', govAcknowledgmentSchema);

// ---- «الإشعارات والتعاميم» [GOV §1.7, §4] — sent once, never edited (Q13) ---------------------------------------------
const govNoticeSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    /** «المستلم — موظف – إدارة – جميع الموظفين». */
    recipientKind: { type: String, enum: GOV_RECIPIENT_KINDS, required: true },
    recipientUserIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    recipientDepartmentIds: { type: [Schema.Types.ObjectId], ref: 'Department', default: [] },
    /** Every account the notice reached when it was sent (its read status is per account). */
    deliveredUserIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    title: { type: String, required: true },
    body: { type: String, required: true },
    /** «نوع الإشعار — تنبيه – تعميم – تذكير – ملاحظة». */
    type: { type: String, enum: GOV_NOTICE_TYPES, required: true, index: true },
    attachmentIds: { type: [Schema.Types.ObjectId], ref: 'Attachment', default: [] },
    sentAt: { type: Date, required: true, index: true },
    sentBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    sentByName: { type: String, required: true },
    /** A circular to a department or to everyone is also a News item (Q12). */
    newsId: { type: Schema.Types.ObjectId, default: null },
    /**
     * A circular's official code `CIR-ADM-YYYY-NNN` [POL-ADM-001; DECISIONS §47 NUM2 G5], issued by the coding service when
     * it is sent (sending is its publication); `number` stays the notice's internal reference. Null for the other types.
     */
    code: { type: String, default: null },
    searchText: { type: String, default: '' },
    /**
     * The department that sent it (bd-b3, port P5 of docs/BD_PLAN.md): Governance's notices, or Business Development's
     * «الإشعارات — التواصل مع الإدارات» — one notice store, each sender with its own numbers and register. A row from
     * before the field is Governance's.
     */
    senderDepartmentCode: { type: String, default: 'governance', index: true },
  },
  { timestamps: true },
);
govNoticeSchema.index({ deliveredUserIds: 1, sentAt: -1 });
export const GovNotice = model('GovNotice', govNoticeSchema);
export type GovNoticeDoc = InferSchemaType<typeof govNoticeSchema> & { _id: Types.ObjectId };

// ---- «الملاحظات الرقابية» and «الإجراءات التصحيحية» [GOV §1.10, §2] — never deleted --------------------------------
const govActionSchema = new Schema(
  {
    seq: { type: Number, required: true },
    /** «تحديد المسؤول». */
    responsibleUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    responsibleName: { type: String, required: true },
    required: { type: String, required: true },
    /** «المدة المطلوبة للمعالجة» as a Riyadh date. */
    deadline: { type: String, required: true },
    state: { type: String, enum: GOV_ACTION_STATES, required: true, default: 'requested' },
    reply: {
      text: { type: String },
      attachmentIds: { type: [Schema.Types.ObjectId], ref: 'Attachment', default: undefined },
      at: { type: Date },
    },
    closedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    closedByName: { type: String },
    closedAt: { type: Date, default: null },
    returnReason: { type: String },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedAt: { type: Date, required: true },
    remindedAt: { type: Date, default: null },
    overdueAlertedAt: { type: Date, default: null },
  },
  { _id: false },
);
const govNoteSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    kind: { type: String, enum: GOV_NOTE_KINDS, required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    employeeUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    employeeName: { type: String },
    attachmentIds: { type: [Schema.Types.ObjectId], ref: 'Attachment', default: [] },
    state: { type: String, enum: GOV_NOTE_STATES, required: true, default: 'open', index: true },
    actions: { type: [govActionSchema], default: [] },
    closedAt: { type: Date, default: null },
    closedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    closedByName: { type: String },
    closingNote: { type: String },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
    searchText: { type: String, default: '' },
  },
  { timestamps: true },
);
govNoteSchema.index({ 'actions.responsibleUserId': 1 });
export const GovNote = model('GovNote', govNoteSchema);
export type GovNoteDoc = InferSchemaType<typeof govNoteSchema> & { _id: Types.ObjectId; createdAt?: Date };

// ---- g5: «تنبيه تأخر تنفيذ المهام والمشاريع» [GOV §1.6; DECISIONS §34 Q20] — one row per late item told, append-only ---
const govLateAlertSchema = new Schema(
  {
    /** `kind:id:due` — a rescheduled item that becomes late again is a new lateness. */
    key: { type: String, required: true, unique: true },
    // bd-b3 (port P4): Business Development's development projects join the late work.
    kind: { type: String, enum: ['task', 'it_project', 'mkt_project', 'bd_project'], required: true },
    refId: { type: Schema.Types.ObjectId, required: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null },
    number: { type: String, default: '' },
    titleAr: { type: String, default: '' },
    due: { type: String, required: true },
    alertedAt: { type: Date, required: true },
  },
  { timestamps: false },
);
export const GovLateAlert = model('GovLateAlert', govLateAlertSchema);
