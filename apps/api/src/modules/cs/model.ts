import { Schema, model } from 'mongoose';
import { CS_CHANNELS, CS_CONVERSATION_STATES, CS_CONVERSATION_TYPES, CS_MESSAGE_KINDS, CS_PRIORITIES } from '@eayni/shared';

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
