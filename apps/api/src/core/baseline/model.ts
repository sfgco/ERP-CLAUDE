import { Schema, model } from 'mongoose';

/**
 * Two documents, both platform state (never business data):
 * - `_id: 'marker'` — `hash` of the baseline definitions last applied in full, and when.
 * - `_id: 'lock'` — the container applying a new baseline now (`holder`) and until when its lease runs (`leaseUntil`).
 */
const baselineStateSchema = new Schema(
  {
    _id: { type: String, required: true },
    hash: { type: String },
    appliedAt: { type: Date },
    holder: { type: String },
    leaseUntil: { type: Date },
    acquiredAt: { type: Date },
  },
  { versionKey: false },
);
export const BaselineState = model('BaselineState', baselineStateSchema, 'baseline_state');
