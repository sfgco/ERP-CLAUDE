import { Schema, model, type InferSchemaType } from 'mongoose';
import { PRC_SEND_CHANNELS, PRC_SOURCE_TYPES, PRC_SUPPLIER_REQUEST_STATES } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * Procurement P2 [PRC §3, §4; docs/PRC_PLAN.md §3.3, §3.4, §3.8; DECISIONS §31 Q5, Q8, Q10, Q23].
 * The supplier is a party of the register (FIN §8) or a name Procurement proposes until Finance adds it; the quote and
 * the RFQ keep what was typed, and the party it resolves to is computed (the party itself, a party carrying the same
 * official numbers, or the party Finance named when it decided «طلب إضافة مورد») — so nothing appended is ever edited.
 */
const supplierSchema = new Schema(
  {
    partyId: { type: oid, ref: 'Party', default: null },
    proposedName: { type: String },
    /** `normalizeArabic` of the proposed name: «طلب إضافة مورد» links its quotes by it. */
    normalizedName: { type: String, index: true },
    crNumber: { type: String },
    vatNumber: { type: String },
  },
  { _id: false },
);
const contactSchema = new Schema({ name: String, role: String, phone: String, email: String }, { _id: false });

/**
 * «عرض السعر» [PRC §3] — append-only. A correction is a new row naming the one it replaces (`supersedesId`); a quote
 * adopted from a Marketing ticket keeps the ticket quote's own `_id` (the ticket keeps it as its read copy), a Sales quote
 * file becomes a quote marked «مُسجَّل قبل وحدة المشتريات — بلا قيمة» (Q23: adopt once, invent nothing).
 */
const prcQuoteSchema = new Schema(
  {
    sourceType: { type: String, enum: PRC_SOURCE_TYPES, required: true },
    sourceId: { type: oid, required: true },
    rfqId: { type: oid, default: null },
    supplier: { type: supplierSchema, required: true },
    /** The supplier's name as shown when the quote was entered (the party's legal name or the proposed name). */
    supplierName: { type: String, required: true },
    contact: { type: contactSchema, default: undefined },
    lines: {
      type: [new Schema({ description: String, quantity: Number, unit: String, unitPriceHalalas: Number }, { _id: false })],
      default: undefined,
    },
    /** «قيمة العرض» as the supplier's document states it; net and VAT when it gives them. Null on an adopted file. */
    netHalalas: { type: Number, default: null },
    vatRateBp: { type: Number, default: null },
    vatHalalas: { type: Number, default: null },
    totalHalalas: { type: Number, default: null },
    deliveryDays: { type: Number, default: null },
    validUntil: { type: String, default: null },
    attachmentId: { type: oid, required: true },
    attachmentIds: { type: [oid], default: [] },
    notes: { type: String, default: '' },
    supersedesId: { type: oid, default: null },
    /** Taken over once from an earlier record (Q23); the key makes the adoption idempotent. */
    adopted: { from: { type: String, enum: ['mkt_ticket', 'sales_request', null], default: null }, key: { type: String }, at: { type: Date } },
    noAmount: { type: Boolean, default: false },
    addedByUserId: { type: oid, ref: 'User', default: null },
    addedByName: { type: String, default: '' },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
prcQuoteSchema.index({ sourceType: 1, sourceId: 1, at: 1 });
prcQuoteSchema.index({ 'supplier.partyId': 1 });
prcQuoteSchema.index({ 'adopted.key': 1 }, { unique: true, partialFilterExpression: { 'adopted.key': { $type: 'string' } } });
export type PrcQuoteDoc = InferSchemaType<typeof prcQuoteSchema>;
export const PrcQuote = model('PrcQuote', prcQuoteSchema);

/**
 * «طلب عروض أسعار من الموردين» [PRC §3 المهام; plan §3.3]: referenced by the source's number and a sequence — no new
 * series. The send log is append-only (Q10: composed here, sent from the employee's own mail, «أُرسلت خارج النظام»).
 */
const prcRfqSchema = new Schema(
  {
    sourceType: { type: String, enum: PRC_SOURCE_TYPES, required: true },
    sourceId: { type: oid, required: true },
    seq: { type: Number, required: true },
    /** The invited suppliers: the same reference as a quote's, plus the name shown when the RFQ was made. */
    suppliers: {
      type: [new Schema({ name: String, partyId: { type: oid, ref: 'Party', default: null }, proposedName: String, normalizedName: String, crNumber: String, vatNumber: String }, { _id: false })],
      default: [],
    },
    specification: { type: String, required: true },
    replyBy: { type: String, default: null },
    attachmentIds: { type: [oid], default: [] },
    createdByUserId: { type: oid, ref: 'User' },
    createdByName: { type: String },
    sends: {
      type: [
        new Schema(
          { at: Date, byUserId: { type: oid, ref: 'User' }, byName: String, suppliers: [Number], channel: { type: String, enum: PRC_SEND_CHANNELS }, to: String, note: String },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);
prcRfqSchema.index({ sourceType: 1, sourceId: 1, seq: 1 }, { unique: true });
export type PrcRfqDoc = InferSchemaType<typeof prcRfqSchema>;
export const PrcRfq = model('PrcRfq', prcRfqSchema);

/**
 * Procurement's profile of a supplier party [plan §3.8]: what it supplies, its contact people, delivery and payment
 * notes. Nothing legal, tax or bank is copied — those are the party's and Finance's.
 */
const prcSupplierProfileSchema = new Schema(
  {
    partyId: { type: oid, ref: 'Party', required: true, unique: true },
    supplies: { type: [String], default: [] },
    contacts: { type: [contactSchema], default: [] },
    deliveryNotes: { type: String, default: '' },
    paymentNotes: { type: String, default: '' },
    updatedByUserId: { type: oid, ref: 'User' },
  },
  { timestamps: true },
);
export const PrcSupplierProfile = model('PrcSupplierProfile', prcSupplierProfileSchema);

/**
 * «طلب إضافة مورد» (Q8; DECISIONS §29 Q9 stands): Procurement asks, Finance adds the party (tax and bank data are
 * Finance's) and names it here; quotes carrying the proposed name or the same official numbers resolve to it.
 */
const prcSupplierRequestSchema = new Schema(
  {
    name: { type: String, required: true },
    normalizedName: { type: String, required: true, index: true },
    crNumber: { type: String },
    vatNumber: { type: String },
    nationalAddress: { type: String },
    contact: { type: contactSchema, default: undefined },
    supplies: { type: [String], default: [] },
    attachmentIds: { type: [oid], default: [] },
    notes: { type: String, default: '' },
    state: { type: String, enum: PRC_SUPPLIER_REQUEST_STATES, default: 'pending', index: true },
    requestedByUserId: { type: oid, ref: 'User', required: true },
    requestedByName: { type: String },
    decision: {
      byUserId: { type: oid, ref: 'User' },
      byName: { type: String },
      at: { type: Date },
      partyId: { type: oid, ref: 'Party' },
      reason: { type: String },
    },
  },
  { timestamps: true },
);
export type PrcSupplierRequestDoc = InferSchemaType<typeof prcSupplierRequestSchema>;
export const PrcSupplierRequest = model('PrcSupplierRequest', prcSupplierRequestSchema);
