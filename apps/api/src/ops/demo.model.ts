import { Schema, model } from 'mongoose';

/**
 * Every document the staging demo seed created, by collection, so `purgeDemo` can remove exactly those (staging
 * readiness item 3). A row with `restore` is a document that existed before the seed: `purgeDemo` puts back the
 * previous value of each field the seed set (`seeded`), and only while the field still holds the seeded value.
 */
const demoRecordSchema = new Schema(
  {
    collectionName: { type: String, required: true, index: true },
    docId: { type: Schema.Types.Mixed, required: true },
    batch: { type: String, required: true, index: true },
    restore: { type: Schema.Types.Mixed },
    seeded: { type: Schema.Types.Mixed },
    createdAt: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
demoRecordSchema.index({ collectionName: 1, docId: 1 }, { unique: true });
export const DemoRecord = model('DemoRecord', demoRecordSchema, 'demo_records');

/**
 * Progress of the staging demo seed, which runs over several calls (docs/DEPLOY.md "Staging demo data"): one document,
 * `_id: 'staging'`. `preIds` holds every document id that existed before the first call (by collection), so each call
 * tags whatever appeared since — also what a call cut short by its timeout left behind; `preFields` the fields
 * `purgeDemo` restores; `done` the steps run whole; `lockedUntil` keeps two calls from running at once. Removed by
 * `purgeDemo`.
 */
const demoSeedStateSchema = new Schema(
  {
    _id: { type: String, required: true },
    batch: { type: String, required: true },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date },
    done: { type: [String], default: [] },
    preIds: { type: Schema.Types.Mixed, required: true },
    preFields: { type: Schema.Types.Mixed, required: true },
    lockedUntil: { type: Date },
  },
  { versionKey: false, minimize: false },
);
export const DemoSeedState = model('DemoSeedState', demoSeedStateSchema, 'demo_seed_state');
