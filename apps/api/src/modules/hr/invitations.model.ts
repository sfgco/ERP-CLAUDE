import { Schema, model } from 'mongoose';
import { HR_INVITATION_DELIVERIES, HR_INVITATION_EVENTS, HR_INVITATION_STATES } from '@eayni/shared';

/**
 * An invitation to activate an employee's portal account [EP §3; HR §3.1; DECISIONS §49]. The link's secret is never
 * stored: only its SHA-256 (`tokenHash`), cleared when the invitation is used or cancelled. Re-sending replaces the hash
 * (the old link stops working) and the expiry. One live invitation per employee (`live` + a unique partial index).
 */
const invitationSchema = new Schema(
  {
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** `expired` is written by the daily job; until then an invitation past `expiresAt` reads as expired. */
    state: { type: String, enum: HR_INVITATION_STATES, default: 'sent', index: true },
    /** True while the invitation can still be used or re-sent (sent, opened, expired); false once activated or cancelled. */
    live: { type: Boolean, default: true },
    tokenHash: { type: String },
    expiresAt: { type: Date, required: true, index: true },
    sentAt: { type: Date, required: true },
    sendCount: { type: Number, default: 1 },
    /** First valid open of the current link. */
    openedAt: { type: Date },
    activatedAt: { type: Date },
    cancelledAt: { type: Date },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
    cancelReason: { type: String },
    /** The last mail of this invitation: its outcome only — the mail itself holds the link and is never kept. */
    delivery: {
      state: { type: String, enum: HR_INVITATION_DELIVERIES },
      provider: { type: String },
      at: { type: Date },
      error: { type: String },
    },
    /** Photos presigned through this invitation (a cap: the page is public). */
    photoUploads: { type: Number, default: 0 },
    /** The privacy notice the employee accepted: its version and when (§49). */
    privacy: { version: String, acceptedAt: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByName: { type: String },
  },
  { timestamps: true },
);
invitationSchema.index(
  { tokenHash: 1 },
  { name: 'token_hash_unique', unique: true, partialFilterExpression: { tokenHash: { $type: 'string' } } },
);
invitationSchema.index(
  { employeeId: 1 },
  { name: 'employee_live_unique', unique: true, partialFilterExpression: { live: true } },
);
invitationSchema.index({ createdAt: -1 });
export const HrInvitation = model('HrInvitation', invitationSchema);
export type HrInvitationDoc = InstanceType<typeof HrInvitation>;

/** The invitation's history, append-only (golden rule 3): created, sent, re-sent, opened, activated, expired, cancelled, link copied. */
const invitationEventSchema = new Schema(
  {
    invitationId: { type: Schema.Types.ObjectId, ref: 'HrInvitation', required: true, index: true },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    type: { type: String, enum: HR_INVITATION_EVENTS, required: true },
    actorUserId: { type: String },
    actorName: { type: String },
    /** Delivery outcome, cancel reason, the employee's updated fields (names only) — never a token or a password. */
    meta: { type: Schema.Types.Mixed },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
invitationEventSchema.index({ invitationId: 1, at: 1 });
export const HrInvitationEventLog = model('HrInvitationEvent', invitationEventSchema);
