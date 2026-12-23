import { z } from 'zod';
import { objectIdSchema, riyadhDaySchema } from './schemas/common';

/**
 * «الترميز» — the cooperative's official document-coding policy POL-ADM-001 [DECISIONS §47]. A document approved for good
 * gets one official number `TYPE-CLASS-YYYY-NNN` from the system, never typed by hand and never changed; one series per
 * (type-classification, Gregorian year in Asia/Riyadh), starting at 001 every year. The operational record numbers
 * (`PREFIX-YYYY-#####`) are not in the policy's scope and stay as they are (C2).
 */

/** A classification's code: three capital letters of the type, a hyphen, three of the classification (`CTR-SRV`). */
export const CODING_CODE_PATTERN = /^[A-Z]{3}-[A-Z]{3}$/;
/** One part of a code: the type (`CTR`) or the classification (`SRV`). */
export const CODING_PART_PATTERN = /^[A-Z]{3}$/;
/** An issued number: the classification's code, the year, the serial of at least three digits (`CTR-SRV-2026-001`). */
export const CODING_NUMBER_PATTERN = /^[A-Z]{3}-[A-Z]{3}-\d{4}-\d{3,}$/;

/** `TYPE-CLASS-YYYY-NNN`: the serial zero-padded to three digits, longer past 999 [POL-ADM-001 «الصيغة»]. */
export function formatDocumentCode(classification: string, year: number, seq: number): string {
  return `${classification}-${year}-${String(seq).padStart(3, '0')}`;
}

/** The counter of one series: one per classification and Gregorian year (Riyadh) — in the platform's `Counter` collection. */
export const codingCounterKey = (classification: string, year: number) => `CODE:${classification}:${year}`;

/**
 * The incoming register's series [POL-ADM-001 control 8; DECISIONS §47 C7]: an incoming document takes an internal
 * registration number of «إشعار استلام», and keeps the sender's own number beside it.
 */
export const CODING_INCOMING_CLASSIFICATION = 'NTC-REC';

/**
 * The 26 codes of the policy's table, as written [DECISIONS §47 «جدول التصنيفات»]. Seeded into the registry on every
 * start (an upsert that never overwrites what the registry already holds — a deactivation stays).
 */
export interface CodingSeedRow {
  code: string;
  groupAr: string;
  nameAr: string;
  nameEn: string;
}
export const CODING_SEED: readonly CodingSeedRow[] = [
  { code: 'CTR-SRV', groupAr: 'العقود', nameAr: 'خدمات', nameEn: 'Service Contracts' },
  { code: 'CTR-OPS', groupAr: 'العقود', nameAr: 'تشغيلي', nameEn: 'Operational Contracts' },
  { code: 'CTR-CSP', groupAr: 'العقود', nameAr: 'شراكة مجتمعية', nameEn: 'Community Partnership Contracts' },
  { code: 'CTR-SUP', groupAr: 'العقود', nameAr: 'توريد', nameEn: 'Supply Contracts' },
  { code: 'CTR-COO', groupAr: 'العقود', nameAr: 'تعاون', nameEn: 'Cooperation Agreements' },
  { code: 'CTR-MFG', groupAr: 'العقود', nameAr: 'تصنيع', nameEn: 'Manufacturing Contracts' },
  { code: 'CTR-INV', groupAr: 'العقود', nameAr: 'استثمار', nameEn: 'Investment Contracts' },
  { code: 'CTR-TRN', groupAr: 'العقود', nameAr: 'نقل', nameEn: 'Transportation Contracts' },
  { code: 'CTR-MNT', groupAr: 'العقود', nameAr: 'صيانة', nameEn: 'Maintenance Contracts' },
  { code: 'CTR-DST', groupAr: 'العقود', nameAr: 'إتلاف', nameEn: 'Destruction Contracts' },
  { code: 'CTR-CLN', groupAr: 'العقود', nameAr: 'نظافة', nameEn: 'Cleaning Contracts' },
  { code: 'LTR-OUT', groupAr: 'الخطابات', nameAr: 'صادر', nameEn: 'Outgoing Letters' },
  { code: 'NTC-REC', groupAr: 'الإشعارات', nameAr: 'استلام', nameEn: 'Receipt Notice' },
  { code: 'QTN-GEN', groupAr: 'عروض الأسعار', nameAr: 'عام', nameEn: 'General Quotation' },
  { code: 'RPT-MON', groupAr: 'التقارير', nameAr: 'شهري', nameEn: 'Monthly Report' },
  { code: 'RPT-QTR', groupAr: 'التقارير', nameAr: 'ربع سنوي', nameEn: 'Quarterly Report' },
  { code: 'RPT-ANN', groupAr: 'التقارير', nameAr: 'سنوي', nameEn: 'Annual Report' },
  { code: 'CRT-CMP', groupAr: 'الشهادات', nameAr: 'إنجاز', nameEn: 'Completion Certificate' },
  { code: 'MOU-GEN', groupAr: 'المذكرات', nameAr: 'تفاهم', nameEn: 'Memorandum of Understanding' },
  { code: 'MOU-COO', groupAr: 'المذكرات', nameAr: 'تعاون', nameEn: 'Memorandum of Cooperation' },
  { code: 'MIN-MTG', groupAr: 'المحاضر', nameAr: 'اجتماعات', nameEn: 'Meeting Minutes' },
  { code: 'CIR-ADM', groupAr: 'التعاميم', nameAr: 'إدارية', nameEn: 'Administrative Circular' },
  { code: 'POL-DOC', groupAr: 'المستندات', nameAr: 'سياسة', nameEn: 'Policy' },
  { code: 'REG-DOC', groupAr: 'المستندات', nameAr: 'لائحة', nameEn: 'Regulation' },
  { code: 'PRO-DOC', groupAr: 'المستندات', nameAr: 'إجراء', nameEn: 'Procedure' },
  { code: 'MAN-DOC', groupAr: 'المستندات', nameAr: 'دليل', nameEn: 'Manual' },
];

// ---- The state of an issued number -------------------------------------------------------------------------------
/**
 * `approved` — issued at final approval, the document's live number; `cancelled` — the document was cancelled and keeps
 * its number with the reason (control 5); `superseded` — a substantive amendment took a new number linked to it
 * (control 6; DECISIONS §47 C5). A document has at most one live (`approved`) number.
 */
export const CODE_STATES = ['approved', 'cancelled', 'superseded'] as const;
export type CodeState = (typeof CODE_STATES)[number];
export const CODE_STATE_AR: Record<CodeState, string> = {
  approved: 'معتمد',
  cancelled: 'ملغي',
  superseded: 'مستبدل بإصدار معدّل',
};

/** The append-only history of a number. */
export const CODE_EVENT_TYPES = ['issued', 'incoming', 'amendment', 'superseded', 'cancelled'] as const;
export type CodeEventType = (typeof CODE_EVENT_TYPES)[number];
export const CODE_EVENT_AR: Record<CodeEventType, string> = {
  issued: 'إصدار الرقم عند الاعتماد النهائي',
  incoming: 'قيد مستند وارد',
  amendment: 'إصدار معدّل',
  superseded: 'استُبدل بإصدار معدّل',
  cancelled: 'إلغاء المستند مع الاحتفاظ برقمه',
};

// ---- What a module gives the service (NUM2) ------------------------------------------------------------------------
const text = (required: string, max: number, long: string) =>
  z.string({ required_error: required, invalid_type_error: required }).trim().min(1, required).max(max, long);

/** The owning module's kind key of the document (`gov.letter`, `sales.contract`, …). */
export const codingDocumentTypeSchema = z
  .string({
    required_error: 'نوع المستند في النظام مطلوب',
    invalid_type_error: 'نوع المستند في النظام مطلوب',
  })
  .regex(/^[a-z][a-zA-Z0-9]*(?:[._-][a-zA-Z0-9]+)*$/, 'نوع المستند في النظام غير صالح')
  .max(60, 'نوع المستند في النظام لا يتجاوز 60 حرفاً');
/** A page of the app (`/governance/letters/…`): never another site. */
export const codingLinkSchema = z
  .string({ required_error: 'رابط المستند مطلوب', invalid_type_error: 'رابط المستند مطلوب' })
  .trim()
  .max(300, 'رابط المستند لا يتجاوز 300 حرف')
  .regex(/^\/(?![/\\])\S*$/, 'رابط المستند صفحة داخل النظام تبدأ بـ «/»');

const documentFields = {
  documentType: codingDocumentTypeSchema,
  documentId: text('معرّف المستند مطلوب', 64, 'معرّف المستند لا يتجاوز 64 حرفاً'),
  title: text('عنوان المستند مطلوب', 300, 'عنوان المستند لا يتجاوز 300 حرف'),
  departmentId: objectIdSchema,
  link: codingLinkSchema,
};

/**
 * `issueCode`'s input. Strict: no number, serial, year or code is ever accepted from a caller (controls 1, 2) — an
 * unknown key is refused.
 */
export const issueCodeInputSchema = z
  .object({
    classification: z
      .string({ required_error: 'التصنيف مطلوب', invalid_type_error: 'التصنيف مطلوب' })
      .regex(CODING_CODE_PATTERN, 'رمز التصنيف بصيغة XXX-XXX'),
    ...documentFields,
  })
  .strict('لا يُقبل رقم أو حقل غير معروف: النظام هو المرجع الوحيد للأرقام');
export type IssueCodeInput = z.infer<typeof issueCodeInputSchema>;

/** `issueAmendedCode`'s input: the reason, and what changed about the document (by default the original's). */
export const amendCodeInputSchema = z
  .object({
    reason: text('سبب التعديل الجوهري مطلوب', 500, 'سبب التعديل لا يتجاوز 500 حرف'),
    documentType: codingDocumentTypeSchema.optional(),
    documentId: documentFields.documentId.optional(),
    title: documentFields.title.optional(),
    departmentId: objectIdSchema.optional(),
    link: codingLinkSchema.optional(),
  })
  .strict('لا يُقبل رقم أو حقل غير معروف: النظام هو المرجع الوحيد للأرقام');
export type AmendCodeInput = z.infer<typeof amendCodeInputSchema>;

/** `registerIncoming`'s input: the document, and the sender's own number and name (control 8). */
export const registerIncomingInputSchema = z
  .object({
    ...documentFields,
    originalNumber: text('رقم المستند لدى الجهة المرسلة مطلوب', 100, 'الرقم الأصلي لا يتجاوز 100 حرف'),
    senderName: text('اسم الجهة المرسلة مطلوب', 200, 'اسم الجهة المرسلة لا يتجاوز 200 حرف'),
  })
  .strict('لا يُقبل رقم أو حقل غير معروف: النظام هو المرجع الوحيد للأرقام');
export type RegisterIncomingInput = z.infer<typeof registerIncomingInputSchema>;

export const cancelReasonSchema = text('سبب الإلغاء مطلوب', 500, 'سبب الإلغاء لا يتجاوز 500 حرف');

// ---- The registry screen «الترميز» ----------------------------------------------------------------------------------
const part = (required: string) =>
  z
    .string({ required_error: required, invalid_type_error: required })
    .trim()
    .toUpperCase()
    .regex(CODING_PART_PATTERN, `${required}: ثلاثة أحرف إنجليزية`);

/** A new classification, under a type the registry knows or a new one (then its group is required). */
export const addClassificationSchema = z
  .object({
    type: part('رمز النوع مطلوب'),
    classification: part('رمز التصنيف مطلوب'),
    nameAr: text('الاسم العربي مطلوب', 80, 'الاسم العربي لا يتجاوز 80 حرفاً'),
    nameEn: text('الاسم الإنجليزي مطلوب', 120, 'الاسم الإنجليزي لا يتجاوز 120 حرفاً'),
    /** The group of a new type («العقود», …); a known type keeps its own. */
    groupAr: z.string().trim().max(80, 'اسم المجموعة لا يتجاوز 80 حرفاً').optional(),
    /** The reference of «إدارة الجودة والتطوير»'s approval, when there is one. */
    approvalRef: z.string().trim().max(200, 'مرجع الموافقة لا يتجاوز 200 حرف').optional(),
  })
  .strict('حقل غير معروف');
export type AddClassificationInput = z.infer<typeof addClassificationSchema>;

/** A rename: the names only, never the code (DECISIONS §47 C9). */
export const renameClassificationSchema = z
  .object({
    nameAr: text('الاسم العربي مطلوب', 80, 'الاسم العربي لا يتجاوز 80 حرفاً').optional(),
    nameEn: text('الاسم الإنجليزي مطلوب', 120, 'الاسم الإنجليزي لا يتجاوز 120 حرفاً').optional(),
  })
  .strict('لا يُعدَّل رمز التصنيف؛ يُعدَّل الاسم فقط')
  .refine((v) => v.nameAr !== undefined || v.nameEn !== undefined, { message: 'لا يوجد ما يُعدَّل' });

export const deactivateClassificationSchema = z
  .object({ note: z.string().trim().max(300, 'الملاحظة لا تتجاوز 300 حرف').optional() })
  .strict('حقل غير معروف');

/** `coding.registryEditors`: the role codes that manage the registry (DECISIONS §47 C1) — never empty. */
export const codingRegistryEditorsSchema = z
  .array(
    z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]*$/, 'رمز دور غير صالح'),
    {
      invalid_type_error: 'قائمة الأدوار غير صالحة',
    },
  )
  .min(1, 'اختر دوراً واحداً على الأقل يدير التصنيفات')
  .max(20, 'عشرون دوراً على الأكثر');

/** «سجل الترميز»: the search. */
export const codingRegisterQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  type: z.string().trim().toUpperCase().regex(CODING_PART_PATTERN).optional().or(z.literal('')),
  classification: z.string().trim().toUpperCase().regex(CODING_CODE_PATTERN).optional().or(z.literal('')),
  departmentId: objectIdSchema.optional().or(z.literal('')),
  state: z.enum(CODE_STATES).optional().or(z.literal('')),
  from: riyadhDaySchema.optional().or(z.literal('')),
  to: riyadhDaySchema.optional().or(z.literal('')),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type CodingRegisterQuery = z.infer<typeof codingRegisterQuerySchema>;
