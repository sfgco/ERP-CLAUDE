import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { GOV_LETTER_STATES } from '@eayni/shared';

/**
 * «الخطابات الصادرة» [GOV; DECISIONS §34 GOV-r د]. Governance writes only these collections. A letter is never deleted
 * (a draft is cancelled); its events are inserted, never changed; an approved number is never reused.
 */

/**
 * «رقم الصادر» [POL-ADM-001; DECISIONS §47 NUM2 G1, G3]: the letter's official code is issued by the coding service at
 * approval and kept in `outgoing`. The former two-hour holds (`govletternumbers`, `hold`) are no longer written; the
 * collection stays for the history of the numbers given before the policy.
 */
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
    /**
     * Set once at approval: the official code (`label`, `LTR-OUT-YYYY-NNN` — a letter approved before the policy keeps its
     * `NNNNN/ع`), its year and serial, and the letter's date (the day of approval, when the code was issued).
     */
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
    /**
     * Who wrote the letter's text [DECISIONS §50 FLW-22]: its creator and every author who saved a change to its subject or
     * body (`GOV_LETTER_TEXT_FIELDS`). It only grows — the edit's event and audit entry say who and what — and none of
     * them reviews, raises, returns or approves the letter. A letter written before FLW-22 has none: its writers are read
     * from its log until its next edit fills it.
     */
    writerIds: { type: [Schema.Types.ObjectId], default: undefined },
    searchText: { type: String, default: '' },
  },
  { timestamps: true },
);
export const GovLetter = model('GovLetter', govLetterSchema);
export type GovLetterDoc = InferSchemaType<typeof govLetterSchema> & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

/** «سجل الخطاب»: created, edited, submitted, returned, forwarded, approved, printed, downloaded… — append-only. */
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
