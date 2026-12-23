import { Schema, model } from 'mongoose';

const oid = Schema.Types.ObjectId;
const locationSchema = new Schema({ branchId: { type: oid, ref: 'Branch' }, siteId: { type: oid, ref: 'Site', default: null } }, { _id: false });

/**
 * «الموردون والعقود التقنية» [IT §7.4; docs/IT_PLAN.md §3.6; DECISIONS §32 Q17–Q20]. `number` is `ITC-YYYY-#####`.
 * The vendor is a supplier party (the one party master, FIN §8 / PRC §3); the contact person is a snapshot. «حالة العقد»
 * is computed from the dates, the owner's renewal days and the IT manager's mark — never typed. A renewal is a new
 * contract whose `previousContractId` names the old one, which stays as it was.
 */
const itContractSchema = new Schema(
  {
    /** The record's number `ITC-…` (an operational record number, DECISIONS §47 C2) — the internal reference. */
    number: { type: String, required: true, unique: true },
    /**
     * NUM2 [POL-ADM-001; DECISIONS §47 «NUM2: التقنية»]: the coding classification (`CTR-*`) and the official code the
     * coding core issued when the contract was recorded. None on a contract recorded before NUM2. Never typed by anyone.
     */
    codeClassification: { type: String, default: null },
    code: { type: String, index: { unique: true, sparse: true } },
    partyId: { type: oid, ref: 'Party', required: true, index: true },
    serviceCode: { type: String, required: true, index: true },
    titleAr: { type: String, required: true },
    contact: { name: String, jobTitle: { type: String, default: '' }, phone: { type: String, default: '' }, email: { type: String, default: '' } },
    valueHalalas: { type: Number, required: true },
    startDate: { type: String, required: true },
    endDate: { type: String, required: true, index: true },
    responseTimeText: { type: String, default: '' },
    responseHours: { type: Number, default: null },
    locations: { type: [locationSchema], default: [] },
    attachmentIds: { type: [oid], default: [] },
    notes: { type: String, default: '' },
    /** One renewal per contract: the partial unique index below (two renewals at once — review 2026-12-23). */
    previousContractId: { type: oid, default: null },
    /** «يحتاج تجديد» marked by the IT manager (Q18). */
    renewalMark: { type: { by: oid, byName: String, at: Date, reason: String }, default: null },
    alertedRenewalFor: { type: String, default: null },
    createdByUserId: { type: oid, ref: 'User' },
  },
  { timestamps: true, collection: 'itcontracts' },
);
/**
 * A contract is renewed once (Q18). The check before the renewal's transaction is not enough when two renewals run at
 * once — each would commit and spend a code — so the store refuses the second (NUM2 review 2026-12-23).
 */
export const IT_CONTRACT_RENEWAL_INDEX = 'previousContractId_unique';
itContractSchema.index(
  { previousContractId: 1 },
  { name: IT_CONTRACT_RENEWAL_INDEX, unique: true, partialFilterExpression: { previousContractId: { $type: 'objectId' } } },
);
export const ItContract = model('ItContract', itContractSchema);

/** «تقييم المورد / جودة الخدمة والالتزام» (Q20) — append-only rows. */
const itContractRatingSchema = new Schema(
  {
    contractId: { type: oid, required: true, index: true },
    quality: { type: Number, required: true, min: 1, max: 5 },
    commitment: { type: Number, required: true, min: 1, max: 5 },
    note: { type: String, default: '' },
    byUserId: { type: oid, ref: 'User' },
    byName: String,
    at: { type: Date, default: Date.now },
  },
  { collection: 'itcontractratings' },
);
export const ItContractRating = model('ItContractRating', itContractRatingSchema);

/**
 * «الأنظمة والمنصات» [IT §7.5; plan §3.7; Q22]: internal systems, platforms, the website and app, cloud services,
 * hosting and the internet line of each branch. Its state («يعمل» / «متوقف») comes from the outages open on it.
 */
const itSystemSchema = new Schema(
  {
    nameAr: { type: String, required: true },
    kindCode: { type: String, required: true, index: true },
    ownerUserId: { type: oid, ref: 'User', default: null },
    contractId: { type: oid, default: null },
    hosting: { type: String, default: '' },
    hostAssetId: { type: oid, default: null },
    locations: { type: [locationSchema], default: [] },
    version: { type: String, default: '' },
    critical: { type: Boolean, default: false },
    notes: { type: String, default: '' },
    createdByUserId: { type: oid, ref: 'User' },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'itsystems' },
);
export const ItSystem = model('ItSystem', itSystemSchema);

/** «التحديثات» — append-only. */
const itSystemReleaseSchema = new Schema(
  {
    systemId: { type: oid, required: true, index: true },
    day: { type: String, required: true },
    version: { type: String, default: '' },
    description: { type: String, required: true },
    plannedDowntimeMinutes: { type: Number, default: null },
    byUserId: { type: oid, ref: 'User' },
    byName: String,
    at: { type: Date, default: Date.now },
  },
  { collection: 'itsystemreleases' },
);
export const ItSystemRelease = model('ItSystemRelease', itSystemReleaseSchema);

/**
 * «الأعطال والانقطاعات» [IT §7.6; plan §3.8; Q24]. `number` is `OUT-YYYY-#####`. Open while `endedAt` is empty;
 * ending needs the end and the cause. `updates` only grow ($push) — the log of what was done and of the vendor's call.
 */
const itOutageSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    kindCode: { type: String, required: true, index: true },
    title: { type: String, required: true },
    systemIds: { type: [oid], default: [], index: true },
    assetIds: { type: [oid], default: [], index: true },
    location: { type: locationSchema, default: null },
    startedAt: { type: Date, required: true, index: true },
    endedAt: { type: Date, default: null, index: true },
    details: { type: String, default: '' },
    cause: { type: String, default: '' },
    actions: { type: String, default: '' },
    contractId: { type: oid, default: null, index: true },
    vendorCalledAt: { type: Date, default: null },
    vendorAnsweredAt: { type: Date, default: null },
    updates: {
      type: [{ note: String, byUserId: oid, byName: String, at: Date }],
      default: [],
    },
    openedByUserId: { type: oid, ref: 'User' },
    endedByUserId: { type: oid, ref: 'User', default: null },
  },
  { timestamps: true, collection: 'itoutages' },
);
export const ItOutage = model('ItOutage', itOutageSchema);
