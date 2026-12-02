import { Schema, model, type InferSchemaType } from 'mongoose';

/**
 * Party master [FIN §8]: one record for every outside organization, whether customer, supplier or both.
 * Minimal in Sales S1 (legal identity, contact, address); tax and bank fields are edited by Finance only.
 * Duplicate prevention: unique CR / unified / VAT numbers, plus a normalized-name warning.
 */
/** `partner` [SUS §2.2; DECISIONS §26 Q9]: a beneficiary entity, partner or funder of the Sustainability department. */
export const PARTY_ROLES = ['customer', 'supplier', 'partner'] as const;
export const PARTY_STATUSES = ['active', 'inactive'] as const; // نشطة / غير نشطة

const partySchema = new Schema(
  {
    legalNameAr: { type: String, required: true },
    legalNameEn: { type: String },
    normalizedName: { type: String, required: true, index: true },
    roles: { type: [String], enum: PARTY_ROLES, default: ['customer'] },
    crNumber: { type: String },
    unifiedNumber: { type: String },
    vatNumber: { type: String },
    nationalAddress: { type: String },
    email: { type: String },
    phone: { type: String },
    status: { type: String, enum: PARTY_STATUSES, default: 'active' },
    notes: { type: String },
    /**
     * «بيانات الحساب البنكي» [FIN §8; DECISIONS §29 Q9]: a read copy of the last approved bank change. The IBAN is
     * encrypted at rest (AES-256-GCM, like employee IBANs — DECISIONS §11); only its last four digits are in clear.
     */
    bank: {
      bankName: String,
      accountName: String,
      ibanEnc: String,
      ibanLast4: String,
      changeId: { type: Schema.Types.ObjectId },
      approvedAt: Date,
    },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
partySchema.index(
  { crNumber: 1 },
  { unique: true, partialFilterExpression: { crNumber: { $type: 'string' } } },
);
partySchema.index(
  { unifiedNumber: 1 },
  { unique: true, partialFilterExpression: { unifiedNumber: { $type: 'string' } } },
);
partySchema.index(
  { vatNumber: 1 },
  { unique: true, partialFilterExpression: { vatNumber: { $type: 'string' } } },
);
export type PartyDoc = InferSchemaType<typeof partySchema>;
export const Party = model('Party', partySchema);

/**
 * A change of a party's bank data: proposed by one Finance user, decided by another (segregation rule 5). A row is
 * written once and decided once; the history of rows is the bank-data log of the party.
 */
export const PARTY_BANK_STATES = ['pending', 'approved', 'rejected'] as const;
const partyBankChangeSchema = new Schema(
  {
    partyId: { type: Schema.Types.ObjectId, ref: 'Party', required: true },
    bankName: { type: String, required: true },
    accountName: { type: String, required: true },
    ibanEnc: { type: String, required: true },
    ibanLast4: { type: String, required: true },
    proofAttachmentId: { type: Schema.Types.ObjectId, ref: 'Attachment', required: true },
    note: { type: String },
    state: { type: String, enum: PARTY_BANK_STATES, default: 'pending', index: true },
    proposedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    proposedAt: { type: Date, required: true },
    decidedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    decidedAt: { type: Date },
    decisionReason: { type: String },
  },
  { timestamps: true },
);
// One pending change per party (the database refuses a second); the log of a party is read newest first.
partyBankChangeSchema.index({ partyId: 1 }, { unique: true, partialFilterExpression: { state: 'pending' } });
partyBankChangeSchema.index({ partyId: 1, proposedAt: -1 });
export type PartyBankChangeDoc = InferSchemaType<typeof partyBankChangeSchema>;
export const PartyBankChange = model('PartyBankChange', partyBankChangeSchema);
