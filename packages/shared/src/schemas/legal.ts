import { z } from 'zod';
import { DEPARTMENT_NAMES_AR } from '../constants';
import { calendarDaySchema } from './common';

/**
 * Legal Affairs «الشؤون القانونية» [LEG; docs/LEGAL_PLAN.md; DECISIONS §33]. One request `LEG-YYYY-#####` carries every
 * email out, every reply in, every attachment and every version of its documents [LEG §1.3]. The section numbers §1–§3
 * are ours: the owner's PDF has none (docs/SPECS.md).
 */

// ---- Required values say what is missing, in Arabic (the rule of every module since the IT walk) -----------------
/** zod's «Required» and «Expected string, received null» in the field's own Arabic words. */
export const legalNeed = (message: string, typeMessage = message) => ({ required_error: message, invalid_type_error: typeMessage });
export const legalId = (message: string) => z.string(legalNeed(message)).regex(/^[a-f\d]{24}$/i, 'معرّف غير صالح');
/**
 * A required text: empty answers `message` («… مطلوب»); shorter than `min` answers its own short-text message (the owner's
 * walk 2026-12-07, point 5b: «x» is not «مطلوب», it is too short) [LEG §2; DECISIONS §33].
 */
export const legalText = (message: string, min: number, max: number, maxMessage = `لا يتجاوز ${max} حرف`, shortMessage = message) => {
  const base = z.string(legalNeed(message)).trim().min(1, message).max(max, maxMessage);
  return min > 1 ? base.refine((v) => v.length === 0 || v.length >= min, shortMessage) : base;
};
export const legalOptText = (max: number, label: string) => z.string(legalNeed(`${label} نص`)).trim().max(max, `${label} لا يتجاوز ${max} حرف`);
const legalDay = (label: string) => calendarDaySchema(`${label} بصيغة سنة-شهر-يوم`, legalNeed(`${label} بصيغة سنة-شهر-يوم`));
const legalFiles = () =>
  z.array(legalId('مرفق غير صالح'), legalNeed('المرفقات قائمة ملفات')).max(20, 'المرفقات لا تتجاوز 20 ملفاً').default([]);

// ---- The department and the four senders [LEG §1, §1.4; answers b, d] ---------------------------------------------
export const LEGAL_DEPARTMENT_CODE = 'legal';
/**
 * «حصر صلاحيات الإرسال والاستقبال والتعديل على إدارات الحوكمة، وتطوير الأعمال، والمالية، والموارد البشرية» [LEG §1.4].
 * The codes are a setting (Q5): `governance` and `business_development` exist in the demo seed only (answer b); HR adds
 * the real departments and the legal manager sets their codes.
 */
export const DEFAULT_LEGAL_SENDER_DEPARTMENT_CODES = ['governance', 'business_development', 'finance', 'hr'];
export const LEGAL_DEMO_DEPARTMENTS_AR: Record<string, string> = {
  legal: DEPARTMENT_NAMES_AR.legal,
  // An official department since the owner's prompt of 2026-12-08 (DEPARTMENT_CODES): one department, this code,
  // renamed «الحوكمة والرقابة»; Legal's seed upserts it by code and never makes a second one.
  governance: DEPARTMENT_NAMES_AR.governance,
  // An official department since bd-b1 (DECISIONS §35): the same code Legal's seed always used, its name from the one list.
  business_development: DEPARTMENT_NAMES_AR.business_development,
};
/** The four sending departments of the spec by name, for a saved code the org chart no longer holds (settings page). */
export const LEGAL_SENDER_DEFAULT_NAMES_AR: Record<string, string> = {
  governance: DEPARTMENT_NAMES_AR.governance,
  business_development: DEPARTMENT_NAMES_AR.business_development,
  finance: 'المالية',
  hr: 'الموارد البشرية',
};

// ---- «نوع الطلب» and «الأولوية» [LEG §2] -------------------------------------------------------------------------
export const LEGAL_REQUEST_TYPES = ['contract_review', 'consultation', 'contract_drafting', 'letter_review', 'other'] as const;
export type LegalRequestType = (typeof LEGAL_REQUEST_TYPES)[number];
export const LEGAL_REQUEST_TYPE_AR: Record<LegalRequestType, string> = {
  contract_review: 'مراجعة عقد',
  consultation: 'استشارة قانونية',
  contract_drafting: 'صياغة عقد',
  letter_review: 'مراجعة خطاب',
  other: 'أخرى',
};
export const LEGAL_PRIORITIES = ['normal', 'urgent'] as const;
export type LegalPriority = (typeof LEGAL_PRIORITIES)[number];
export const LEGAL_PRIORITY_AR: Record<LegalPriority, string> = { normal: 'عادي', urgent: 'عاجل' };

// ---- «حالة الطلب: مرسل – قيد المراجعة – يتطلب تعديلًا – مكتمل» [LEG §3] -------------------------------------------
export const LEGAL_STATES = ['sent', 'under_review', 'needs_changes', 'completed'] as const;
export type LegalState = (typeof LEGAL_STATES)[number];
export const LEGAL_STATE_AR: Record<LegalState, string> = {
  sent: 'مرسل',
  under_review: 'قيد المراجعة',
  needs_changes: 'يتطلب تعديلًا',
  completed: 'مكتمل',
};
export const LEGAL_OPEN_STATES: LegalState[] = ['sent', 'under_review', 'needs_changes'];

// ---- The correspondence [LEG §1.1–§1.3, §3 «الرد القانوني»] -----------------------------------------------------
export const LEGAL_MESSAGE_KINDS = ['request', 'resend', 'send_again', 'representative_reply', 'officer_reply'] as const;
export type LegalMessageKind = (typeof LEGAL_MESSAGE_KINDS)[number];
export const LEGAL_MESSAGE_KIND_AR: Record<LegalMessageKind, string> = {
  request: 'إرسال الطلب إلى الممثل القانوني',
  resend: 'إرسال النسخة المعدلة',
  send_again: 'إعادة إرسال البريد',
  representative_reply: 'رد الممثل القانوني',
  officer_reply: 'رد الموظف القانوني',
};
/** Delivery of a mail out; `received` for a reply in, `recorded` for the officer's reply inside the platform. */
export const LEGAL_DELIVERY = ['sent', 'queued', 'failed', 'no_recipient', 'received', 'recorded'] as const;
export type LegalDelivery = (typeof LEGAL_DELIVERY)[number];
export const LEGAL_DELIVERY_AR: Record<LegalDelivery, string> = {
  sent: 'أُرسل',
  queued: 'بانتظار ربط البريد',
  failed: 'تعذّر الإرسال',
  no_recipient: 'لم يُرسل: لا يوجد عنوان للممثل القانوني',
  received: 'وارد',
  recorded: 'مسجّل في المنصة',
};

// ---- The request's own log (append-only) -----------------------------------------------------------------------
export const LEGAL_EVENT_AR: Record<string, string> = {
  created: 'إرسال الطلب',
  mail_sent: 'أُرسل البريد إلى الممثل القانوني',
  mail_queued: 'البريد بانتظار ربط البريد',
  mail_failed: 'تعذّر إرسال البريد',
  mail_no_recipient: 'لم يُرسل البريد: لا يوجد عنوان للممثل القانوني',
  sent_again: 'إعادة إرسال البريد',
  review_started: 'بدء المراجعة',
  reply_received: 'وصول رد الممثل القانوني',
  reply_attached: 'إرفاق رد من «ردود غير مطابقة»',
  officer_replied: 'رد الموظف القانوني',
  changes_requested: 'يتطلب تعديلًا',
  completed: 'مكتمل',
  resent: 'تعديل وإعادة إرسال',
  no_reply_alert: 'تنبيه تأخر الرد القانوني',
};

// ---- «ردود غير مطابقة» [answer c] -------------------------------------------------------------------------------
export const LEGAL_INBOUND_MATCH = ['matched', 'unmatched', 'attached', 'discarded'] as const;
export type LegalInboundMatch = (typeof LEGAL_INBOUND_MATCH)[number];
export const LEGAL_INBOUND_MATCH_AR: Record<LegalInboundMatch, string> = {
  matched: 'مطابق',
  unmatched: 'غير مطابق',
  attached: 'أُرفق بطلب',
  discarded: 'مستبعد',
};
export const LEGAL_UNMATCHED_REASONS = ['unknown_sender', 'no_reference', 'unknown_request', 'token_mismatch'] as const;
export type LegalUnmatchedReason = (typeof LEGAL_UNMATCHED_REASONS)[number];
export const LEGAL_UNMATCHED_REASON_AR: Record<LegalUnmatchedReason, string> = {
  unknown_sender: 'المرسل ليس من عناوين الممثل القانوني',
  no_reference: 'لا تحمل الرسالة رقم الطلب ورمز الرد',
  unknown_request: 'رقم الطلب غير موجود',
  token_mismatch: 'رمز الرد لا يطابق الطلب',
};
/** The request number and the per-request reply token as they appear in a subject or a body [answer c]. */
export const LEGAL_NUMBER_PATTERN = /LEG-\d{4}-\d{5,}/i;
export const LEGAL_TOKEN_PATTERN = /\bR-[A-Z0-9]{8}\b/i;

// ---- Forms ---------------------------------------------------------------------------------------------------
/** «خانات إرسال الطلب القانوني» [LEG §2]: the number, department, name and date are the system's, never the body's. */
const requestFields = {
  type: z.enum(LEGAL_REQUEST_TYPES, { errorMap: () => ({ message: 'اختر نوع الطلب' }) }),
  typeOther: legalOptText(120, 'وصف النوع').optional(),
  title: legalText('عنوان الطلب مطلوب', 3, 200, 'عنوان الطلب لا يتجاوز 200 حرف', 'عنوان الطلب قصير: 3 أحرف على الأقل'),
  details: legalText('تفاصيل الطلب مطلوبة', 3, 20_000, 'تفاصيل الطلب لا تتجاوز 20000 حرف', 'تفاصيل الطلب قصيرة: 3 أحرف على الأقل'),
  priority: z.enum(LEGAL_PRIORITIES, { errorMap: () => ({ message: 'اختر الأولوية: عادي أو عاجل' }) }),
  attachmentIds: legalFiles(),
};
const otherNeedsWords = (v: { type?: string; typeOther?: string }, ctx: z.RefinementCtx) => {
  if (v.type === 'other' && !v.typeOther?.trim()) ctx.addIssue({ code: 'custom', path: ['typeOther'], message: 'اذكر نوع الطلب عند اختيار «أخرى»' });
};
export const legalRequestInputSchema = z.object(requestFields, legalNeed('بيانات الطلب مطلوبة')).superRefine(otherNeedsWords);
export type LegalRequestInput = z.infer<typeof legalRequestInputSchema>;

/** «تعديل وإعادة إرسال» [LEG §1.5, §3 «التعديلات» «إعادة الإرسال»]: the whole new version and what was changed. */
export const legalResendInputSchema = z
  .object({ ...requestFields, changeNote: legalText('اذكر التعديلات التي أُجريت', 3, 2000, 'وصف التعديلات لا يتجاوز 2000 حرف', 'وصف التعديلات قصير: 3 أحرف على الأقل') }, legalNeed('بيانات النسخة المعدلة مطلوبة'))
  .superRefine(otherNeedsWords);
export type LegalResendInput = z.infer<typeof legalResendInputSchema>;

/** The internal officer's reply inside the platform [answer a; Q16], optionally with the outcome. */
export const LEGAL_REPLY_OUTCOMES = ['none', 'needs_changes', 'completed'] as const;
export type LegalReplyOutcome = (typeof LEGAL_REPLY_OUTCOMES)[number];
export const legalReplyInputSchema = z.object(
  {
    body: legalText('نص الرد مطلوب', 3, 20_000, 'نص الرد لا يتجاوز 20000 حرف', 'نص الرد قصير: 3 أحرف على الأقل'),
    attachmentIds: legalFiles(),
    outcome: z.enum(LEGAL_REPLY_OUTCOMES, { errorMap: () => ({ message: 'اختر نتيجة الرد' }) }).default('none'),
  },
  legalNeed('بيانات الرد مطلوبة'),
);
export type LegalReplyInput = z.infer<typeof legalReplyInputSchema>;
/** «مكتمل» after a legal reply already arrived [Q10]: an optional closing note. */
export const legalCompleteInputSchema = z.object({ note: legalOptText(2000, 'الملاحظة').optional() }, legalNeed('بيانات الإكمال مطلوبة'));

/** The inbound port [answer c]: what any provider (or the dev simulator) hands over. */
export const legalInboundMailSchema = z.object(
  {
    from: z.string(legalNeed('عنوان المرسل مطلوب')).trim().toLowerCase().email('عنوان المرسل غير صحيح').max(200, 'عنوان المرسل لا يتجاوز 200 حرف'),
    subject: legalText('موضوع الرسالة مطلوب', 1, 500, 'موضوع الرسالة لا يتجاوز 500 حرف'),
    body: legalText('نص الرسالة مطلوب', 1, 50_000, 'نص الرسالة لا يتجاوز 50000 حرف'),
    attachmentIds: legalFiles(),
  },
  legalNeed('بيانات الرسالة مطلوبة'),
);
export type LegalInboundMailInput = z.infer<typeof legalInboundMailSchema>;
export const legalAttachInboundSchema = z.object(
  {
    requestNumber: z.string(legalNeed('رقم الطلب مطلوب')).trim().toUpperCase().regex(/^LEG-\d{4}-\d{5,}$/, 'رقم الطلب بصيغة LEG-2026-00001'),
    note: legalOptText(1000, 'الملاحظة').optional(),
  },
  legalNeed('بيانات الإرفاق مطلوبة'),
);
export const legalDiscardInboundSchema = z.object({ reason: legalText('اذكر سبب الاستبعاد', 3, 1000, 'السبب لا يتجاوز 1000 حرف', 'سبب الاستبعاد قصير: 3 أحرف على الأقل') }, legalNeed('بيانات الاستبعاد مطلوبة'));

// ---- Lists and search [LEG §1.8] -------------------------------------------------------------------------------
/** An empty filter is no filter: '' becomes undefined before the check (no zod union, whose error is English). */
const blank = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());
const flag = z
  .enum(['true', 'false', ''], { errorMap: () => ({ message: 'القيمة نعم أو لا' }) })
  .optional()
  .transform((v) => v === 'true');
export const legalListQuerySchema = z.object({
  q: legalOptText(200, 'نص البحث').optional(),
  number: legalOptText(30, 'رقم الطلب').optional(),
  departmentId: blank(legalId('القسم غير صالح')),
  type: blank(z.enum(LEGAL_REQUEST_TYPES, { errorMap: () => ({ message: 'نوع الطلب غير معروف' }) })),
  state: blank(z.enum(LEGAL_STATES, { errorMap: () => ({ message: 'حالة الطلب غير معروفة' }) })),
  priority: blank(z.enum(LEGAL_PRIORITIES, { errorMap: () => ({ message: 'الأولوية غير معروفة' }) })),
  from: blank(legalDay('من تاريخ')),
  to: blank(legalDay('إلى تاريخ')),
  open: flag,
  mine: flag,
  page: z.coerce.number({ invalid_type_error: 'رقم الصفحة رقم' }).int('رقم الصفحة عدد صحيح').min(1, 'رقم الصفحة من 1').default(1),
  limit: z.coerce.number({ invalid_type_error: 'عدد الصفوف رقم' }).int('عدد الصفوف عدد صحيح').min(1, 'عدد الصفوف من 1').max(100, 'عدد الصفوف حتى 100').default(25),
});
export type LegalListQuery = z.infer<typeof legalListQuerySchema>;

/** «سجل الطلبات القانونية» and «سجل المراسلات القانونية» [LEG §1.8; plan §7.3] on the core export builder (Legal only). */
export const LEGAL_REPORTS = [
  { resource: 'legal.report.requests', labelAr: 'سجل الطلبات القانونية' },
  { resource: 'legal.report.correspondence', labelAr: 'سجل المراسلات القانونية' },
] as const;
export const legalReportFiltersSchema = z.object({
  from: blank(legalDay('من تاريخ')),
  to: blank(legalDay('إلى تاريخ')),
  departmentId: blank(legalId('القسم غير صالح')),
  type: blank(z.enum(LEGAL_REQUEST_TYPES, { errorMap: () => ({ message: 'نوع الطلب غير معروف' }) })),
  state: blank(z.enum(LEGAL_STATES, { errorMap: () => ({ message: 'حالة الطلب غير معروفة' }) })),
});
export type LegalReportFilters = z.infer<typeof legalReportFiltersSchema>;

// ---- Settings (group «الشؤون القانونية») — every owner value ships empty [DECISIONS §33] -------------------------
export const legalEmailListSchema = z
  .array(z.string(legalNeed('العنوان نص')).trim().toLowerCase().email('عنوان بريد إلكتروني غير صحيح').max(200, 'العنوان لا يتجاوز 200 حرف'), legalNeed('القيمة قائمة عناوين'))
  .max(10, 'العناوين لا تتجاوز عشرة')
  .refine((xs) => new Set(xs).size === xs.length, 'عنوان مكرر');
/** '' (not set) or one address; a refine, not a union, so a wrong value answers in Arabic rather than zod's «Invalid input». */
export const legalMailboxAddressSchema = z
  .string(legalNeed('العنوان نص'))
  .trim()
  .toLowerCase()
  .max(200, 'العنوان لا يتجاوز 200 حرف')
  .refine((v) => v === '' || z.string().email().safeParse(v).success, 'عنوان بريد إلكتروني غير صحيح');
export const legalDepartmentCodesSchema = z
  .array(z.string(legalNeed('الرمز نص')).trim().regex(/^[a-z0-9_]{2,40}$/, 'رمز الإدارة حروف إنجليزية صغيرة وأرقام وشرطة سفلية'), legalNeed('القيمة قائمة رموز'))
  .min(1, 'اذكر إدارة واحدة على الأقل')
  .max(20, 'الإدارات لا تتجاوز عشرين')
  .refine((xs) => new Set(xs).size === xs.length, 'رمز مكرر');
export const legalMaxAttachmentMbSchema = z
  .number(legalNeed('الحد رقم'))
  .int('الحد عدد صحيح')
  .min(1, 'الحد ميغابايت واحد على الأقل')
  .max(25, 'الحد لا يتجاوز حد المنصة (25 ميغابايت)')
  .nullable();
export const legalNoReplyDaysSchema = z
  .object(
    {
      normal: z.number(legalNeed('عدد الأيام رقم')).int('عدد الأيام عدد صحيح').min(1, 'عدد الأيام من 1').max(365, 'عدد الأيام حتى 365').optional(),
      urgent: z.number(legalNeed('عدد الأيام رقم')).int('عدد الأيام عدد صحيح').min(1, 'عدد الأيام من 1').max(365, 'عدد الأيام حتى 365').optional(),
    },
    legalNeed('القيمة أيام لكل أولوية'),
  );
export type LegalNoReplyDays = z.infer<typeof legalNoReplyDaysSchema>;
