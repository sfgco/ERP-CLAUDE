import { Schema, model, type InferSchemaType } from 'mongoose';
import { PRC_RETURN_REASONS, PRC_SEND_CHANNELS, PRC_SOURCE_TYPES, PRC_SUPPLY_STATES } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * «أمر الشراء» [PRC §5; docs/PRC_PLAN.md §3.5, §7.3; DECISIONS §31 Q9]. One order per source (the module's request, a
 * Sales request or a Marketing ticket), its own series `PO-…`, issued only from the quote Finance approved to a supplier
 * that is a party. What was issued is never edited: an amendment writes the next version (`prcOrderVersions`,
 * append-only) and the order carries the current one. Only its supply state, the send log and the alert marks change.
 */
const lineSchema = new Schema(
  {
    description: { type: String, required: true },
    quantity: { type: Number, required: true },
    unit: { type: String, required: true },
    unitPriceHalalas: { type: Number, required: true },
    netHalalas: { type: Number, required: true },
    /** «حاويات تدخل سجل التشغيل» (Q18): the container type; null for any other line. */
    registryType: { type: String, default: null },
  },
  { _id: true },
);
const terms = {
  lines: { type: [lineSchema], default: [] },
  vatRatePercent: { type: Number, required: true },
  netHalalas: { type: Number, required: true },
  vatHalalas: { type: Number, required: true },
  totalHalalas: { type: Number, required: true },
  /** «تاريخ التوريد المتوقع» — a Riyadh day. */
  expectedDeliveryDate: { type: String, required: true },
  deliveryPlace: { type: String, required: true },
  paymentTerms: { type: String, default: '' },
  notes: { type: String, default: '' },
};

const prcOrderSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    version: { type: Number, required: true, default: 1 },
    sourceType: { type: String, enum: PRC_SOURCE_TYPES, required: true },
    sourceId: { type: oid, required: true },
    sourceNumber: { type: String, required: true },
    departmentId: { type: oid, ref: 'Department', default: null, index: true },
    title: { type: String, default: '' },
    /** The supplier party and a snapshot of its identity as issued (never its bank data). */
    partyId: { type: oid, ref: 'Party', required: true, index: true },
    supplier: { legalNameAr: { type: String, required: true }, crNumber: { type: String }, vatNumber: { type: String }, nationalAddress: { type: String } },
    quoteId: { type: oid, default: null },
    /** What Finance approved — no version may exceed it. */
    approvedHalalas: { type: Number, required: true },
    ...terms,
    supplyState: { type: String, enum: PRC_SUPPLY_STATES, default: 'awaiting_supply', index: true },
    stateAt: { type: Date, default: () => new Date() },
    issuedByUserId: { type: oid, ref: 'User' },
    issuedByName: { type: String },
    issuedAt: { type: Date, default: () => new Date(), index: true },
    inSupplyAt: { type: Date, default: null },
    receivedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: null },
    /** «أُرسلت خارج النظام» (Q10): every send, appended. */
    sends: {
      type: [
        new Schema(
          { version: Number, channel: { type: String, enum: PRC_SEND_CHANNELS }, to: String, note: String, byUserId: { type: oid, ref: 'User' }, byName: String, at: { type: Date, default: () => new Date() } },
          { _id: true },
        ),
      ],
      default: [],
    },
    /** One notice per order (plan §7.8). */
    lateNotifiedAt: { type: Date, default: null },
    dueSoonNotifiedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
prcOrderSchema.index({ sourceType: 1, sourceId: 1 }, { unique: true });
prcOrderSchema.index({ supplyState: 1, expectedDeliveryDate: 1 });
export type PrcOrderDoc = InferSchemaType<typeof prcOrderSchema>;
export const PrcOrder = model('PrcOrder', prcOrderSchema);

/** Every version of an order as issued — version 1 at issue, one row per amendment with its reason. Append-only. */
const prcOrderVersionSchema = new Schema(
  {
    orderId: { type: oid, ref: 'PrcOrder', required: true, index: true },
    version: { type: Number, required: true },
    ...terms,
    reason: { type: String, default: '' },
    byUserId: { type: oid, ref: 'User' },
    byName: { type: String },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
prcOrderVersionSchema.index({ orderId: 1, version: 1 }, { unique: true });
export const PrcOrderVersion = model('PrcOrderVersion', prcOrderVersionSchema);

/**
 * «محضر الاستلام» [PRC §5; plan §3.6, §7.4; Q11, Q12] — append-only. A receipt row records what came and what was
 * accepted; a return row lowers the accepted quantity. «الكمية المستلمة» is always summed from these rows, never typed
 * as a total. The requesting department confirms a receipt once (never the one who recorded it).
 */
const receiptLineSchema = new Schema(
  {
    lineId: { type: oid, required: true },
    received: { type: Number, default: 0 },
    accepted: { type: Number, default: 0 },
    rejected: { type: Number, default: 0 },
    returned: { type: Number, default: 0 },
  },
  { _id: false },
);
const prcReceiptSchema = new Schema(
  {
    orderId: { type: oid, ref: 'PrcOrder', required: true, index: true },
    sourceType: { type: String, enum: PRC_SOURCE_TYPES, required: true },
    sourceId: { type: oid, required: true },
    kind: { type: String, enum: ['receipt', 'return'], required: true },
    seq: { type: Number, required: true },
    /** «تاريخ الاستلام الفعلي» or the return's day — a Riyadh day. */
    day: { type: String, required: true },
    lines: { type: [receiptLineSchema], default: [] },
    reason: { type: String, enum: [...PRC_RETURN_REASONS, null], default: null },
    reasonNote: { type: String, default: '' },
    documentAttachmentIds: { type: [oid], default: [] },
    photoIds: { type: [oid], default: [] },
    notes: { type: String, default: '' },
    /** `operations` when the Operations desk received registry containers on its own screen (Q18). */
    via: { type: String, enum: ['procurement', 'operations'], default: 'procurement' },
    opsContainerIds: { type: [oid], default: undefined },
    recordedByUserId: { type: oid, ref: 'User', required: true },
    recordedByName: { type: String },
    at: { type: Date, default: () => new Date() },
    confirmation: { type: new Schema({ byUserId: { type: oid, ref: 'User' }, byName: String, note: String, at: Date }, { _id: false }), default: null },
  },
  { versionKey: false },
);
prcReceiptSchema.index({ orderId: 1, seq: 1 }, { unique: true });
prcReceiptSchema.index({ sourceType: 1, sourceId: 1 });
export type PrcReceiptDoc = InferSchemaType<typeof prcReceiptSchema>;
export const PrcReceipt = model('PrcReceipt', prcReceiptSchema);
