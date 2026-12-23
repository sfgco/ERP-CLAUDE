import { z } from 'zod';
import { govBlank, govFlag, govId, govLimit, govNeed, govOptText, govPage, govText } from './governance';

/**
 * «المرفقات الإدارية المعتمدة» — the reviewer's note د of 2026-12-20 on Business Development [BD §1.7; GOV §2; DECISIONS §35
 * «BD-r part 2»]: one place shared by Governance and Business Development where the approved documents are uploaded, each
 * in one of five fixed categories, each read only by the employees of the departments it names (or «جميع الأقسام»), every
 * version kept and every upload and download logged. Governance's module owns the store; Business Development reaches it
 * through the same service with its own desk (port P1–P5 precedent, DECISIONS §35 Q1).
 */

/**
 * The five categories the reviewer named, then the two the coding policy adds («الإجراءات», «الأدلة» — POL-ADM-001,
 * DECISIONS §47 NUM2 G6) — a fixed list, stored as stable codes.
 */
export const APPROVED_ATTACHMENT_CATEGORIES = [
  'regulations',
  'policies',
  'bylaws',
  'financial_statements',
  'surveys',
  'procedures',
  'manuals',
] as const;
export type ApprovedAttachmentCategory = (typeof APPROVED_ATTACHMENT_CATEGORIES)[number];
export const APPROVED_ATTACHMENT_CATEGORY_AR: Record<ApprovedAttachmentCategory, string> = {
  regulations: 'اللوائح',
  policies: 'السياسات',
  bylaws: 'اللائحة الأساسية للجمعية',
  financial_statements: 'القوائم المالية',
  surveys: 'الاستبيانات',
  procedures: 'الإجراءات',
  manuals: 'الأدلة',
};

/**
 * The policy's classification of each category [POL-ADM-001 «جدول التصنيفات»; DECISIONS §47 NUM2 G6]: regulations and the
 * bylaws are «لائحة», then «سياسة», «إجراء», «دليل»; the financial statements and the surveys are outside the policy (no code).
 */
export const APPROVED_ATTACHMENT_CODING: Record<ApprovedAttachmentCategory, string | null> = {
  regulations: 'REG-DOC',
  bylaws: 'REG-DOC',
  policies: 'POL-DOC',
  procedures: 'PRO-DOC',
  manuals: 'MAN-DOC',
  financial_statements: null,
  surveys: null,
};

/** Who reads an attachment: every department, or the departments named. */
export const APPROVED_ATTACHMENT_AUDIENCES = ['all', 'departments'] as const;
export type ApprovedAttachmentAudience = (typeof APPROVED_ATTACHMENT_AUDIENCES)[number];
export const APPROVED_ATTACHMENT_ALL_AR = 'جميع الأقسام';

/** The place's own history — appended, never changed (golden rule 3). */
export const APPROVED_ATTACHMENT_EVENTS = [
  'created',
  'version_added',
  'amended',
  'audience_changed',
  'downloaded',
  'archived',
] as const;
export type ApprovedAttachmentEvent = (typeof APPROVED_ATTACHMENT_EVENTS)[number];
export const APPROVED_ATTACHMENT_EVENT_AR: Record<ApprovedAttachmentEvent, string> = {
  created: 'رفع المرفق',
  version_added: 'رفع إصدار جديد',
  amended: 'إصدار معدّل برقم جديد',
  audience_changed: 'تعديل الأقسام',
  downloaded: 'تنزيل',
  archived: 'أرشفة',
};

const category = z.enum(APPROVED_ATTACHMENT_CATEGORIES, {
  errorMap: () => ({
    message:
      'اختر التصنيف: اللوائح أو السياسات أو اللائحة الأساسية للجمعية أو القوائم المالية أو الاستبيانات أو الإجراءات أو الأدلة',
  }),
});
const audienceFields = {
  audience: z.enum(APPROVED_ATTACHMENT_AUDIENCES, {
    errorMap: () => ({ message: 'اختر الأقسام: قسم أو أكثر، أو جميع الأقسام' }),
  }),
  departmentIds: z
    .array(govId('إدارة غير صالحة'), govNeed('الأقسام قائمة'))
    .max(50, 'الأقسام لا تتجاوز 50')
    .default([]),
};
const audienceCheck = (
  v: { audience: ApprovedAttachmentAudience; departmentIds: string[] },
  ctx: z.RefinementCtx,
) => {
  if (v.audience === 'departments' && !v.departmentIds.length)
    ctx.addIssue({
      code: 'custom',
      path: ['departmentIds'],
      message: 'اختر قسمًا واحدًا على الأقل أو «جميع الأقسام»',
    });
};
const fileId = govId('أرفق الملف');
const note = govOptText(500, 'الملاحظة').optional();

export const approvedAttachmentInputSchema = z
  .object(
    {
      title: govText(
        'اسم المرفق مطلوب',
        3,
        200,
        'اسم المرفق لا يتجاوز 200 حرف',
        'اسم المرفق قصير: 3 أحرف على الأقل',
      ),
      category,
      ...audienceFields,
      fileId,
      note,
    },
    govNeed('بيانات المرفق مطلوبة'),
  )
  .superRefine(audienceCheck);
export type ApprovedAttachmentInput = z.infer<typeof approvedAttachmentInputSchema>;

/**
 * A new version [DECISIONS §47 NUM2 G7]: «تعديل جوهري» gives the document a new number linked to the original, and then its
 * reason (the note) is required; otherwise — a correction, a clearer copy — the number stays.
 */
export const approvedAttachmentVersionSchema = z
  .object({ fileId, note, substantive: z.boolean({ invalid_type_error: 'التعديل الجوهري نعم أو لا' }).default(false) }, govNeed('بيانات الإصدار مطلوبة'))
  .superRefine((v, ctx) => {
    if (v.substantive && (v.note ?? '').trim().length < 3)
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'اذكر سبب التعديل الجوهري في الملاحظة' });
  });
export type ApprovedAttachmentVersionInput = z.infer<typeof approvedAttachmentVersionSchema>;

export const approvedAttachmentAudienceSchema = z
  .object({ ...audienceFields, note }, govNeed('الأقسام مطلوبة'))
  .superRefine(audienceCheck);
export type ApprovedAttachmentAudienceInput = z.infer<typeof approvedAttachmentAudienceSchema>;

export const approvedAttachmentArchiveSchema = z.object(
  {
    reason: govText(
      'سبب الأرشفة مطلوب',
      3,
      500,
      'سبب الأرشفة لا يتجاوز 500 حرف',
      'سبب الأرشفة قصير: 3 أحرف على الأقل',
    ),
  },
  govNeed('سبب الأرشفة مطلوب'),
);

/** The list: a category (the page opens straight on one — `?category=policies`), a search, a department, the archive. */
export const approvedAttachmentListQuerySchema = z.object({
  category: govBlank(category),
  q: govOptText(200, 'نص البحث').optional(),
  departmentId: govBlank(govId('الإدارة غير صالحة')),
  archived: govFlag,
  page: govPage,
  limit: govLimit,
});
export type ApprovedAttachmentListQuery = z.infer<typeof approvedAttachmentListQuerySchema>;

export const approvedAttachmentLogQuerySchema = z.object({
  category: govBlank(category),
  page: govPage,
  limit: govLimit,
});
export type ApprovedAttachmentLogQuery = z.infer<typeof approvedAttachmentLogQuerySchema>;
