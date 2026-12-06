import { Schema, model } from 'mongoose';
import { IT_BACKUP_KINDS, IT_BACKUP_RESULTS, IT_REVIEW_SCOPES, IT_SEC_KINDS, IT_SEC_SEVERITIES, IT_SEC_STATES } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * «الأمن والصلاحيات» [IT §7.5; docs/IT_PLAN.md §3.9; DECISIONS §32 Q25–Q27]. The platform's own facts (sign-ins,
 * sessions, accounts, audit, outbox) are read where they live and never copied here; IT records only what the
 * platform does not know: the vulnerabilities and incidents, the backup runs and the access reviews.
 */

/** One register of vulnerabilities and incidents, `SEC-YYYY-#####`; every step stays in `updates` (append-only). */
const itSecurityItemSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    kind: { type: String, enum: IT_SEC_KINDS, required: true, index: true },
    title: { type: String, required: true },
    severity: { type: String, enum: IT_SEC_SEVERITIES, required: true, index: true },
    foundOn: { type: String, required: true },
    foundHow: { type: String, required: true },
    details: { type: String, default: '' },
    systemIds: { type: [oid], default: [] },
    assetIds: { type: [oid], default: [] },
    ownerUserId: { type: oid, ref: 'User', required: true },
    state: { type: String, enum: IT_SEC_STATES, default: 'open', index: true },
    closedAt: { type: Date, default: null },
    updates: {
      type: [{ _id: false, action: String, from: String, to: String, note: String, byUserId: { type: oid, ref: 'User' }, byName: String, at: Date }],
      default: [],
    },
    createdByUserId: { type: oid, ref: 'User' },
  },
  { collection: 'itsecurityitems', timestamps: true },
);
export const ItSecurityItem = model('ItSecurityItem', itSecurityItemSchema);

/** A backup run of one system — inserted, never changed (Q26). */
const itBackupSchema = new Schema(
  {
    systemId: { type: oid, ref: 'ItSystem', required: true, index: true },
    day: { type: String, required: true, index: true },
    kind: { type: String, enum: IT_BACKUP_KINDS, required: true },
    result: { type: String, enum: IT_BACKUP_RESULTS, required: true },
    restoreResult: { type: String, enum: [...IT_BACKUP_RESULTS, null], default: null },
    note: { type: String, default: '' },
    byUserId: { type: oid, ref: 'User' },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { collection: 'itbackups', versionKey: false },
);
export const ItBackup = model('ItBackup', itBackupSchema);

/** An access review — inserted, never changed (Q27). The changes it led to are made and audited in the admin screens. */
const itAccessReviewSchema = new Schema(
  {
    day: { type: String, required: true, index: true },
    scope: { type: String, enum: IT_REVIEW_SCOPES, required: true },
    scopeRef: { type: String, default: '' },
    scopeLabelAr: { type: String, default: '' },
    /** How many accounts the scope held when reviewed; the reviewer's own account is never among them. */
    accountsReviewed: { type: Number, default: 0 },
    excludesReviewer: { type: Boolean, default: false },
    findings: { type: String, required: true },
    actions: { type: String, default: '' },
    nextReviewOn: { type: String, default: null },
    reviewerUserId: { type: oid, ref: 'User', required: true },
    reviewerName: String,
    at: { type: Date, default: () => new Date() },
  },
  { collection: 'itaccessreviews', versionKey: false },
);
export const ItAccessReview = model('ItAccessReview', itAccessReviewSchema);

/** Monthly KPI targets of IT [plan §7.2; Q29] — append-only versions with reason and editor; none is seeded. */
const itTargetSchema = new Schema(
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
  { collection: 'ittargets', versionKey: false },
);
itTargetSchema.index({ kpiCode: 1, period: 1, version: 1 }, { unique: true });
export const ItTarget = model('ItTarget', itTargetSchema);
