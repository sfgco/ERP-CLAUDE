import { Schema, model } from 'mongoose';

/**
 * «الملخص الأسبوعي» [DECISIONS §45 Q10, Q14 (a); INSIGHTS_PLAN §3.6]: one row per department and week, append-only
 * (golden rule 3) — inserted once by the job and never updated or deleted. The unique index makes a second run of the
 * same week write nothing.
 */
const lineSchema = new Schema(
  { text: { type: String, required: true }, link: { type: String, default: null } },
  { _id: false },
);

const weeklySummarySchema = new Schema(
  {
    department: { type: String, required: true },
    departmentAr: { type: String, required: true },
    /** The Riyadh Sunday and Saturday of the week summarized. */
    weekFrom: { type: String, required: true },
    weekTo: { type: String, required: true },
    /** The allow-listed facts pack the text was written from (`WeeklySummaryFacts`). */
    facts: { type: Schema.Types.Mixed, required: true },
    lines: { type: [lineSchema], default: [] },
    writer: { type: String, required: true },
    writtenAt: { type: Date, required: true },
  },
  { versionKey: false },
);
weeklySummarySchema.index({ department: 1, weekFrom: 1 }, { unique: true });
weeklySummarySchema.index({ weekFrom: -1 });

export const WeeklySummary = model('WeeklySummary', weeklySummarySchema);
