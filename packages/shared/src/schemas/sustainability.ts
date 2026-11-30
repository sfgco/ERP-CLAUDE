import { z } from 'zod';
import { emailSchema, isoDateSchema, objectIdSchema, phoneSchema } from './common';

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
  .object({ q: z.string().trim().max(120).optional(), sector: z.string().trim().max(60).optional(), region: z.string().trim().max(60).optional() })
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
