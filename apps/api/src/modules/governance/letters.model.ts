import { Schema, model, type InferSchemaType } from 'mongoose';
import { GOV_LETTER_STATES } from '@eayni/shared';

/**
 * «الخطابات الصادرة» [GOV; DECISIONS §34 GOV-r د]. Governance writes only these collections. A letter is never deleted
 * (a draft is cancelled); its events are inserted, never changed; an approved number is never reused.
 */

/**
 * «رقم الصادر»: one row per number of a Gregorian year (Riyadh), unique on (year, seq). A number is `held` by one letter
 * until its hold ends, `free` once a hold ended or was given back (the next hold takes the lowest free number first, so
 * the approved numbers have no gap), and `approved` for good once its letter is approved.
 */
const govLetterNumberSchema = new Schema(
  {
    year: { type: Number, required: true },
    seq: { type: Number, required: true },
    state: { type: String, enum: ['held', 'free', 'approved'], required: true },
    letterId: { type: Schema.Types.ObjectId, default: null },
    heldAt: { type: Date, default: null },
    heldUntil: { type: Date, default: null },
    approvedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);
govLetterNumberSchema.index({ year: 1, seq: 1 }, { unique: true });
govLetterNumberSchema.index({ year: 1, state: 1, seq: 1 });
govLetterNumberSchema.index({ state: 1, heldUntil: 1 });
export const GovLetterNumber = model('GovLetterNumber', govLetterNumberSchema);

const holdSchema = new Schema(
  {
    numberId: { type: Schema.Types.ObjectId, required: true },
    year: { type: Number, required: true },
    seq: { type: Number, required: true },
    heldAt: { type: Date, required: true },
    heldUntil: { type: Date, required: true },
  },
  { _id: false },
);

const govLetterSchema = new Schema(
  {
    /** The issuing department (the author's). */
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    subject: { type: String, required: true },
    body: { type: String, required: true },
    /** «المرفقات»: typed by hand (a text or a count). */
    attachmentsNote: { type: String, default: '' },
    /** «نوع الصادر»: the label chosen from `governance.letters.types` when the letter was written. */
    letterType: { type: String, default: '' },
    state: { type: String, enum: GOV_LETTER_STATES, required: true, default: 'draft', index: true },
    /** The current hold of a number, or null (none yet, or it ended). An approved letter keeps its final number here. */
    hold: { type: holdSchema, default: null },
    /** Set once at approval: the outgoing number and the letter's date (the day its number was held). */
    outgoing: {
      type: new Schema({ year: Number, seq: Number, label: String, date: Date }, { _id: false }),
      default: null,
    },
    /** The signature and stamp files in force when the letter was approved (placed on it from then on, never before). */
    seal: {
      type: new Schema(
        {
          signatureAttachmentId: { type: Schema.Types.ObjectId, default: null },
          stampAttachmentId: { type: Schema.Types.ObjectId, default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    /** Once forwarded to the executive, the executive reads it. */
    forwardedAt: { type: Date, default: null },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    approvedByName: { type: String },
    returnReason: { type: String },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, required: true },
    searchText: { type: String, default: '' },
  },
  { timestamps: true },
);
export const GovLetter = model('GovLetter', govLetterSchema);
export type GovLetterDoc = InferSchemaType<typeof govLetterSchema> & {
  _id: unknown;
  createdAt?: Date;
  updatedAt?: Date;
};

/** «سجل الخطاب»: held, hold expired, edited, submitted, returned, forwarded, approved, printed, downloaded… — append-only. */
const govLetterEventSchema = new Schema(
  {
    letterId: { type: Schema.Types.ObjectId, required: true },
    type: { type: String, required: true },
    /** The outgoing number the event concerns (a hold, its end, its return). */
    number: { type: String },
    note: { type: String },
    byUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    byName: { type: String },
    at: { type: Date, required: true, default: () => new Date() },
  },
  { versionKey: false },
);
govLetterEventSchema.index({ letterId: 1, at: 1 });
export const GovLetterEvent = model('GovLetterEvent', govLetterEventSchema);
