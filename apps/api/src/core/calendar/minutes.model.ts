import { Schema, model, type ClientSession, type InferSchemaType, type Types } from 'mongoose';
import { MEETING_MINUTES_OPEN, MEETING_MINUTES_STATES } from '@eayni/shared';

/**
 * «محاضر الاجتماعات» [EP §13; DECISIONS §40 Q22 (b), §47 NUM2 M1–M10]. The calendar core writes only these two
 * collections. Minutes are never deleted (a draft is cancelled); their history is inserted, never changed; the code
 * `MIN-MTG-YYYY-NNN` comes from the coding service at approval and is never changed after.
 */
const attendeeSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** The name as it was when the minutes were saved (an issued document keeps its snapshot). */
    nameAr: { type: String, default: '' },
    present: { type: Boolean, required: true, default: false },
  },
  { _id: false },
);
const actionItemSchema = new Schema(
  {
    text: { type: String, required: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    ownerNameAr: { type: String, default: '' },
    /** A Riyadh day, `YYYY-MM-DD`. */
    dueDate: { type: String, default: null },
  },
  { _id: false },
);

const meetingMinutesSchema = new Schema(
  {
    /** The calendar meeting the minutes record. */
    eventId: { type: Schema.Types.ObjectId, ref: 'CalendarEvent', required: true, index: true },
    eventNumber: { type: String, default: '' },
    eventTitle: { type: String, default: '' },
    /** The meeting's start, kept with the minutes. */
    meetingAt: { type: Date, required: true },
    /** The internal meeting's department, otherwise the organizer's — fixed at creation (M1). */
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    organizerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    organizerName: { type: String, default: '' },
    title: { type: String, required: true },
    /**
     * The meeting's invitees when the minutes were last saved: the organizer, the named participants and, for a
     * «اجتماع داخلي للقسم», the department's members (M2). They read the minutes once issued (M8).
     */
    participantIds: { type: [Schema.Types.ObjectId], default: [], index: true },
    attendees: { type: [attendeeSchema], default: [] },
    agenda: { type: [String], default: [] },
    summary: { type: String, default: '' },
    decisions: { type: [String], default: [] },
    actionItems: { type: [actionItemSchema], default: [] },
    attachmentIds: { type: [Schema.Types.ObjectId], default: [] },
    state: { type: String, enum: MEETING_MINUTES_STATES, required: true, default: 'draft', index: true },
    /**
     * The meeting's current minutes (one at most — the unique index below): a draft, returned, pending or approved
     * minutes; an open amendment is not live until it is approved; cancelled and superseded minutes are not.
     */
    live: { type: Boolean, required: true, default: true },
    /** `MIN-MTG-YYYY-NNN`, issued by the coding service at approval (M5); null before. */
    code: { type: String, default: null },
    /** «إصدار معدّل» (M7): the approved minutes this draft amends, their code and the reason. */
    amendsId: { type: Schema.Types.ObjectId, ref: 'MeetingMinutes', default: null },
    amendsCode: { type: String, default: null },
    amendmentReason: { type: String, default: '' },
    supersededById: { type: Schema.Types.ObjectId, ref: 'MeetingMinutes', default: null },
    supersededByCode: { type: String, default: null },
    /** When the organizer last started a «إصدار معدّل» of these approved minutes (the transaction's write on them, M7). */
    amendmentStartedAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    approvedByName: { type: String, default: '' },
    /** The organizer approved his own minutes as the department's manager (M4). */
    selfApproved: { type: Boolean, default: false },
    returnNote: { type: String, default: '' },
    cancelledAt: { type: Date, default: null },
    cancelledByName: { type: String, default: '' },
    cancelReason: { type: String, default: '' },
    searchText: { type: String, default: '' },
  },
  { timestamps: true },
);
meetingMinutesSchema.index(
  { eventId: 1 },
  { unique: true, partialFilterExpression: { live: true }, name: 'one_live_minutes_per_meeting' },
);
meetingMinutesSchema.index(
  { amendsId: 1 },
  {
    unique: true,
    partialFilterExpression: { amendsId: { $type: 'objectId' }, state: { $in: [...MEETING_MINUTES_OPEN] } },
    name: 'one_open_amendment',
  },
);
meetingMinutesSchema.index(
  { code: 1 },
  { unique: true, partialFilterExpression: { code: { $type: 'string' } } },
);
const NO_DELETE = 'محاضر الاجتماعات: لا يُحذف محضر؛ يُلغى';
const refuseDelete = () => {
  throw new Error(NO_DELETE);
};
meetingMinutesSchema.pre(
  ['deleteOne', 'deleteMany', 'findOneAndDelete'],
  { document: false, query: true },
  refuseDelete,
);
meetingMinutesSchema.pre('deleteOne', { document: true, query: false }, refuseDelete);

/**
 * The code is issued once and never changed (POL-ADM-001 controls 2, 4; M5): an update that writes or removes `code` — a
 * replacement, `$set`, `$unset` or `$rename` — is refused when a minutes it matches already carries one. The approval sets
 * it on minutes that have none, in its transaction (the check reads in the same session).
 */
function touchesCode(update: unknown): boolean {
  if (!update || typeof update !== 'object') return false;
  if (Array.isArray(update)) return true; // an aggregation pipeline update may write anything
  for (const [key, body] of Object.entries(update as Record<string, unknown>)) {
    // A plain key is a `$set` (mongoose wraps it).
    if (!key.startsWith('$')) {
      if (key === 'code') return true;
      continue;
    }
    if (key === '$setOnInsert' || !body || typeof body !== 'object') continue;
    const fields = body as Record<string, unknown>;
    if ('code' in fields) return true;
    if (key === '$rename' && Object.values(fields).map(String).includes('code')) return true;
  }
  return false;
}
meetingMinutesSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace'],
  { document: false, query: true },
  async function () {
    // A replacement rewrites the whole minutes, its code included.
    const op = (this as unknown as { op?: string }).op;
    const replacing = op === 'replaceOne' || op === 'findOneAndReplace';
    if (!replacing && !touchesCode(this.getUpdate())) return;
    const session = (this.getOptions() as { session?: ClientSession | null }).session ?? null;
    const issued = await this.model
      .exists({ ...this.getFilter(), code: { $type: 'string' } })
      .session(session);
    if (issued) throw new Error('محاضر الاجتماعات: لا يُعدَّل رقم المحضر ولا يُحذف بعد صدوره');
  },
);
meetingMinutesSchema.pre('save', async function () {
  if (this.isNew || !this.isModified('code')) return;
  const issued = await (this.constructor as typeof MeetingMinutes)
    .exists({ _id: this._id, code: { $type: 'string' } })
    .session(this.$session() ?? null);
  if (issued) throw new Error('محاضر الاجتماعات: لا يُعدَّل رقم المحضر ولا يُحذف بعد صدوره');
});
export type MeetingMinutesDoc = InferSchemaType<typeof meetingMinutesSchema> & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};
export const MeetingMinutes = model('MeetingMinutes', meetingMinutesSchema);

/** «سجل المحضر»: created, edited, submitted, returned, approved, cancelled, amended… — inserted, never changed. */
const meetingMinutesEventSchema = new Schema(
  {
    minutesId: { type: Schema.Types.ObjectId, required: true },
    type: { type: String, required: true },
    /** The code the step concerns (the approval's, the new code on the superseded minutes). */
    code: { type: String, default: '' },
    note: { type: String, default: '' },
    byUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    byName: { type: String, default: '' },
    at: { type: Date, required: true, default: () => new Date() },
  },
  { versionKey: false },
);
meetingMinutesEventSchema.index({ minutesId: 1, at: 1 });
const appendOnly = () => {
  throw new Error('سجل المحضر: سجل لا يُعدَّل ولا يُحذف بعد إدراجه');
};
meetingMinutesEventSchema.pre(
  [
    'updateOne',
    'updateMany',
    'findOneAndUpdate',
    'replaceOne',
    'findOneAndReplace',
    'deleteOne',
    'deleteMany',
    'findOneAndDelete',
  ],
  { document: false, query: true },
  appendOnly,
);
// mongoose 9 hooks have no `next()`: a hook refuses by throwing (DECISIONS §48).
meetingMinutesEventSchema.pre('save', function () {
  if (!this.isNew) throw new Error('سجل المحضر: سجل لا يُعدَّل ولا يُحذف بعد إدراجه');
});
meetingMinutesEventSchema.pre('deleteOne', { document: true, query: false }, appendOnly);
export const MeetingMinutesEvent = model('MeetingMinutesEvent', meetingMinutesEventSchema);
