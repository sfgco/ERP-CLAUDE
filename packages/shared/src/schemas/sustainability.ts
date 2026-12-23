import { z } from 'zod';
import { emailSchema, isoDateSchema, objectIdSchema, phoneSchema, requiredAr } from './common';
import { refineSalesPeriod, salesPeriodFields } from './salesManagement';
import { susAgreementClassificationSchema } from './sustainabilityCoding';

/**
 * Sustainability & Partnerships module [SUS] — «التنمية المستدامة والشراكات». Arabic labels are the spec's own words;
 * lists the spec leaves open are settings in the group «التنمية المستدامة», flagged provisional until the owner
 * confirms them (golden rule 10, DECISIONS §26 Q13). Weights are integer kilograms, money integer halalas.
 */
const text = (max = 3000) => z.string().trim().max(max);
const kg = z.number().int('الوزن بالكيلوغرام عدد صحيح').min(1, 'الوزن أكبر من صفر').max(10_000_000);
const attachmentIds = z.array(objectIdSchema).max(30).default([]);
const materialCodes = z.array(z.string().trim().min(1).max(40)).min(1, 'اختر نوع المواد').max(30);

// ---- Lists ---------------------------------------------------------------------------------------
/** Sector of an outside entity, from SUS §1 «الجهات الحكومية والقطاع الخاص والقطاع غير الربحي» — provisional (Q13). */
export const DEFAULT_SUS_SECTORS = ['حكومي', 'قطاع خاص', 'غير ربحي'];
/** The thirteen administrative regions of the Kingdom («المنطقة», SUS §6.1, §11, §12). */
export const DEFAULT_SUS_REGIONS = ['الرياض', 'مكة المكرمة', 'المدينة المنورة', 'القصيم', 'المنطقة الشرقية', 'عسير', 'تبوك', 'حائل', 'الحدود الشمالية', 'جازان', 'نجران', 'الباحة', 'الجوف'];
/** Materials the spec names (SUS §7, §11); the manager adds the rest (DECISIONS §26 Q10). */
export const DEFAULT_SUS_MATERIALS = [
  { code: 'clothes', nameAr: 'ملابس' },
  { code: 'paper', nameAr: 'ورق' },
] as const;

// ---- Requests to Operations: initiatives [SUS §6] and free destruction [SUS §9] -----------------
/**
 * One state set for both request kinds. The Operations part is the OPS §2.1 list verbatim (جديد، قيد المراجعة، مجدول،
 * قيد التنفيذ، مكتمل، مؤجل، ملغي، مرفوض); an initiative's last state is «تم الإنجاز بنجاح» [SUS §6.2.6].
 */
export const SUS_REQUEST_STATES = ['ops_new', 'ops_review', 'ops_scheduled', 'ops_in_progress', 'ops_postponed', 'ops_rejected', 'cancelled', 'done'] as const;
export type SusRequestState = (typeof SUS_REQUEST_STATES)[number];
export const SUS_REQUEST_KINDS = ['initiative', 'destruction'] as const;
export type SusRequestKind = (typeof SUS_REQUEST_KINDS)[number];
const OPS_STATE_AR = { ops_new: 'جديد', ops_review: 'قيد المراجعة', ops_scheduled: 'مجدول', ops_in_progress: 'قيد التنفيذ', ops_postponed: 'مؤجل', ops_rejected: 'مرفوض', cancelled: 'ملغي' } as const;
/**
 * The names of Sustainability's log types — the same words as the page's `sus.log` (a web test keeps them equal) —
 * for a log another module shows, such as the Operations request page (QA-e).
 */
export const SUS_LOG_AR: Record<string, string> = {
  created: 'تسجيل وإرسال إلى التشغيل',
  edited: 'تعديل البيانات',
  deleted: 'حذف',
  ops_review: 'بدء المراجعة',
  ops_schedule: 'تحديد الموعد',
  ops_start: 'بدء التنفيذ',
  ops_complete: 'إتمام الاستلام ورفع الأوزان',
  ops_postpone: 'تأجيل',
  ops_reject: 'رفض',
  resend: 'إعادة الإرسال إلى التشغيل',
  cancel: 'إلغاء',
  container_request: 'تحويل طلب حاوية إلى المبيعات',
  receipt_added: 'تسجيل أوزان إضافية',
  receipt_corrected: 'تصحيح سجل وزن',
  certificate_issued: 'إصدار شهادة',
  revenue_entered: 'تسجيل الإيراد',
  revenue_approved: 'اعتماد الإيراد',
  revenue_rejected: 'رفض تسجيل الإيراد',
  feasibility_saved: 'حفظ دراسة الجدوى',
  state_changed: 'تغيير الحالة',
  agreement_added: 'إضافة وثيقة',
  agreement_revised: 'إصدار جديد لوثيقة',
  agreement_edited: 'تعديل وثيقة',
  agreement_submit: 'رفع الوثيقة للاعتماد',
  agreement_approve: 'اعتماد الوثيقة',
  agreement_return: 'إعادة الوثيقة للتعديل',
  agreement_sign: 'تسجيل التوقيع',
  agreement_terminate: 'إنهاء الاتفاقية',
  agreement_expire: 'انتهاء مدة الاتفاقية',
  agreement_supersede: 'حلّ محلها إصدار أحدث',
  review_added: 'تسجيل تقييم نصف سنوي',
  // POL-ADM-001 [DECISIONS §47 NUM2]: the agreement's official code, issued at approval and cancelled at termination.
  agreement_code_issued: 'صدور الرمز الرسمي للوثيقة',
  agreement_code_cancelled: 'إلغاء الرمز الرسمي للوثيقة مع الاحتفاظ به',
};
export const SUS_REQUEST_STATE_AR: Record<SusRequestKind, Record<SusRequestState, string>> = {
  initiative: { ...OPS_STATE_AR, done: 'تم الإنجاز بنجاح' },
  destruction: { ...OPS_STATE_AR, done: 'مكتمل' },
};
export const SUS_REQUEST_CLOSED: readonly SusRequestState[] = ['cancelled', 'done'];
export const SUS_HOLDERS = ['sustainability', 'ops'] as const;
export type SusHolder = (typeof SUS_HOLDERS)[number];
export const SUS_HOLDER_AR: Record<SusHolder, string> = { sustainability: 'التنمية المستدامة', ops: 'التشغيل' };
export const SUS_REQUEST_HOLDER: Record<SusRequestState, SusHolder> = {
  ops_new: 'ops',
  ops_review: 'ops',
  ops_scheduled: 'ops',
  ops_in_progress: 'ops',
  ops_postponed: 'ops',
  ops_rejected: 'sustainability',
  cancelled: 'sustainability',
  done: 'sustainability',
};
export const SUS_REQUEST_ACTIONS = ['ops_review', 'ops_schedule', 'ops_start', 'ops_complete', 'ops_postpone', 'ops_reject', 'resend', 'cancel'] as const;
export type SusRequestAction = (typeof SUS_REQUEST_ACTIONS)[number];

const contactSchema = z
  .object({
    name: z.string().trim().min(2, 'اكتب اسم المسؤول').max(120),
    mobile: phoneSchema,
    altPhone: phoneSchema.optional(),
    jobTitle: text(120).optional(),
  })
  .strict();
export type SusContact = z.infer<typeof contactSchema>;

// ---- Entities (party + Sustainability profile) [SUS §2.2, §6.1; FIN §8; Q9] ----------------------
export const createSusEntitySchema = z
  .object({
    /** Link the profile to a party that already exists (golden rule 2) … */
    partyId: objectIdSchema.optional(),
    /** … or give the legal name (and numbers when known) and the party master finds or creates it. */
    legalNameAr: z.string().trim().min(2).max(200).optional(),
    crNumber: z.string().trim().regex(/^\d{10}$/, 'رقم السجل التجاري 10 أرقام').optional(),
    unifiedNumber: z.string().trim().regex(/^\d{10}$/, 'الرقم الموحد 10 أرقام').optional(),
    phone: phoneSchema.optional(),
    email: emailSchema.optional(),
    /** Create a new party although another carries the same name (after the user saw the warning). */
    confirmSameName: z.boolean().default(false),
    sector: z.string().trim().min(1).max(60),
    region: z.string().trim().min(1).max(60),
    city: text(80).optional(),
    contacts: z.array(contactSchema).max(5).default([]),
    notes: text().optional(),
  })
  .strict()
  .refine((e) => !!e.partyId || !!e.legalNameAr, { message: 'اكتب اسم الجهة أو اختر جهة مسجلة', path: ['legalNameAr'] });
export type CreateSusEntityInput = z.infer<typeof createSusEntitySchema>;
export const updateSusEntitySchema = z
  .object({
    sector: z.string().trim().min(1).max(60).optional(),
    region: z.string().trim().min(1).max(60).optional(),
    city: text(80).optional(),
    contacts: z.array(contactSchema).max(5).optional(),
    notes: text().optional(),
  })
  .strict();
export type UpdateSusEntityInput = z.infer<typeof updateSusEntitySchema>;
export const listSusEntitiesQuerySchema = z
  .object({
    q: z.string().trim().max(120).optional(),
    sector: z.string().trim().max(60).optional(),
    region: z.string().trim().max(60).optional(),
    /** «جهات تحتاج اختيار قطاع» [DECISIONS §43 Q3]: only the entities whose sector is no longer on the list. */
    needsSector: z.enum(['1']).optional(),
  })
  .strict();

// ---- Initiative [SUS §6.1] -------------------------------------------------------------------------
const locationFields = {
  location: text(300).optional(),
  locationUrl: z.string().trim().url('رابط الموقع غير صالح').max(500).optional(),
  region: z.string().trim().min(1, 'اختر المنطقة').max(60),
};
export const createSusInitiativeSchema = z
  .object({
    nameAr: z.string().trim().min(2, 'اكتب اسم المبادرة').max(200),
    entityId: objectIdSchema,
    contact: contactSchema,
    ...locationFields,
    materialCodes,
    vehicleRequested: z.boolean().default(false),
    visitDate: isoDateSchema,
    entityWorkingHours: text(200).optional(),
    notes: text().optional(),
    attachmentIds,
  })
  .strict()
  .refine((e) => !!e.location || !!e.locationUrl, { message: 'اكتب الموقع أو أضف رابطه', path: ['location'] });
export type CreateSusInitiativeInput = z.infer<typeof createSusInitiativeSchema>;
export const updateSusInitiativeSchema = z
  .object({
    nameAr: z.string().trim().min(2).max(200).optional(),
    contact: contactSchema.optional(),
    location: text(300).optional(),
    locationUrl: z.string().trim().url().max(500).optional(),
    region: z.string().trim().min(1).max(60).optional(),
    materialCodes: materialCodes.optional(),
    vehicleRequested: z.boolean().optional(),
    visitDate: isoDateSchema.optional(),
    entityWorkingHours: text(200).optional(),
    notes: text().optional(),
    addAttachmentIds: z.array(objectIdSchema).max(30).optional(),
  })
  .strict();
export type UpdateSusInitiativeInput = z.infer<typeof updateSusInitiativeSchema>;

// ---- Free destruction request [SUS §9] — no serial-number field (Q12) ------------------------------
export const createSusDestructionSchema = z
  .object({
    entityId: objectIdSchema,
    contact: contactSchema,
    materialCodes,
    estimatedQuantityKg: kg,
    ...locationFields,
    requestedPickupDate: isoDateSchema,
    notes: text().optional(),
    attachmentIds,
  })
  .strict()
  .refine((e) => !!e.location || !!e.locationUrl, { message: 'اكتب الموقع أو أضف رابطه', path: ['location'] });
export type CreateSusDestructionInput = z.infer<typeof createSusDestructionSchema>;
export const updateSusDestructionSchema = z
  .object({
    contact: contactSchema.optional(),
    materialCodes: materialCodes.optional(),
    estimatedQuantityKg: kg.optional(),
    location: text(300).optional(),
    locationUrl: z.string().trim().url().max(500).optional(),
    region: z.string().trim().min(1).max(60).optional(),
    requestedPickupDate: isoDateSchema.optional(),
    notes: text().optional(),
    addAttachmentIds: z.array(objectIdSchema).max(30).optional(),
  })
  .strict();
export type UpdateSusDestructionInput = z.infer<typeof updateSusDestructionSchema>;

// ---- Receipt (weights) [SUS §6.2.4, §10] ------------------------------------------------------------
export const susReceiptLineSchema = z.object({ materialCode: z.string().trim().min(1).max(40), weightKg: kg }).strict();
export const susReceiptInputSchema = z
  .object({
    receivedAt: isoDateSchema,
    lines: z.array(susReceiptLineSchema).min(1, 'أدخل وزناً واحداً على الأقل').max(30),
    photoAttachmentIds: attachmentIds,
    notes: text(2000).optional(),
  })
  .strict()
  .refine((r) => new Set(r.lines.map((l) => l.materialCode)).size === r.lines.length, { message: 'المادة مكررة في السطور', path: ['lines'] });
export type SusReceiptInput = z.infer<typeof susReceiptInputSchema>;

export const susRequestActionSchema = z
  .object({
    action: z.enum(SUS_REQUEST_ACTIONS),
    reason: text(2000).optional(),
    /** Operations: the visit / pickup appointment (ISO date-time). */
    scheduledAt: z.string().datetime({ offset: true }).optional(),
    assigneeUserId: objectIdSchema.optional(),
    /** Operations, destruction only: «دراسة الكميات» and «آلية الاستلام» [SUS §9]. */
    assessmentNote: text(2000).optional(),
    pickupMethod: text(500).optional(),
    /** Operations, on completion: photos and weights on the record itself [SUS §6.2.4]. */
    receipt: susReceiptInputSchema.optional(),
    /** O2 [OPS §2.4; DECISIONS §28 Q8]: complete on the receipts Operations already recorded on its visits (one store). */
    receiptIds: z.array(objectIdSchema).min(1).max(30).optional(),
  })
  .strict();
export type SusRequestActionInput = z.infer<typeof susRequestActionSchema>;

export const listSusRequestsQuerySchema = z
  .object({
    view: z.enum(['sustainability', 'incoming']).default('sustainability'),
    state: z.enum(SUS_REQUEST_STATES).optional(),
    open: z.coerce.boolean().optional(),
    entityId: objectIdSchema.optional(),
    region: z.string().trim().max(60).optional(),
    materialCode: z.string().trim().max(40).optional(),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    q: z.string().trim().max(120).optional(),
  })
  .strict();
export type ListSusRequestsQuery = z.infer<typeof listSusRequestsQuerySchema>;

/** «إذا طلبت الجهة توفير حاوية للتجميع، يتم تحويل طلب متابعة إلى قسم المبيعات» [SUS §6.2]. */
export const susContainerRequestSchema = z
  .object({
    containerType: text(120).optional(),
    count: z.number().int().min(1).max(1000).optional(),
    note: text(1000).optional(),
  })
  .strict();
export type SusContainerRequestInput = z.infer<typeof susContainerRequestSchema>;

export const susMaterialsSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            code: z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, 'رمز المادة بحروف لاتينية صغيرة'),
            nameAr: z.string().trim().min(2).max(80),
            active: z.boolean().default(true),
            salesPriceItemId: objectIdSchema.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(60),
  })
  .strict();
export type SusMaterialsInput = z.infer<typeof susMaterialsSchema>;

/** Landing page options [SUS §5], in the spec's order and wording. */
export const SUS_LANDING_OPTIONS = [
  { key: 'initiatives', labelAr: 'المبادرات', to: '/sustainability/initiatives' },
  { key: 'partnerships', labelAr: 'الشراكات والمسؤولية المجتمعية', to: '/sustainability/partnerships' },
  { key: 'volunteering', labelAr: 'التطوع', to: '/sustainability/volunteering' },
  { key: 'reports', labelAr: 'التقارير ومؤشرات الأداء', to: '/sustainability/reports' },
  { key: 'plans', labelAr: 'الخطة التشغيلية والاستراتيجية', to: '/sustainability/plans' },
  { key: 'certificates', labelAr: 'الشهادات والإيرادات', to: '/sustainability/certificates' },
] as const;
export type SusLandingKey = (typeof SUS_LANDING_OPTIONS)[number]['key'];

// ====================================================================================================
// SU2 — weights form, impact, reports, KPIs, certificates, initiative revenue [SUS §3, §6.2, §10, §11]
// ====================================================================================================

/** «أوزان الجمعيات والمبادرات <السنة>» [SUS §10]: one receipt, filled by Operations staff after login (Q2). */
export const SUS_RECEIPT_SOURCES = ['initiative', 'destruction', 'entity'] as const;
export type SusReceiptSource = (typeof SUS_RECEIPT_SOURCES)[number];
export const SUS_RECEIPT_SOURCE_AR: Record<SusReceiptSource, string> = { initiative: 'مبادرة', destruction: 'طلب إتلاف مجاني', entity: 'جهة / جمعية' };
export const susWeightsFormTitle = (year: number | string): string => `أوزان الجمعيات والمبادرات ${year}`;
export const createSusReceiptSchema = z
  .object({
    sourceType: z.enum(SUS_RECEIPT_SOURCES),
    /** The initiative or destruction request the weights belong to … */
    sourceId: objectIdSchema.optional(),
    /** … or the entity (a charity that delivers without a request). */
    entityId: objectIdSchema.optional(),
    receivedAt: isoDateSchema,
    lines: z.array(susReceiptLineSchema).min(1, 'أدخل وزناً واحداً على الأقل').max(30),
    photoAttachmentIds: attachmentIds,
    notes: text(2000).optional(),
  })
  .strict()
  .refine((r) => (r.sourceType === 'entity' ? !!r.entityId : !!r.sourceId), { message: 'اختر المبادرة أو الطلب أو الجهة', path: ['sourceId'] })
  .refine((r) => new Set(r.lines.map((l) => l.materialCode)).size === r.lines.length, { message: 'المادة مكررة في السطور', path: ['lines'] });
export type CreateSusReceiptInput = z.infer<typeof createSusReceiptSchema>;
/** A correction is a new row that replaces the old one; the reason is required (golden rule 3). */
export const correctSusReceiptSchema = z
  .object({
    receivedAt: isoDateSchema,
    lines: z.array(susReceiptLineSchema).min(1).max(30),
    notes: text(2000).optional(),
    reason: z.string().trim().min(3, 'اكتب سبب التصحيح').max(1000),
  })
  .strict()
  .refine((r) => new Set(r.lines.map((l) => l.materialCode)).size === r.lines.length, { message: 'المادة مكررة في السطور', path: ['lines'] });
export type CorrectSusReceiptInput = z.infer<typeof correctSusReceiptSchema>;

const weightFilters = {
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  entityId: objectIdSchema.optional(),
  region: z.string().trim().max(60).optional(),
  materialCode: z.string().trim().max(40).optional(),
  sourceType: z.enum(SUS_RECEIPT_SOURCES).optional(),
  sourceId: objectIdSchema.optional(),
};
export const listSusReceiptsQuerySchema = z.object({ ...weightFilters, includeCorrected: z.coerce.boolean().optional() }).strict();
export type ListSusReceiptsQuery = z.infer<typeof listSusReceiptsQuerySchema>;
/** «تصنيف حسب نوع المادة والجهة والمبادرة والمنطقة» + «تقرير يومي وشهري وسنوي» [SUS §11]. */
export const SUS_WEIGHT_GROUPS = ['material', 'entity', 'initiative', 'region', 'day', 'month', 'year'] as const;
export type SusWeightGroup = (typeof SUS_WEIGHT_GROUPS)[number];
export const SUS_WEIGHT_GROUP_AR: Record<SusWeightGroup, string> = { material: 'نوع المادة', entity: 'الجهة', initiative: 'المبادرة', region: 'المنطقة', day: 'اليوم', month: 'الشهر', year: 'السنة' };
export const susWeightsSummaryQuerySchema = z.object({ ...weightFilters, groupBy: z.enum(SUS_WEIGHT_GROUPS).default('material') }).strict();
export type SusWeightsSummaryQuery = z.infer<typeof susWeightsSummaryQuerySchema>;
export const susReportFiltersSchema = z.object({ ...weightFilters, year: z.coerce.number().int().min(2000).max(2100).optional() }).passthrough();
export type SusReportFilters = z.infer<typeof susReportFiltersSchema>;

// ---- Impact [SUS §2.1, §11; DECISIONS §26 Q4] ------------------------------------------------------------
/** Indicators the spec names (§2.1). Units are set by the owner with the factor values — none is assumed here. */
export const DEFAULT_SUS_INDICATORS = [
  { code: 'co2e_avoided', nameAr: 'الانبعاثات المتجنبة' },
  { code: 'water_saved', nameAr: 'المياه الموفرة' },
  { code: 'energy_saved', nameAr: 'الطاقة الموفرة' },
] as const;
const code = z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, 'الرمز بحروف لاتينية صغيرة');
export const susIndicatorSchema = z.object({ code, nameAr: z.string().trim().min(2).max(120), unit: text(40).optional(), active: z.boolean().default(true) }).strict();
export type SusIndicatorInput = z.infer<typeof susIndicatorSchema>;
/** «معامل الأثر … قابلاً للتعديل من المسؤول المخول، وأن يكون موثقاً بمصدر ومنهجية معتمدة، مع توضيح وحدة القياس» [SUS §11]. */
export const susImpactFactorSchema = z
  .object({
    materialCode: z.string().trim().min(1).max(40),
    indicatorCode: z.string().trim().min(1).max(40),
    /** Per ton of the material. */
    value: z.number().positive('المعامل أكبر من صفر').max(1_000_000_000),
    unit: z.string().trim().min(1, 'اكتب وحدة القياس').max(40),
    source: z.string().trim().min(3, 'اكتب مصدر المعامل').max(500),
    methodology: z.string().trim().min(3, 'اكتب المنهجية المعتمدة').max(2000),
    effectiveFrom: isoDateSchema,
    /** Required when a factor already exists for the pair (the change is a new version). */
    reason: text(1000).optional(),
  })
  .strict();
export type SusImpactFactorInput = z.infer<typeof susImpactFactorSchema>;
export const susImpactQuerySchema = z
  .object({ from: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(), to: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() })
  .strict();

// ---- KPIs [SUS §3] -----------------------------------------------------------------------------------------
/**
 * The five KPIs of SUS §3, with the spec's names and periods, and «إيرادات المبادرات» (SR4: SUS §3.5 N5 — its achieved
 * figure is Finance's register, read through Finance's function). Targets are «حسب الخطة»: entered as versions, none seeded.
 * Every one is higher-is-better, declared here once [SUS §3: tons diverted, CO₂e avoided, partnerships, grants,
 * beneficiaries; DECISIONS §45; INSIGHTS_PLAN §5 C16] — the registry, the status and the previous-period arrow read it.
 */
export const SUS_KPIS = [
  { code: 'sus.tons_diverted', nameAr: 'المواد المحولة عن المرادم (طن)', unit: 'kg', direction: 'higher', period: 'month', periodAr: 'شهري', slice: 'SU2' },
  { code: 'sus.co2e_avoided', nameAr: 'الانبعاثات المتجنبة (طن CO₂e)', unit: 'count', direction: 'higher', period: 'quarter', periodAr: 'ربع سنوي', slice: 'SU2' },
  { code: 'sus.active_partnerships', nameAr: 'عدد الشراكات الفعالة', unit: 'count', direction: 'higher', period: 'quarter', periodAr: 'ربع سنوي', slice: 'SU3' },
  { code: 'sus.grants_value', nameAr: 'قيمة المنح والدعم المستقطب', unit: 'halalas', direction: 'higher', period: 'year', periodAr: 'سنوي', slice: 'SU3' },
  { code: 'sus.awareness_beneficiaries', nameAr: 'عدد المستفيدين من برامج التوعية', unit: 'count', direction: 'higher', period: 'quarter', periodAr: 'ربع سنوي', slice: 'SU4' },
  { code: 'sus.initiative_revenue', nameAr: 'إيرادات المبادرات', unit: 'halalas', direction: 'higher', period: 'month', periodAr: 'شهري', slice: 'SR4' },
  // SR5 [DECISIONS §43 Q11–Q13]: the three counts of «التقرير الشهري», measures of the one store whose values stay empty.
  { code: 'sus.awareness_initiatives', nameAr: 'التوعية والمبادرات', unit: 'count', direction: 'higher', period: 'month', periodAr: 'شهري', slice: 'SR5' },
  { code: 'sus.community_events', nameAr: 'الفعاليات المجتمعية', unit: 'count', direction: 'higher', period: 'year', periodAr: 'سنوي', slice: 'SR5' },
  { code: 'sus.community_partnerships', nameAr: 'الشراكات المجتمعية', unit: 'count', direction: 'higher', period: 'month', periodAr: 'شهري', slice: 'SR5' },
] as const;
export type SusKpiCode = (typeof SUS_KPIS)[number]['code'];
export const SUS_KPI_CODES = SUS_KPIS.map((k) => k.code) as [SusKpiCode, ...SusKpiCode[]];
/** A KPI period: `YYYY-MM` (monthly), `YYYY-Qn` (quarterly) or `YYYY` (yearly), matching the KPI's own period. */
export const susKpiPeriodSchema = z.string().regex(/^\d{4}(-(0[1-9]|1[0-2])|-Q[1-4])?$/, 'الفترة: YYYY-MM أو YYYY-Q1 أو YYYY');
export const setSusTargetSchema = z
  .object(
    {
      kpiCode: z.enum(SUS_KPI_CODES, { errorMap: () => ({ message: 'اختر مؤشراً من مؤشرات التنمية المستدامة' }) }),
      period: z.string(requiredAr('اختر الفترة', 'الفترة: YYYY-MM أو YYYY-Q1 أو YYYY')).regex(/^\d{4}(-(0[1-9]|1[0-2])|-Q[1-4])?$/, 'الفترة: YYYY-MM أو YYYY-Q1 أو YYYY'),
      value: z.number(requiredAr('القيمة مطلوبة', 'القيمة رقم')).min(0, 'القيمة لا تكون سالبة').max(1_000_000_000_000, 'القيمة كبيرة جداً'),
      reason: z.string(requiredAr('السبب نص')).trim().max(1000, 'السبب لا يتجاوز 1000 حرف').optional(),
    },
    requiredAr('بيانات المستهدف مطلوبة'),
  )
  .strict('حقل غير معروف في المستهدف');
export type SetSusTargetInput = z.infer<typeof setSusTargetSchema>;
export const susDashboardQuerySchema = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional(), month: z.coerce.number().int().min(1).max(12).optional() }).strict();

// ---- Certificates [SUS §6.2; DECISIONS §26 Q3] ---------------------------------------------------------------
export const issueSusCertificateSchema = z.object({ initiativeId: objectIdSchema }).strict();
export const susCertificateSendSchema = z.object({ to: z.string().trim().min(2, 'اكتب المستلم').max(200), note: text(500).optional() }).strict();
export type SusCertificateSendInput = z.infer<typeof susCertificateSendSchema>;

// ---- Initiative revenue — Finance stage [SUS §6.2, §13; FIN §12; DECISIONS §26 Q5] ----------------------------
export const SUS_REVENUE_STATES = ['awaiting_approval', 'approved', 'rejected'] as const;
export type SusRevenueState = (typeof SUS_REVENUE_STATES)[number];
export const SUS_REVENUE_STATE_AR: Record<SusRevenueState, string> = { awaiting_approval: 'بانتظار اعتماد المالية', approved: 'معتمد', rejected: 'مرفوض' };
export const enterSusRevenueSchema = z
  .object({
    amountHalalas: z.number().int().min(1, 'المبلغ أكبر من صفر').max(1_000_000_000_00),
    /** «وفق البيانات المعتمدة»: what the amount rests on (sale, invoice, price list …). */
    basis: z.string().trim().min(3, 'اكتب أساس الإيراد').max(1000),
    invoiceNumber: text(60).optional(),
  })
  .strict();
export type EnterSusRevenueInput = z.infer<typeof enterSusRevenueSchema>;
export const decideSusRevenueSchema = z.object({ decision: z.enum(['approve', 'reject']), reason: text(1000).optional() }).strict();
export type DecideSusRevenueInput = z.infer<typeof decideSusRevenueSchema>;
export const listSusRevenueQuerySchema = z.object({ view: z.enum(['sustainability', 'finance']).default('sustainability'), year: z.coerce.number().int().min(2000).max(2100).optional() }).strict();
/** SR4 [DECISIONS §43 Q8, Q9]: «المستهدف، المحقق، المتبقي» for a month, a quarter, a year or «من شهر – إلى شهر» (§42 Q5). */
export const susRevenueTargetQuerySchema = z.object({ ...salesPeriodFields }).strict().superRefine(refineSalesPeriod);

/** Reports of SUS §4 and §11 on the export builder. */
export const SUS_REPORTS = [
  { resource: 'sustainability.report.receipts_daily', labelAr: 'التقرير اليومي لعمليات الاستلام والأوزان', slice: 'SU2' },
  { resource: 'sustainability.report.weights_monthly', labelAr: 'إجمالي الكميات حسب نوع المادة والشهر', slice: 'SU2' },
  { resource: 'sustainability.report.weights_yearly', labelAr: 'التقرير السنوي للأوزان', slice: 'SU2' },
  { resource: 'sustainability.report.impact', labelAr: 'تقرير الأثر البيئي', slice: 'SU2' },
  { resource: 'sustainability.report.initiatives', labelAr: 'تقرير المبادرات والكميات', slice: 'SU2' },
  { resource: 'sustainability.report.destruction', labelAr: 'تقرير طلبات الإتلاف المجاني', slice: 'SU2' },
  { resource: 'sustainability.report.certificates', labelAr: 'سجل الشهادات', slice: 'SU2' },
  { resource: 'sustainability.report.partnerships', labelAr: 'سجل الشراكات والاتفاقيات', slice: 'SU3' },
  { resource: 'sustainability.report.partnership_reviews', labelAr: 'تقارير تقييم الشراكات نصف السنوية', slice: 'SU3' },
  { resource: 'sustainability.report.grants', labelAr: 'تقرير المنح والدعم', slice: 'SU3' },
  { resource: 'sustainability.report.volunteering', labelAr: 'تقارير التطوع والمستفيدين', slice: 'SU4' },
] as const;

// ====================================================================================================
// SU3 — partnerships, agreements, six-month reviews, grants [SUS §2.2, §3, §4]
// ====================================================================================================

/**
 * Partnership states — the spec names only «الشراكات الفعالة» (§3). Codes are fixed; the labels are provisional until
 * the owner confirms them (DECISIONS §26 Q13 «مؤقت حتى اعتماد المالك»).
 */
export const SUS_PARTNERSHIP_STATES = ['prospect', 'study', 'awaiting_approval', 'active', 'paused', 'ended'] as const;
export type SusPartnershipState = (typeof SUS_PARTNERSHIP_STATES)[number];
export const SUS_PARTNERSHIP_STATE_AR: Record<SusPartnershipState, string> = { prospect: 'محتملة', study: 'قيد الدراسة', awaiting_approval: 'بانتظار الاعتماد', active: 'فعالة', paused: 'متوقفة', ended: 'منتهية' };
export const SUS_PROVISIONAL_LABELS_NOTE = 'مؤقت حتى اعتماد المالك';
/** Review recommendation (§2.2 «تقييم الشراكات كل 6 أشهر») — provisional list (Q13). */
export const DEFAULT_SUS_REVIEW_RECOMMENDATIONS = ['استمرار', 'تطوير', 'إنهاء'];

export const createSusPartnershipSchema = z
  .object({
    entityId: objectIdSchema,
    titleAr: z.string().trim().min(2, 'اكتب عنوان الشراكة').max(200),
    kind: text(80).optional(),
    ownerUserId: objectIdSchema,
    notes: text().optional(),
    attachmentIds,
  })
  .strict();
export type CreateSusPartnershipInput = z.infer<typeof createSusPartnershipSchema>;
export const updateSusPartnershipSchema = z
  .object({
    titleAr: z.string().trim().min(2).max(200).optional(),
    kind: text(80).optional(),
    ownerUserId: objectIdSchema.optional(),
    startDate: isoDateSchema.optional(),
    endDate: isoDateSchema.optional(),
    notes: text().optional(),
    addAttachmentIds: z.array(objectIdSchema).max(30).optional(),
  })
  .strict();
export type UpdateSusPartnershipInput = z.infer<typeof updateSusPartnershipSchema>;
/** «دراسة جدوى الشراكة والقيمة المضافة» [SUS §2.2]. */
export const susFeasibilitySchema = z
  .object({ summary: z.string().trim().min(3, 'اكتب ملخص دراسة الجدوى').max(5000), addedValue: z.string().trim().min(3, 'اكتب القيمة المضافة').max(3000), attachmentIds })
  .strict();
export type SusFeasibilityInput = z.infer<typeof susFeasibilitySchema>;
export const susPartnershipStateSchema = z.object({ state: z.enum(SUS_PARTNERSHIP_STATES), note: text(1000).optional(), startDate: isoDateSchema.optional() }).strict();
export type SusPartnershipStateInput = z.infer<typeof susPartnershipStateSchema>;
export const listSusPartnershipsQuerySchema = z
  .object({ state: z.enum(SUS_PARTNERSHIP_STATES).optional(), entityId: objectIdSchema.optional(), ownerUserId: objectIdSchema.optional(), reviewDue: z.coerce.boolean().optional(), q: z.string().trim().max(120).optional() })
  .strict();
export type ListSusPartnershipsQuery = z.infer<typeof listSusPartnershipsQuerySchema>;

// ---- MoUs and agreements [SUS §2.2 «رفع مذكرات التفاهم والاتفاقيات للاعتماد حسب الصلاحيات»] ----------------
export const SUS_AGREEMENT_KINDS = ['mou', 'agreement'] as const;
export type SusAgreementKind = (typeof SUS_AGREEMENT_KINDS)[number];
export const SUS_AGREEMENT_KIND_AR: Record<SusAgreementKind, string> = { mou: 'مذكرة تفاهم', agreement: 'اتفاقية' };
export const SUS_AGREEMENT_STATES = ['draft', 'awaiting_approval', 'approved', 'returned', 'signed', 'expired', 'terminated', 'superseded'] as const;
export type SusAgreementState = (typeof SUS_AGREEMENT_STATES)[number];
export const SUS_AGREEMENT_STATE_AR: Record<SusAgreementState, string> = { draft: 'مسودة', awaiting_approval: 'بانتظار الاعتماد', approved: 'معتمدة', returned: 'معادة للتعديل', signed: 'موقعة', expired: 'منتهية', terminated: 'مُنهاة', superseded: 'حلّ محلها إصدار أحدث' };
export const SUS_AGREEMENT_ACTIONS = ['submit', 'approve', 'return', 'sign', 'terminate'] as const;
export const createSusAgreementSchema = z
  .object({
    kind: z.enum(SUS_AGREEMENT_KINDS),
    title: z.string().trim().min(2).max(200),
    fileAttachmentId: objectIdSchema,
    startDate: isoDateSchema.optional(),
    endDate: isoDateSchema.optional(),
    notes: text().optional(),
    /** POL-ADM-001 [DECISIONS §47 NUM2]: the classification of the code issued at approval; empty = the default by kind. */
    codeClassification: susAgreementClassificationSchema.optional(),
  })
  .strict()
  .refine((a) => !a.startDate || !a.endDate || a.startDate <= a.endDate, { message: 'تاريخ النهاية قبل البداية', path: ['endDate'] });
export type CreateSusAgreementInput = z.infer<typeof createSusAgreementSchema>;
export const updateSusAgreementSchema = z
  .object({ title: z.string().trim().min(2).max(200).optional(), fileAttachmentId: objectIdSchema.optional(), startDate: isoDateSchema.optional(), endDate: isoDateSchema.optional(), notes: text().optional(), codeClassification: susAgreementClassificationSchema.optional() })
  .strict();
export type UpdateSusAgreementInput = z.infer<typeof updateSusAgreementSchema>;
export const susAgreementActionSchema = z
  .object({ action: z.enum(SUS_AGREEMENT_ACTIONS), reason: text(2000).optional(), signedAttachmentId: objectIdSchema.optional(), startDate: isoDateSchema.optional(), endDate: isoDateSchema.optional() })
  .strict();
export type SusAgreementActionInput = z.infer<typeof susAgreementActionSchema>;

// ---- Six-month reviews [SUS §2.2, §4 «تقارير تقييم الشراكات نصف السنوية»] ------------------------------------
export const createSusReviewSchema = z
  .object({
    periodFrom: isoDateSchema,
    periodTo: isoDateSchema,
    summary: z.string().trim().min(3, 'اكتب ملخص التقييم').max(5000),
    achievements: text(5000).optional(),
    obstacles: text(5000).optional(),
    recommendation: z.string().trim().min(1, 'اختر التوصية').max(80),
    attachmentIds,
  })
  .strict()
  .refine((r) => r.periodFrom <= r.periodTo, { message: 'نهاية الفترة قبل بدايتها', path: ['periodTo'] });
export type CreateSusReviewInput = z.infer<typeof createSusReviewSchema>;

// ---- Grants and funding [SUS §2.2 «تسجيل فرص المنح والدعم ومتابعة طلبات التقديم»] — labels provisional (Q13) ----
export const SUS_GRANT_STATES = ['opportunity', 'preparing', 'submitted', 'accepted', 'rejected'] as const;
export type SusGrantState = (typeof SUS_GRANT_STATES)[number];
export const SUS_GRANT_STATE_AR: Record<SusGrantState, string> = { opportunity: 'فرصة', preparing: 'قيد الإعداد', submitted: 'تم التقديم', accepted: 'مقبولة', rejected: 'مرفوضة' };
const money = z.number().int().min(1, 'المبلغ أكبر من صفر').max(1_000_000_000_00);
export const createSusGrantSchema = z
  .object({
    funderEntityId: objectIdSchema,
    programName: z.string().trim().min(2, 'اكتب اسم البرنامج أو الفرصة').max(200),
    description: text().optional(),
    deadline: isoDateSchema.optional(),
    ownerUserId: objectIdSchema,
    requestedHalalas: money.optional(),
    notes: text().optional(),
    attachmentIds,
  })
  .strict();
export type CreateSusGrantInput = z.infer<typeof createSusGrantSchema>;
export const updateSusGrantSchema = z
  .object({ programName: z.string().trim().min(2).max(200).optional(), description: text().optional(), deadline: isoDateSchema.optional(), ownerUserId: objectIdSchema.optional(), requestedHalalas: money.optional(), notes: text().optional(), addAttachmentIds: z.array(objectIdSchema).max(30).optional() })
  .strict();
export type UpdateSusGrantInput = z.infer<typeof updateSusGrantSchema>;
/** Moving a grant along; an accepted grant records the awarded amount «حسب خطاب المنحة» with the letter attached (Q11). */
export const susGrantStateSchema = z
  .object({
    state: z.enum(SUS_GRANT_STATES),
    note: text(1000).optional(),
    submittedOn: isoDateSchema.optional(),
    applicationReference: text(120).optional(),
    applicationAttachmentIds: z.array(objectIdSchema).max(20).optional(),
    awardedHalalas: money.optional(),
    awardDocumentId: objectIdSchema.optional(),
    decidedOn: isoDateSchema.optional(),
  })
  .strict();
export type SusGrantStateInput = z.infer<typeof susGrantStateSchema>;
export const listSusGrantsQuerySchema = z.object({ state: z.enum(SUS_GRANT_STATES).optional(), funderEntityId: objectIdSchema.optional(), year: z.coerce.number().int().min(2000).max(2100).optional() }).strict();

// ---- Leads Customer Service refers to «التنمية» [CS §6.8] -------------------------------------------------------
export const susLeadUpdateSchema = z
  .object({ state: z.enum(['contacted', 'following_up', 'opportunity', 'not_interested', 'closed']).optional(), outcome: text(2000).optional(), assigneeUserId: objectIdSchema.optional() })
  .strict()
  .refine((l) => !!l.state || !!l.assigneeUserId, { message: 'لا يوجد تغيير' });
export type SusLeadUpdateInput = z.infer<typeof susLeadUpdateSchema>;

// ====================================================================================================
// SU4 — volunteering, operating and strategic plan, awareness beneficiaries, annual report [SUS §4, §5.5, §12]
// ====================================================================================================

/**
 * Volunteering opportunity states — «حالة الفرصة» has no values in the spec; codes are fixed, labels provisional
 * (DECISIONS §26 Q13).
 */
export const SUS_VOLUNTEERING_STATES = ['planned', 'published', 'in_progress', 'completed', 'cancelled'] as const;
export type SusVolunteeringState = (typeof SUS_VOLUNTEERING_STATES)[number];
export const SUS_VOLUNTEERING_STATE_AR: Record<SusVolunteeringState, string> = { planned: 'مخططة', published: 'منشورة', in_progress: 'قيد التنفيذ', completed: 'مكتملة', cancelled: 'ملغاة' };
const count = z.number().int().min(0).max(1_000_000);
/**
 * The §12 fields. Registration and volunteers' personal data stay on the national platform (Q8): the schema is strict
 * and has no field for names or identity numbers — counts only. «المصروفات» has no input: it comes from Finance (Q19).
 */
const volunteeringFields = {
  nameAr: z.string().trim().min(2, 'اكتب اسم الفرصة التطوعية').max(200),
  idea: z.string().trim().min(3, 'اكتب فكرة الفرصة').max(2000),
  description: text(5000).optional(),
  /** «منصة النشر» and the opportunity's reference / link on it. */
  platform: z.string().trim().min(2, 'اكتب منصة النشر').max(120),
  platformReference: text(120).optional(),
  platformUrl: z.string().trim().url('الرابط غير صالح').max(500).optional(),
  startDate: isoDateSchema,
  endDate: isoDateSchema,
  targetVolunteers: count.min(1, 'العدد المستهدف أكبر من صفر'),
  departmentIds: z.array(objectIdSchema).max(10).default([]),
  expectedResult: text(3000).optional(),
  region: z.string().trim().min(1, 'اختر المنطقة').max(60),
  notes: text().optional(),
};
export const createSusVolunteeringSchema = z
  .object({ ...volunteeringFields, attachmentIds })
  .strict()
  .refine((v) => v.startDate <= v.endDate, { message: 'تاريخ النهاية قبل البداية', path: ['endDate'] });
export type CreateSusVolunteeringInput = z.infer<typeof createSusVolunteeringSchema>;
export const updateSusVolunteeringSchema = z
  .object({
    ...Object.fromEntries(Object.entries(volunteeringFields).map(([k, v]) => [k, (v as z.ZodTypeAny).optional()])),
    /** «عدد المتطوعين» = registered on the platform; «العدد الفعلي للمشاركين» = attended (Q14). */
    registeredVolunteers: count.optional(),
    actualParticipants: count.optional(),
    actualResult: text(3000).optional(),
    /** «عدد المستفيدين عند توفر البيانات». */
    beneficiaries: count.optional(),
    addAttachmentIds: z.array(objectIdSchema).max(30).optional(),
  })
  .strict() as z.ZodType<Partial<Omit<CreateSusVolunteeringInput, 'attachmentIds'>> & { registeredVolunteers?: number; actualParticipants?: number; actualResult?: string; beneficiaries?: number; addAttachmentIds?: string[] }>;
export type UpdateSusVolunteeringInput = z.infer<typeof updateSusVolunteeringSchema>;
export const susVolunteeringStateSchema = z.object({ state: z.enum(SUS_VOLUNTEERING_STATES), note: text(1000).optional() }).strict();
export type SusVolunteeringStateInput = z.infer<typeof susVolunteeringStateSchema>;
export const listSusVolunteeringQuerySchema = z
  .object({ state: z.enum(SUS_VOLUNTEERING_STATES).optional(), region: z.string().trim().max(60).optional(), year: z.coerce.number().int().min(2000).max(2100).optional(), q: z.string().trim().max(120).optional() })
  .strict();
export type ListSusVolunteeringQuery = z.infer<typeof listSusVolunteeringQuerySchema>;

// ---- «الخطة التشغيلية والاستراتيجية» [SUS §5.5; Q15]: plan files with versions; targets are the KPI targets ----
export const SUS_PLAN_KINDS = ['operating', 'strategic'] as const;
export type SusPlanKind = (typeof SUS_PLAN_KINDS)[number];
export const SUS_PLAN_KIND_AR: Record<SusPlanKind, string> = { operating: 'الخطة التشغيلية', strategic: 'الخطة الاستراتيجية' };
export const uploadSusPlanSchema = z
  .object({
    kind: z.enum(SUS_PLAN_KINDS),
    title: z.string().trim().min(2).max(200),
    fromYear: z.number().int().min(2000).max(2100),
    toYear: z.number().int().min(2000).max(2100),
    fileAttachmentId: objectIdSchema,
    notes: text(2000).optional(),
  })
  .strict()
  .refine((p) => p.fromYear <= p.toYear, { message: 'سنة النهاية قبل البداية', path: ['toYear'] });
export type UploadSusPlanInput = z.infer<typeof uploadSusPlanSchema>;

// ---- KPI figures the system cannot compute [SUS §3 «عدد المستفيدين من برامج التوعية»; Q16] ----------------------
export const recordSusKpiActualSchema = z
  .object({
    kpiCode: z.enum(['sus.awareness_beneficiaries']),
    period: z.string().regex(/^\d{4}-Q[1-4]$/, 'الفترة ربع سنوية: 2026-Q4'),
    value: count,
    source: z.string().trim().min(3, 'اكتب مصدر الرقم').max(300),
    note: text(1000).optional(),
  })
  .strict();
export type RecordSusKpiActualInput = z.infer<typeof recordSusKpiActualSchema>;

// ---- Annual sustainability report [SUS §2.1, §4] ---------------------------------------------------------------
export const SUS_ANNUAL_SECTIONS = ['intro', 'highlights', 'challenges', 'outlook'] as const;
export type SusAnnualSection = (typeof SUS_ANNUAL_SECTIONS)[number];
export const SUS_ANNUAL_SECTION_AR: Record<SusAnnualSection, string> = { intro: 'كلمة افتتاحية', highlights: 'أبرز الإنجازات', challenges: 'التحديات', outlook: 'التطلعات للعام القادم' };
export const saveSusAnnualReportSchema = z
  .object({ sections: z.object(Object.fromEntries(SUS_ANNUAL_SECTIONS.map((s) => [s, text(8000).optional()])) as Record<SusAnnualSection, z.ZodOptional<z.ZodString>>).strict() })
  .strict();
export type SaveSusAnnualReportInput = z.infer<typeof saveSusAnnualReportSchema>;

// ---- «التقرير الشهري» [SUS §11; DECISIONS §43 Q10–Q17] --------------------------------------------------------
/** The rows of the template «التقرير الشهري لقسم التنمية», in its order. No impact row. */
export const SUS_MONTHLY_ROWS = ['awareness', 'events', 'partnerships', 'associations', 'others', 'revenue'] as const;
export type SusMonthlyRow = (typeof SUS_MONTHLY_ROWS)[number];
export const SUS_MONTHLY_ROW_AR: Record<SusMonthlyRow, string> = {
  awareness: 'التوعية والمبادرات',
  events: 'الفعاليات المجتمعية',
  partnerships: 'الشراكات المجتمعية',
  associations: 'أوزان الجمعيات',
  others: 'أوزان بقية الجهات',
  revenue: 'الإيراد الشهري',
};
/** «ملاحظات» and the typed reference beside «موقع الشاهد». */
export const SUS_REPORT_NOTE_KINDS = ['note', 'evidence'] as const;
export type SusReportNoteKind = (typeof SUS_REPORT_NOTE_KINDS)[number];
/** A month `YYYY-MM` that exists: month 13 and 00 are refused (DECISIONS §38.1; INSIGHTS_PLAN §5 C11). */
export const susMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة YYYY-MM');
const monthSchema = susMonthSchema;
export const susMonthlyReportQuerySchema = z.object({ period: monthSchema.optional() }).strict();
export type SusMonthlyReportQuery = z.infer<typeof susMonthlyReportQuerySchema>;
/** A new version of a row's note or typed reference; an empty text withdraws the wording, and the versions stay. */
export const saveSusReportNoteSchema = z
  .object({
    period: z.string(requiredAr('اختر الشهر', 'الشهر بصيغة YYYY-MM')).regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة YYYY-MM'),
    rowKey: z.enum(SUS_MONTHLY_ROWS, { errorMap: () => ({ message: 'اختر بنداً من التقرير' }) }),
    kind: z.enum(SUS_REPORT_NOTE_KINDS, { errorMap: () => ({ message: 'نوع النص غير معروف' }) }),
    text: z.string(requiredAr('النص مطلوب', 'النص نص')).trim().max(2000, 'النص لا يتجاوز 2000 حرف'),
  })
  .strict();
export type SaveSusReportNoteInput = z.infer<typeof saveSusReportNoteSchema>;
