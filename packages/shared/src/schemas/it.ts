import { z } from 'zod';
import { calendarDaySchema, objectIdSchema, zodMessages } from './common';

/**
 * IT module [IT §7; docs/IT_PLAN.md; DECISIONS §32]. it1: the IT inbox over the records that already carry IT's work —
 * the portal ticket addressed to «التقنية» (the IT request itself, no second number), Customer Service transfers to IT
 * and the IT step of an end of service — each kept by its own module and reached through a port (Q1).
 */

// ---- Required values say what is missing, in Arabic (the owner's walk 2026-12-07, point 1) ------------------------
/**
 * The message of a required value when it is missing (zod's «Required») or of the wrong kind («Expected string,
 * received null»): the field's own Arabic words, so the headline of a refused write is its first field's message
 * (core `headlineOf`). `typeMessage` when the wrong kind deserves other words (an amount typed as text).
 */
export const itNeed = (message: string, typeMessage = message) => zodMessages(message, typeMessage);
/** A required id of the database with the words of the thing to choose («اختر المورد»). */
export const itId = (message: string) => z.string(itNeed(message)).regex(/^[a-f\d]{24}$/i, 'معرّف غير صالح');
/** A required day `YYYY-MM-DD` with the words of the day («تاريخ البداية مطلوب»). */
export const itDay = (message = 'التاريخ مطلوب') => calendarDaySchema('التاريخ بصيغة سنة-شهر-يوم', itNeed(message));
/** A required amount in halalas. */
export const itHalalas = (message = 'المبلغ مطلوب') =>
  z.number(itNeed(message, 'المبلغ رقم')).int('المبلغ بالهللات عدد صحيح').min(0, 'المبلغ لا يكون سالباً').max(10_000_000_000, 'المبلغ أكبر من المسموح');
/** A required text with its minimum and maximum, each with its Arabic words. */
export const itText = (message: string, min: number, max: number, maxMessage = `لا يتجاوز ${max} حرف`) => z.string(itNeed(message)).trim().min(min, message).max(max, maxMessage);
/** An optional text: the wrong kind is still said in Arabic. */
export const itOptText = (max: number, label: string) => z.string(itNeed(`${label} نص`)).trim().max(max, `${label} لا يتجاوز ${max} حرف`);
/** The IT code lists: a code of small English letters. */
export const itCode = (message = 'الرمز مطلوب') => z.string(itNeed(message)).trim().regex(/^[a-z0-9_]{2,40}$/, 'الرمز حروف إنجليزية صغيرة وأرقام وشرطة سفلية');

// ---- Sources of the IT inbox (plan §2.2) -------------------------------------------------------------------
export const IT_SOURCE_TYPES = ['ticket', 'cs_transfer', 'offboarding'] as const;
export type ItSourceType = (typeof IT_SOURCE_TYPES)[number];
export const IT_SOURCE_AR: Record<ItSourceType, string> = {
  ticket: 'طلب موظف',
  cs_transfer: 'إحالة من خدمة العملاء',
  offboarding: 'إنهاء خدمة',
};

// ---- «حالة الطلب: جديد، قيد التنفيذ، مكتمل، متعثر» [IT §7.1; Q2] ------------------------------------------------
export const IT_STATUSES = ['new', 'in_progress', 'done', 'stalled'] as const;
export type ItStatus = (typeof IT_STATUSES)[number];
export const IT_STATUS_AR: Record<ItStatus, string> = { new: 'جديد', in_progress: 'قيد التنفيذ', done: 'مكتمل', stalled: 'متعثر' };
export const IT_OPEN_STATUSES: ItStatus[] = ['new', 'in_progress', 'stalled'];

/**
 * The ticket keeps its states (DECISIONS §8, §16); IT's screens show IT §7.1's four words over them (Q2) with the
 * ticket's own state beside: «جديد» = جديدة / قيد المراجعة · «قيد التنفيذ» = قيد المعالجة / بانتظار معلومات من الموظف /
 * معاد فتحها · «مكتمل» = تم الحل / بانتظار تأكيد مقدم الطلب / مغلقة · «متعثر» = متعثر.
 */
export const IT_TICKET_STATUS: Record<string, ItStatus> = {
  new: 'new',
  under_review: 'new',
  in_progress: 'in_progress',
  waiting_requester: 'in_progress',
  reopened: 'in_progress',
  resolved: 'done',
  awaiting_confirmation: 'done',
  closed: 'done',
  stalled: 'stalled',
};
export const itStatusOfTicket = (state: string): ItStatus => IT_TICKET_STATUS[state] ?? 'new';
/** A Customer Service transfer (CS §6.7): «جديد» until the department starts; done once it answered or sent it back. */
export function itStatusOfTransfer(state: string): ItStatus {
  if (state === 'new') return 'new';
  if (state === 'in_progress' || state === 'awaiting_reply') return 'in_progress';
  return 'done';
}
/** The IT step of an end of service (HR §3.10.6): «جديد» until IT confirms the accounts are closed. */
export const itStatusOfOffboarding = (confirmed: boolean): ItStatus => (confirmed ? 'done' : 'new');

// ---- «الأولوية: عاجل، مرتفع، متوسط، منخفض» [IT §7.1] -----------------------------------------------------------
export const IT_PRIORITIES = ['urgent', 'high', 'medium', 'low'] as const;
export type ItPriority = (typeof IT_PRIORITIES)[number];
export const IT_PRIORITY_AR: Record<ItPriority, string> = { urgent: 'عاجل', high: 'مرتفع', medium: 'متوسط', low: 'منخفض' };

/** «نوع الطلب: عطل، صلاحية، جهاز، شبكة، برنامج» [IT §7.1] — the ticket's `fields.itType` (DECISIONS §16). */
export const IT_REQUEST_TYPES = ['fault', 'access', 'device', 'network', 'software'] as const;
export type ItRequestType = (typeof IT_REQUEST_TYPES)[number];
export const IT_REQUEST_TYPE_AR: Record<ItRequestType, string> = { fault: 'عطل', access: 'صلاحية', device: 'جهاز', network: 'شبكة', software: 'برنامج' };

// ---- Settings (plan §3.11) -----------------------------------------------------------------------------
const hours = z
  .number(itNeed('عدد الساعات مطلوب', 'عدد الساعات رقم'))
  .int('عدد الساعات عدد صحيح')
  .min(1, 'ساعة واحدة على الأقل')
  .max(24 * 365, 'لا يتجاوز سنة');
/** «المدة المستهدفة لحل الطلب» per priority, hours from creation to «تم الحل» (Q3) — empty until the owner gives them. */
export const itTargetHoursSchema = z
  .object({ urgent: hours.nullable().optional(), high: hours.nullable().optional(), medium: hours.nullable().optional(), low: hours.nullable().optional() })
  .strict();
export type ItTargetHours = z.infer<typeof itTargetHoursSchema>;

/** The accounts IT closes when an employee leaves (Q31) — a provisional list the IT manager edits. */
export const itChecklistItemSchema = z
  .object({
    code: itCode(),
    labelAr: z.string(itNeed('الاسم مطلوب')).trim().min(2, 'الاسم حرفان على الأقل').max(80, 'الاسم لا يتجاوز 80 حرفاً'),
    active: z.boolean(itNeed('حدّد إن كان البند مفعّلاً')).default(true),
  })
  .strict();
export type ItChecklistItem = z.infer<typeof itChecklistItemSchema>;
export const itChecklistSchema = z
  .array(itChecklistItemSchema, itNeed('القائمة مطلوبة'))
  .max(30, 'ثلاثون بنداً على الأكثر')
  .refine((xs) => new Set(xs.map((x) => x.code)).size === xs.length, 'رمز مكرر في القائمة');
export const DEFAULT_IT_OFFBOARDING_CHECKLIST: ItChecklistItem[] = [
  { code: 'email', labelAr: 'البريد الإلكتروني', active: true },
  { code: 'system_account', labelAr: 'حساب النظام', active: true },
  { code: 'network_printers', labelAr: 'الشبكة والطابعات', active: true },
  { code: 'other_systems', labelAr: 'الأنظمة الأخرى', active: true },
];

// ---- The inbox ----------------------------------------------------------------------------------------
const flag = z
  .union([z.boolean(), z.enum(['true', 'false', ''])])
  .optional()
  .transform((v) => v === true || v === 'true');
export const itSupportListQuerySchema = z.object({
  source: z.enum(IT_SOURCE_TYPES).optional(),
  status: z.enum(IT_STATUSES).optional(),
  priority: z.enum(IT_PRIORITIES).optional(),
  type: z.string().trim().max(40).optional(),
  assigneeUserId: objectIdSchema.optional(),
  open: flag,
  late: flag,
  mine: flag,
  unassigned: flag,
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(25),
});
export type ItSupportListQuery = z.infer<typeof itSupportListQuerySchema>;

/** One IT step on a source, through the source's own workflow (Q1). The source decides which steps the caller has. */
export const itCaseActionSchema = z
  .object({
    action: itText('اختر الإجراء', 1, 40, 'الإجراء غير معروف'),
    reason: itOptText(2000, 'السبب').optional(),
    note: z.string(itNeed('الملاحظة نص')).trim().max(5000, 'الملاحظة لا تتجاوز 5000 حرف').optional(),
    values: z.record(z.string(), z.unknown(), itNeed('القيم غير صالحة')).default({}),
  })
  .strict();
export type ItCaseActionInput = z.infer<typeof itCaseActionSchema>;

/** IT's own file over a source: its notes and, for an end of service, the accounts closed (Q31). */
export const itCaseUpdateSchema = z
  .object({
    notes: z.string(itNeed('الملاحظات نص')).trim().max(5000, 'الملاحظات لا تتجاوز 5000 حرف').optional(),
    checklist: z
      .array(
        z
          .object({
            code: itText('رمز البند مطلوب', 1, 40, 'رمز البند لا يتجاوز 40 حرفاً'),
            done: z.boolean(itNeed('حدّد إن أُغلق الحساب')),
            note: z.string(itNeed('الملاحظة نص')).trim().max(500, 'الملاحظة لا تتجاوز 500 حرف').optional(),
          })
          .strict(),
        itNeed('قائمة الإغلاق غير صالحة'),
      )
      .max(30, 'ثلاثون بنداً على الأكثر')
      .optional(),
    /** The device(s) the request is about (it2) — «أكثر الأعطال» and the device's page read it. */
    assetIds: z.array(z.string(itNeed('معرّف الجهاز غير صحيح')).regex(/^[0-9a-f]{24}$/i, 'معرّف الجهاز غير صحيح'), itNeed('الأجهزة قائمة')).max(10, 'عشرة أجهزة على الأكثر').optional(),
    /** The system(s) it is about and the outage that produced it (it3) — «أكثر الأعطال» and the outage's page read them. */
    systemIds: z.array(z.string(itNeed('معرّف النظام غير صحيح')).regex(/^[0-9a-f]{24}$/i, 'معرّف النظام غير صحيح'), itNeed('الأنظمة قائمة')).max(5, 'خمسة أنظمة على الأكثر').optional(),
    outageId: z.string(itNeed('معرّف العطل غير صحيح')).regex(/^[0-9a-f]{24}$/i, 'معرّف العطل غير صحيح').nullable().optional(),
  })
  .strict();
export type ItCaseUpdateInput = z.infer<typeof itCaseUpdateSchema>;

export interface ItActionField {
  key: string;
  kind: 'text' | 'textarea' | 'user' | 'files' | 'boolean';
  labelAr: string;
  required: boolean;
}
export interface ItActionDescriptor {
  code: string;
  labelAr: string;
  requireReason: boolean;
  fields: ItActionField[];
}

export const IT_EVENT_AR: Record<string, string> = {
  notes: 'ملاحظات التقنية',
  checklist: 'قائمة إغلاق الحسابات',
  assets: 'الأجهزة المرتبطة',
  systems: 'الأنظمة المرتبطة',
  outage: 'العطل المرتبط',
  source_action: 'إجراء على السجل',
};

/** The IT manager's settings page (plan §3.11); later slices add their keys. */
export const IT_MANAGER_SETTINGS = [
  'it.support.targetHours',
  'it.offboarding.checklist',
  'it.assetTypes',
  'it.assets.warrantyAlertDays',
  'it.assets.preventiveIntervalDays',
  'it.assets.deviceRequestTypes',
  'it.assets.custodyAcknowledgmentAr',
  'it.subscriptions.kinds',
  'it.subscriptions.renewalAlertDays',
  'it.contracts.services',
  'it.contracts.renewalAlertDays',
  'it.systems.kinds',
  'it.outages.kinds',
  'it.infra.camerasOwnedByIt',
  'it.backups.expectedEveryDays',
  'it.accessReviews.everyDays',
] as const;
