import { Schema, model, type InferSchemaType } from 'mongoose';
import { IT_SOURCE_TYPES } from '@eayni/shared';

/**
 * IT's file over a source [docs/IT_PLAN.md §3.1; DECISIONS §32 Q1] — one per ticket, CS transfer or end of service,
 * unique on the pair, with **no number and no state of its own** (the `prcCases` / `finCases` / `opsJobs` method). It
 * holds only what IT adds: its notes, the device(s) concerned and, for an end of service, the accounts closed. The source's list fields are read
 * live through its port, never copied.
 */
const checklistRowSchema = new Schema(
  { code: { type: String, required: true }, labelAr: String, done: { type: Boolean, default: false }, note: String, at: Date, byUserId: { type: Schema.Types.ObjectId, ref: 'User' } },
  { _id: false },
);
const itCaseSchema = new Schema(
  {
    sourceType: { type: String, enum: IT_SOURCE_TYPES, required: true },
    sourceId: { type: Schema.Types.ObjectId, required: true },
    notes: { type: String, default: '' },
    checklist: { type: [checklistRowSchema], default: [] },
    /** it2: the device(s) the request is about — read by the device's page and «أكثر الأعطال». */
    assetIds: { type: [Schema.Types.ObjectId], ref: 'ItAsset', default: [], index: true },
    /** it3: the system(s) the request is about, and the outage that produced it. */
    systemIds: { type: [Schema.Types.ObjectId], ref: 'ItSystem', default: [], index: true },
    outageId: { type: Schema.Types.ObjectId, ref: 'ItOutage', default: null, index: true },
  },
  { timestamps: true, collection: 'itcases' },
);
itCaseSchema.index({ sourceType: 1, sourceId: 1 }, { unique: true });
export const ItCase = model('ItCase', itCaseSchema);
export type ItCaseDoc = InferSchemaType<typeof itCaseSchema>;

/** IT's append-only log on a file: inserted, never updated or deleted (golden rule 3). */
const itEventSchema = new Schema(
  {
    sourceType: { type: String, required: true },
    sourceId: { type: String, required: true },
    type: { type: String, required: true },
    from: String,
    to: String,
    note: String,
    byUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    byName: String,
    at: { type: Date, default: Date.now },
  },
  { collection: 'itevents' },
);
itEventSchema.index({ sourceType: 1, sourceId: 1, at: 1 });
export const ItEvent = model('ItEvent', itEventSchema);
