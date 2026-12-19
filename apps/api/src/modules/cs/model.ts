import { Schema, model } from 'mongoose';
import { CS_CHANNELS, CS_CONVERSATION_STATES, CS_CONVERSATION_TYPES, CS_MESSAGE_KINDS, CS_PRIORITIES, CS_TRANSFER_STATES } from '@eayni/shared';

/**
 * Customer Service collections [CS §6; docs/CS_PLAN.md §3]. Only this module writes them. The customer is the one CRM
 * file (golden rule 2): a conversation references it and never copies it; the typed contact is kept only while no file
 * is linked. Messages, events and the share log are append-only (golden rule 3).
 */
const oid = Schema.Types.ObjectId;

/** المحادثة — the fifteen inputs of CS §6.5. */
const conversationSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    departmentId: { type: oid, ref: 'Department', required: true },
    customerId: { type: oid, ref: 'Customer', index: true },
    /** What the agent typed while no customer file is linked [CS §6.4]. */
    contact: { name: String, phone: String, phoneDigits: { type: String, index: true }, organizationName: String, email: String },
    channel: { type: String, enum: CS_CHANNELS, required: true, index: true },
    platform: String,
    type: { type: String, enum: CS_CONVERSATION_TYPES, required: true, index: true },
    subject: { type: String, required: true },
    details: { type: String, required: true },
    attachmentIds: { type: [oid], default: [] },
    assigneeUserId: { type: oid, ref: 'User', index: true },
    priority: { type: String, enum: CS_PRIORITIES, default: 'medium', index: true },
    // workflow
    state: { type: String, enum: CS_CONVERSATION_STATES, required: true, index: true },
    stateEnteredAt: { type: Date, required: true },
    dueAt: Date,
    closedAt: Date,
    resolution: String,
    rating: { score: Number, comment: String, at: Date, recordedByUserId: { type: oid }, source: String },
    previousConversationId: { type: oid, ref: 'CsConversation', index: true },
    /** A complaint the agent linked to an earlier complaint of the same customer [CS §6.11; DECISIONS §27 Q14]. */
    repeatedComplaint: { type: Boolean, default: false, index: true },
    leadId: { type: oid, ref: 'Lead' },
    // timing [CS §6.10, §6.11; DECISIONS §27 Q6]
    receivedAt: { type: Date, required: true, index: true },
    firstResponseAt: Date,
    responseDueAt: Date,
    /** Null while the conversation waits for the customer: the remaining minutes are kept instead. */
    resolveDueAt: Date,
    resolveRemainingMinutes: Number,
    /** Whether a resolution target existed when the conversation was registered (for «ضمن المدة المستهدفة»). */
    hadResolveTarget: { type: Boolean, default: false },
    waitingSince: Date,
    waitedMs: { type: Number, default: 0 },
    completedAt: Date,
    responseOverdueNotifiedAt: Date,
    resolutionOverdueNotifiedAt: Date,
    /** The open transfer's department while «محال لقسم آخر» (C2). */
    transferredToCode: String,
    /** Set by a channel adapter; empty for manual entry. */
    external: { adapter: String, threadId: String },
    createdByUserId: { type: oid, ref: 'User' },
    deletedAt: Date,
  },
  { timestamps: true },
);
conversationSchema.index({ state: 1, assigneeUserId: 1, receivedAt: -1 });
conversationSchema.index({ 'external.adapter': 1, 'external.threadId': 1 }, { partialFilterExpression: { 'external.threadId': { $type: 'string' } } });
// «الطلبات الواقفة» reads by state and the time it entered it [INSIGHTS_PLAN §3.5].
conversationSchema.index({ state: 1, stateEnteredAt: 1 });
export const CsConversation = model('CsConversation', conversationSchema);

/** Messages, calls and internal notes of a conversation — append-only: no update or delete path exists [CS §6.4, §6.9]. */
const messageSchema = new Schema(
  {
    conversationId: { type: oid, ref: 'CsConversation', required: true, index: true },
    kind: { type: String, enum: CS_MESSAGE_KINDS, required: true },
    channel: { type: String, enum: CS_CHANNELS, required: true },
    body: { type: String, required: true },
    attachmentIds: { type: [oid], default: [] },
    authorUserId: { type: oid, ref: 'User' },
    authorName: String,
    occurredAt: { type: Date, required: true },
    at: { type: Date, default: () => new Date() },
    source: { type: String, enum: ['manual', 'adapter'], default: 'manual' },
    externalId: String,
    call: { direction: String, outcome: String, followUpTaskId: { type: oid }, followUpTaskNumber: String },
    /** Outgoing text typed here and sent outside the system until a channel is connected (DECISIONS §27 Q1). */
    delivery: { state: { type: String, enum: ['recorded', 'sent', 'failed'] }, emailMessageId: { type: oid } },
  },
  { versionKey: false },
);
messageSchema.index({ conversationId: 1, occurredAt: 1 });
messageSchema.index({ externalId: 1 }, { unique: true, partialFilterExpression: { externalId: { $type: 'string' } } });
export const CsMessage = model('CsMessage', messageSchema);

/** Append-only log of what happened to a conversation or a transfer [CS §6.12 «حفظ سجل التواصل والتحويلات والإجراءات»]. */
const eventSchema = new Schema(
  {
    recordType: { type: String, required: true },
    recordId: { type: oid, required: true },
    type: { type: String, required: true },
    from: String,
    to: String,
    note: String,
    fields: { type: [String], default: [] },
    byUserId: { type: oid },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
eventSchema.index({ recordType: 1, recordId: 1, at: 1 });
export const CsEvent = model('CsEvent', eventSchema);

/**
 * التحويل إلى قسم — the thirteen data items of CS §6.7. One Customer Service record that the receiving department works
 * in a thin stage (DECISIONS §27 Q2); the customer's name is kept for a caller who has no file yet.
 */
const transferSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    conversationId: { type: oid, ref: 'CsConversation', required: true, index: true },
    conversationNumber: { type: String, required: true },
    customerId: { type: oid, ref: 'Customer', index: true },
    customerName: String,
    fromDepartmentId: { type: oid, ref: 'Department', required: true },
    toDepartmentId: { type: oid, ref: 'Department', required: true },
    toDepartmentCode: { type: String, required: true, index: true },
    topic: { type: String, required: true },
    priority: { type: String, enum: CS_PRIORITIES, required: true },
    description: { type: String, required: true },
    attachmentIds: { type: [oid], default: [] },
    /** «الموظف المسؤول عن المتابعة» — a Customer Service user. */
    followUpUserId: { type: oid, ref: 'User', required: true, index: true },
    /** Who handles it in the receiving department. */
    assigneeUserId: { type: oid, ref: 'User', index: true },
    transferredAt: { type: Date, required: true, index: true },
    /** «الموعد المستهدف للمعالجة» — a Riyadh day; empty until the agent or the target table gives one. */
    targetDate: String,
    // workflow
    state: { type: String, enum: CS_TRANSFER_STATES, required: true, index: true },
    stateEnteredAt: { type: Date, required: true },
    dueAt: Date,
    closedAt: Date,
    result: String,
    resultAt: Date,
    resultByUserId: { type: oid, ref: 'User' },
    resultAttachmentIds: { type: [oid], default: [] },
    question: String,
    answer: String,
    sentBackReason: String,
    /** Sent to the wrong department: returned by it, or withdrawn as such by Customer Service [CS §6.11; Q15]. */
    misrouted: { reason: String, by: String, byUserId: { type: oid }, at: Date },
    withdrawn: { type: Boolean, default: false },
    overdueNotifiedAt: Date,
    createdByUserId: { type: oid, ref: 'User' },
    deletedAt: Date,
  },
  { timestamps: true },
);
transferSchema.index({ toDepartmentCode: 1, state: 1, transferredAt: -1 });
// «الطلبات الواقفة» reads by state and the time it entered it [INSIGHTS_PLAN §3.5].
transferSchema.index({ state: 1, stateEnteredAt: 1 });
export const CsTransfer = model('CsTransfer', transferSchema);

/**
 * سجل الاطلاع والتنزيل والإرسال — append-only [CS §6.6 «توثيق عملية المشاركة في سجل العميل»، «تسجيل عمليات الاطلاع
 * والتنزيل والإرسال»]: views of contracts and invoices, every download and every send done through Customer Service.
 */
const shareLogSchema = new Schema(
  {
    customerId: { type: oid, ref: 'Customer', required: true, index: true },
    conversationId: { type: oid, ref: 'CsConversation' },
    action: { type: String, enum: ['view', 'download', 'send'], required: true },
    dataKind: { type: String, required: true },
    recordType: String,
    recordId: { type: oid },
    recordNumber: String,
    attachmentId: { type: oid },
    channel: String,
    recipient: String,
    note: String,
    emailMessageId: { type: oid },
    byUserId: { type: oid, ref: 'User', required: true, index: true },
    byName: String,
    at: { type: Date, default: () => new Date(), index: true },
  },
  { versionKey: false },
);
shareLogSchema.index({ customerId: 1, at: -1 });
export const CsShareLog = model('CsShareLog', shareLogSchema);

/**
 * فترة عدم نشاط — one row per spell [CS §6.2 «تنبيه آلي بالعملاء غير النشطين لأكثر من 60 يوماً»; DECISIONS §27 Q8]: opened
 * by the daily scan, closed when activity returns; the source of «العملاء غير النشطين» and «الذين تمت إعادة تنشيطهم».
 */
const inactivitySchema = new Schema(
  {
    // Indexed by the partial unique index below (one open spell per customer).
    customerId: { type: oid, ref: 'Customer', required: true },
    lastActivityAt: { type: Date, required: true },
    lastActivityKind: String,
    flaggedAt: { type: Date, required: true, index: true },
    notifiedAt: Date,
    reactivationRequestId: { type: oid, ref: 'CsReactivation' },
    reactivatedAt: { type: Date, index: true },
    reactivatedBy: String,
  },
  { versionKey: false },
);
// One open spell per customer.
inactivitySchema.index({ customerId: 1 }, { unique: true, partialFilterExpression: { reactivatedAt: null } });
export const CsInactivity = model('CsInactivity', inactivitySchema);

/** طلب حملة إعادة تنشيط إلى التسويق [CS §6.2 step 7; DECISIONS §27 Q18] — no contact data is copied into it. */
const reactivationSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    filter: { region: String, segment: String, since: String },
    customerIds: { type: [oid], default: [] },
    note: { type: String, required: true },
    requestedByUserId: { type: oid, ref: 'User', required: true },
    state: { type: String, enum: ['sent', 'answered'], default: 'sent', index: true },
    marketing: { campaignId: String, campaignLabel: String, note: String, byUserId: { type: oid }, at: Date },
  },
  { timestamps: true },
);
export const CsReactivation = model('CsReactivation', reactivationSchema);

/** Monthly KPI targets — append-only versions [CS §6.11; CLAUDE.md KPI framework]. */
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
export const CsTarget = model('CsTarget', targetSchema);
