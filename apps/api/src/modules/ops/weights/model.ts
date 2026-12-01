import { Schema, model, type InferSchemaType } from 'mongoose';
import { OPS_RECEIPT_SOURCES } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * The materials Operations receives [SUS §6.1, §9, §11; OPS §5 «حسب نوع المادة»; DECISIONS §26 Q10, §28 Q8] — one list
 * for every source, kept with the weights store. Moved from the Sustainability module in O2 with its data: same model
 * name, same collection, same codes. Impact factors stay Sustainability's, keyed by the code.
 */
const materialSchema = new Schema(
  {
    code: { type: String, required: true, unique: true },
    nameAr: { type: String, required: true },
    active: { type: Boolean, default: true },
    salesPriceItemId: { type: oid },
    order: { type: Number, default: 0 },
  },
  { timestamps: true },
);
export const Material = model('SusMaterial', materialSchema);

/**
 * The one store of weights [SUS §6.2.4, §10; OPS §2.2 step 7, §2.4, §5; DECISIONS §28 Q8] — append-only. Moved from the
 * Sustainability module in O2 with its data (same model name and collection, same `WGT-…` numbers); Operations owns it
 * and extends it to Sales requests, Customer Service transfers and visits. A correction is a new row pointing at the
 * one it replaces; totals read the rows nobody superseded.
 */
const receiptSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    /** Riyadh day of the receipt, `YYYY-MM-DD`, and its month `YYYY-MM` for the monthly totals. */
    receivedOn: { type: String, required: true, index: true },
    period: { type: String, required: true },
    sourceType: { type: String, enum: OPS_RECEIPT_SOURCES, required: true },
    sourceId: { type: oid, index: true },
    sourceNumber: String,
    sourceLabel: String,
    /** The Sustainability entity (initiatives, destruction requests, drop-offs) … */
    entityId: { type: oid, ref: 'SusEntity', index: true },
    /** … or the customer file (Sales requests, Customer Service transfers). */
    customerId: { type: oid, index: true },
    region: { type: String, index: true },
    lines: { type: [new Schema({ materialCode: { type: String, required: true }, weightKg: { type: Number, required: true } }, { _id: false })], default: [] },
    totalKg: { type: Number, required: true },
    photoAttachmentIds: { type: [oid], default: [] },
    notes: String,
    origin: { type: String, enum: ['form', 'ops_stage', 'ops_module'], default: 'form' },
    /** The visit that recorded it (O2). */
    visitId: { type: oid, index: true },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: String,
    at: { type: Date, default: () => new Date() },
    supersedesId: { type: oid },
    correctionReason: String,
    /** Set once, on the row a correction replaced; the row itself is never edited otherwise. */
    supersededById: { type: oid },
  },
  { versionKey: false },
);
receiptSchema.index({ period: 1, supersededById: 1 });
export type ReceiptDoc = InferSchemaType<typeof receiptSchema>;
export const WeightReceipt = model('SusReceipt', receiptSchema);
