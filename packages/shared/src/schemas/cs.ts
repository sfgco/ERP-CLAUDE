import { z } from 'zod';
import { emailSchema, objectIdSchema, paginationSchema, phoneSchema, requiredAr, riyadhDaySchema } from './common';
import { CUSTOMER_KINDS } from './crm';
import { checkHeatmapRange, heatmapRangeShape } from '../heatmap';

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
/**
 * The names of Customer Service's log types — the same words as the page's `cs.log` (a web test keeps them equal) —
 * for a log another module shows: the Operations and IT pages of a transfer (QA-e).
 */
export const CS_LOG_AR: Record<string, string> = {
  created: 'سُجلت المحادثة',
  edited: 'عُدلت البيانات',
  customer_linked: 'رُبطت بملف العميل',
  assigned: 'أُسندت',
  taken: 'استلمها الموظف',
  reassigned: 'أُعيد إسنادها',
  start: 'بدء المعالجة',
  await_reply: 'بانتظار رد العميل',
  resume: 'متابعة المعالجة',
  complete: 'سُجلت نتيجة المعالجة',
  return_to_work: 'أُعيدت إلى المعالجة',
  close: 'أُغلقت',
  dismiss: 'أُغلق تواصل غير مصنف',
  transfer: 'أُحيلت إلى قسم آخر',
  transfer_result: 'عادت نتيجة التحويل',
  rated: 'سُجل تقييم العميل',
  message_inbound: 'رسالة من العميل',
  message_outbound: 'رد على العميل',
  message_call: 'مكالمة',
  message_internal_note: 'ملاحظة داخلية',
  response_overdue: 'تجاوزت المدة المستهدفة للرد الأول',
  resolution_overdue: 'تجاوزت المدة المستهدفة للمعالجة',
  lead_referred: 'سُجل عميل محتمل وأُحيل',
  ask_cs: 'طلب القسم معلومات من خدمة العملاء',
  answer: 'ردّت خدمة العملاء على استفسار القسم',
  return_misrouted: 'أعاد القسم الطلب: ليس من اختصاصه',
  send_back: 'أُعيد إلى القسم لاستكمال المعالجة',
  withdraw: 'سُحب التحويل',
  overdue: 'تجاوز الموعد المستهدف للمعالجة',
  document_sent: 'أُرسل مستند للعميل',
  email_composed: 'كُتبت رسالة بريد',
};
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
export const CS_MANAGER_SETTINGS = ['cs.inactiveAfterDays', 'cs.activityKinds', 'cs.transferTopics', 'cs.platforms', 'cs.responseTargetMinutes', 'cs.resolutionTargetMinutes', 'cs.workingHours', 'cs.repeatComplaintDays', 'cs.satisfiedFromScore'] as const;
export const setCsSettingSchema = z.object({ value: z.unknown() }).strict();

// ---- Transfers to the departments [CS §6.7; DECISIONS §27 Q2, Q12, Q15] -------------------------------
/** «الأقسام المرتبطة» [CS §6.7], in the spec's order — department codes of the org chart. */
export const DEFAULT_CS_TRANSFER_DEPARTMENTS = ['sales', 'sustainability', 'ops', 'finance', 'it', 'marketing'];
/** «أمثلة على الطلبات المحالة» [CS §6.7] seeded as the «نوع الطلب» list of each department; the manager edits it. */
export const DEFAULT_CS_TRANSFER_TOPICS: Record<string, string[]> = {
  sales: ['طلبات الأسعار', 'العقود', 'الخدمات', 'فرص العملاء المحتملين'],
  sustainability: ['المبادرات', 'الشراكات', 'شهادات الأثر والتدوير'],
  ops: ['تأخر الجمع', 'الزيارات', 'الحاويات', 'استلام المواد'],
  finance: ['الفواتير', 'المدفوعات', 'المبالغ المستحقة'],
  it: ['مشاكل التطبيق', 'الحسابات', 'تسجيل الدخول والأعطال'],
  marketing: ['الحملات', 'التعاونات الإعلامية', 'الاستفسارات التسويقية'],
};
export const csTransferTopicsSchema = z.record(z.string().trim().min(1).max(40), z.array(z.string().trim().min(1).max(80)).max(40));

/**
 * «حالة الطلب» of a transfer — the spec lists none (§6.7): the §6.5 list without «محال لقسم آخر», plus
 * «معاد إلى خدمة العملاء» for a wrong department, which is مؤقت حتى اعتماد المالك (DECISIONS §27 Q12).
 */
export const CS_TRANSFER_STATES = ['new', 'in_progress', 'awaiting_reply', 'completed', 'returned', 'closed'] as const;
export type CsTransferState = (typeof CS_TRANSFER_STATES)[number];
export const CS_TRANSFER_STATE_AR: Record<CsTransferState, string> = {
  new: 'جديد',
  in_progress: 'قيد المعالجة',
  awaiting_reply: 'بانتظار رد',
  completed: 'مكتمل',
  returned: 'معاد إلى خدمة العملاء',
  closed: 'مغلق',
};
export const CS_PROVISIONAL_TRANSFER_STATES: readonly CsTransferState[] = ['returned'];
/** Still with the receiving department or waiting on Customer Service. */
export const CS_OPEN_TRANSFER_STATES: readonly CsTransferState[] = ['new', 'in_progress', 'awaiting_reply', 'completed', 'returned'];
/** The receiving department still owes its result. */
export const CS_PENDING_TRANSFER_STATES: readonly CsTransferState[] = ['new', 'in_progress', 'awaiting_reply'];
/** «مستوى الأهمية: عالٍ، متوسط، منخفض» [CS §6.7] — the same three levels as the conversation's priority. */
export const CS_IMPORTANCE_AR: Record<CsPriority, string> = { high: 'عالٍ', medium: 'متوسط', low: 'منخفض' };

/** The data of CS §6.7 the agent gives; number, customer, departments, follow-up owner, date and state are the server's. */
export const createCsTransferSchema = z
  .object({
    toDepartment: z.string().trim().min(1).max(40),
    topic: z.string().trim().min(1).max(80),
    priority: z.enum(CS_PRIORITIES),
    description: text(4000),
    attachmentIds: z.array(objectIdSchema).max(20).default([]),
    /** «الموعد المستهدف للمعالجة» — a Riyadh day; no default exists until the owner gives the target table (Q6). */
    targetDate: riyadhDaySchema.optional(),
    /** «الموظف المسؤول عن المتابعة» — the agent himself when omitted. */
    followUpUserId: objectIdSchema.optional(),
  })
  .strict();
export type CreateCsTransferInput = z.infer<typeof createCsTransferSchema>;

export const csTransferActionSchema = z
  .object({
    action: z.string().trim().min(1).max(40),
    reason: z.string().trim().max(2000).optional(),
    /** «نتيجة المعالجة» — required when the department completes. */
    result: z.string().trim().max(4000).optional(),
    attachmentIds: z.array(objectIdSchema).max(20).optional(),
    /** With `withdraw`: Customer Service sent it to the wrong department itself [CS §6.11; Q15]. */
    misrouted: z.boolean().optional(),
  })
  .strict();
export type CsTransferActionInput = z.infer<typeof csTransferActionSchema>;
export const assignCsTransferSchema = z.object({ assigneeUserId: objectIdSchema }).strict();

export const listCsTransfersQuerySchema = paginationSchema
  .extend({
    view: z.enum(['cs', 'incoming']).default('cs'),
    state: z.enum(CS_TRANSFER_STATES).optional(),
    open: z.enum(['true', 'false']).optional(),
    /** `pending` = the department has not given its result yet. */
    pending: z.enum(['true']).optional(),
    department: z.string().trim().max(40).optional(),
    overdue: z.enum(['true']).optional(),
    misrouted: z.enum(['true']).optional(),
    mine: z.enum(['true']).optional(),
    conversationId: objectIdSchema.optional(),
    q: z.string().trim().max(120).optional(),
    from: riyadhDaySchema.optional(),
    to: riyadhDaySchema.optional(),
  })
  .strict();
export type ListCsTransfersQuery = z.infer<typeof listCsTransfersQuerySchema>;

// ---- Leads opened from a conversation [CS §6.8; DECISIONS §27 Q10] ------------------------------------
/** «تحديد نوع العميل: فرد، شركة، جهة حكومية، جمعية، مؤسسة» [CS §6.8] — setting `crm.leadEntityTypes`. */
export const DEFAULT_LEAD_ENTITY_TYPES = ['فرد', 'شركة', 'جهة حكومية', 'جمعية', 'مؤسسة'];
export const createCsLeadSchema = z
  .object({
    targetDepartment: z.enum(['sales', 'sustainability']),
    customerName: z.string().trim().min(2).max(200),
    contactName: z.string().trim().max(120).optional(),
    phone: phoneSchema.optional(),
    email: emailSchema.optional(),
    region: z.string().trim().max(80).optional(),
    city: z.string().trim().max(80).optional(),
    entityType: z.string().trim().max(60).optional(),
    interest: z.string().trim().min(2).max(500),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();
export type CreateCsLeadInput = z.infer<typeof createCsLeadSchema>;
export const listCsLeadsQuerySchema = z
  .object({ target: z.enum(['sales', 'sustainability']).optional(), open: z.enum(['true', 'false']).optional(), converted: z.enum(['true']).optional(), mine: z.enum(['true']).optional(), from: riyadhDaySchema.optional(), to: riyadhDaySchema.optional() })
  .strict();
export type ListCsLeadsQuery = z.infer<typeof listCsLeadsQuerySchema>;

// ---- Data shared with Customer Service [CS §6.6; DECISIONS §27 Q3] -----------------------------------
/** «تختار نوع المعلومة المطلوبة» [CS §6.6 step 3] — one policy line per kind. */
export const CS_SHARE_KINDS = ['basic', 'contract', 'contract_file', 'invoice', 'invoice_file', 'requests', 'weights', 'certificates', 'complaints', 'sales_log'] as const;
export type CsShareKind = (typeof CS_SHARE_KINDS)[number];
export const CS_SHARE_KIND_AR: Record<CsShareKind, string> = {
  basic: 'بيانات العميل الأساسية ووسائل التواصل',
  contract: 'العقد المتفق عليه',
  contract_file: 'ملف العقد الموقع ومرفقاته',
  invoice: 'آخر فاتورة وحالتها',
  invoice_file: 'ملف الفاتورة',
  requests: 'طلبات الجمع والزيارات الميدانية وحالة الخدمة',
  weights: 'الأوزان والكميات المسجلة',
  certificates: 'الشهادات والتقارير القابلة للمشاركة',
  complaints: 'الشكاوى والمشكلات السابقة وحالة معالجتها',
  sales_log: 'سجل تواصل المبيعات (التاريخ والوسيلة والموظف فقط)',
};
/** QA owner FLW-15 [DECISIONS §50]: how the customer file names a field visit Operations made on a Customer Service transfer. */
export const CS_FILE_TRANSFER_AR = 'تحويل من خدمة العملاء';
export const CS_SHARE_LEVELS = ['none', 'agent', 'manager'] as const;
export type CsShareLevel = (typeof CS_SHARE_LEVELS)[number];
export const csSharePolicySchema = z.record(z.enum(CS_SHARE_KINDS), z.object({ view: z.enum(CS_SHARE_LEVELS), send: z.enum(CS_SHARE_LEVELS) }).strict());
export type CsSharePolicy = Record<CsShareKind, { view: CsShareLevel; send: CsShareLevel }>;
/** The defaults the owner approved (DECISIONS §27 Q3). Tax and bank data and internal notes are on no kind at all. */
export const DEFAULT_CS_SHARE_POLICY: CsSharePolicy = {
  basic: { view: 'agent', send: 'none' },
  contract: { view: 'agent', send: 'none' },
  contract_file: { view: 'manager', send: 'manager' },
  invoice: { view: 'agent', send: 'none' },
  invoice_file: { view: 'manager', send: 'manager' },
  requests: { view: 'agent', send: 'none' },
  weights: { view: 'agent', send: 'none' },
  certificates: { view: 'agent', send: 'agent' },
  complaints: { view: 'agent', send: 'none' },
  sales_log: { view: 'agent', send: 'none' },
};
/** Kinds whose views are logged as sensitive (CS §6.6 «تسجيل عمليات الاطلاع»): contracts and invoices. */
export const CS_LOGGED_VIEW_KINDS: readonly CsShareKind[] = ['contract', 'contract_file', 'invoice', 'invoice_file'];
export const CS_SHARE_ACTIONS = ['view', 'download', 'send'] as const;
export const CS_SHARE_ACTION_AR: Record<(typeof CS_SHARE_ACTIONS)[number], string> = { view: 'اطلاع', download: 'تنزيل', send: 'إرسال' };

/** «إرسال المرفق للعميل عبر القناة المناسبة» [CS §6.6 step 5]. */
export const csShareSendSchema = z
  .object({
    kind: z.enum(['contract_file', 'invoice_file', 'certificates']),
    recordId: objectIdSchema,
    attachmentId: objectIdSchema,
    channel: z.enum(CS_CHANNELS),
    /** Email address or phone, as the customer gave it; masked in lists. */
    recipient: z.string().trim().min(3).max(200),
    conversationId: objectIdSchema.optional(),
    note: z.string().trim().max(2000).optional(),
  })
  .strict();
export type CsShareSendInput = z.infer<typeof csShareSendSchema>;
export const csShareDownloadSchema = z.object({ kind: z.enum(['contract_file', 'invoice_file', 'certificates']), recordId: objectIdSchema, attachmentId: objectIdSchema }).strict();
export const listCsShareLogQuerySchema = paginationSchema
  .extend({ customerId: objectIdSchema.optional(), action: z.enum(CS_SHARE_ACTIONS).optional(), mine: z.enum(['true']).optional(), from: riyadhDaySchema.optional(), to: riyadhDaySchema.optional() })
  .strict();
export type ListCsShareLogQuery = z.infer<typeof listCsShareLogQuerySchema>;

// ---- Email from a conversation [CS §6.4, §6.9] -----------------------------------------------------------
export const csEmailSchema = z
  .object({
    to: z.array(emailSchema).min(1).max(10),
    cc: z.array(emailSchema).max(10).default([]),
    subject: text(200),
    body: text(8000),
    /** Files of the conversation only; a contract, invoice or certificate goes through «إرسال للعميل» and its policy. */
    attachmentIds: z.array(objectIdSchema).max(10).default([]),
  })
  .strict();
export type CsEmailInput = z.infer<typeof csEmailSchema>;

// ---- Individuals and organizations [CS §6.2, §6.3, §6.13.1–2; DECISIONS §27 Q16] ------------------------
export const listCsCustomersQuerySchema = paginationSchema
  .extend({ kind: z.enum(CUSTOMER_KINDS).optional(), q: z.string().trim().max(120).optional(), region: z.string().trim().max(80).optional(), segment: z.string().trim().max(40).optional(), from: riyadhDaySchema.optional(), to: riyadhDaySchema.optional() })
  .strict();
export type ListCsCustomersQuery = z.infer<typeof listCsCustomersQuerySchema>;
export const setCsSegmentSchema = z.object({ segment: z.string().trim().max(40).nullable() }).strict();

// ---- C4: inactive customers, reactivation, KPIs, dashboard, reports [CS §6.2, §6.10, §6.11; Q8, Q17, Q18] ------
/** «ما يُعد نشاطاً» (DECISIONS §27 Q8): operational and commercial activity only — a call or a complaint is not. */
export const CS_ACTIVITY_KINDS = ['ops_completed', 'contract_visit', 'weights', 'invoice'] as const;
export type CsActivityKind = (typeof CS_ACTIVITY_KINDS)[number];
export const CS_ACTIVITY_KIND_AR: Record<CsActivityKind, string> = {
  ops_completed: 'استلام أو زيارة مكتملة لدى التشغيل',
  contract_visit: 'موعد تنفيذ عقد تم',
  weights: 'أوزان مسجلة للعميل',
  invoice: 'فاتورة صادرة',
};
export const CS_REACTIVATION_STATES = ['sent', 'answered'] as const;
export const CS_REACTIVATION_STATE_AR: Record<(typeof CS_REACTIVATION_STATES)[number], string> = { sent: 'مرسل إلى التسويق', answered: 'ردّ التسويق' };
export const listCsInactiveQuerySchema = paginationSchema
  .extend({ open: z.enum(['true', 'false']).default('true'), region: z.string().trim().max(80).optional(), segment: z.string().trim().max(40).optional(), since: riyadhDaySchema.optional(), reactivatedFrom: riyadhDaySchema.optional(), reactivatedTo: riyadhDaySchema.optional() })
  .strict();
export type ListCsInactiveQuery = z.infer<typeof listCsInactiveQuerySchema>;
export const createCsReactivationSchema = z
  .object({ region: z.string().trim().max(80).optional(), segment: z.string().trim().max(40).optional(), since: riyadhDaySchema.optional(), note: text(2000) })
  .strict();
export type CreateCsReactivationInput = z.infer<typeof createCsReactivationSchema>;
export const answerCsReactivationSchema = z.object({ campaignId: z.string().trim().min(1).max(40).optional(), note: text(2000) }).strict();

/** The ten KPIs of CS §6.11, in the spec's order. No target is seeded: the manager sets them as versions. */
export const CS_KPIS = [
  { code: 'cs.response_time', nameAr: 'متوسط زمن الاستجابة للعميل', unit: 'hours', direction: 'lower' },
  { code: 'cs.resolution_time', nameAr: 'متوسط زمن إغلاق الشكوى أو الطلب', unit: 'hours', direction: 'lower' },
  { code: 'cs.within_target', nameAr: 'نسبة الطلبات المغلقة ضمن المدة المستهدفة', unit: 'percent', direction: 'higher' },
  { code: 'cs.satisfaction', nameAr: 'نسبة رضا العملاء', unit: 'percent', direction: 'higher' },
  { code: 'cs.new_customers', nameAr: 'عدد العملاء الجدد شهرياً', unit: 'count', direction: 'higher' },
  { code: 'cs.leads_referred', nameAr: 'عدد العملاء المحتملين المحولين للمبيعات والتنمية', unit: 'count', direction: 'higher' },
  { code: 'cs.lead_conversion', nameAr: 'نسبة تحويل العملاء المحتملين إلى فرص فعلية', unit: 'percent', direction: 'higher' },
  { code: 'cs.reactivated', nameAr: 'عدد العملاء غير النشطين الذين تمت إعادة تنشيطهم', unit: 'count', direction: 'higher' },
  { code: 'cs.repeat_complaints', nameAr: 'عدد الشكاوى المتكررة', unit: 'count', direction: 'lower' },
  { code: 'cs.first_time_right', nameAr: 'نسبة الطلبات التي تم تحويلها للقسم الصحيح من أول مرة', unit: 'percent', direction: 'higher' },
] as const;
export type CsKpiCode = (typeof CS_KPIS)[number]['code'];
export const csPeriodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة YYYY-MM');
export const setCsTargetSchema = z
  .object(
    {
      kpiCode: z.enum(CS_KPIS.map((k) => k.code) as [CsKpiCode, ...CsKpiCode[]], { errorMap: () => ({ message: 'اختر مؤشراً من مؤشرات خدمة العملاء' }) }),
      period: z.string(requiredAr('اختر الشهر', 'الشهر بصيغة YYYY-MM')).regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة YYYY-MM'),
      value: z.number(requiredAr('القيمة مطلوبة', 'القيمة رقم')).min(0, 'القيمة لا تكون سالبة').max(1_000_000, 'القيمة كبيرة جداً'),
      reason: z.string(requiredAr('السبب نص')).trim().max(1000, 'السبب لا يتجاوز 1000 حرف').optional(),
    },
    requiredAr('بيانات المستهدف مطلوبة'),
  )
  .strict('حقل غير معروف في المستهدف');
export type SetCsTargetInput = z.infer<typeof setCsTargetSchema>;
export const csDashboardQuerySchema = z.object({ period: csPeriodSchema.optional() }).strict();
/** The dashboard's weekday × hour heatmap [DECISIONS §45 Q23]: conversations by when they arrived, one channel or all. */
export const csHeatmapQuerySchema = z
  .object({ ...heatmapRangeShape, channel: z.enum(CS_CHANNELS).optional() })
  .superRefine(checkHeatmapRange);

/** «دعم تصدير التقارير بصيغتي Excel وPDF» [CS §6.12] — the nine reports of plan §7.4 (DECISIONS §27 Q17). */
export const CS_REPORTS = [
  { resource: 'cs.report.conversations', labelAr: 'تقرير المحادثات والطلبات حسب القناة والنوع والحالة والموظف' },
  { resource: 'cs.report.complaints', labelAr: 'تقرير الشكاوى وحالاتها' },
  { resource: 'cs.report.transfers', labelAr: 'تقرير الطلبات المحالة للأقسام' },
  { resource: 'cs.report.leads', labelAr: 'تقرير العملاء المحتملين المحالين' },
  { resource: 'cs.report.response_times', labelAr: 'تقرير أزمنة الاستجابة والمعالجة' },
  { resource: 'cs.report.satisfaction', labelAr: 'تقرير تقييم الخدمة ورضا العملاء' },
  { resource: 'cs.report.customers', labelAr: 'تقرير العملاء الجدد حسب النوع والشريحة' },
  { resource: 'cs.report.inactive_customers', labelAr: 'تقرير العملاء غير النشطين وإعادة التنشيط' },
  { resource: 'cs.report.share_log', labelAr: 'تقرير الاطلاع والتنزيل والإرسال' },
] as const;
export const csReportFiltersSchema = z.object({ from: riyadhDaySchema.optional(), to: riyadhDaySchema.optional(), channel: z.enum(CS_CHANNELS).optional(), type: z.enum(CS_CONVERSATION_TYPES).optional(), assignee: objectIdSchema.optional(), department: z.string().trim().max(40).optional() }).passthrough();
