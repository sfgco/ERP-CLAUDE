import { Schema, model } from 'mongoose';
import { NEWS_KINDS, NEWS_STATES } from '@eayni/shared';

/** News & circulars [EP §12]: per-department publishing, approval (DECISIONS §10), pin, audience, window, archive. */
const newsSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    /** EP6: «خبر» or «تعميم» (the executive's); an older item with none reads as «خبر» — nothing is back-filled. */
    kind: { type: String, enum: NEWS_KINDS },
    title: { type: String, required: true },
    body: { type: String, required: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    departmentCode: { type: String, required: true, index: true },
    authorUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    authorName: { type: String },
    audienceAll: { type: Boolean, default: true },
    audienceDepartmentIds: { type: [Schema.Types.ObjectId], default: [] },
    pinned: { type: Boolean, default: false },
    publishFrom: { type: Date },
    publishTo: { type: Date },
    attachmentIds: { type: [Schema.Types.ObjectId], default: [] },
    coverAttachmentId: { type: Schema.Types.ObjectId },
    state: { type: String, enum: NEWS_STATES, default: 'draft', index: true },
    submittedAt: { type: Date },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    rejectReason: { type: String },
    publishedAt: { type: Date, index: true },
    /** When the audience was told (on publish, or when a scheduled window opened). */
    notifiedAt: { type: Date },
    archivedAt: { type: Date },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
newsSchema.index({ state: 1, pinned: -1, publishedAt: -1 });
// DECISIONS §52 ب: the notifications poll reads the live items newest first, every 30 s per signed-in employee.
newsSchema.index({ state: 1, publishFrom: -1, _id: -1 });
export const News = model('News', newsSchema);
export type NewsDoc = InstanceType<typeof News>;

/** Append-only log of publishing actions. */
const newsActionSchema = new Schema(
  {
    newsId: { type: Schema.Types.ObjectId, ref: 'News', required: true, index: true },
    action: { type: String, required: true },
    actorUserId: { type: Schema.Types.ObjectId },
    actorEmail: { type: String },
    note: { type: String },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
export const NewsAction = model('NewsAction', newsActionSchema);

/** The ways a viewer comes to have seen an item [DECISIONS §52 ب]. */
export const NEWS_VIEW_VIA = ['open', 'notice', 'list'] as const;

/**
 * DECISIONS §52 ب — who has seen which published item: one row per viewer and item, inserted the first time (the
 * item opened, the top notice shown, the first-entry list closed) and never changed or deleted (golden rule 3). The
 * server reads it to decide what is still «لم يطّلع عليه» for a viewer; it carries no content of the item.
 */
const newsViewSchema = new Schema(
  {
    newsId: { type: Schema.Types.ObjectId, ref: 'News', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    via: { type: String, enum: NEWS_VIEW_VIA, required: true },
    at: { type: Date, required: true, default: () => new Date() },
  },
  { versionKey: false },
);
newsViewSchema.index({ userId: 1, newsId: 1 }, { unique: true });
const appendOnly = () => {
  throw new Error('سجل الاطلاع على الأخبار لا يُعدَّل ولا يُحذف');
};
newsViewSchema.pre(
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
// mongoose 9: a pre hook throws its refusal (no `next`) [DECISIONS §48].
newsViewSchema.pre('save', function () {
  if (!this.isNew) throw new Error('سجل الاطلاع على الأخبار لا يُعدَّل ولا يُحذف');
});
newsViewSchema.pre('deleteOne', { document: true, query: false }, appendOnly);
export const NewsView = model('NewsView', newsViewSchema);
