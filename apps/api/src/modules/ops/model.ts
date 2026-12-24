import { Schema, model, type InferSchemaType } from 'mongoose';
import { OPS_ISSUED_REPORT_STATES, OPS_PHASES, OPS_SOURCE_TYPES } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * Operations' execution file of one source hand-off [OPS §2.1; DECISIONS §28 Q1]. Not a second request: no number of
 * its own (it shows and is searched by the source's number), no state of its own (the state is the source record's,
 * mirrored here for filters and cards and refreshed from the source on every read). Operations owns the assignee, the
 * site as Operations corrected it, the proposed date, notes and its own files.
 */
const jobSchema = new Schema(
  {
    sourceType: { type: String, enum: OPS_SOURCE_TYPES, required: true },
    sourceId: { type: oid, required: true },
    number: { type: String, required: true, index: true },
    departmentCode: { type: String, required: true, index: true },
    referredAt: { type: Date, required: true, index: true },
    beneficiary: { name: String, customerId: { type: oid }, entityId: { type: oid } },
    serviceType: { type: String, index: true },
    serviceAr: String,
    /** «المنطقة والمدينة والعنوان»: as the source has them, unless Operations corrected them (`siteCorrected`). */
    site: { region: { type: String, index: true }, city: { type: String, index: true }, address: String, locationUrl: String, lat: Number, lng: Number },
    siteCorrected: { type: Boolean, default: false },
    requestedAt: Date,
    scheduledAt: Date,
    /** «الموظف المسؤول عن التنفيذ» and the team (O2). */
    assigneeUserId: { type: oid, ref: 'User', index: true },
    teamId: { type: oid },
    /** «الموعد المقترح للتنفيذ». */
    proposedAt: Date,
    notes: String,
    attachmentIds: { type: [oid], default: [] },
    // Mirror of the source record (never edited by itself).
    state: { type: String, required: true },
    stateAr: String,
    phase: { type: String, enum: OPS_PHASES, required: true, index: true },
    sourceDueAt: Date,
    /** «الطلبات المتأخرة» (Q10): the scheduling deadline Operations counts — the source's SLA, or the setting. */
    scheduleDueAt: Date,
    lateNotifiedAt: Date,
    sourceUpdatedAt: Date,
    receivedNotifiedAt: Date,
    followerUserIds: { type: [oid], default: [] },
    contact: { name: String, phone: String },
    rentalDays: Number,
    /** «المالية: إشعارها بالعمليات المنفذة» (§4): told once when Operations finished its part. */
    financeNotifiedAt: Date,
    /**
     * OR6 «الطلبات المنفذة في الوقت» [OPS §5; DECISIONS §44 Q21, Q22]: the request's on-time facts, stored when they happen
     * and never rewritten — by its first visit only, on a request that had no visit before. Older requests have none
     * and show «—»; nothing is back-filled.
     */
    onTime: {
      firstVisitId: { type: oid },
      firstVisitNumber: String,
      /** When the first visit was set, the deadline of the scheduling rule then (none on an empty rule), and the verdict. */
      scheduledAt: Date,
      dueAt: Date,
      scheduledWithinRule: Boolean,
      /** The Riyadh day the first visit was set for. */
      visitDay: String,
      /** Set once, when the first visit is done, not done or cancelled. */
      outcome: String,
      outcomeAt: Date,
      doneOnDay: Boolean,
    },
  },
  { timestamps: true },
);
jobSchema.index({ sourceType: 1, sourceId: 1 }, { unique: true });
jobSchema.index({ phase: 1, referredAt: -1 });
export type OpsJobDoc = InferSchemaType<typeof jobSchema>;
export const OpsJob = model('OpsJob', jobSchema);

/** Append-only log of what Operations did on its file (assignment, site, notes). The source keeps its own log. */
const jobEventSchema = new Schema(
  {
    jobId: { type: oid, required: true, index: true },
    type: { type: String, required: true },
    from: String,
    to: String,
    note: String,
    byUserId: { type: oid },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
export const OpsJobEvent = model('OpsJobEvent', jobEventSchema);

/** «الفريق المسؤول» [OPS §2.4; Q12]: a crew kept by the Operations manager. */
const teamSchema = new Schema(
  {
    nameAr: { type: String, required: true },
    leaderUserId: { type: oid, ref: 'User' },
    memberUserIds: { type: [oid], default: [] },
    active: { type: Boolean, default: true },
    deletedAt: Date,
  },
  { timestamps: true },
);
export const OpsTeam = model('OpsTeam', teamSchema);

/** Where the intake index last read each source (`updatedAt` watermark). */
const syncSchema = new Schema({ sourceType: { type: String, required: true, unique: true }, since: Date, at: Date }, { versionKey: false });
export const OpsSyncState = model('OpsSyncState', syncSchema);

// ---- O2: field visits [OPS §2.4, §2.2, §3; DECISIONS §28 Q6, Q7, Q12, Q13, Q17] --------------------------
const location = new Schema({ lat: Number, lng: Number, accuracyM: Number, denied: Boolean, at: Date }, { _id: false });
/**
 * «الزيارة» — collection, inspection, receipt or delivery at the beneficiary's site, linked to the request it serves
 * (the job's source). The visit is the one record of the appointment: the calendar and «مهامي» read it, nothing is
 * copied. Weights recorded on it are rows of the one weights store with `visitId`.
 */
const visitSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    jobId: { type: oid, ref: 'OpsJob', required: true, index: true },
    sourceType: { type: String, required: true },
    sourceId: { type: oid, required: true, index: true },
    sourceNumber: String,
    departmentCode: { type: String, index: true },
    type: { type: String, required: true },
    beneficiaryName: String,
    contact: { name: String, phone: String },
    site: { region: { type: String, index: true }, city: String, address: String, locationUrl: String, lat: Number, lng: Number },
    scheduledStart: { type: Date, required: true, index: true },
    scheduledEnd: { type: Date, required: true },
    assigneeUserIds: { type: [oid], default: [], index: true },
    teamId: { type: oid, index: true },
    /** The people of the referring department who follow the request (told of the result, see it on their calendar). */
    followerUserIds: { type: [oid], default: [] },
    final: { type: Boolean, default: false },
    contract: { contractId: oid, scheduleEntryId: oid },
    state: { type: String, required: true, index: true },
    reason: String,
    confirmedAt: Date,
    startedAt: Date,
    startLocation: location,
    finishedAt: Date,
    finishLocation: location,
    photosBefore: { type: [oid], default: [] },
    photosAfter: { type: [oid], default: [] },
    /** OR10 [DECISIONS §44 N11]: photos of the named fields beyond today's two, each with who added it and when. */
    fieldPhotos: {
      type: [{ _id: false, field: { type: String, required: true }, attachmentId: { type: oid, required: true }, by: oid, at: Date }],
      default: [],
    },
    receiptIds: { type: [oid], default: [] },
    findings: { materialType: String, estimatedQuantity: String, estimatedWeightKg: Number, categories: [String], result: String },
    notes: String,
    recommendations: String,
    receiptReportAttachmentId: oid,
    proofAttachmentId: oid,
    /** Containers delivered or recovered on this visit (O3). */
    containerMovementIds: { type: [oid], default: [] },
    vehicleBookingId: oid,
    /** When finishing a final visit could not complete the source by itself, why (the desk completes it). */
    sourceNotice: String,
    remindersSent: { type: [Number], default: [] },
    lateNotifiedAt: Date,
    createdByUserId: { type: oid },
    migratedFrom: { calendarEventId: oid, sourceField: String },
    deletedAt: Date,
  },
  { timestamps: true },
);
visitSchema.index({ state: 1, scheduledStart: 1 });
export type OpsVisitDoc = InferSchemaType<typeof visitSchema>;
export const OpsVisit = model('OpsVisit', visitSchema);

/** Append-only log of a visit: created, confirmed, rescheduled (old → new), started, photos, weights, finished… */
const visitEventSchema = new Schema(
  {
    visitId: { type: oid, required: true, index: true },
    type: { type: String, required: true },
    from: String,
    to: String,
    note: String,
    // The appointment as dates (created: its start; rescheduled: the start before and after), shown by the page in its
    // own format — never written into `to` or the note as text (QA-e SUS-2).
    previousStart: Date,
    scheduledStart: Date,
    /**
     * A move the system made by itself (QA owner FLW-13, DECISIONS §50): the rule, the event that started it and the
     * source's step that caused it (its code, Arabic name and time), on which request and in which state.
     */
    cause: {
      rule: String,
      event: String,
      eventId: String,
      sourceType: String,
      sourceId: String,
      sourceNumber: String,
      sourceState: String,
      step: String,
      stepAr: String,
      stepAt: Date,
      /** Who took the source's step (left out of the notices). */
      byUserId: String,
    },
    byUserId: { type: oid },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
export const OpsVisitEvent = model('OpsVisitEvent', visitEventSchema);

/** A phone resending after a dropped connection records once (Q7): one row per key. */
const idemSchema = new Schema({ key: { type: String, required: true, unique: true }, at: { type: Date, default: () => new Date() } }, { versionKey: false });
export const OpsIdempotency = model('OpsIdempotency', idemSchema);

// ---- O3: containers and vehicles [OPS §2.3; DECISIONS §28 Q3, Q4, Q5, Q9] -------------------------------------
const place = { siteId: { type: oid }, region: { type: String, index: true }, city: { type: String, index: true }, address: String, lat: Number, lng: Number };
/**
 * «سجل مركزي لجميع الحاويات الموجودة لدى الجمعية» [OPS §2.3 ثانياً]. `status`, `location`, `holder` and the dates are
 * read copies of the last movement, written only by the movement service in the same transaction. Containers sold to
 * a customer are not registered (Q3).
 */
const containerSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    /** Opaque token the QR code carries (`/ops/c/<token>`) — no customer or location data on the label. */
    qrToken: { type: String, required: true, unique: true },
    typeLabel: { type: String, required: true, index: true },
    size: String,
    capacity: { value: Number, unit: String },
    status: { type: String, required: true, index: true },
    location: { kind: { type: String, default: 'site' }, ...place },
    /** «الجهة المستلمة وموقعها». */
    holder: { name: String, customerId: { type: oid }, entityId: { type: oid }, sourceType: String, sourceId: { type: oid, index: true }, sourceNumber: String },
    reservedFor: { visitId: { type: oid, index: true }, jobId: { type: oid }, sourceType: String, sourceId: { type: oid }, sourceNumber: String },
    deliveredAt: Date,
    expectedReturnAt: Date,
    returnedAt: Date,
    returnDueNotifiedAt: Date,
    photoIds: { type: [oid], default: [] },
    conditionNote: String,
    deletedAt: Date,
  },
  { timestamps: true },
);
export const OpsContainer = model('OpsContainer', containerSchema);

/** Append-only movements of containers — the history of every status, place and holder. */
const movementSchema = new Schema(
  {
    containerId: { type: oid, required: true, index: true },
    kind: { type: String, required: true },
    fromStatus: String,
    toStatus: String,
    from: { kind: String, ...place },
    to: { kind: String, ...place },
    holder: { name: String, customerId: { type: oid }, entityId: { type: oid }, sourceType: String, sourceId: { type: oid }, sourceNumber: String },
    visitId: { type: oid, index: true },
    jobId: { type: oid },
    photoIds: { type: [oid], default: [] },
    condition: String,
    reason: String,
    supplier: { partyId: { type: oid }, name: String, documentAttachmentId: { type: oid } },
    /** P3 [DECISIONS §31 Q18]: the purchase order the containers arrived on (Procurement's `PO-…`). */
    purchaseOrder: { orderId: { type: oid }, number: String },
    byUserId: { type: oid },
    byName: String,
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
export const OpsContainerMovement = model('OpsContainerMovement', movementSchema);

/** «سجل للسيارات والمركبات المستخدمة في عمليات الجمع والنقل» [OPS §2.3 ثالثاً]. «في مهمة» comes from a running booking. */
const vehicleSchema = new Schema(
  {
    plate: { type: String, required: true, unique: true },
    typeLabel: { type: String, required: true, index: true },
    serviceTypes: { type: [String], default: [] },
    capacity: { value: Number, unit: String },
    homeSiteId: { type: oid },
    homeRegion: { type: String, index: true },
    homeCity: String,
    serviceAreas: { type: [new Schema({ region: String, city: String }, { _id: false })], default: [] },
    /** Set by hand (with a reason): available, maintenance, unavailable. */
    status: { type: String, default: 'available', index: true },
    statusReason: String,
    driverUserId: { type: oid, ref: 'User' },
    deletedAt: Date,
  },
  { timestamps: true },
);
export const OpsVehicle = model('OpsVehicle', vehicleSchema);

/** «جدول المهام والحجوزات»: a vehicle is booked for a time window, usually for a visit; no overlap. */
const bookingSchema = new Schema(
  {
    vehicleId: { type: oid, required: true, index: true },
    from: { type: Date, required: true },
    to: { type: Date, required: true },
    visitId: { type: oid, index: true },
    driverUserId: { type: oid },
    state: { type: String, default: 'booked', index: true },
    notes: String,
    byUserId: { type: oid },
    cancelledReason: String,
  },
  { timestamps: true },
);
bookingSchema.index({ vehicleId: 1, from: 1, to: 1 });
export const OpsVehicleBooking = model('OpsVehicleBooking', bookingSchema);

/** Append-only log of a vehicle: status changes with their reason, driver changes, bookings (their window as dates — QA-e SUS-2). */
const vehicleEventSchema = new Schema(
  { vehicleId: { type: oid, required: true, index: true }, type: { type: String, required: true }, from: String, to: String, note: String, bookedFrom: Date, bookedTo: Date, byUserId: { type: oid }, byName: String, at: { type: Date, default: () => new Date() } },
  { versionKey: false },
);
export const OpsVehicleEvent = model('OpsVehicleEvent', vehicleEventSchema);

// ---- OR6: «التقرير الشهري» [OPS §5, §6; DECISIONS §44 N5 — Q28–Q30] ------------------------------------------------
/**
 * What the Operations manager types on «التقرير الشهري» — a section's «ملاحظات», the typed reference and files beside a
 * row's «موقع الشاهد», and the three counts of «التطبيق» with their source — one cell per month, as append-only versions
 * with author and time; never edited or deleted (golden rule 3). Every other figure of the report is computed live.
 */
const reportEntrySchema = new Schema(
  {
    report: { type: String, enum: ['monthly'], required: true },
    period: { type: String, required: true },
    kind: { type: String, enum: ['note', 'evidence', 'app_counts'], required: true },
    /** The section (`onTime`, `sales`), the row (`scrap`, `paper`) or the block (`app`). */
    key: { type: String, required: true },
    text: { type: String, default: '' },
    counts: { total: Number, onTime: Number, errors: Number },
    source: String,
    attachmentIds: { type: [oid], default: [] },
    version: { type: Number, required: true },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: String,
    at: { type: Date, required: true },
  },
  { versionKey: false },
);
reportEntrySchema.index({ report: 1, period: 1, kind: 1, key: 1, version: 1 }, { unique: true });
export const OpsReportEntry = model('OpsReportEntry', reportEntrySchema);

// ---- NUM2: «التقرير الشهري» issued [POL-ADM-001; OPS §5, §6; DECISIONS §47 «NUM2: التشغيل»] ------------------------
/**
 * One issued «التقرير الشهري»: the month's report as it was at its «إصدار نهائي», frozen as the JSON the page reads, with
 * its official code `RPT-MON-YYYY-NNN` from the coding core, issued in the same transaction. The snapshot, the code, the
 * month and the issuer never change; only the state moves (an amended version supersedes it, or it is cancelled with its
 * reason — the code stays). A month has at most one `issued` report (the partial unique index).
 */
/**
 * What may change on an issued report once it exists: its state and the fields of a supersession or a cancellation —
 * nothing else, and it is never deleted (POL-ADM-001 controls 3–6; DECISIONS §47 C12, belt and braces with the service).
 */
const ISSUED_REPORT_MOVABLE = [
  'state',
  'supersededAt',
  'amendedById',
  'amendedByCode',
  'cancelledAt',
  'cancelledByUserId',
  'cancelledByName',
  'cancelReason',
] as const;
const WHAT_ISSUED = 'التقارير الصادرة';

/** The update operators' target paths (`$set.a` → `a`); a replacement or a pipeline targets everything. */
function updatedPaths(update: unknown): { paths: string[]; replacement: boolean } {
  if (!update || typeof update !== 'object') return { paths: [], replacement: false };
  if (Array.isArray(update)) return { paths: ['*'], replacement: true };
  const entries = Object.entries(update as Record<string, unknown>);
  const operators = entries.filter(([k]) => k.startsWith('$'));
  if (!operators.length) return { paths: entries.map(([k]) => k), replacement: true };
  const paths: string[] = [];
  for (const [op, body] of operators) {
    if (op === '$setOnInsert' || !body || typeof body !== 'object') continue;
    paths.push(...Object.keys(body as Record<string, unknown>));
    if (op === '$rename') paths.push(...Object.values(body as Record<string, string>).map(String));
  }
  return { paths, replacement: false };
}

function guardIssuedReports(schema: Schema): void {
  const movable = (path: string) => (ISSUED_REPORT_MOVABLE as readonly string[]).includes(path);
  const refuseDelete = () => {
    throw new Error(`${WHAT_ISSUED}: لا يُحذف تقرير صادر`);
  };
  schema.pre(['deleteOne', 'deleteMany', 'findOneAndDelete'], { document: false, query: true }, refuseDelete);
  schema.pre('deleteOne', { document: true, query: false }, refuseDelete);
  // mongoose 9 hooks have no `next()`: a hook refuses by throwing (DECISIONS §48).
  schema.pre('save', function () {
    if (this.isNew) return;
    const frozen = this.modifiedPaths().filter((p) => !movable(p));
    if (frozen.length) throw new Error(`${WHAT_ISSUED}: لا يُعدَّل ${frozen.join('، ')} بعد الإصدار`);
  });
  schema.pre(
    ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace'],
    { document: false, query: true },
    function () {
      const options = this.getOptions() as { overwriteImmutable?: boolean };
      const { paths, replacement } = updatedPaths(this.getUpdate());
      if (replacement || options.overwriteImmutable)
        throw new Error(`${WHAT_ISSUED}: لا يُستبدل التقرير الصادر ولا تُتجاوز حمايته`);
      const frozen = paths.filter((p) => !movable(p));
      if (frozen.length) throw new Error(`${WHAT_ISSUED}: لا يُعدَّل ${frozen.join('، ')} بعد الإصدار`);
    },
  );
  schema.pre('bulkWrite', function () {
    throw new Error(`${WHAT_ISSUED}: لا تُكتب التقارير الصادرة دفعة واحدة`);
  });
}

const issuedReportSchema = new Schema(
  {
    report: { type: String, enum: ['monthly'], required: true },
    period: { type: String, required: true },
    code: { type: String, required: true, unique: true },
    /** The report as the page reads it at the issue — JSON, so a figure never changes after. */
    snapshot: { type: String, required: true },
    issuedAt: { type: Date, required: true },
    issuedByUserId: { type: oid, ref: 'User', required: true },
    issuedByName: { type: String, default: '' },
    state: { type: String, enum: OPS_ISSUED_REPORT_STATES, required: true, default: 'issued' },
    /** «إصدار معدّل»: the report it replaces, its code and the reason; on the original, the one that replaced it. */
    amendsId: { type: oid, default: null },
    amendsCode: { type: String, default: null },
    amendmentReason: { type: String, default: '' },
    amendedById: { type: oid, default: null },
    amendedByCode: { type: String, default: null },
    supersededAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelledByUserId: { type: oid, default: null },
    cancelledByName: { type: String, default: '' },
    cancelReason: { type: String, default: '' },
  },
  { versionKey: false },
);
issuedReportSchema.index({ report: 1, period: 1, issuedAt: -1 });
/** The index that keeps one issued report per month; a duplicate on it is «already issued», never another error. */
export const OPS_ONE_ISSUED_PER_PERIOD = 'one_issued_per_period';
issuedReportSchema.index(
  { report: 1, period: 1 },
  { unique: true, partialFilterExpression: { state: 'issued' }, name: OPS_ONE_ISSUED_PER_PERIOD },
);
guardIssuedReports(issuedReportSchema);
export type OpsIssuedReportDoc = InferSchemaType<typeof issuedReportSchema>;
export const OpsIssuedReport = model('OpsIssuedReport', issuedReportSchema);
