import { Schema, model, type InferSchemaType } from 'mongoose';
import { IT_ASSET_STATUSES, IT_MAINTENANCE_KINDS, IT_MOVEMENT_KINDS, IT_SUBSCRIPTION_PERIODS } from '@eayni/shared';

const oid = Schema.Types.ObjectId;
const locationSchema = new Schema({ branchId: { type: oid, ref: 'Branch' }, siteId: { type: oid, ref: 'Site', default: null } }, { _id: false });
const holderSchema = new Schema(
  { employeeId: { type: oid, ref: 'Employee' }, userId: { type: oid, ref: 'User', default: null }, name: String, custodyId: { type: oid }, since: Date },
  { _id: false },
);

/**
 * «الأجهزة والأصول التقنية» [IT §7.3; docs/IT_PLAN.md §3.2; DECISIONS §32 Q11–Q16]. `number` is «رقم الأصل»: `ITA-#####`
 * (own counter, no year) or the tag an imported device already carries. Status, holder and location are read copies
 * of the device's last movements and change only by a movement (the container registry's rule, DECISIONS §28 Q3).
 */
const itAssetSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    typeCode: { type: String, required: true, index: true },
    brand: { type: String, default: '' },
    model: { type: String, default: '' },
    serialNumber: { type: String, required: true },
    /** type + normalised serial — «الرقم التسلسلي» is unique per type. */
    serialKey: { type: String, required: true, unique: true },
    status: { type: String, enum: IT_ASSET_STATUSES, default: 'working', index: true },
    holder: { type: holderSchema, default: null },
    location: { type: locationSchema, default: null },
    receivedAt: { type: String, required: true },
    warrantyStart: { type: String, default: null },
    warrantyEnd: { type: String, default: null, index: true },
    /** «التكلفة» (Q15): the Procurement order line's unit price, or «التكلفة المسجلة» typed by the IT manager. */
    costHalalas: { type: Number, default: null },
    costSource: { type: String, enum: ['procurement', 'recorded', null], default: null },
    source: {
      kind: { type: String, enum: ['manual', 'import', 'prc_receipt'], default: 'manual' },
      orderId: { type: oid, default: null },
      orderNumber: { type: String, default: null },
      lineId: { type: oid, default: null },
    },
    notes: { type: String, default: '' },
    attachmentIds: { type: [oid], default: [] },
    retiredAt: { type: Date, default: null, index: true },
    retiredReason: { type: String, default: null },
    /** Alert marks (Q16): the warranty end already announced, the preventive due day already announced. */
    alertedWarrantyFor: { type: String, default: null },
    alertedPreventiveFor: { type: String, default: null },
    createdByUserId: { type: oid, ref: 'User' },
  },
  { timestamps: true, collection: 'itassets' },
);
itAssetSchema.index({ 'holder.employeeId': 1 });
itAssetSchema.index({ 'location.branchId': 1 });
itAssetSchema.index({ 'source.orderId': 1, 'source.lineId': 1 });
export const ItAsset = model('ItAsset', itAssetSchema);
export type ItAssetDoc = InferSchemaType<typeof itAssetSchema>;

/** Append-only: inserted, never updated or deleted (golden rule 3). */
const itAssetMovementSchema = new Schema(
  {
    assetId: { type: oid, ref: 'ItAsset', required: true, index: true },
    kind: { type: String, enum: IT_MOVEMENT_KINDS, required: true },
    from: { type: Schema.Types.Mixed, default: null },
    to: { type: Schema.Types.Mixed, default: null },
    custodyId: { type: oid, default: null },
    note: { type: String, default: '' },
    byUserId: { type: oid, ref: 'User' },
    byName: String,
    at: { type: Date, default: Date.now },
  },
  { collection: 'itassetmovements' },
);
itAssetMovementSchema.index({ assetId: 1, at: 1 });
export const ItAssetMovement = model('ItAssetMovement', itAssetMovementSchema);

/** «سجل الصيانة السابقة» — append-only; a correction is a new row naming the one it supersedes. */
const itMaintenanceSchema = new Schema(
  {
    assetId: { type: oid, ref: 'ItAsset', required: true, index: true },
    kind: { type: String, enum: IT_MAINTENANCE_KINDS, required: true },
    day: { type: String, required: true },
    description: { type: String, required: true },
    byUserId: { type: oid, ref: 'User', default: null },
    vendorName: { type: String, default: '' },
    ticketId: { type: oid, default: null },
    outcome: { type: String, default: '' },
    costHalalas: { type: Number, default: null },
    supersedesId: { type: oid, default: null },
    attachmentIds: { type: [oid], default: [] },
    recordedByUserId: { type: oid, ref: 'User' },
    recordedByName: String,
    at: { type: Date, default: Date.now },
  },
  { collection: 'itmaintenance' },
);
export const ItMaintenance = model('ItMaintenance', itMaintenanceSchema);

/** «الاشتراكات مع الميزانية على كل جهاز» [IT closing note; Q21]. */
const itSubscriptionSchema = new Schema(
  {
    /** it3: `ITS-#####` (own counter, no year) — the number Finance links a request to (FIN §11; Q21). */
    number: { type: String, default: null },
    nameAr: { type: String, required: true },
    kind: { type: String, required: true },
    partyId: { type: oid, ref: 'Party', default: null },
    period: { type: String, enum: IT_SUBSCRIPTION_PERIODS, required: true },
    costHalalas: { type: Number, required: true },
    startDate: { type: String, required: true },
    renewalDate: { type: String, required: true, index: true },
    assetIds: { type: [oid], default: [], index: true },
    split: { type: String, enum: ['equal', 'per_device'], default: 'equal' },
    perDevice: { type: [{ assetId: oid, halalas: Number }], default: [] },
    notes: { type: String, default: '' },
    alertedRenewalFor: { type: String, default: null },
    createdByUserId: { type: oid, ref: 'User' },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'itsubscriptions' },
);
itSubscriptionSchema.index({ number: 1 }, { unique: true, partialFilterExpression: { number: { $type: 'string' } } });
export const ItSubscription = model('ItSubscription', itSubscriptionSchema);

/**
 * A received line IT marked «ليس جهازاً تقنياً» (Procurement's «أجهزة» type also covers air conditioners, locks and
 * meters): it leaves the queue with its reason, append-only (plan §14 note, «مؤقت حتى اعتماد المالك»).
 */
const itReceivedSkipSchema = new Schema(
  {
    orderId: { type: oid, required: true },
    lineId: { type: oid, required: true },
    orderNumber: { type: String, default: '' },
    reason: { type: String, required: true },
    byUserId: { type: oid, ref: 'User' },
    byName: String,
    at: { type: Date, default: Date.now },
  },
  { collection: 'itreceivedskips' },
);
itReceivedSkipSchema.index({ orderId: 1, lineId: 1 }, { unique: true });
export const ItReceivedSkip = model('ItReceivedSkip', itReceivedSkipSchema);
