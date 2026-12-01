import { Schema, model, type InferSchemaType } from 'mongoose';
import { OPS_PHASES, OPS_SOURCE_TYPES } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * Operations' execution file of one source hand-off [OPS §2.1; DECISIONS §28 Q1]. Not a second request: no number of
 * its own (it shows and is searched by the source's number), no state of its own (the state is the source record's,
 * mirrored here for filters and cards and refreshed from the source on every read). Operations owns the assignee, the
 * site as Operations corrected it, the proposed date, notes and its own files.
 */
const jobSchema = new Schema(
  {
    sourceType: { type: String, enum: OPS_SOURCE_TYPES, required: true },
    sourceId: { type: oid, required: true },
    number: { type: String, required: true, index: true },
    departmentCode: { type: String, required: true, index: true },
    referredAt: { type: Date, required: true, index: true },
    beneficiary: { name: String, customerId: { type: oid }, entityId: { type: oid } },
    serviceType: { type: String, index: true },
    serviceAr: String,
    /** «المنطقة والمدينة والعنوان»: as the source has them, unless Operations corrected them (`siteCorrected`). */
    site: { region: { type: String, index: true }, city: { type: String, index: true }, address: String, locationUrl: String, lat: Number, lng: Number },
    siteCorrected: { type: Boolean, default: false },
    requestedAt: Date,
    scheduledAt: Date,
    /** «الموظف المسؤول عن التنفيذ» and the team (O2). */
    assigneeUserId: { type: oid, ref: 'User', index: true },
    teamId: { type: oid },
    /** «الموعد المقترح للتنفيذ». */
    proposedAt: Date,
    notes: String,
    attachmentIds: { type: [oid], default: [] },
    // Mirror of the source record (never edited by itself).
    state: { type: String, required: true },
    stateAr: String,
    phase: { type: String, enum: OPS_PHASES, required: true, index: true },
    sourceDueAt: Date,
    /** «الطلبات المتأخرة» (Q10): the scheduling deadline Operations counts — the source's SLA, or the setting. */
    scheduleDueAt: Date,
    lateNotifiedAt: Date,
    sourceUpdatedAt: Date,
    receivedNotifiedAt: Date,
  },
  { timestamps: true },
);
jobSchema.index({ sourceType: 1, sourceId: 1 }, { unique: true });
jobSchema.index({ phase: 1, referredAt: -1 });
export type OpsJobDoc = InferSchemaType<typeof jobSchema>;
export const OpsJob = model('OpsJob', jobSchema);

/** Append-only log of what Operations did on its file (assignment, site, notes). The source keeps its own log. */
const jobEventSchema = new Schema(
  {
    jobId: { type: oid, required: true, index: true },
    type: { type: String, required: true },
    from: String,
    to: String,
    note: String,
    byUserId: { type: oid },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
export const OpsJobEvent = model('OpsJobEvent', jobEventSchema);

/** «الفريق المسؤول» [OPS §2.4; Q12]: a crew kept by the Operations manager. */
const teamSchema = new Schema(
  {
    nameAr: { type: String, required: true },
    leaderUserId: { type: oid, ref: 'User' },
    memberUserIds: { type: [oid], default: [] },
    active: { type: Boolean, default: true },
    deletedAt: Date,
  },
  { timestamps: true },
);
export const OpsTeam = model('OpsTeam', teamSchema);

/** Where the intake index last read each source (`updatedAt` watermark). */
const syncSchema = new Schema({ sourceType: { type: String, required: true, unique: true }, since: Date, at: Date }, { versionKey: false });
export const OpsSyncState = model('OpsSyncState', syncSchema);
