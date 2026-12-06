import { Schema, model } from 'mongoose';

const oid = Schema.Types.ObjectId;

/**
 * Monthly KPI targets of Procurement [PRC §8; CLAUDE.md KPI framework; DECISIONS §31 Q21] — append-only versions with
 * the reason and the editor. None is seeded: the targets are the owner's.
 */
const prcTargetSchema = new Schema(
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
prcTargetSchema.index({ kpiCode: 1, period: 1, version: 1 }, { unique: true });
export const PrcTarget = model('PrcTarget', prcTargetSchema);
