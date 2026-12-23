import { Schema, model, type InferSchemaType } from 'mongoose';
import { GOV_INCOMING_STATES } from '@eayni/shared';
import { freeze, refuseDeletes } from '../../core/coding/model';

/**
 * «الخطابات والمستندات الواردة» [POL-ADM-001 control 8; DECISIONS §47 NUM2 «الوارد» I1–I5]. Governance writes only these
 * collections. A record is never deleted (it is cancelled and keeps its number); what identifies it — the code, the
 * sender, its original number, the dates and the subject — never changes, and its events are inserted, never changed.
 * The hooks refuse it at the model, whatever the caller (golden rule 1, belt and braces).
 */
const govIncomingSchema = new Schema(
  {
    /** `NTC-REC-YYYY-NNN`: issued by the coding service at registration, in the same transaction (I2). */
    code: { type: String, required: true, unique: true },
    /** The registering desk (Governance): the department responsible for the number in «سجل الترميز» (I1). */
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true },
    senderName: { type: String, required: true },
    originalNumber: { type: String, required: true },
    /** `YYYY-MM-DD` (Riyadh), the sender's date of the document, when given. */
    originalDate: { type: String, default: null },
    /** `YYYY-MM-DD` (Riyadh): the day it reached the cooperative. */
    receivedDate: { type: String, required: true, index: true },
    subject: { type: String, required: true },
    summary: { type: String, default: '' },
    notes: { type: String, default: '' },
    /** The department it is referred to now (one at a time — I6); every referral stays in the events. */
    referredDepartmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    referredAt: { type: Date, default: null },
    attachmentIds: { type: [Schema.Types.ObjectId], default: [] },
    state: { type: String, enum: GOV_INCOMING_STATES, required: true, default: 'registered', index: true },
    cancelReason: { type: String, default: '' },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    cancelledByName: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
  },
  { timestamps: true },
);
govIncomingSchema.index({ createdAt: -1 });
/** What identifies the record never changes after registration (I4); a correction is a cancel and a new registration. */
export const GOV_INCOMING_FROZEN = [
  'code',
  'departmentId',
  'senderName',
  'originalNumber',
  'originalDate',
  'receivedDate',
  'subject',
  'createdBy',
  'createdByName',
] as const;
freeze(govIncomingSchema, GOV_INCOMING_FROZEN, 'سجل الوارد');
refuseDeletes(govIncomingSchema, 'سجل الوارد');
export const GovIncoming = model('GovIncoming', govIncomingSchema);
export type GovIncomingDoc = InferSchemaType<typeof govIncomingSchema> & {
  _id: unknown;
  createdAt?: Date;
  updatedAt?: Date;
};

/** «سجل الوارد»: registered, edited, files added, referred, cancelled — inserted, never changed or deleted. */
const govIncomingEventSchema = new Schema(
  {
    incomingId: { type: Schema.Types.ObjectId, required: true },
    type: { type: String, required: true },
    /** The department of a referral. */
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', default: null },
    note: { type: String, default: '' },
    byUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    byName: { type: String, default: '' },
    at: { type: Date, required: true, default: () => new Date() },
  },
  { versionKey: false },
);
govIncomingEventSchema.index({ incomingId: 1, at: 1 });
freeze(govIncomingEventSchema, [], 'سجل أحداث الوارد', { noUpdates: true });
refuseDeletes(govIncomingEventSchema, 'سجل أحداث الوارد');
export const GovIncomingEvent = model('GovIncomingEvent', govIncomingEventSchema);
