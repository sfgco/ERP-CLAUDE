import { Schema, model, type InferSchemaType } from 'mongoose';
import { PRC_PLACEMENTS, PRC_PRICE_KINDS } from '@eayni/shared';

/**
 * «قائمة أسعار الحاويات والتوصيل» [DECISIONS §51]: one record per container, delivery route or crane city, owned by
 * Procurement. The record holds what the thing is; its price lives in append-only entries (`PrcPriceEntry`), as in the
 * Sales price list [SAL §7.1]. Other departments read it through `prices.service.ts`, never copy it.
 */
const oid = Schema.Types.ObjectId;
const prcPriceItemSchema = new Schema(
  {
    kind: { type: String, enum: PRC_PRICE_KINDS, required: true },
    /** «الرقم الداخلي»: ours, unique and never reused; «رقم المنتج» of the owner's file repeats and stays a plain field. */
    internalNumber: { type: String, required: true, unique: true },
    /** The item's identity, normalized: two rows of the same thing are refused (the code, the name and the list together). */
    key: { type: String, required: true, unique: true },
    // container
    placement: { type: String, enum: PRC_PLACEMENTS },
    productCode: { type: String, default: '' },
    nameAr: { type: String },
    availabilityNote: { type: String, default: '' },
    // delivery
    vehicleType: { type: String },
    fromPlace: { type: String },
    toPlace: { type: String },
    // crane
    city: { type: String },
    /** The order of the file the item came from; items added on the page follow. */
    position: { type: Number, required: true },
    /** «موقوف»: kept with its history, no longer offered. Nothing is deleted. */
    active: { type: Boolean, default: true },
    createdByUserId: { type: oid, ref: 'User' },
  },
  { timestamps: true },
);
prcPriceItemSchema.index({ kind: 1, position: 1 });
export type PrcPriceItemDoc = InferSchemaType<typeof prcPriceItemSchema>;
export const PrcPriceItem = model('PrcPriceItem', prcPriceItemSchema);

/** Append-only: the price in force is the latest entry whose first day has arrived. An item with none has no price. */
const prcPriceEntrySchema = new Schema(
  {
    itemId: { type: oid, ref: 'PrcPriceItem', required: true },
    kind: { type: String, enum: PRC_PRICE_KINDS, required: true },
    /** A container: its cost, before the markup. A delivery or a crane: its rate. */
    priceHalalas: { type: Number, required: true },
    validFrom: { type: Date, required: true },
    source: { type: String, enum: ['manual', 'import', 'seed'], default: 'manual' },
    note: { type: String, default: '' },
    byUserId: { type: oid, ref: 'User' },
    byName: { type: String, required: true },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
prcPriceEntrySchema.index({ itemId: 1, validFrom: -1, at: -1, _id: -1 });
prcPriceEntrySchema.index({ at: -1 });
export type PrcPriceEntryDoc = InferSchemaType<typeof prcPriceEntrySchema>;
export const PrcPriceEntry = model('PrcPriceEntry', prcPriceEntrySchema);

/** Append-only: what changed on an item besides its price (added, edited, stopped, restored). */
const prcPriceItemEventSchema = new Schema(
  {
    itemId: { type: oid, ref: 'PrcPriceItem', required: true, index: true },
    kind: { type: String, enum: PRC_PRICE_KINDS, required: true },
    type: { type: String, enum: ['created', 'updated', 'stopped', 'restored'], required: true },
    changes: {
      type: [
        new Schema(
          {
            field: { type: String, required: true },
            from: { type: String, default: '' },
            to: { type: String, default: '' },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    source: { type: String, enum: ['manual', 'import', 'seed'], default: 'manual' },
    note: { type: String, default: '' },
    byUserId: { type: oid, ref: 'User' },
    byName: { type: String, required: true },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
prcPriceItemEventSchema.index({ at: -1 });
export const PrcPriceItemEvent = model('PrcPriceItemEvent', prcPriceItemEventSchema);

/** «ملاحظات التشغيل» on the delivery and crane rates — append-only; the rate as it was when the note was written. */
const prcPriceReviewSchema = new Schema(
  {
    kind: { type: String, enum: ['delivery', 'crane'], required: true },
    itemId: { type: oid, ref: 'PrcPriceItem' },
    itemLabel: { type: String, default: '' },
    priceHalalas: { type: Number },
    note: { type: String, required: true },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: { type: String, required: true },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
prcPriceReviewSchema.index({ at: -1 });
export const PrcPriceReview = model('PrcPriceReview', prcPriceReviewSchema);
