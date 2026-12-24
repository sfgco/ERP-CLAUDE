import { z } from 'zod';
import { isoDateSchema, objectIdSchema, zodMessages, partialAr } from './common';
import { FIN_PROJECT_REF_TYPES } from './finance';
import { SALES_SERVICE_TYPES } from './sales';

/**
 * Procurement [PRC; docs/PRC_PLAN.md; DECISIONS §31]. The purchase request of a department (PRC §2), Procurement's file
 * over every source that reaches it (the module's own request, a Sales request, a Marketing ticket — one file per source,
 * no number and no state of its own), and the inbox. Labels in «…» are the spec's own words.
 */

// ---- Lists ---------------------------------------------------------------------------------------------
const code = z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, 'الرمز بحروف لاتينية صغيرة وأرقام وشرطة سفلية');
/** «نوع الطلب: أجهزة، أدوات، مواد تشغيلية، خدمات، صيانة، أخرى» [PRC §2] — editable (Q4). */
export const prcRequestTypeSchema = z.object({ code, nameAr: z.string().trim().min(1, 'الاسم مطلوب').max(60, 'الاسم لا يتجاوز 60 حرفاً'), active: z.boolean().default(true) });
export type PrcRequestType = z.infer<typeof prcRequestTypeSchema>;
export const prcRequestTypesSchema = z
  .array(prcRequestTypeSchema)
  .min(1, 'نوع واحد على الأقل')
  .max(40, 'أربعون نوعاً على الأكثر')
  .refine((rows) => new Set(rows.map((r) => r.code)).size === rows.length, 'رمز مكرر');
export const DEFAULT_PRC_REQUEST_TYPES: PrcRequestType[] = [
  { code: 'devices', nameAr: 'أجهزة', active: true },
  { code: 'tools', nameAr: 'أدوات', active: true },
  { code: 'supplies', nameAr: 'مواد تشغيلية', active: true },
  { code: 'services', nameAr: 'خدمات', active: true },
  { code: 'maintenance', nameAr: 'صيانة', active: true },
  { code: 'other', nameAr: 'أخرى', active: true },
];
/** Units offered while typing a line — suggestions only; the unit stays free text (plan §3.10, «مؤقت»). */
export const DEFAULT_PRC_UNITS = ['قطعة', 'علبة', 'كرتون', 'كيلوجرام', 'طن', 'لتر', 'متر', 'خدمة', 'شهر'];

/** «الأولوية: عاجل، متوسط، منخفض» [PRC §2]. «عاجل» sorts and is reported; it skips no step (Q6). */
export const PRC_PRIORITIES = ['urgent', 'medium', 'low'] as const;
export type PrcPriority = (typeof PRC_PRIORITIES)[number];
export const PRC_PRIORITY_AR: Record<PrcPriority, string> = { urgent: 'عاجل', medium: 'متوسط', low: 'منخفض' };

// ---- The purchase request's states (plan §4.1; DECISIONS §31 Q20) -------------------------------------------
export const PRC_REQUEST_STATES = [
  'draft',
  'new',
  'under_review',
  'needs_info',
  'at_finance',
  'approved',
  'rejected',
  'awaiting_supply',
  'in_supply',
  'partially_received',
  'received',
  'cancelled',
] as const;
export type PrcRequestState = (typeof PRC_REQUEST_STATES)[number];
export const PRC_REQUEST_STATE_AR: Record<PrcRequestState, string> = {
  draft: 'مسودة',
  new: 'جديد',
  under_review: 'قيد المراجعة',
  needs_info: 'يحتاج استكمال بيانات',
  at_finance: 'بانتظار اعتماد المالية',
  approved: 'معتمد',
  rejected: 'مرفوض',
  awaiting_supply: 'بانتظار التوريد',
  in_supply: 'قيد التوريد',
  partially_received: 'استلام جزئي',
  received: 'تم الاستلام',
  cancelled: 'ملغي',
};
/** States the requesting department may still withdraw from (before Finance decides). */
export const PRC_WITHDRAWABLE_STATES: PrcRequestState[] = ['new', 'under_review', 'needs_info', 'at_finance'];

// ---- Sources and the phase Procurement sees -----------------------------------------------------------------
export const PRC_SOURCE_TYPES = ['prc_request', 'sales_request', 'mkt_ticket'] as const;
export type PrcSourceType = (typeof PRC_SOURCE_TYPES)[number];
export const PRC_SOURCE_AR: Record<PrcSourceType, string> = {
  prc_request: 'طلب شراء من قسم',
  sales_request: 'طلب خدمة من المبيعات',
  mkt_ticket: 'تذكرة مشتريات تسويقية',
};
/**
 * Where a source stands for Procurement, whatever its own workflow calls it — the one column the inbox filters on.
 * «لدى القسم المحيل»: the record went back to its own department (Sales completing data, Marketing confirming…).
 */
export const PRC_PHASES = ['new', 'review', 'needs_info', 'at_finance', 'approved', 'awaiting_supply', 'in_supply', 'partial', 'received', 'rejected', 'cancelled', 'elsewhere'] as const;
export type PrcPhase = (typeof PRC_PHASES)[number];
export const PRC_PHASE_AR: Record<PrcPhase, string> = {
  new: 'جديد',
  review: 'قيد المراجعة',
  needs_info: 'يحتاج استكمال بيانات',
  at_finance: 'بانتظار اعتماد المالية',
  approved: 'معتمد',
  awaiting_supply: 'بانتظار التوريد',
  in_supply: 'قيد التوريد',
  partial: 'استلام جزئي',
  received: 'تم الاستلام',
  rejected: 'مرفوض',
  cancelled: 'ملغي',
  elsewhere: 'لدى القسم المحيل',
};
/** Phases that still wait for something from Procurement or Finance. */
export const PRC_OPEN_PHASES: PrcPhase[] = ['new', 'review', 'needs_info', 'at_finance', 'approved', 'awaiting_supply', 'in_supply', 'partial'];

/** «سجل الإجراءات» labels — one per event type written on a request or on Procurement's file (plan §3.9). */
export const PRC_EVENT_AR: Record<string, string> = {
  created: 'إنشاء المسودة',
  updated: 'تعديل بيانات الطلب',
  deleted: 'حذف المسودة',
  send: 'إرسال إلى المشتريات',
  take: 'استلام الطلب للمراجعة',
  ask_department: 'طلب استكمال بيانات من القسم',
  answer: 'رد القسم على طلب الاستكمال',
  procurement_reject: 'رفض الطلب',
  withdraw: 'سحب الطلب',
  assigned: 'إسناد إلى موظف المشتريات',
  reassigned: 'تغيير موظف المشتريات',
  unassigned: 'إلغاء الإسناد',
  notes: 'ملاحظات المشتريات',
  files: 'إضافة مرفقات',
  source_action: 'إجراء على الطلب من صفحة المشتريات',
  // P2 [PRC §3, §4]: quotes, RFQs, the recommendation and Finance's decision.
  quote_added: 'إضافة عرض سعر',
  quote_corrected: 'تصحيح عرض سعر',
  quotes_adopted: 'استلام عروض مسجلة قبل وحدة المشتريات',
  recommended: 'التوصية بالعرض الأنسب',
  rfq_created: 'طلب عروض أسعار من الموردين',
  rfq_sent: 'إرسال طلب العروض (خارج النظام)',
  send_to_finance: 'تحويل إلى المالية للاعتماد',
  resubmit: 'إعادة الإرسال إلى المالية',
  finance_return: 'المالية تطلب استكمال البيانات',
  finance_approve: 'اعتماد المالية',
  cancel: 'إلغاء الطلب',
  issue_order: 'إصدار أمر الشراء',
  start_supply: 'قيد التوريد',
  receive_partial: 'استلام جزئي',
  receive_full: 'تم الاستلام',
  order_issued: 'إصدار أمر الشراء',
  order_amended: 'تعديل أمر الشراء',
  order_sent: 'إرسال أمر الشراء',
  order_cancelled: 'إلغاء أمر الشراء',
  supply_started: 'بدء التوريد',
  supply_state: 'حالة التوريد',
  receipt_recorded: 'تسجيل استلام',
  return_recorded: 'إرجاع إلى المورد',
  receipt_confirmed: 'تأكيد القسم للاستلام',
  source_not_updated: 'لم تتحدث حالة الطلب في قسمه — يُحدَّث من الوارد',
  // P4 [PRC §6; DECISIONS §31 Q13–Q16]
  invoice_raised: 'إعداد فاتورة مورد للمالية',
  invoice_sent: 'إرسال فاتورة المورد للمالية',
  invoice_answered: 'استكمال فاتورة المورد',
  invoice_linked: 'ربط طلب مالي بأمر الشراء',
  supplier_evaluated: 'تقييم المورد',
  finance_reject: 'رفض المالية',
};

/** «المدة المستهدفة» per stage, in business days [PRC §8; DECISIONS §31 Q17] — empty until the owner gives values. */
export const PRC_TARGET_STAGES = ['review', 'at_finance', 'supply'] as const;
export type PrcTargetStage = (typeof PRC_TARGET_STAGES)[number];
export const PRC_TARGET_STAGE_AR: Record<PrcTargetStage, string> = {
  review: 'من وصول الطلب إلى تحويله للمالية',
  at_finance: 'اعتماد المالية',
  supply: 'من إصدار أمر الشراء إلى الاستلام',
};
const stageDays = z.number(zodMessages(undefined, 'المدة رقم بالأيام')).int('المدة أيام كاملة').min(1, 'المدة يوم عمل واحد على الأقل').max(365, 'المدة لا تتجاوز 365 يوماً');
export const prcStageTargetsSchema = z
  .object({ review: stageDays, at_finance: stageDays, supply: stageDays })
  .apply(partialAr)
  .strict();
export type PrcStageTargets = z.infer<typeof prcStageTargetsSchema>;

/** A Procurement step offered on a file, with what it asks for (the Operations pattern). */
export const PRC_FIELD_KINDS = ['text', 'textarea', 'date', 'number', 'money', 'files', 'file', 'user', 'quote', 'party', 'select'] as const;
export type PrcFieldKind = (typeof PRC_FIELD_KINDS)[number];
export interface PrcActionField {
  key: string;
  kind: PrcFieldKind;
  labelAr: string;
  required: boolean;
  /** The choices of a `select` field (Finance's cost centres on the hand-over). */
  options?: { value: string; labelAr: string }[];
}
export interface PrcActionDescriptor {
  code: string;
  labelAr: string;
  requireReason: boolean;
  fields: PrcActionField[];
  /**
   * «رفع الطلب إلى المالية» [PRC §4]: the eight fields the hand-over carries, read from the recommendation and the
   * request — shown above the form so the sender sees what Finance will read.
   */
  handOver?: { labelAr: string; value: string }[];
}

// ---- Inputs ----------------------------------------------------------------------------------------------
const text = (max: number) => z.string().trim().max(max, `النص لا يتجاوز ${max} حرف`);
const halalas = z.number(zodMessages(undefined, 'المبلغ رقم')).int('المبلغ بالهللات عدد صحيح').min(0, 'المبلغ لا يكون سالباً').max(1_000_000_000_000, 'المبلغ كبير جداً');
/** «وصف الاحتياج» and «الكمية المطلوبة» per line [PRC §2]; several lines of one type (Q4). */
export const prcItemSchema = z
  .object({
    description: text(1000).min(3, 'صف الاحتياج'),
    quantity: z.number(zodMessages(undefined, 'الكمية رقم')).positive('الكمية أكبر من صفر').max(1_000_000, 'الكمية كبيرة جداً'),
    unit: text(40).min(1, 'اكتب الوحدة'),
    specifications: text(2000).optional(),
  })
  .strict();
export type PrcItemInput = z.infer<typeof prcItemSchema>;

/** The department's purchase request: every field may wait in a draft; «إرسال» checks them all (FIN §3 method). */
export const prcRequestInputSchema = z
  .object({
    /** The department raising it, when the manager manages several (or is a delegate of another). */
    departmentId: objectIdSchema.optional(),
    typeCode: code.optional(),
    items: z.array(prcItemSchema).max(50, 'خمسون سطراً على الأكثر').optional(),
    neededBy: isoDateSchema.nullable().optional(),
    priority: z.enum(PRC_PRIORITIES).optional(),
    attachmentIds: z.array(objectIdSchema).max(30, 'ثلاثون مرفقاً على الأكثر').optional(),
    /** «الميزانية التقديرية إن وجدت» — the requester's estimate, never counted as spending. */
    estimatedBudgetHalalas: halalas.nullable().optional(),
    projectRef: z.object({ type: z.enum(FIN_PROJECT_REF_TYPES), id: z.string().trim().min(1).max(40) }).nullable().optional(),
    notes: text(2000).optional(),
    /** R7 «طلب تعاون مع موردين» [SAL §5; DECISIONS §42 Q22–Q24]: the Sales service it serves — required for Sales. */
    salesServiceType: z.enum(SALES_SERVICE_TYPES).nullable().optional(),
    /** R7: the Sales request it serves, by its number (optional). */
    salesRequestNumber: z.string().trim().max(40).nullable().optional(),
  })
  .strict();
export type PrcRequestInput = z.infer<typeof prcRequestInputSchema>;
/** R7 [DECISIONS §42 Q23, Q24]: the request types each department may ask for (a department not listed asks for all). */
export const prcDepartmentRequestTypesSchema = z.record(z.string().trim().min(1).max(40), z.array(code).max(40));
export type PrcDepartmentRequestTypes = z.infer<typeof prcDepartmentRequestTypesSchema>;
/** The department whose purchase request names the Sales service it serves (SAL §5). */
export const PRC_SALES_SERVICE_DEPARTMENT = 'sales';

/** The department's steps on its own request page. */
export const PRC_REQUEST_DEPARTMENT_ACTIONS = ['send', 'answer', 'withdraw'] as const;
export const prcRequestActionSchema = z
  .object({
    action: z.enum(PRC_REQUEST_DEPARTMENT_ACTIONS),
    reason: text(1000).optional(),
    note: text(2000).optional(),
    /** Files sent with an answer to «يحتاج استكمال بيانات». */
    attachmentIds: z.array(objectIdSchema).max(20).optional(),
  })
  .strict();
export type PrcRequestActionInput = z.infer<typeof prcRequestActionSchema>;

const flag = z.enum(['true']).optional();
export const prcRequestListQuerySchema = z
  .object({
    state: z.enum(PRC_REQUEST_STATES).optional(),
    departmentId: objectIdSchema.optional(),
    typeCode: code.optional(),
    priority: z.enum(PRC_PRIORITIES).optional(),
    /** P5: the department's own figures open its list with several states, Finance's decision, or an invoice sent. */
    states: z
      .string()
      .trim()
      .max(200)
      .refine((v) => v.split(',').every((x) => (PRC_REQUEST_STATES as readonly string[]).includes(x)), 'حالة غير معروفة')
      .optional(),
    decision: z.enum(['approved', 'rejected']).optional(),
    invoiced: flag,
    q: text(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(25),
  })
  .strict();
export type PrcRequestListQuery = z.infer<typeof prcRequestListQuerySchema>;

// ---- The inbox over every source ------------------------------------------------------------------------
export const prcCaseListQuerySchema = z
  .object({
    source: z.enum(PRC_SOURCE_TYPES).optional(),
    phase: z.enum(PRC_PHASES).optional(),
    department: z.string().trim().max(40).optional(),
    priority: z.enum(PRC_PRIORITIES).optional(),
    buyerUserId: objectIdSchema.optional(),
    /** P5: several phases at once — the dashboard's «المعلقة» and «لم يتم توريدها» open the inbox with them. */
    phases: z
      .string()
      .trim()
      .max(200)
      .refine((v) => v.split(',').every((x) => (PRC_PHASES as readonly string[]).includes(x)), 'مرحلة غير معروفة')
      .optional(),
    /** P5: Finance's decision on the file — «الطلبات المعتمدة والمرفوضة». */
    decision: z.enum(['approved', 'rejected']).optional(),
    open: flag,
    late: flag,
    mine: flag,
    unassigned: flag,
    q: text(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(25),
  })
  .strict();
export type PrcCaseListQuery = z.infer<typeof prcCaseListQuerySchema>;

/** Procurement's own fields on its file: the buyer (a reason to change one), notes. */
export const prcCaseUpdateSchema = z
  .object({
    buyerUserId: objectIdSchema.nullable().optional(),
    notes: text(3000).optional(),
    reason: text(500).optional(),
  })
  .strict();
export type PrcCaseUpdateInput = z.infer<typeof prcCaseUpdateSchema>;

export const prcCaseActionSchema = z
  .object({
    action: z.string().trim().min(1).max(60),
    reason: text(1000).optional(),
    note: text(2000).optional(),
    values: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export type PrcCaseActionInput = z.infer<typeof prcCaseActionSchema>;

export const prcSettingSchema = z.object({ value: z.unknown().optional() }).strict();
