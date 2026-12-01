import { z } from 'zod';
import { emailSchema, objectIdSchema, paginationSchema, phoneSchema, riyadhDaySchema } from './common';
import { CUSTOMER_KINDS } from './crm';

/**
 * Customer Service [CS §6] — shared enums, labels and request schemas. Arabic labels are the spec's words, verbatim;
 * what the spec leaves open is a setting (docs/CS_PLAN.md, DECISIONS §27).
 */

// ---- Conversations [CS §6.4, §6.5] ------------------------------------------------------------------
/** «قناة التواصل» [CS §6.5]: واتساب، اتصال، بريد، منصة اجتماعية، تطبيق — plus the website of §6.4. */
export const CS_CHANNELS = ['whatsapp', 'call', 'email', 'social', 'app', 'website'] as const;
export type CsChannel = (typeof CS_CHANNELS)[number];
export const CS_CHANNEL_AR: Record<CsChannel, string> = {
  whatsapp: 'واتساب',
  call: 'اتصال',
  email: 'بريد',
  social: 'منصة اجتماعية',
  app: 'تطبيق',
  website: 'الموقع الإلكتروني',
};
/** «منصات التواصل الاجتماعي، مثل Instagram وX وSnapchat» [CS §6.4] — setting `cs.platforms`. */
export const DEFAULT_CS_PLATFORMS = ['Instagram', 'X', 'Snapchat'];

/** «أنواع المحادثات التي يجب دعمها» [CS §6.5], in the spec's order. */
export const CS_CONVERSATION_TYPES = ['complaint', 'suggestion', 'inquiry', 'service_request', 'follow_up', 'document_request', 'lead', 'unclassified'] as const;
export type CsConversationType = (typeof CS_CONVERSATION_TYPES)[number];
export const CS_CONVERSATION_TYPE_AR: Record<CsConversationType, string> = {
  complaint: 'شكوى',
  suggestion: 'اقتراح',
  inquiry: 'استفسار',
  service_request: 'طلب خدمة',
  follow_up: 'متابعة طلب سابق',
  document_request: 'طلب فاتورة أو عقد أو تقرير',
  lead: 'عميل محتمل',
  unclassified: 'غير مصنف',
};

/** «الأولوية: عالية، متوسطة، منخفضة» [CS §6.5] — the spec's three levels. */
export const CS_PRIORITIES = ['high', 'medium', 'low'] as const;
export type CsPriority = (typeof CS_PRIORITIES)[number];
export const CS_PRIORITY_AR: Record<CsPriority, string> = { high: 'عالية', medium: 'متوسطة', low: 'منخفضة' };

/** «حالة الطلب» [CS §6.5], verbatim and in the spec's order. */
export const CS_CONVERSATION_STATES = ['new', 'in_progress', 'awaiting_reply', 'transferred', 'completed', 'closed'] as const;
export type CsConversationState = (typeof CS_CONVERSATION_STATES)[number];
export const CS_CONVERSATION_STATE_AR: Record<CsConversationState, string> = {
  new: 'جديد',
  in_progress: 'قيد المعالجة',
  awaiting_reply: 'بانتظار رد',
  transferred: 'محال لقسم آخر',
  completed: 'مكتمل',
  closed: 'مغلق',
};
export const CS_OPEN_CONVERSATION_STATES: readonly CsConversationState[] = ['new', 'in_progress', 'awaiting_reply', 'transferred'];

export const CS_MESSAGE_KINDS = ['inbound', 'outbound', 'call', 'internal_note'] as const;
export type CsMessageKind = (typeof CS_MESSAGE_KINDS)[number];
export const CS_CALL_DIRECTIONS = ['incoming', 'outgoing'] as const;

const text = (max: number) => z.string().trim().min(1).max(max);
const contactSchema = z
  .object({
    name: text(200),
    phone: phoneSchema.optional(),
    organizationName: z.string().trim().max(200).optional(),
    email: emailSchema.optional(),
  })
  .strict();

/** The fifteen inputs of CS §6.5; number, agent and state are set by the server. */
export const createCsConversationSchema = z
  .object({
    customerId: objectIdSchema.optional(),
    contact: contactSchema.optional(),
    channel: z.enum(CS_CHANNELS),
    platform: z.string().trim().max(60).optional(),
    type: z.enum(CS_CONVERSATION_TYPES),
    subject: text(200),
    details: text(8000),
    priority: z.enum(CS_PRIORITIES).default('medium'),
    /** When the customer wrote or called; now when omitted. */
    receivedAt: z.string().datetime({ offset: true }).optional(),
    attachmentIds: z.array(objectIdSchema).max(20).default([]),
    /** «متابعة طلب سابق», or the earlier complaint a repeated complaint points at [CS §6.11]. */
    previousConversationId: objectIdSchema.optional(),
  })
  .strict()
  .refine((v) => !!v.customerId || !!v.contact, { message: 'اختر ملف العميل أو أدخل اسم المتصل', path: ['contact'] });
export type CreateCsConversationInput = z.infer<typeof createCsConversationSchema>;

export const updateCsConversationSchema = z
  .object({
    subject: text(200).optional(),
    details: text(8000).optional(),
    type: z.enum(CS_CONVERSATION_TYPES).optional(),
    priority: z.enum(CS_PRIORITIES).optional(),
    platform: z.string().trim().max(60).optional(),
    previousConversationId: objectIdSchema.nullable().optional(),
    contact: contactSchema.optional(),
    addAttachmentIds: z.array(objectIdSchema).max(20).optional(),
  })
  .strict();
export type UpdateCsConversationInput = z.infer<typeof updateCsConversationSchema>;

export const csRatingSchema = z.object({ score: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).optional() }).strict();
export const csConversationActionSchema = z
  .object({
    action: z.string().trim().min(1).max(40),
    reason: z.string().trim().max(1000).optional(),
    /** «نتيجة المعالجة» — required by «مكتمل». */
    resolution: z.string().trim().max(4000).optional(),
    /** «تقييم الخدمة» recorded at close [CS §6.5; DECISIONS §27 Q7]. */
    rating: csRatingSchema.optional(),
  })
  .strict();
export type CsConversationActionInput = z.infer<typeof csConversationActionSchema>;

export const assignCsConversationSchema = z.object({ assigneeUserId: objectIdSchema, reason: z.string().trim().max(1000).optional() }).strict();
export const linkCsCustomerSchema = z.object({ customerId: objectIdSchema }).strict();

export const addCsMessageSchema = z
  .object({
    kind: z.enum(CS_MESSAGE_KINDS),
    body: text(8000),
    attachmentIds: z.array(objectIdSchema).max(20).default([]),
    occurredAt: z.string().datetime({ offset: true }).optional(),
    /** «تسجيل ملخص المكالمة ونتيجتها … إنشاء طلب متابعة من المكالمة» [CS §6.9] — the body is the summary. */
    call: z
      .object({
        direction: z.enum(CS_CALL_DIRECTIONS),
        outcome: z.string().trim().max(2000).optional(),
        followUp: z.object({ title: text(200), dueAt: z.string().datetime({ offset: true }) }).strict().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((v) => v.kind !== 'call' || !!v.call, { message: 'حدّد اتجاه المكالمة', path: ['call'] })
  .refine((v) => v.kind === 'call' || !v.call, { message: 'بيانات المكالمة لنوع «مكالمة» فقط', path: ['call'] });
export type AddCsMessageInput = z.infer<typeof addCsMessageSchema>;

export const listCsConversationsQuerySchema = paginationSchema
  .extend({
    q: z.string().trim().max(120).optional(),
    channel: z.enum(CS_CHANNELS).optional(),
    type: z.enum(CS_CONVERSATION_TYPES).optional(),
    state: z.enum(CS_CONVERSATION_STATES).optional(),
    open: z.enum(['true', 'false']).optional(),
    priority: z.enum(CS_PRIORITIES).optional(),
    /** `me`, `none` (unassigned) or a user id. */
    assignee: z.string().trim().max(24).optional(),
    customerId: objectIdSchema.optional(),
    overdue: z.enum(['response', 'resolution', 'any']).optional(),
    repeated: z.enum(['true']).optional(),
    rated: z.enum(['true']).optional(),
    from: riyadhDaySchema.optional(),
    to: riyadhDaySchema.optional(),
  })
  .strict();
export type ListCsConversationsQuery = z.infer<typeof listCsConversationsQuerySchema>;

// ---- Customers as Customer Service sees them [CS §6.4, §6.6] ----------------------------------------
export const csCustomerSearchQuerySchema = z.object({ q: z.string().trim().min(2).max(120), kind: z.enum(CUSTOMER_KINDS).optional() }).strict();
/** «إنشاء ملف عميل جديد عند عدم وجود سجل سابق» [CS §6.4; DECISIONS §27 Q9]. */
export const createCsCustomerSchema = z
  .object({
    kind: z.enum(CUSTOMER_KINDS),
    nameAr: z.string().trim().min(2).max(200),
    phone: phoneSchema.optional(),
    email: emailSchema.optional(),
    region: z.string().trim().max(80).optional(),
    city: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(2000).optional(),
    /** Set after the agent saw the possible matches and says this is another person or organization. */
    confirmDuplicate: z.boolean().optional(),
  })
  .strict();
export type CreateCsCustomerInput = z.infer<typeof createCsCustomerSchema>;

// ---- Targets and working hours [CS §6.5, §6.10, §6.11; DECISIONS §27 Q6] ----------------------------
/** Per priority; `null` = the owner has not given the value, nothing is marked late. */
export const csTargetsSchema = z.object({ high: z.number().int().min(1).max(100_000).nullable(), medium: z.number().int().min(1).max(100_000).nullable(), low: z.number().int().min(1).max(100_000).nullable() }).strict();
export type CsTargets = z.infer<typeof csTargetsSchema>;
export const EMPTY_CS_TARGETS: CsTargets = { high: null, medium: null, low: null };
/** Customer Service working hours in Riyadh time; `null` = the clock runs in calendar time. Days: 0 = Sunday … 6 = Saturday. */
export const csWorkingHoursSchema = z
  .object({ days: z.array(z.number().int().min(0).max(6)).min(1).max(7), from: z.string().regex(/^\d{2}:\d{2}$/), to: z.string().regex(/^\d{2}:\d{2}$/) })
  .strict()
  .refine((v) => v.from < v.to, { message: 'بداية الدوام قبل نهايته', path: ['to'] })
  .nullable();
export type CsWorkingHours = z.infer<typeof csWorkingHoursSchema>;

/** Settings the Customer Service manager edits from the department's own screen. */
export const CS_MANAGER_SETTINGS = ['cs.platforms', 'cs.responseTargetMinutes', 'cs.resolutionTargetMinutes', 'cs.workingHours', 'cs.repeatComplaintDays', 'cs.satisfiedFromScore'] as const;
export const setCsSettingSchema = z.object({ value: z.unknown() }).strict();
