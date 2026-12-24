import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import {
  APPROVED_ATTACHMENT_AUDIENCES,
  APPROVED_ATTACHMENT_CATEGORIES,
  APPROVED_ATTACHMENT_EVENTS,
} from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * «المرفقات الإدارية المعتمدة» [BD-r د, 2026-12-20; DECISIONS §35 «BD-r part 2»]: one store, owned by Governance's module,
 * written by Governance and Business Development through the same service (each with its own desk). The card holds the
 * name, the category, who reads it and the current version; every version is a `core/documents` record
 * (`ownerType: gov_approved_attachment`) with its uploader and time, added and never replaced. Archiving is a soft delete.
 */
const approvedAttachmentSchema = new Schema(
  {
    title: { type: String, required: true },
    category: { type: String, enum: APPROVED_ATTACHMENT_CATEGORIES, required: true, index: true },
    audience: { type: String, enum: APPROVED_ATTACHMENT_AUDIENCES, required: true },
    /** The departments that read it when `audience` is `departments`; empty for «جميع الأقسام». */
    departmentIds: { type: [oid], ref: 'Department', default: [], index: true },
    version: { type: Number, required: true, default: 1 },
    /**
     * The document's live official code [POL-ADM-001; DECISIONS §47 NUM2 G6–G8] — `REG-DOC`, `POL-DOC`, `PRO-DOC` or `MAN-DOC`
     * by category, issued by the coding service when the attachment is uploaded (the upload is its approval here), replaced
     * by the amended one after a substantive version. Null for the categories outside the policy and for older uploads.
     */
    code: { type: String, default: null, index: true },
    searchText: { type: String, default: '' },
    createdBy: { type: oid, ref: 'User', required: true },
    createdByName: { type: String, default: '' },
    /** The desk it was uploaded from: Governance's or Business Development's page. */
    createdDesk: { type: String, enum: ['governance', 'business_development'], required: true },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: oid, ref: 'User', default: null },
    deletedByName: { type: String, default: '' },
    deleteReason: { type: String, default: '' },
  },
  { timestamps: true, versionKey: false },
);
approvedAttachmentSchema.index({ deletedAt: 1, category: 1, updatedAt: -1 });
export type ApprovedAttachmentDoc = InferSchemaType<typeof approvedAttachmentSchema> & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};
export const GovApprovedAttachment = model('GovApprovedAttachment', approvedAttachmentSchema);

/** The place's history: every upload, version, audience change, download and archive — inserted, never changed. */
const approvedAttachmentEventSchema = new Schema(
  {
    attachmentId: { type: oid, required: true, index: true },
    category: { type: String, enum: APPROVED_ATTACHMENT_CATEGORIES, required: true },
    type: { type: String, enum: APPROVED_ATTACHMENT_EVENTS, required: true },
    version: { type: Number, default: null },
    note: { type: String, default: '' },
    data: { type: Schema.Types.Mixed, default: null },
    desk: { type: String, enum: ['governance', 'business_development'], required: true },
    byUserId: { type: oid, ref: 'User', default: null },
    byName: { type: String, default: '' },
    at: { type: Date, required: true, default: () => new Date(), index: true },
  },
  { versionKey: false },
);
approvedAttachmentEventSchema.index({ attachmentId: 1, at: 1 });
export const GovApprovedAttachmentEvent = model('GovApprovedAttachmentEvent', approvedAttachmentEventSchema);
