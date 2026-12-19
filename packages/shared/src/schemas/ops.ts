import { z } from 'zod';
import { calendarDaySchema, objectIdSchema } from './common';
import { opsOrderRefSchema } from './procurementOrders';
import { CUSTOMER_KINDS } from './crm';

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
export const OPS_FIELD_KINDS = ['datetime', 'date', 'text', 'textarea', 'kg', 'number', 'files', 'user', 'receipt'] as const;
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
export const OPS_MANAGER_SETTINGS = ['ops.cities', 'ops.scheduleWithinBusinessDays', 'ops.lateGraceHours', 'ops.visitReminderMinutes', 'ops.requireLocation', 'ops.containerTypes', 'ops.vehicleTypes'] as const;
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
/** The source types whose request needs «تم التواصل مع العميل» and keeps its visits within «عدد الزيارات» (R5). */
export const OPS_CONTACT_FIRST_SERVICES = ['containerSale'] as const;
/** Visits that count against «عدد الزيارات»: every one but a cancelled visit or one that did not take place. */
export const OPS_VISIT_UNCOUNTED_STATES = ['cancelled', 'not_done'] as const;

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
