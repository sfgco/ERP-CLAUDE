import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { LEGAL_DELIVERY, LEGAL_INBOUND_MATCH, LEGAL_MESSAGE_KINDS, LEGAL_PRIORITIES, LEGAL_REQUEST_TYPES, LEGAL_STATES, LEGAL_UNMATCHED_REASONS } from '@eayni/shared';

/**
 * Legal Affairs [LEG; docs/LEGAL_PLAN.md §3; DECISIONS §33]. One request `LEG-YYYY-#####` carries every mail out, every
 * reply in, every attachment and every version of its documents («ربط جميع المراسلات برقم الطلب الأصلي» [LEG §1.3]).
 * Versions, messages, inbound mails and events are inserted, never updated or deleted — only an inbound mail's match
 * state moves forward (unmatched → attached / discarded). A legal request is never deleted (Q12).
 */
const legalRequestSchema = new Schema(
  {
    /** «رقم الطلب — تلقائي من النظام» [LEG §2]. */
    number: { type: String, required: true, unique: true },
    /** «الإدارة المرسلة — تلقائي حسب حساب الموظف»: the sender's own department at sending, never chosen. */
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    /** «اسم مقدم الطلب — تلقائي»: a snapshot of the name at sending. */
    requesterUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    requesterNameAr: { type: String, required: true },
    /** «تاريخ الإرسال — تلقائي». */
    sentAt: { type: Date, required: true },
    type: { type: String, enum: LEGAL_REQUEST_TYPES, required: true },
    typeOther: { type: String, default: '' },
    title: { type: String, required: true },
    details: { type: String, required: true },
    /** «المرفقات»: the current version's files (every version keeps its own set — `LegalVersion`). */
    attachmentIds: { type: [Schema.Types.ObjectId], ref: 'Attachment', default: [] },
    priority: { type: String, enum: LEGAL_PRIORITIES, required: true },
    /** «حالة الطلب: مرسل – قيد المراجعة – يتطلب تعديلًا – مكتمل» [LEG §3]. */
    state: { type: String, enum: LEGAL_STATES, required: true, default: 'sent', index: true },
    /** The current version number (1 = the original). */
    version: { type: Number, required: true, default: 1 },
    /** The per-request reply token of answer c (`R-` + 8 characters); shown to Legal only. */
    replyToken: { type: String, required: true, unique: true },
    reviewerUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    /** «تاريخ الاستلام — تلقائي» [LEG §3]: when legal replies arrived (Q17). */
    firstReplyAt: { type: Date, default: null },
    lastReplyAt: { type: Date, default: null },
    replyCount: { type: Number, default: 0 },
    /** The last send or resend of the request to the representative (the no-reply alert counts from it). */
    lastSentAt: { type: Date, required: true },
    completedAt: { type: Date, default: null },
    /** The no-reply alert is sent once per version (Q20). */
    alertedVersion: { type: Number, default: 0 },
    /** Normalised Arabic of the number, title, details, the words of «أخرى» and every reply, for search [LEG §1.8]. */
    searchText: { type: String, default: '' },
  },
  { timestamps: true, collection: 'legalrequests' },
);
legalRequestSchema.index({ departmentId: 1, state: 1, sentAt: -1 });
legalRequestSchema.index({ sentAt: -1 });
export const LegalRequest = model('LegalRequest', legalRequestSchema);
export type LegalRequestDoc = InferSchemaType<typeof legalRequestSchema> & { _id: Types.ObjectId };

/** «سجل التعديلات — حفظ جميع النسخ السابقة» [LEG §1.6, §3]: one row per version, append-only. */
const legalVersionSchema = new Schema(
  {
    requestId: { type: Schema.Types.ObjectId, ref: 'LegalRequest', required: true },
    version: { type: Number, required: true },
    kind: { type: String, enum: ['original', 'resend'], required: true },
    type: { type: String, enum: LEGAL_REQUEST_TYPES, required: true },
    typeOther: { type: String, default: '' },
    title: { type: String, required: true },
    details: { type: String, required: true },
    priority: { type: String, enum: LEGAL_PRIORITIES, required: true },
    /** The full set of files of this version — the previous files stay attached to their versions. */
    attachmentIds: { type: [Schema.Types.ObjectId], ref: 'Attachment', default: [] },
    /** «التعديلات»: what was changed (required from version 2). */
    changeNote: { type: String, default: '' },
    /** «اسم الموظف» and «تاريخ التعديل». */
    byUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    byNameAr: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { collection: 'legalversions' },
);
legalVersionSchema.index({ requestId: 1, version: 1 }, { unique: true });
export const LegalVersion = model('LegalVersion', legalVersionSchema);

/** The correspondence of a request, out and in [LEG §1.1–§1.3, §3 «الرد القانوني»]; append-only. */
const legalMessageSchema = new Schema(
  {
    requestId: { type: Schema.Types.ObjectId, ref: 'LegalRequest', required: true },
    number: { type: String, required: true },
    version: { type: Number, required: true },
    direction: { type: String, enum: ['out', 'in'], required: true },
    kind: { type: String, enum: LEGAL_MESSAGE_KINDS, required: true },
    from: { type: String, default: '' },
    to: { type: [String], default: [] },
    subject: { type: String, default: '' },
    bodyText: { type: String, default: '' },
    attachmentIds: { type: [Schema.Types.ObjectId], ref: 'Attachment', default: [] },
    /** The raw inbound mail a representative's reply came from. */
    inboundId: { type: Schema.Types.ObjectId, ref: 'LegalInbound', default: null },
    /** Attached by the officer from «ردود غير مطابقة» (answer c). */
    attachedManually: { type: Boolean, default: false },
    byUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    byNameAr: { type: String, default: '' },
    delivery: { type: String, enum: LEGAL_DELIVERY, required: true },
    provider: { type: String, default: null },
    providerMessageId: { type: String, default: null },
    error: { type: String, default: null },
    at: { type: Date, required: true },
  },
  { collection: 'legalmessages' },
);
legalMessageSchema.index({ requestId: 1, at: 1 });
legalMessageSchema.index({ direction: 1, at: -1 });
export const LegalMessage = model('LegalMessage', legalMessageSchema);

/** Every mail that reached the inbound port, as received (answer c). Only `match` and the decision move forward. */
const legalInboundSchema = new Schema(
  {
    /** The provider's message id (or the simulator's): the same mail delivered twice is stored once. */
    messageId: { type: String, required: true, unique: true },
    from: { type: String, required: true },
    to: { type: [String], default: [] },
    subject: { type: String, default: '' },
    bodyText: { type: String, default: '' },
    attachmentIds: { type: [Schema.Types.ObjectId], ref: 'Attachment', default: [] },
    receivedAt: { type: Date, required: true },
    source: { type: String, enum: ['dev_simulator', 'provider'], required: true },
    simulatedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    match: { type: String, enum: LEGAL_INBOUND_MATCH, required: true, index: true },
    reason: { type: String, enum: [...LEGAL_UNMATCHED_REASONS, null], default: null },
    requestId: { type: Schema.Types.ObjectId, ref: 'LegalRequest', default: null, index: true },
    decidedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decidedByNameAr: { type: String, default: '' },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, default: '' },
  },
  { collection: 'legalinbound' },
);
legalInboundSchema.index({ match: 1, receivedAt: -1 });
export const LegalInbound = model('LegalInbound', legalInboundSchema);

/** The request's own log, append-only (golden rule 3). */
const legalEventSchema = new Schema(
  {
    requestId: { type: Schema.Types.ObjectId, ref: 'LegalRequest', required: true },
    type: { type: String, required: true },
    from: { type: String, default: null },
    to: { type: String, default: null },
    version: { type: Number, default: null },
    note: { type: String, default: '' },
    byUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    byNameAr: { type: String, default: '' },
    at: { type: Date, required: true },
  },
  { collection: 'legalevents' },
);
legalEventSchema.index({ requestId: 1, at: 1 });
export const LegalEvent = model('LegalEvent', legalEventSchema);
