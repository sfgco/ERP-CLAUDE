import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import {
  MKT_ACTUAL_SOURCES,
  MKT_ASSET_KINDS,
  MKT_ASSET_STATES,
  MKT_CAMPAIGN_FILE_EVENTS,
  MKT_PROJECT_FOLDERS,
  MKT_TEAM_FILE_EVENTS,
  MKT_TEAM_FILE_KINDS,
  MKT_TRACKING_KINDS,
  MKT_TRACKING_METRICS,
  MKT_CAMPAIGN_STATES,
  MKT_CONTENT_STATES,
  MKT_EXPENSE_STATES,
  MKT_REQUEST_HOLDERS,
  MKT_TICKET_STATES,
  MKT_METRIC_UNITS,
  MKT_PLAN_ITEM_STATUSES,
  MKT_PLAN_KINDS,
  MKT_PLAN_STATES,
  MKT_PROJECT_STATES,
  MKT_SEGMENTS,
  MKT_TARGET_SCOPES,
} from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * Marketing project [MKT §7.1, closing note «المشاريع هي الوحدة الأساسية للتنظيم»]. Profile file, operating plan,
 * official documents, reports and financial documents are typed `core/documents` rows on the project (versions,
 * uploader, time). Platform logins are NOT here and nowhere else (DECISIONS §25 Q1).
 */
const projectSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    nameAr: { type: String, required: true },
    strategy: { type: String },
    segments: { type: [String], enum: MKT_SEGMENTS, default: [] },
    platforms: { type: [String], default: [] },
    state: { type: String, enum: MKT_PROJECT_STATES, default: 'planned', index: true },
    ownerUserId: { type: oid, ref: 'User', required: true, index: true },
    memberUserIds: { type: [oid], default: [], index: true },
    departmentId: { type: oid, ref: 'Department', required: true, index: true },
    startDate: { type: String, required: true },
    endDate: { type: String },
    /** «ميزانية مخططة» (DECISIONS §25 Q9): entered by the manager; spent amounts come from Finance only. */
    plannedBudgetHalalas: { type: Number },
    logoAttachmentId: { type: oid, ref: 'Attachment' },
    createdByUserId: { type: oid, ref: 'User' },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
export type MktProjectDoc = InferSchemaType<typeof projectSchema>;
export const MktProject = model('MktProject', projectSchema);

/** Append-only history of a project, a campaign or a plan [MKT §15.5 «حفظ سجل العمليات والتعديلات»] (golden rule 3). */
const eventSchema = new Schema(
  {
    recordType: {
      type: String,
      enum: ['project', 'campaign', 'plan', 'content', 'expense', 'ticket', 'asset'],
      required: true,
    },
    recordId: { type: oid, required: true, index: true },
    projectId: { type: oid, index: true },
    type: { type: String, required: true },
    from: { type: String },
    to: { type: String },
    note: { type: String },
    fields: { type: [String], default: undefined },
    // «جدولة النشر»: the publish time as a date, shown by the page in its own format (QA-e SUS-2), never as text in the note.
    scheduledAt: { type: Date },
    byUserId: { type: oid },
    byName: { type: String },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
eventSchema.index({ recordType: 1, recordId: 1, at: 1 });
export const MktEvent = model('MktEvent', eventSchema);

/**
 * Platform account of a project [MKT §7.1 «بيانات الحسابات», §15.11]. The login itself is never stored: the record says
 * WHERE it is kept (`credentialLocation`) and who holds the second factor. `connection` is filled by the OAuth link in
 * M4; its tokens will live in a separate encrypted collection and are never served.
 */
const accountSchema = new Schema(
  {
    projectId: { type: oid, ref: 'MktProject', required: true, index: true },
    platform: { type: String, required: true },
    handle: { type: String, required: true },
    profileUrl: { type: String },
    responsibleUserId: { type: oid, ref: 'User', required: true },
    credentialLocation: { type: String },
    twoFactorHolderUserId: { type: oid, ref: 'User' },
    recoveryOwner: { type: String },
    lastRotatedAt: { type: String },
    connection: {
      state: { type: String, enum: ['none', 'connected', 'expired'], default: 'none' },
      provider: { type: String },
      connectedAt: { type: Date },
      lastSyncAt: { type: Date },
    },
    createdByUserId: { type: oid, ref: 'User' },
    deletedAt: { type: Date },
  },
  { timestamps: true, strict: 'throw' },
);
export const MktPlatformAccount = model('MktPlatformAccount', accountSchema);

/** Collaboration contract [MKT §6.3, §7.1 «عقود التعاون»]; several per project. The signed file is a project document. */
const contractSchema = new Schema(
  {
    projectId: { type: oid, ref: 'MktProject', required: true, index: true },
    kind: { type: String, required: true },
    counterpartyName: { type: String, required: true },
    partyId: { type: oid, ref: 'Party' },
    startDate: { type: String, required: true },
    endDate: { type: String },
    documentId: { type: oid, ref: 'Document', required: true },
    attachmentId: { type: oid, ref: 'Attachment', required: true },
    notes: { type: String },
    createdByUserId: { type: oid, ref: 'User' },
    createdByName: { type: String },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
export const MktContract = model('MktContract', contractSchema);

/** Campaign [MKT §2.3, §2.6]: always inside a project (DECISIONS §25 Q5). Tracking links and promo codes come in M3. */
const campaignSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    projectId: { type: oid, ref: 'MktProject', required: true, index: true },
    departmentId: { type: oid, ref: 'Department', required: true },
    nameAr: { type: String, required: true },
    kind: { type: String, required: true },
    segments: { type: [String], enum: MKT_SEGMENTS, default: [] },
    platforms: { type: [String], default: [] },
    ownerUserId: { type: oid, ref: 'User', required: true, index: true },
    startDate: { type: String, required: true },
    endDate: { type: String, required: true, index: true },
    state: { type: String, enum: MKT_CAMPAIGN_STATES, default: 'planned', index: true },
    plannedBudgetHalalas: { type: Number },
    description: { type: String },
    /** End date + `marketing.campaignReportDays` calendar days [MKT §2.6]. */
    reportDueAt: { type: Date },
    reportTaskId: { type: oid, ref: 'Task', default: null },
    reportDocumentId: { type: oid, ref: 'Document', default: null },
    reportAttachmentId: { type: oid, ref: 'Attachment', default: null },
    reportSummary: { type: String },
    reportSubmittedAt: { type: Date, default: null },
    reportSubmittedByUserId: { type: oid, ref: 'User' },
    reportOverdueNotifiedAt: { type: Date, default: null },
    createdByUserId: { type: oid, ref: 'User' },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
export type MktCampaignDoc = InferSchemaType<typeof campaignSchema>;
export const MktCampaign = model('MktCampaign', campaignSchema);

/**
 * Plans [MKT §2.1, §6.5–6.6]: the annual marketing plan, the monthly content calendar and the operating plan (of the
 * department or of one project). Approved by top management through the `marketing_plan` workflow. An approved plan is
 * read-only except for marking its items done; a change is a NEW version (`rootId`, `version`) approved again.
 */
const planItemSchema = new Schema({
  title: { type: String, required: true },
  date: { type: String, required: true },
  platform: { type: String },
  contentType: { type: String },
  projectId: { type: oid, ref: 'MktProject' },
  campaignId: { type: oid, ref: 'MktCampaign' },
  ownerUserId: { type: oid, ref: 'User' },
  notes: { type: String },
  status: { type: String, enum: MKT_PLAN_ITEM_STATUSES, default: 'planned' },
  doneAt: { type: Date },
  doneByUserId: { type: oid, ref: 'User' },
  statusNote: { type: String },
});
const planSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    rootId: { type: oid, index: true },
    version: { type: Number, default: 1 },
    supersededById: { type: oid, default: null },
    kind: { type: String, enum: MKT_PLAN_KINDS, required: true, index: true },
    year: { type: Number, required: true, index: true },
    month: { type: Number },
    projectId: { type: oid, ref: 'MktProject', index: true },
    departmentId: { type: oid, ref: 'Department', required: true },
    title: { type: String, required: true },
    attachmentId: { type: oid, ref: 'Attachment' },
    items: { type: [planItemSchema], default: [] },
    state: { type: String, enum: MKT_PLAN_STATES, default: 'draft', index: true },
    stateEnteredAt: { type: Date, default: () => new Date() },
    dueAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    authorUserId: { type: oid, ref: 'User', required: true },
    authorName: { type: String },
    submittedByUserId: { type: oid, ref: 'User' },
    submittedAt: { type: Date },
    decidedByUserId: { type: oid, ref: 'User' },
    decidedByName: { type: String },
    decidedAt: { type: Date },
    decisionReason: { type: String },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
planSchema.index(
  { rootId: 1, version: 1 },
  { unique: true, partialFilterExpression: { rootId: { $exists: true } } },
);
export type MktPlanDoc = InferSchemaType<typeof planSchema>;
export const MktPlan = model('MktPlan', planSchema);

/**
 * Content item [MKT §4 ملاحظة تقنية]: one published piece per row, with its platform and type, so posts, photos, videos
 * and reels are counted per platform by the system. In M1 it is a counted record (draft → published by whoever may
 * approve content); the approval flow, the library and scheduling come in M3 / M4.
 */
const contentSchema = new Schema(
  {
    projectId: { type: oid, ref: 'MktProject', required: true, index: true },
    campaignId: { type: oid, ref: 'MktCampaign', index: true },
    departmentId: { type: oid, ref: 'Department', required: true },
    platform: { type: String, required: true },
    contentType: { type: String, required: true },
    title: { type: String, required: true },
    attachmentIds: { type: [oid], default: [] },
    state: { type: String, enum: MKT_CONTENT_STATES, default: 'draft', index: true },
    planId: { type: oid, ref: 'MktPlan' },
    planItemId: { type: oid },
    createdByUserId: { type: oid, ref: 'User', required: true },
    createdByName: { type: String },
    publishedAt: { type: Date, index: true },
    publishedUrl: { type: String },
    publishedByUserId: { type: oid, ref: 'User' },
    // Approval before publishing [MKT §2.7; DECISIONS §25 Q11] (M3).
    submittedAt: { type: Date },
    submittedByUserId: { type: oid, ref: 'User' },
    decidedAt: { type: Date },
    decidedByUserId: { type: oid, ref: 'User' },
    decidedByName: { type: String },
    decisionReason: { type: String },
    // Scheduling [MKT-06] (M4): approved material with a publish time; `auto` publishes through a connected account.
    scheduledAt: { type: Date, index: true },
    scheduledByUserId: { type: oid, ref: 'User' },
    publishAuto: { type: Boolean },
    publishAccountId: { type: oid, ref: 'MktPlatformAccount' },
    publishAttempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date },
    lastPublishError: { type: String },
    publishFailedAt: { type: Date },
    publishDueNotifiedAt: { type: Date },
    publishedVia: { type: String },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
export const MktContentItem = model('MktContentItem', contentSchema);

/** Metric definitions [MKT §4, §12.2, §15.9]: the built-in ones are seeded; the manager adds custom ones at runtime. */
const metricSchema = new Schema(
  {
    code: { type: String, required: true, unique: true },
    nameAr: { type: String, required: true },
    unit: { type: String, enum: MKT_METRIC_UNITS, default: 'count' },
    direction: { type: String, enum: ['higher', 'lower'], default: 'higher' },
    kind: { type: String, enum: ['builtin', 'custom'], default: 'custom' },
    computeKey: { type: String },
    formula: { numerators: { type: [String], default: undefined }, denominator: { type: String } },
    description: { type: String },
    /** The target the spec itself gives (MKT §4 «30% فأعلى», «3% فأعلى»); stands until the manager sets one. */
    defaultTarget: { type: Number, default: null },
    kpi: { type: Boolean, default: false },
    analysis: { type: Boolean, default: true },
    active: { type: Boolean, default: true },
    order: { type: Number, default: 1000 },
    createdByUserId: { type: oid, ref: 'User' },
  },
  { timestamps: true },
);
export type MktMetricDoc = InferSchemaType<typeof metricSchema>;
export const MktMetric = model('MktMetric', metricSchema);

/** The analysis form of a project [MKT §12.2 «اختيار الحقول المطلوبة لكل مشروع»]: append-only versions; the latest wins. */
const formSchema = new Schema(
  {
    projectId: { type: oid, ref: 'MktProject', required: true, index: true },
    version: { type: Number, required: true },
    metricCodes: { type: [String], required: true },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: { type: String },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
formSchema.index({ projectId: 1, version: 1 }, { unique: true });
export const MktAnalysisForm = model('MktAnalysisForm', formSchema);

/**
 * Monthly targets [MKT §4, §12.2, §13]: APPEND-ONLY versions, same rule as the Sales targets (golden rule 3): the old
 * value, the new value, who, when and why are kept; a withdrawal is a version too. `key` = period|scope|scopeId|platform|metric.
 */
const targetSchema = new Schema(
  {
    key: { type: String, required: true },
    metricCode: { type: String, required: true, index: true },
    period: { type: String, required: true, index: true },
    scope: { type: String, enum: MKT_TARGET_SCOPES, required: true },
    scopeId: { type: oid },
    projectId: { type: oid, index: true },
    platform: { type: String },
    value: { type: Number, required: true },
    previousValue: { type: Number, default: null },
    version: { type: Number, required: true },
    withdrawn: { type: Boolean, default: false },
    reason: { type: String },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: { type: String },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
targetSchema.index({ key: 1, version: 1 }, { unique: true });
export const MktTarget = model('MktTarget', targetSchema);

/**
 * Actual results [MKT §12.2]: APPEND-ONLY entries. A correction is a new entry of the same cell and source; the report
 * reads the latest entry per cell PER SOURCE, so a typed number is never added to an imported one («حتى لا تختلط
 * الأرقام اليدوية بالأرقام المستخرجة آلياً»). `cell` = period|project|campaign|platform|metric.
 */
const actualSchema = new Schema(
  {
    cell: { type: String, required: true, index: true },
    metricCode: { type: String, required: true, index: true },
    period: { type: String, required: true, index: true },
    projectId: { type: oid, ref: 'MktProject', required: true, index: true },
    campaignId: { type: oid, ref: 'MktCampaign' },
    platform: { type: String },
    value: { type: Number, required: true },
    source: { type: String, enum: MKT_ACTUAL_SOURCES, required: true },
    sourceDetail: { type: String },
    asOf: { type: Date },
    note: { type: String },
    batchId: { type: String },
    supersedesId: { type: oid },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: { type: String },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
actualSchema.index({ cell: 1, source: 1, at: -1 });
export const MktActual = model('MktActual', actualSchema);

/** «أبرز المناطق» and «الملاحظات» of the analysis form [MKT §12.1]: text observations per month; append-only, latest shown. */
const noteSchema = new Schema(
  {
    projectId: { type: oid, ref: 'MktProject', required: true, index: true },
    period: { type: String, required: true },
    campaignId: { type: oid },
    platform: { type: String },
    topRegions: { type: [String], default: [] },
    notes: { type: String },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: { type: String },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
export const MktAnalysisNote = model('MktAnalysisNote', noteSchema);

// ---- M2: expenses and procurement tickets -------------------------------------------------------
const workflowFields = {
  stateEnteredAt: { type: Date, required: true },
  dueAt: { type: Date },
  closedAt: { type: Date },
  /** Who holds the request now, and every department that ever held it (queues and visibility). */
  holder: { type: String, enum: MKT_REQUEST_HOLDERS, default: 'marketing', index: true },
  holdersInvolved: { type: [String], enum: MKT_REQUEST_HOLDERS, default: ['marketing'] },
  requesterUserId: { type: oid, ref: 'User', required: true, index: true },
  requesterName: { type: String, required: true },
  requestedAt: { type: Date, required: true, index: true },
  submittedByUserId: { type: oid, ref: 'User' },
  submittedAt: { type: Date },
  departmentId: { type: oid, ref: 'Department', required: true },
  cancelReason: { type: String },
  deletedAt: { type: Date },
};
const financeDecision = {
  decision: { type: String, enum: ['approved', 'rejected'] },
  decidedByUserId: { type: oid, ref: 'User' },
  decidedByName: { type: String },
  decidedAt: { type: Date },
  notes: { type: String },
  rejectionReason: { type: String },
  /** «يحتاج استكمال بيانات»: what Finance asked for. */
  completionRequest: { type: String },
};

/**
 * Expense request [MKT §8.1]. A Marketing record with the reserved Finance number `FRQ-…` (DECISIONS §25 Q4): Finance
 * acts on it in a thin stage and its data attaches to this record (golden rule 6). The requested amount is Marketing's;
 * the approved and paid amounts are written by Finance only (golden rule 5).
 */
const expenseSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    projectId: { type: oid, ref: 'MktProject', required: true, index: true },
    campaignId: { type: oid, ref: 'MktCampaign', index: true },
    requestType: { type: String, required: true },
    purpose: { type: String, required: true },
    amountHalalas: { type: Number, required: true },
    attachmentIds: { type: [oid], default: [] },
    state: { type: String, enum: MKT_EXPENSE_STATES, default: 'new', index: true },
    ...workflowFields,
    finance: {
      ...financeDecision,
      approvedAmountHalalas: { type: Number },
      paymentStartedAt: { type: Date },
      paidAmountHalalas: { type: Number },
      paidAt: { type: Date, index: true },
      paidByUserId: { type: oid, ref: 'User' },
      paidByName: { type: String },
      paymentProofAttachmentId: { type: oid, ref: 'Attachment' },
    },
  },
  { timestamps: true },
);
export type MktExpenseDoc = InferSchemaType<typeof expenseSchema>;
// «الطلبات الواقفة» reads by state and the time it entered it [INSIGHTS_PLAN §3.5].
expenseSchema.index({ state: 1, stateEnteredAt: 1 });
export const MktExpense = model('MktExpense', expenseSchema);

/**
 * Procurement ticket [MKT §10.1] with the reserved Procurement number `PRQ-…`. Quotes are added by Procurement and are
 * append-only; the financial decision is Finance's; Marketing only follows it and confirms receipt [MKT §10.2 صلاحيات].
 */
const ticketSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    projectId: { type: oid, ref: 'MktProject', index: true },
    eventId: { type: oid, ref: 'CalendarEvent', index: true },
    /** «اسم المشروع أو المناسبة» as it read when the ticket was raised. */
    subjectLabel: { type: String, required: true },
    requestType: { type: String, required: true },
    description: { type: String, required: true },
    quantity: { type: Number, required: true },
    unit: { type: String },
    specifications: { type: String },
    neededBy: { type: String, required: true },
    attachmentIds: { type: [oid], default: [] },
    notes: { type: String },
    state: { type: String, enum: MKT_TICKET_STATES, default: 'new', index: true },
    ...workflowFields,
    quotes: {
      type: [
        new Schema({
          supplierName: { type: String, required: true },
          amountHalalas: { type: Number, required: true },
          attachmentId: { type: oid, ref: 'Attachment', required: true },
          deliveryDays: { type: Number },
          notes: { type: String },
          /** P2: a read copy of Procurement's store; a correction names the quote it replaces [PRC §3; DECISIONS §31 Q23]. */
          supersedesId: { type: oid },
          addedByUserId: { type: oid, ref: 'User' },
          addedByName: { type: String },
          at: { type: Date, default: () => new Date() },
        }),
      ],
      default: [],
    },
    procurement: {
      notes: { type: String },
      recommendedQuoteId: { type: oid },
      rejectionReason: { type: String },
    },
    finance: {
      ...financeDecision,
      approvedQuoteId: { type: oid },
      approvedAmountHalalas: { type: Number },
    },
    delivery: { deliveredAt: { type: Date }, deliveredByName: { type: String }, note: { type: String } },
    receipt: {
      confirmedByUserId: { type: oid, ref: 'User' },
      confirmedByName: { type: String },
      confirmedAt: { type: Date },
      note: { type: String },
    },
  },
  { timestamps: true },
);
export type MktTicketDoc = InferSchemaType<typeof ticketSchema>;
// «الطلبات الواقفة» reads by state and the time it entered it [INSIGHTS_PLAN §3.5].
ticketSchema.index({ state: 1, stateEnteredAt: 1 });
export const MktTicket = model('MktTicket', ticketSchema);

// ---- M3: tracking, asset library ----------------------------------------------------------------
/**
 * Tracking link or promo code of a campaign [MKT §2.4, MKT-01]: «تخصيص رابط تتبع أو رمز ترويجي لكل حملة». A link keeps
 * its UTM parts and the built URL; a promo code is unique across the system. One with results is deactivated, never
 * deleted (golden rule 3).
 */
const trackingSchema = new Schema(
  {
    campaignId: { type: oid, ref: 'MktCampaign', required: true, index: true },
    projectId: { type: oid, ref: 'MktProject', required: true, index: true },
    kind: { type: String, enum: MKT_TRACKING_KINDS, required: true },
    label: { type: String, required: true },
    platform: { type: String },
    baseUrl: { type: String },
    utmSource: { type: String },
    utmMedium: { type: String },
    utmCampaign: { type: String },
    utmContent: { type: String },
    url: { type: String },
    promoCode: { type: String },
    notes: { type: String },
    active: { type: Boolean, default: true },
    createdByUserId: { type: oid, ref: 'User' },
    createdByName: { type: String },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
trackingSchema.index(
  { promoCode: 1 },
  { unique: true, partialFilterExpression: { promoCode: { $type: 'string' } } },
);
export type MktTrackingDoc = InferSchemaType<typeof trackingSchema>;
export const MktTracking = model('MktTracking', trackingSchema);

/** Append-only results of a link or a code per month: typed or imported, never mixed [MKT §2.4, §12.2 ملاحظة]. */
const trackingResultSchema = new Schema(
  {
    trackingId: { type: oid, ref: 'MktTracking', required: true, index: true },
    campaignId: { type: oid, required: true, index: true },
    projectId: { type: oid, required: true, index: true },
    period: { type: String, required: true, index: true },
    metricCode: { type: String, enum: MKT_TRACKING_METRICS, required: true },
    value: { type: Number, required: true },
    source: { type: String, enum: ['manual', 'imported'], required: true },
    sourceDetail: { type: String },
    asOf: { type: Date },
    note: { type: String },
    byUserId: { type: oid, ref: 'User' },
    byName: { type: String },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
export const MktTrackingResult = model('MktTrackingResult', trackingResultSchema);

/**
 * Brand guide and library of approved marketing material [MKT-03 «دليل الهوية البصرية ومكتبة للمواد التسويقية المعتمدة»].
 * A new upload of the same asset is a new version (`rootId`); only approved, current versions are offered for use.
 */
const assetSchema = new Schema(
  {
    rootId: { type: oid, index: true },
    version: { type: Number, default: 1 },
    supersededById: { type: oid },
    kind: { type: String, enum: MKT_ASSET_KINDS, required: true, index: true },
    title: { type: String, required: true },
    description: { type: String },
    tags: { type: [String], default: [] },
    attachmentId: { type: oid, ref: 'Attachment', required: true },
    projectId: { type: oid, ref: 'MktProject', index: true },
    departmentId: { type: oid, ref: 'Department', required: true },
    state: { type: String, enum: MKT_ASSET_STATES, default: 'pending', index: true },
    uploadedByUserId: { type: oid, ref: 'User', required: true },
    uploadedByName: { type: String },
    decidedByUserId: { type: oid, ref: 'User' },
    decidedByName: { type: String },
    decidedAt: { type: Date },
    decisionReason: { type: String },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
export type MktAssetDoc = InferSchemaType<typeof assetSchema>;
export const MktAsset = model('MktAsset', assetSchema);

/**
 * OAuth connection of a platform account [MKT §7.1 «أو ربط الحسابات بطريقة آمنة», §15.11; DECISIONS §25 Q1] (M4). Tokens
 * are AES-256-GCM encrypted at rest and live only here: no endpoint, view or log returns them. Disconnecting deletes
 * the row. No password is ever involved.
 */
const connectionSchema = new Schema(
  {
    accountId: { type: oid, ref: 'MktPlatformAccount', required: true, unique: true },
    projectId: { type: oid, ref: 'MktProject', required: true, index: true },
    provider: { type: String, required: true },
    accessTokenEnc: { type: String, required: true },
    refreshTokenEnc: { type: String },
    expiresAt: { type: Date },
    externalId: { type: String },
    connectedByUserId: { type: oid, ref: 'User' },
    connectedAt: { type: Date, default: () => new Date() },
    lastSyncAt: { type: Date },
    lastSyncError: { type: String },
  },
  { timestamps: true },
);
export const MktConnection = model('MktConnection', connectionSchema);

/**
 * «ملفات الحملات للمبيعات» [MKT §4, §5, §14; DECISIONS §25 MKT-r (a)]: one Excel file of leads per campaign, named after
 * the campaign (read live from it). Its versions are `core/documents` rows (`ownerType: marketing_campaign_file`) — each
 * keeps its file, uploader and time; a new version never replaces the old one. Read by Marketing (within its reach of the
 * campaign) and Sales only; the rows of the file are never imported into the system.
 */
const campaignFileSchema = new Schema(
  {
    campaignId: { type: oid, ref: 'MktCampaign', required: true },
    projectId: { type: oid, ref: 'MktProject', required: true, index: true },
    departmentId: { type: oid, ref: 'Department', required: true },
    /** The current version (the documents' highest). */
    version: { type: Number, default: 1 },
    createdByUserId: { type: oid, ref: 'User', required: true },
    createdByName: { type: String, default: '' },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
// One file per campaign: a second upload is a new version of the same file (nothing in this slice removes a file).
campaignFileSchema.index({ campaignId: 1 }, { unique: true });
export type MktCampaignFileDoc = InferSchemaType<typeof campaignFileSchema> & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};
export const MktCampaignFile = model('MktCampaignFile', campaignFileSchema);

/** The file's own history: every upload, new version and download — inserted, never changed (golden rules 3–4). */
const campaignFileEventSchema = new Schema(
  {
    fileId: { type: oid, required: true, index: true },
    campaignId: { type: oid, required: true, index: true },
    type: { type: String, enum: MKT_CAMPAIGN_FILE_EVENTS, required: true },
    version: { type: Number, default: null },
    note: { type: String, default: '' },
    /** Which side the person came from: «التسويق» or «المبيعات». */
    side: { type: String, enum: ['marketing', 'sales'], required: true },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: { type: String, default: '' },
    at: { type: Date, required: true, default: () => new Date(), index: true },
  },
  { versionKey: false },
);
campaignFileEventSchema.index({ fileId: 1, at: 1 });
export const MktCampaignFileEvent = model('MktCampaignFileEvent', campaignFileEventSchema);

/**
 * MKT-r2 [DECISIONS §25 MKT-r2]: Marketing's own files — «المؤثرون», «حسابات السوشيال ميديا» and «ملفات عامة» (no project).
 * One record per named file of a shelf (and folder, for the general files); its versions are `core/documents` rows
 * (`ownerType: marketing_team_file`), the old ones kept. Nothing in this slice removes a file.
 */
const teamFileSchema = new Schema(
  {
    kind: { type: String, enum: MKT_TEAM_FILE_KINDS, required: true, index: true },
    name: { type: String, required: true },
    /** The name as compared for duplicates: trimmed, spaces folded, Arabic letters normalized, lower case. */
    nameKey: { type: String, required: true },
    /** «ملفات عامة» only: the folder it sits in; `null` for the two Excel shelves. */
    folder: { type: String, enum: [...MKT_PROJECT_FOLDERS, null], default: null },
    departmentId: { type: oid, ref: 'Department', required: true },
    /** The current version (the documents' highest). */
    version: { type: Number, default: 1 },
    createdByUserId: { type: oid, ref: 'User', required: true },
    createdByName: { type: String, default: '' },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
// One file per name on a shelf (and folder): a second upload under the same name is a new version of it.
teamFileSchema.index({ kind: 1, folder: 1, nameKey: 1 }, { unique: true });
export type MktTeamFileDoc = InferSchemaType<typeof teamFileSchema> & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};
export const MktTeamFile = model('MktTeamFile', teamFileSchema);

/** The file's own history: every upload, new version and download — inserted, never changed (golden rules 3–4). */
const teamFileEventSchema = new Schema(
  {
    fileId: { type: oid, required: true, index: true },
    kind: { type: String, enum: MKT_TEAM_FILE_KINDS, required: true },
    type: { type: String, enum: MKT_TEAM_FILE_EVENTS, required: true },
    version: { type: Number, default: null },
    note: { type: String, default: '' },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: { type: String, default: '' },
    at: { type: Date, required: true, default: () => new Date(), index: true },
  },
  { versionKey: false },
);
teamFileEventSchema.index({ fileId: 1, at: 1 });
export const MktTeamFileEvent = model('MktTeamFileEvent', teamFileEventSchema);
