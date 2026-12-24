import { z } from 'zod';
import { calendarDaySchema, isCalendarDay, objectIdSchema, requiredAr } from './common';
import { opsOrderRefSchema } from './procurementOrders';
import { CUSTOMER_KINDS } from './crm';
import { scrapTaskSchema, scrapTaskUpdateSchema } from './salesRequests';

/**
 * Operations [OPS; docs/OPS_PLAN.md; DECISIONS §28]. Shared enums, labels and request schemas of the department.
 * Arabic labels in «…» are verbatim from the spec.
 */

// ---- Roles [OPS §7; DECISIONS §28 Q11] -------------------------------------------------------------
/**
 * «مدير التشغيل» (implied for the department manager), «موظف التشغيل» (granted by the system admin), «الموظف الميداني»
 * (implied for every member of the department — the narrowest). The three thin stages built before the module (Sales,
 * Sustainability, Customer Service) use these relations: `ops_staff` for the desk (staff and manager), `ops_manager`.
 */
export const OPS_ROLE_CODES = ['ops_manager', 'ops_staff', 'ops_field'] as const;
export type OpsRoleCode = (typeof OPS_ROLE_CODES)[number];
export const OPS_ROLE_AR: Record<OpsRoleCode, string> = {
  ops_manager: 'مدير التشغيل',
  ops_staff: 'موظف التشغيل',
  ops_field: 'الموظف الميداني',
};
/** Stage relations a user carries on the Operations stage of any source record (from their role codes, implied included). */
export function opsStageRelations(roleCodes: readonly string[]): string[] {
  const manager = roleCodes.includes('ops_manager');
  const desk = manager || roleCodes.includes('ops_staff');
  return [...(desk ? ['ops_staff'] : []), ...(manager ? ['ops_manager'] : [])];
}

// ---- Intake [OPS §2.1; Q1] ---------------------------------------------------------------------------
export const OPS_SOURCE_TYPES = ['sales_request', 'sus_initiative', 'sus_destruction', 'cs_transfer'] as const;
export type OpsSourceType = (typeof OPS_SOURCE_TYPES)[number];
/** «القسم المحيل» of each source. */
export const OPS_SOURCE_DEPARTMENT: Record<OpsSourceType, string> = {
  sales_request: 'sales',
  sus_initiative: 'sustainability',
  sus_destruction: 'sustainability',
  cs_transfer: 'cs',
};
export const OPS_SOURCE_AR: Record<OpsSourceType, string> = {
  sales_request: 'طلب خدمة من المبيعات',
  sus_initiative: 'مبادرة',
  sus_destruction: 'طلب إتلاف مواد مجاناً',
  cs_transfer: 'طلب محال من خدمة العملاء',
};
export const OPS_DEPARTMENT_AR: Record<string, string> = {
  sales: 'المبيعات',
  sustainability: 'التنمية المستدامة والشراكات',
  cs: 'خدمة العملاء',
  procurement: 'المشتريات',
};

/** «حالات الطلب» [OPS §2.1] — the codes the Sales and Sustainability workflows already use for the Operations stage. */
export const OPS_REQUEST_STATE_AR: Record<string, string> = {
  ops_new: 'جديد',
  ops_review: 'قيد المراجعة',
  ops_scheduled: 'مجدول',
  ops_in_progress: 'قيد التنفيذ',
  ops_completed: 'مكتمل',
  ops_postponed: 'مؤجل',
  ops_cancelled: 'ملغي',
  ops_rejected: 'مرفوض',
};

/**
 * Where a source record stands for Operations, whatever its own workflow (the §5 rows «الجديدة والمعلقة والمتأخرة
 * والمكتملة»): `new` — nobody in Operations has acted yet; `in_progress` — Operations is working on it; `waiting` — it
 * waits on the referring department (price, answer, resend); `completed` — Operations finished its part; `closed` —
 * cancelled, rejected or withdrawn.
 */
export const OPS_PHASES = ['new', 'in_progress', 'waiting', 'completed', 'closed'] as const;
export type OpsPhase = (typeof OPS_PHASES)[number];
export const OPS_PHASE_AR: Record<OpsPhase, string> = {
  new: 'جديد',
  in_progress: 'قيد العمل',
  waiting: 'بانتظار القسم المحيل',
  completed: 'مكتمل',
  closed: 'مغلق',
};
/** Phases that count as «معلقة» (open for Operations). */
export const OPS_OPEN_PHASES: readonly OpsPhase[] = ['new', 'in_progress', 'waiting'];

/** A field an Operations action asks for (the Operations page renders the form from this list). */
/** `photos`: image files only (DECISIONS §52 و — an assessment's or an inspection's result needs one at least). */
export const OPS_FIELD_KINDS = ['datetime', 'date', 'text', 'textarea', 'kg', 'number', 'files', 'photos', 'user', 'receipt'] as const;
export type OpsFieldKind = (typeof OPS_FIELD_KINDS)[number];
export interface OpsActionField {
  key: string;
  kind: OpsFieldKind;
  labelAr: string;
  required: boolean;
}
export interface OpsActionDescriptor {
  code: string;
  labelAr: string;
  requireReason: boolean;
  fields: OpsActionField[];
}

export const listOpsJobsQuerySchema = z
  .object({
    source: z.enum(OPS_SOURCE_TYPES).optional(),
    department: z.string().trim().max(40).optional(),
    phase: z.enum(OPS_PHASES).optional(),
    open: z.enum(['true']).optional(),
    late: z.enum(['true']).optional(),
    region: z.string().trim().max(60).optional(),
    city: z.string().trim().max(60).optional(),
    service: z.string().trim().max(80).optional(),
    /** OR1 [DECISIONS §44 Q3]: the customer's kind, read from the one customer file (an entity has none). */
    kind: z.enum(CUSTOMER_KINDS).optional(),
    assigneeUserId: objectIdSchema.optional(),
    unassigned: z.enum(['true']).optional(),
    mine: z.enum(['true']).optional(),
    from: calendarDaySchema().optional(),
    to: calendarDaySchema().optional(),
    q: z.string().trim().max(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();
export type ListOpsJobsQuery = z.infer<typeof listOpsJobsQuerySchema>;

/** Operations' own data on a job: «الموظف المسؤول عن التنفيذ», the site, «الموعد المقترح للتنفيذ», notes. */
export const updateOpsJobSchema = z
  .object({
    assigneeUserId: objectIdSchema.nullable().optional(),
    teamId: objectIdSchema.nullable().optional(),
    reason: z.string().trim().max(500).optional(),
    region: z.string().trim().max(60).optional(),
    city: z.string().trim().max(60).optional(),
    address: z.string().trim().max(500).optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
    proposedAt: z.string().datetime({ offset: true }).nullable().optional(),
    notes: z.string().trim().max(2000).optional(),
    addAttachmentIds: z.array(objectIdSchema).max(20).optional(),
  })
  .strict();
export type UpdateOpsJobInput = z.infer<typeof updateOpsJobSchema>;

/** One Operations action on a source record, through the source's port. */
export const opsJobActionSchema = z
  .object({
    action: z.string().trim().min(1).max(40),
    reason: z.string().trim().max(2000).optional(),
    note: z.string().trim().max(2000).optional(),
    values: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export type OpsJobActionInput = z.infer<typeof opsJobActionSchema>;

// ---- Lists and settings [Q5, Q10, Q12] -----------------------------------------------------------
/** «المدينة أو المحافظة» per region (Q5): empty until the owner lists the cities; free text meanwhile. */
export const opsCitiesSchema = z.record(z.string().trim().min(1).max(60), z.array(z.string().trim().min(1).max(60)).max(300));

export const opsTeamSchema = z
  .object({
    nameAr: z.string().trim().min(2).max(80),
    leaderUserId: objectIdSchema.optional(),
    memberUserIds: z.array(objectIdSchema).max(50).default([]),
    active: z.boolean().default(true),
  })
  .strict();
export type OpsTeamInput = z.infer<typeof opsTeamSchema>;

/** Settings the Operations manager edits on `/ops/settings` (the others stay with the system admin). */
// OR6 [DECISIONS §44 Q25, Q27, Q48; O8]: the monthly report's areas and the items of «الكرتون والورق».
export const OPS_MANAGER_SETTINGS = ['ops.cities', 'ops.scheduleWithinBusinessDays', 'ops.lateGraceHours', 'ops.visitReminderMinutes', 'ops.requireLocation', 'ops.containerTypes', 'ops.vehicleTypes', 'ops.reportAreas', 'ops.reportPaperItems', 'ops.visitPhotoFields'] as const;
export const setOpsSettingSchema = z.object({ value: z.unknown() }).strict();

// ---- O2: field visits [OPS §2.4, §2.2, §3; DECISIONS §28 Q6, Q7, Q8, Q12, Q13, Q17] -------------------
/** «سواء كانت زيارات جمع أو معاينة أو استلام أو تسليم» [OPS §2.4] — the four types, editable, provisional finishing rules. */
export const OPS_VISIT_TYPES = ['collect', 'inspect', 'receive', 'deliver'] as const;
export type OpsVisitType = (typeof OPS_VISIT_TYPES)[number];
export const OPS_VISIT_TYPE_AR: Record<OpsVisitType, string> = { collect: 'جمع', inspect: 'معاينة', receive: 'استلام', deliver: 'تسليم' };
/**
 * What finishing a visit requires (Q17, «مؤقت حتى اعتماد المالك»): جمع — weights; معاينة — findings and a photo;
 * استلام — weights or a container recovery; تسليم — photos and a proof of receipt.
 */
/**
 * OR10 [DECISIONS §44 N11; Q43]: a visit's photos are shown under its type's name, in named fields from the setting
 * `ops.visitPhotoFields`. It ships with today's two fields for every type, both optional; which fields are required is the
 * owner's value. A field's photos are added, never replaced or removed.
 */
export const OPS_VISIT_PHOTO_TITLE_AR: Record<OpsVisitType, string> = {
  collect: 'صور الجمع',
  inspect: 'صور المعاينة',
  receive: 'صور الاستلام',
  deliver: 'صور التسليم',
};
/** Today's two fields: their photos stay where they always were (`photosBefore`, `photosAfter`). */
export const OPS_BUILTIN_PHOTO_FIELDS = ['before', 'after'] as const;
export const opsPhotoFieldSchema = z
  .object({
    key: z.string().trim().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, 'رمز الخانة: حروف لاتينية وأرقام تبدأ بحرف صغير'),
    labelAr: z.string().trim().min(2, 'اكتب اسم الخانة').max(60),
    required: z.boolean(),
  })
  .strict();
export type OpsPhotoField = z.infer<typeof opsPhotoFieldSchema>;
const photoFieldList = z
  .array(opsPhotoFieldSchema)
  .max(12)
  .refine((l) => new Set(l.map((f) => f.key)).size === l.length, 'رمز كل خانة مرة واحدة')
  .refine((l) => OPS_BUILTIN_PHOTO_FIELDS.every((k) => l.some((f) => f.key === k)), 'تبقى خانتا «قبل التنفيذ» و«بعد التنفيذ»');
export const opsVisitPhotoFieldsSchema = z
  .object({ collect: photoFieldList, inspect: photoFieldList, receive: photoFieldList, deliver: photoFieldList })
  .strict();
export type OpsVisitPhotoFields = z.infer<typeof opsVisitPhotoFieldsSchema>;
const TODAYS_FIELDS: OpsPhotoField[] = [
  { key: 'before', labelAr: 'قبل التنفيذ', required: false },
  { key: 'after', labelAr: 'بعد التنفيذ', required: false },
];
export const DEFAULT_OPS_VISIT_PHOTO_FIELDS: OpsVisitPhotoFields = {
  collect: TODAYS_FIELDS,
  inspect: TODAYS_FIELDS,
  receive: TODAYS_FIELDS,
  deliver: TODAYS_FIELDS,
};

export const OPS_VISIT_FINISH_RULE_AR: Record<OpsVisitType, string> = {
  collect: 'تسجيل الأوزان',
  inspect: 'نتيجة المعاينة وصورة واحدة على الأقل',
  receive: 'تسجيل الأوزان أو استعادة حاوية',
  deliver: 'صور التسليم وإثبات الاستلام',
};
/** «حالات الزيارة» [OPS §2.4] verbatim. */
export const OPS_VISIT_STATES = ['scheduled', 'confirmed', 'in_progress', 'done', 'not_done', 'postponed', 'cancelled'] as const;
export type OpsVisitState = (typeof OPS_VISIT_STATES)[number];
export const OPS_VISIT_STATE_AR: Record<OpsVisitState, string> = {
  scheduled: 'مجدولة',
  confirmed: 'تم تأكيدها',
  in_progress: 'قيد التنفيذ',
  done: 'تمت',
  not_done: 'لم تتم',
  postponed: 'مؤجلة',
  cancelled: 'ملغاة',
};
export const OPS_OPEN_VISIT_STATES: readonly OpsVisitState[] = ['scheduled', 'confirmed', 'in_progress', 'postponed'];

/**
 * OPS-s [SUS §6.2, §9; OPS §2.4; DECISIONS §43 Q21–Q23]: a visit's files as the reader of its source request reads them,
 * in this order — today's two photo fields (an «معاينة» visit's both under «صور المعاينة»), the photos of its weight
 * receipts, «محضر الاستلام والتسليم» and «إثبات الاستلام». OR10's named photo fields take the photo groups' place as
 * they come (DECISIONS §44 Q43). Read-only: the files stay the visit's.
 */
export const OPS_VISIT_FILE_GROUPS = ['before', 'after', 'inspection', 'weights', 'receiptReport', 'proof'] as const;
export type OpsVisitFileGroup = (typeof OPS_VISIT_FILE_GROUPS)[number];
export const OPS_VISIT_FILE_GROUP_AR: Record<OpsVisitFileGroup, string> = {
  before: 'صور قبل التنفيذ',
  after: 'صور بعد التنفيذ',
  inspection: 'صور المعاينة',
  weights: 'صور الأوزان',
  receiptReport: 'محضر الاستلام والتسليم',
  proof: 'إثبات الاستلام',
};

const iso = z.string().datetime({ offset: true });
const kgInt = z.number().int().min(0).max(10_000_000);
const geo = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    accuracyM: z.number().min(0).max(100_000).optional(),
  })
  .strict();
/** Location read from the phone on start / finish (Q6): coordinates, or «لم يُسمح بتحديد الموقع». */
export const opsLocationSchema = z.union([geo, z.object({ denied: z.literal(true) }).strict()]);
export type OpsLocationInput = z.infer<typeof opsLocationSchema>;

export const createOpsVisitSchema = z
  .object({
    type: z.enum(OPS_VISIT_TYPES),
    scheduledStart: iso,
    scheduledEnd: iso.optional(),
    assigneeUserIds: z.array(objectIdSchema).max(10).default([]),
    teamId: objectIdSchema.optional(),
    /** The last visit of the request: finishing it completes the Operations stage of the source. */
    final: z.boolean().default(false),
    /** Q13: a date of the periodic contract's schedule this visit carries out. */
    contractId: objectIdSchema.optional(),
    scheduleEntryId: objectIdSchema.optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();
export type CreateOpsVisitInput = z.infer<typeof createOpsVisitSchema>;

export const OPS_VISIT_ACTIONS = ['confirm', 'start', 'finish', 'not_done', 'postpone', 'reschedule', 'cancel'] as const;
export type OpsVisitAction = (typeof OPS_VISIT_ACTIONS)[number];
export const opsVisitActionSchema = z
  .object({
    action: z.enum(OPS_VISIT_ACTIONS),
    reason: z.string().trim().max(2000).optional(),
    location: opsLocationSchema.optional(),
    /** reschedule / postpone: the new appointment. */
    scheduledStart: iso.optional(),
    scheduledEnd: iso.optional(),
    /** finish: what the employee found and recommends («ملاحظات وتوصيات الموظف»). */
    notes: z.string().trim().max(4000).optional(),
    recommendations: z.string().trim().max(4000).optional(),
    receiptReportAttachmentId: objectIdSchema.optional(),
    proofAttachmentId: objectIdSchema.optional(),
    /** A resend after a dropped connection records once (Q7). */
    idempotencyKey: z.string().trim().min(8).max(80).optional(),
  })
  .strict();
export type OpsVisitActionInput = z.infer<typeof opsVisitActionSchema>;

/**
 * «تم التواصل مع العميل» (R5; DECISIONS §42 Q30, provisional): a logged step — who, when, the outcome — that
 * Operations records on a container sale before its first visit date. Append-only.
 */
export const opsCustomerContactSchema = z.object({ outcome: z.string().trim().min(1, 'اذكر نتيجة التواصل').max(2000) }).strict();
export type OpsCustomerContactInput = z.infer<typeof opsCustomerContactSchema>;
/**
 * OR9 [SAL §5.6 ثانياً; OPS §2.2; DECISIONS §44 Q38 (c)]: «رفع مهمة» from Operations' request page — Sales' task, with no
 * price (Sales' agreed price is the one figure Operations reads; a price sent here is refused).
 */
export const opsScrapTaskSchema = scrapTaskSchema.omit({ agreedPriceHalalas: true }).strict();
export type OpsScrapTaskInput = z.infer<typeof opsScrapTaskSchema>;
/** «تمت / لم تتم» and the notes; the transfer state stays with the roles of `sales.scrapTransferRoles`, on their pages. */
export const opsScrapTaskUpdateSchema = scrapTaskUpdateSchema
  .pick({ taskStatus: true, notes: true })
  .strict()
  .refine((v) => v.taskStatus !== undefined || v.notes !== undefined, { message: 'لا يوجد ما يُحدَّث' });
export type OpsScrapTaskUpdateInput = z.infer<typeof opsScrapTaskUpdateSchema>;
/** The source types whose request needs «تم التواصل مع العميل» and keeps its visits within «عدد الزيارات» (R5). */
export const OPS_CONTACT_FIRST_SERVICES = ['containerSale'] as const;
/** Visits that count against «عدد الزيارات»: every one but a cancelled visit or one that did not take place. */
export const OPS_VISIT_UNCOUNTED_STATES = ['cancelled', 'not_done'] as const;
/**
 * OR4 (DECISIONS §44 Q12, O2): a delivery is not a counted visit — the reviewer marked «جمع», «متابعة» and «فرز» and left
 * «تسليم» out, so «جُدول n من N» counts every visit type but «تسليم», and a delivery is never refused by the count.
 */
export const OPS_VISIT_UNCOUNTED_TYPES = ['deliver'] as const;

/**
 * OR4 — «بيانات المبيعات» on Operations' request page [OPS §2.1; SAL §5, §7.4; DECISIONS §44 Q12–Q14]: what Sales
 * recorded, read through Sales' port and never typed in Operations — the visits asked, the contract (its type with its
 * duration and dates, the service, one-off or periodic) and the named materials. A fact Sales did not record is null
 * (or an empty list) and shows «—»; older requests are not back-filled.
 */
export interface OpsSalesFacts {
  visitCount: number | null;
  contract: {
    typeAr: string | null;
    durationMonths: number | null;
    start: string | null;
    end: string | null;
    /** The periodic contract the request sits under, when there is one (SAL §7.4): its number and its items, no price. */
    number: string | null;
    items: { descriptionAr: string; quantity: number | null; unitAr: string }[];
  };
  /** The service as Sales names it, with the cleaning contract's own service type and mode. */
  serviceAr: string;
  /** «دوري» when the request sits under a periodic contract, «لمرة واحدة» otherwise (Q13 (c)). */
  periodic: boolean;
  /** The named materials, «لا يوجد» kept; empty when Sales recorded none. */
  materials: string[];
}

/**
 * «نقل الزيارة» (OR3, DECISIONS §44 Q11): the Operations manager moves a visit that has not started to other employees
 * of Operations or to a team, with a reason; logged, and both sides are told.
 */
export const OPS_VISIT_MOVABLE_STATES = ['scheduled', 'confirmed', 'postponed'] as const;
export const opsVisitMoveSchema = z
  .object({
    assigneeUserIds: z.array(objectIdSchema).max(10).default([]),
    teamId: objectIdSchema.nullable().optional(),
    reason: z.string().trim().min(1, 'اذكر سبب النقل').max(2000),
  })
  .strict();
export type OpsVisitMoveInput = z.infer<typeof opsVisitMoveSchema>;

/** Photos before / after and the findings of an inspection, added while the visit runs. */
export const opsVisitUpdateSchema = z
  .object({
    photosBefore: z.array(objectIdSchema).max(30).optional(),
    photosAfter: z.array(objectIdSchema).max(30).optional(),
    /** OR10: photos added to the named fields of `ops.visitPhotoFields` (today's two included). */
    photos: z
      .array(z.object({ field: z.string().trim().min(1).max(40), attachmentIds: z.array(objectIdSchema).min(1).max(30) }).strict())
      .max(12)
      .optional(),
    findings: z
      .object({
        materialType: z.string().trim().max(200).optional(),
        estimatedQuantity: z.string().trim().max(200).optional(),
        estimatedWeightKg: kgInt.optional(),
        categories: z.array(z.string().trim().max(80)).max(20).optional(),
        result: z.string().trim().max(4000).optional(),
      })
      .strict()
      .optional(),
    notes: z.string().trim().max(4000).optional(),
    recommendations: z.string().trim().max(4000).optional(),
    idempotencyKey: z.string().trim().min(8).max(80).optional(),
  })
  .strict();
export type OpsVisitUpdateInput = z.infer<typeof opsVisitUpdateSchema>;

/** «نوع المواد المستلمة ووزنها» on a visit: one receipt row in the one weights store (Q8). */
export const opsVisitWeightsSchema = z
  .object({
    receivedAt: calendarDaySchema(),
    lines: z.array(z.object({ materialCode: z.string().trim().min(1).max(40), weightKg: kgInt.min(1) }).strict()).min(1, 'أدخل وزناً واحداً على الأقل').max(30),
    photoAttachmentIds: z.array(objectIdSchema).max(30).default([]),
    notes: z.string().trim().max(2000).optional(),
    idempotencyKey: z.string().trim().min(8).max(80).optional(),
  })
  .strict()
  .refine((r) => new Set(r.lines.map((l) => l.materialCode)).size === r.lines.length, { message: 'المادة مكررة في السطور', path: ['lines'] });
export type OpsVisitWeightsInput = z.infer<typeof opsVisitWeightsSchema>;

export const listOpsVisitsQuerySchema = z
  .object({
    from: calendarDaySchema().optional(),
    to: calendarDaySchema().optional(),
    state: z.enum(OPS_VISIT_STATES).optional(),
    open: z.enum(['true']).optional(),
    /** OR1 (OPS_REVIEW_PLAN §2.4): every state but «ملغاة» — what the card «الزيارات المجدولة» counts. */
    notCancelled: z.enum(['true']).optional(),
    type: z.enum(OPS_VISIT_TYPES).optional(),
    department: z.string().trim().max(40).optional(),
    region: z.string().trim().max(60).optional(),
    assigneeUserId: objectIdSchema.optional(),
    teamId: objectIdSchema.optional(),
    mine: z.enum(['true']).optional(),
    late: z.enum(['true']).optional(),
    jobSourceType: z.string().trim().max(40).optional(),
    jobSourceId: objectIdSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type ListOpsVisitsQuery = z.infer<typeof listOpsVisitsQuerySchema>;

/**
 * OR8 [OPS §3; DECISIONS §44 Q37 (c)]: «التقويم التشغيلي» reads every visit of its period — a day, a week or a month —
 * with its own filters and the list's (the state and the three boxes), and no page cut. The longest period is the
 * calendar's month, so the span is at most 31 days.
 */
export const OPS_CALENDAR_MAX_DAYS = 31;
const DAY_MS = 86_400_000;
export const opsVisitsPeriodQuerySchema = z
  .object({
    from: calendarDaySchema(),
    to: calendarDaySchema(),
    state: z.enum(OPS_VISIT_STATES).optional(),
    open: z.enum(['true']).optional(),
    late: z.enum(['true']).optional(),
    mine: z.enum(['true']).optional(),
    type: z.enum(OPS_VISIT_TYPES).optional(),
    department: z.string().trim().max(40).optional(),
    region: z.string().trim().max(60).optional(),
    assigneeUserId: objectIdSchema.optional(),
    teamId: objectIdSchema.optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (!isCalendarDay(q.from) || !isCalendarDay(q.to)) return; // the day's own message is enough
    const days = (Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`)) / DAY_MS + 1;
    if (!(days >= 1)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: 'نهاية الفترة بعد بدايتها أو في يومها' });
    else if (days > OPS_CALENDAR_MAX_DAYS) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: `الفترة يوم أو أسبوع أو شهر، ${OPS_CALENDAR_MAX_DAYS} يوماً على الأكثر` });
  });
export type OpsVisitsPeriodQuery = z.infer<typeof opsVisitsPeriodQuerySchema>;

/** The one weights store [SUS §10–11; OPS §2.4, §5; Q8]: every source Operations receives for. */
export const OPS_RECEIPT_SOURCES = ['initiative', 'destruction', 'entity', 'sales_request', 'cs_transfer'] as const;
export type OpsReceiptSource = (typeof OPS_RECEIPT_SOURCES)[number];
export const OPS_RECEIPT_SOURCE_AR: Record<OpsReceiptSource, string> = {
  initiative: 'مبادرة',
  destruction: 'طلب إتلاف مجاني',
  entity: 'جهة / جمعية',
  sales_request: 'طلب من المبيعات',
  cs_transfer: 'طلب محال من خدمة العملاء',
};
const day = calendarDaySchema();
const opsWeightFilters = {
  from: day.optional(),
  to: day.optional(),
  entityId: objectIdSchema.optional(),
  customerId: objectIdSchema.optional(),
  region: z.string().trim().max(60).optional(),
  materialCode: z.string().trim().max(40).optional(),
  sourceType: z.enum(OPS_RECEIPT_SOURCES).optional(),
  sourceId: objectIdSchema.optional(),
};
export const listOpsReceiptsQuerySchema = z.object({ ...opsWeightFilters, includeCorrected: z.coerce.boolean().optional() }).strict();
export const opsWeightsSummaryQuerySchema = z.object({ ...opsWeightFilters, groupBy: z.enum(['material', 'entity', 'initiative', 'region', 'day', 'month', 'year']).default('material') }).strict();

// ---- O3: containers, vehicles, availability [OPS §2.3; DECISIONS §28 Q3, Q4, Q5, Q9] ------------------------
/** «الحالة: متاحة، محجوزة، تم تسليمها، تحت الصيانة، غير صالحة» [OPS §2.3 ثانياً] verbatim. */
export const OPS_CONTAINER_STATUSES = ['available', 'reserved', 'delivered', 'maintenance', 'unfit'] as const;
export type OpsContainerStatus = (typeof OPS_CONTAINER_STATUSES)[number];
export const OPS_CONTAINER_STATUS_AR: Record<OpsContainerStatus, string> = {
  available: 'متاحة',
  reserved: 'محجوزة',
  delivered: 'تم تسليمها',
  maintenance: 'تحت الصيانة',
  unfit: 'غير صالحة',
};
/** «أنواع الحاويات» [OPS §2.3 أولاً]: the two the spec names; more are added (Q3, «مؤقت حتى اعتماد المالك»). */
export const DEFAULT_OPS_CONTAINER_TYPES = ['حاويات عيني للملابس', 'حاويات النفايات'];
/** Append-only movements; each one is the only way a container's status, place or holder changes. */
export const OPS_MOVEMENT_KINDS = ['opening', 'received_supplier', 'reserved', 'released', 'delivered', 'recovered', 'moved', 'to_maintenance', 'from_maintenance', 'unfit'] as const;
export type OpsMovementKind = (typeof OPS_MOVEMENT_KINDS)[number];
export const OPS_MOVEMENT_AR: Record<OpsMovementKind, string> = {
  opening: 'رصيد افتتاحي',
  received_supplier: 'استلام من مورد',
  reserved: 'حجز لطلب',
  released: 'إلغاء الحجز',
  delivered: 'تسليم للجهة',
  recovered: 'استعادة',
  moved: 'نقل بين المواقع',
  to_maintenance: 'إرسال للصيانة',
  from_maintenance: 'عودة من الصيانة',
  unfit: 'غير صالحة',
};
/** «حالة المركبة: متاحة، في مهمة، تحت الصيانة، غير متاحة» [OPS §2.3 ثالثاً] verbatim; «في مهمة» comes from a running booking. */
export const OPS_VEHICLE_STATUSES = ['available', 'on_mission', 'maintenance', 'unavailable'] as const;
export type OpsVehicleStatus = (typeof OPS_VEHICLE_STATUSES)[number];
export const OPS_VEHICLE_STATUS_AR: Record<OpsVehicleStatus, string> = { available: 'متاحة', on_mission: 'في مهمة', maintenance: 'تحت الصيانة', unavailable: 'غير متاحة' };
export const OPS_BOOKING_STATES = ['booked', 'in_progress', 'finished', 'cancelled'] as const;
export type OpsBookingState = (typeof OPS_BOOKING_STATES)[number];
export const OPS_BOOKING_STATE_AR: Record<OpsBookingState, string> = { booked: 'محجوزة', in_progress: 'في مهمة', finished: 'انتهت', cancelled: 'ملغاة' };

const placeSchema = {
  siteId: objectIdSchema.optional(),
  region: z.string().trim().max(60).optional(),
  city: z.string().trim().max(60).optional(),
  address: z.string().trim().max(500).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
};
const capacity = z.object({ value: z.number().min(0).max(1_000_000), unit: z.string().trim().min(1).max(20) }).strict();
export const createOpsContainerSchema = z
  .object({
    /** Empty = the next `CON-#####`; an existing container keeps the number painted on it (Q3). */
    number: z.string().trim().min(1).max(40).optional(),
    typeLabel: z.string().trim().min(1).max(80),
    size: z.string().trim().max(80).optional(),
    capacity: capacity.optional(),
    ...placeSchema,
    status: z.enum(['available', 'maintenance', 'unfit']).default('available'),
    conditionNote: z.string().trim().max(1000).optional(),
    photoIds: z.array(objectIdSchema).max(20).default([]),
  })
  .strict();
export type CreateOpsContainerInput = z.infer<typeof createOpsContainerSchema>;
export const updateOpsContainerSchema = z
  .object({
    typeLabel: z.string().trim().min(1).max(80).optional(),
    size: z.string().trim().max(80).optional(),
    capacity: capacity.nullable().optional(),
    conditionNote: z.string().trim().max(1000).optional(),
    addPhotoIds: z.array(objectIdSchema).max(20).optional(),
  })
  .strict();
export type UpdateOpsContainerInput = z.infer<typeof updateOpsContainerSchema>;
export const opsContainerMoveSchema = z
  .object({
    kind: z.enum(['reserved', 'released', 'delivered', 'recovered', 'moved', 'to_maintenance', 'from_maintenance', 'unfit']),
    containerIds: z.array(objectIdSchema).min(1).max(100),
    /** reserved / delivered / recovered: the visit (and through it the request). */
    visitId: objectIdSchema.optional(),
    ...placeSchema,
    condition: z.string().trim().max(1000).optional(),
    reason: z.string().trim().max(1000).optional(),
    photoIds: z.array(objectIdSchema).max(20).default([]),
    idempotencyKey: z.string().trim().min(8).max(80).optional(),
  })
  .strict();
export type OpsContainerMoveInput = z.infer<typeof opsContainerMoveSchema>;
/** «استلام الحاويات والمعدات من الموردين وتحديث المخزون» [OPS §2.1, §4; Q9] — recorded by Operations until Procurement exists. */
export const opsSupplierReceiptSchema = z
  .object({
    supplierPartyId: objectIdSchema.optional(),
    supplierName: z.string().trim().max(200).optional(),
    documentAttachmentId: objectIdSchema,
    typeLabel: z.string().trim().min(1).max(80),
    count: z.number().int().min(1).max(500),
    numbers: z.array(z.string().trim().min(1).max(40)).max(500).optional(),
    size: z.string().trim().max(80).optional(),
    capacity: capacity.optional(),
    ...placeSchema,
    receivedAt: calendarDaySchema(),
    notes: z.string().trim().max(1000).optional(),
    /** P3 [DECISIONS §31 Q18]: the purchase-order line the containers arrive on — its supplier is the order's. */
    order: opsOrderRefSchema.optional(),
  })
  .strict()
  .refine((r) => !!r.order || !!r.supplierPartyId || !!r.supplierName, { message: 'اذكر المورد', path: ['supplierName'] })
  .refine((r) => !r.numbers || r.numbers.length === r.count, { message: 'عدد الأرقام لا يطابق العدد', path: ['numbers'] });
export type OpsSupplierReceiptInput = z.infer<typeof opsSupplierReceiptSchema>;
export const listOpsContainersQuerySchema = z
  .object({
    status: z.enum(OPS_CONTAINER_STATUSES).optional(),
    typeLabel: z.string().trim().max(80).optional(),
    region: z.string().trim().max(60).optional(),
    city: z.string().trim().max(60).optional(),
    siteId: objectIdSchema.optional(),
    visitId: objectIdSchema.optional(),
    holderCustomerId: objectIdSchema.optional(),
    sourceId: objectIdSchema.optional(),
    returnDue: z.enum(['true']).optional(),
    /** «الحاويات المستخدمة» on the dashboard: reserved + delivered [OPS §5]. */
    inUse: z.enum(['true']).optional(),
    /** OR10 (Q44 (b)): «بلا صورة» — the containers still without a photo on their record. */
    noPhoto: z.enum(['true']).optional(),
    q: z.string().trim().max(60).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  })
  .strict();
export type ListOpsContainersQuery = z.infer<typeof listOpsContainersQuerySchema>;

export const createOpsVehicleSchema = z
  .object({
    plate: z.string().trim().min(2).max(20),
    typeLabel: z.string().trim().min(1).max(80),
    serviceTypes: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    capacity: capacity.optional(),
    homeSiteId: objectIdSchema.optional(),
    homeRegion: z.string().trim().max(60).optional(),
    homeCity: z.string().trim().max(60).optional(),
    serviceAreas: z.array(z.object({ region: z.string().trim().min(1).max(60), city: z.string().trim().max(60).optional() }).strict()).max(40).default([]),
    driverUserId: objectIdSchema.optional(),
  })
  .strict();
export type CreateOpsVehicleInput = z.infer<typeof createOpsVehicleSchema>;
export const updateOpsVehicleSchema = createOpsVehicleSchema.partial().extend({ driverUserId: objectIdSchema.nullable().optional() }).strict();
export type UpdateOpsVehicleInput = z.infer<typeof updateOpsVehicleSchema>;
export const opsVehicleStatusSchema = z.object({ status: z.enum(['available', 'maintenance', 'unavailable']), reason: z.string().trim().max(500).optional() }).strict();
export const opsBookingSchema = z
  .object({
    vehicleId: objectIdSchema,
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
    visitId: objectIdSchema.optional(),
    driverUserId: objectIdSchema.optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();
export type OpsBookingInput = z.infer<typeof opsBookingSchema>;

/** «تحديد التوفر حسب المنطقة» [OPS §2.3 رابعاً]. */
export const opsAvailabilityQuerySchema = z
  .object({
    region: z.string().trim().min(1).max(60),
    city: z.string().trim().max(60).optional(),
    address: z.string().trim().max(200).optional(),
    typeLabel: z.string().trim().max(80).optional(),
    count: z.coerce.number().int().min(1).max(500).default(1),
    vehicleType: z.string().trim().max(80).optional(),
    at: z.string().datetime({ offset: true }).optional(),
    hours: z.coerce.number().int().min(1).max(72).default(2),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
  })
  .strict();
export type OpsAvailabilityQuery = z.infer<typeof opsAvailabilityQuerySchema>;

// ---- O4: dashboard, reports, Finance notices [OPS §4, §5, §6; DECISIONS §28 Q9, Q15, Q16] --------------------
/** «التقارير» [OPS §6] — the seven of the spec, in its order (Q16). */
export const OPS_REPORTS = [
  { resource: 'ops.report.requests', labelAr: 'تقرير الطلبات التشغيلية حسب القسم والحالة' },
  { resource: 'ops.report.visits', labelAr: 'تقرير الزيارات الميدانية' },
  { resource: 'ops.report.weights', labelAr: 'تقرير الأوزان والمواد المستلمة' },
  { resource: 'ops.report.containers', labelAr: 'تقرير مخزون الحاويات وحركتها' },
  { resource: 'ops.report.vehicles', labelAr: 'تقرير السيارات والمهام التشغيلية' },
  { resource: 'ops.report.scrap', labelAr: 'تقرير عمليات بيع السكراب' },
  { resource: 'ops.report.delays', labelAr: 'تقرير التأخير وأسباب عدم التنفيذ' },
] as const;
/** «تدعم التقارير التصفية حسب الفترة والمنطقة والمدينة ونوع الخدمة والموظف» [OPS §6]. */
export const opsReportFiltersSchema = z
  .object({
    from: calendarDaySchema().optional(),
    to: calendarDaySchema().optional(),
    region: z.string().trim().max(60).optional(),
    city: z.string().trim().max(60).optional(),
    service: z.string().trim().max(80).optional(),
    employee: objectIdSchema.optional(),
  })
  .passthrough();
export const opsDashboardQuerySchema = z
  .object({
    from: calendarDaySchema().optional(),
    to: calendarDaySchema().optional(),
  })
  .strict();

// ---- OR6: «التقرير الشهري» [OPS §5, §6; DECISIONS §44 N5 — Q17–Q30, Q48–Q50, O3–O5, O8] ----------------------------
/**
 * The four blocks of «تنفيذ الطلبات في الوقت», in the reviewer's order (Q49; O3): the template's «التطبيق», «التنمية» and
 * «المبيعات», and «التشغيل» — what reaches Operations from none of the other three, today Customer Service's transfers.
 * «التطبيق» is typed by the Operations manager until the app is linked (Q30 (b)).
 */
export const OPS_MONTHLY_BLOCKS = ['app', 'sustainability', 'sales', 'ops'] as const;
export type OpsMonthlyBlock = (typeof OPS_MONTHLY_BLOCKS)[number];
export const OPS_MONTHLY_BLOCK_AR: Record<OpsMonthlyBlock, string> = { app: 'التطبيق', sustainability: 'التنمية', sales: 'المبيعات', ops: 'التشغيل' };
/** The referring departments whose requests make a block; «التشغيل» takes every other one. */
export const OPS_MONTHLY_BLOCK_DEPARTMENTS: Record<'sustainability' | 'sales', string> = { sustainability: 'sustainability', sales: 'sales' };

/**
 * Operations' department measures in the one target store (Q20 (a), Q21; DECISIONS §34 a): the on-time rate and the error
 * rate of each block, in basis points. No target value is shipped (Q22): the percentages written in the template are not
 * copied.
 */
export const OPS_KPIS = OPS_MONTHLY_BLOCKS.flatMap((block) => [
  { code: `ops.on_time_${block}`, nameAr: `نسبة الالتزام بالوقت — ${OPS_MONTHLY_BLOCK_AR[block]}`, unit: 'bp' as const, direction: 'higher' as const, block },
  { code: `ops.error_rate_${block}`, nameAr: `معدل الأخطاء التشغيلية — ${OPS_MONTHLY_BLOCK_AR[block]}`, unit: 'bp' as const, direction: 'lower' as const, block },
]);
export const opsOnTimeMeasure = (block: OpsMonthlyBlock) => `ops.on_time_${block}`;
export const opsErrorRateMeasure = (block: OpsMonthlyBlock) => `ops.error_rate_${block}`;

/** «ملاحظات» under the two sections that carry them in the template, kept as versions. */
export const OPS_MONTHLY_NOTE_SECTIONS = ['onTime', 'sales'] as const;
export type OpsMonthlyNoteSection = (typeof OPS_MONTHLY_NOTE_SECTIONS)[number];
/** The two rows of «مبيعات السكراب والورق» whose «موقع الشاهد» carries a typed reference and a file (Q28). */
export const OPS_MONTHLY_SALES_ROWS = ['scrap', 'paper'] as const;
export type OpsMonthlySalesRow = (typeof OPS_MONTHLY_SALES_ROWS)[number];
export const OPS_MONTHLY_SALES_ROW_AR: Record<OpsMonthlySalesRow, string> = { scrap: 'السكراب', paper: 'الكرتون والورق' };
/** Where the typed counts of «التطبيق» come from (Q29, the reviewer): a report the app's team sends, or a count by hand. */
export const OPS_APP_COUNT_SOURCES = ['app_team_report', 'hand_count'] as const;
export type OpsAppCountSource = (typeof OPS_APP_COUNT_SOURCES)[number];
export const OPS_APP_COUNT_SOURCE_AR: Record<OpsAppCountSource, string> = { app_team_report: 'تقرير فريق التطبيق', hand_count: 'عدّ يدوي' };
/** «غير محددة»: the column of a sale whose city falls under no area (Q48, reworded; O8). */
export const OPS_UNPLACED_AREA = 'unplaced';

const opsMonth = z.string(requiredAr('اختر الشهر', 'الشهر بصيغة YYYY-MM')).regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة YYYY-MM');
export const opsMonthlyReportQuerySchema = z.object({ period: opsMonth.optional() }).strict();
export type OpsMonthlyReportQuery = z.infer<typeof opsMonthlyReportQuerySchema>;
/** A new version of a section's «ملاحظات»; an empty text withdraws the wording, and the versions stay. */
export const saveOpsMonthlyNoteSchema = z
  .object({
    period: opsMonth,
    section: z.enum(OPS_MONTHLY_NOTE_SECTIONS, { errorMap: () => ({ message: 'اختر قسماً من التقرير' }) }),
    text: z.string(requiredAr('النص مطلوب', 'النص نص')).trim().max(2000, 'النص لا يتجاوز 2000 حرف'),
  })
  .strict();
export type SaveOpsMonthlyNoteInput = z.infer<typeof saveOpsMonthlyNoteSchema>;
/** A new version of a row's typed reference and files beside «موقع الشاهد» (Q28). */
export const saveOpsMonthlyEvidenceSchema = z
  .object({
    period: opsMonth,
    row: z.enum(OPS_MONTHLY_SALES_ROWS, { errorMap: () => ({ message: 'اختر صفاً من التقرير' }) }),
    text: z.string(requiredAr('النص مطلوب', 'النص نص')).trim().max(2000, 'النص لا يتجاوز 2000 حرف'),
    attachmentIds: z.array(objectIdSchema).max(10, 'عشرة ملفات على الأكثر').default([]),
  })
  .strict();
export type SaveOpsMonthlyEvidenceInput = z.infer<typeof saveOpsMonthlyEvidenceSchema>;
const appCount = (label: string) =>
  z.number(requiredAr(`${label} مطلوب`, `${label} رقم`)).int(`${label} عدد صحيح`).min(0, `${label} لا يقل عن صفر`).max(1_000_000, `${label} أكبر من المسموح`);
/** The three counts of «التطبيق», typed with their source (Q29, Q30 (b)); the two rates are computed from them. */
export const saveOpsAppCountsSchema = z
  .object({
    period: opsMonth,
    total: appCount('إجمالي الطلبات'),
    onTime: appCount('الطلبات المنفذة في الوقت'),
    errors: appCount('عدد الأخطاء التشغيلية'),
    source: z.enum(OPS_APP_COUNT_SOURCES, { errorMap: () => ({ message: 'اختر مصدر الأعداد' }) }),
    note: z.string().trim().max(1000, 'الملاحظة لا تتجاوز 1000 حرف').default(''),
    attachmentIds: z.array(objectIdSchema).max(10, 'عشرة ملفات على الأكثر').default([]),
  })
  .strict()
  .refine((v) => v.onTime <= v.total, { path: ['onTime'], message: 'الطلبات المنفذة في الوقت لا تزيد على إجمالي الطلبات' });
export type SaveOpsAppCountsInput = z.infer<typeof saveOpsAppCountsSchema>;

/**
 * «المناطق» of «مبيعات السكراب والورق» (Q27, Q48 reworded; O8): a list of this report only, in «إعدادات التشغيل والفرق».
 * It ships with the eight written in the template, in its order — «مؤقت حتى اعتماد المالك» — and nothing under them: the
 * Operations manager adds, renames or stops an area and places the cities under each, from the cities list (`ops.cities`).
 * An area is stopped, never removed. Every other screen keeps the one list of the thirteen regions.
 */
export const opsReportAreaSchema = z
  .object({
    key: z.string().regex(/^[a-z0-9_]{1,40}$/, 'رمز المنطقة غير صالح'),
    nameAr: z.string().trim().min(1, 'اسم المنطقة مطلوب').max(60, 'اسم المنطقة لا يتجاوز 60 حرفاً'),
    active: z.boolean().default(true),
    cities: z.array(z.string().trim().min(1).max(60)).max(300).default([]),
  })
  .strict();
export type OpsReportArea = z.infer<typeof opsReportAreaSchema>;
export const opsReportAreasSchema = z
  .array(opsReportAreaSchema)
  .max(40, 'أربعون منطقة على الأكثر')
  .superRefine((areas, ctx) => {
    const keys = new Set<string>();
    const names = new Set<string>();
    const cities = new Map<string, string>();
    areas.forEach((a, i) => {
      if (a.key === OPS_UNPLACED_AREA || keys.has(a.key)) ctx.addIssue({ code: 'custom', path: [i, 'key'], message: 'رمز المنطقة مكرر' });
      keys.add(a.key);
      if (names.has(a.nameAr)) ctx.addIssue({ code: 'custom', path: [i, 'nameAr'], message: 'اسم المنطقة مكرر' });
      names.add(a.nameAr);
      for (const c of a.cities) {
        if (cities.has(c) && cities.get(c) !== a.key) ctx.addIssue({ code: 'custom', path: [i, 'cities'], message: `المدينة «${c}» تحت منطقة أخرى` });
        cities.set(c, a.key);
      }
    });
  });
export const DEFAULT_OPS_REPORT_AREAS: OpsReportArea[] = [
  { key: 'ahsa', nameAr: 'الأحساء', active: true, cities: [] },
  { key: 'madinah_yanbu', nameAr: 'المدينة وينبع', active: true, cities: [] },
  { key: 'qassim', nameAr: 'القصيم', active: true, cities: [] },
  { key: 'makkah_jeddah', nameAr: 'مكة وجدة', active: true, cities: [] },
  { key: 'riyadh', nameAr: 'الرياض', active: true, cities: [] },
  { key: 'khobar', nameAr: 'الخبر', active: true, cities: [] },
  { key: 'dammam', nameAr: 'الدمام', active: true, cities: [] },
  { key: 'south', nameAr: 'الجنوب', active: true, cities: [] },
];
/** The price-list items the row «الكرتون والورق» covers (Q25): empty until the owner gives them; nothing is read meanwhile. */
export const opsReportPaperItemsSchema = z.array(objectIdSchema).max(100);

/** OR10 (Q44 (b)): «إضافة صور» on a container — the desk adds photos to its record and changes nothing else. */
export const opsContainerPhotosSchema = z.object({ attachmentIds: z.array(objectIdSchema).min(1).max(30) }).strict();
