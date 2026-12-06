import { z } from 'zod';
import { objectIdSchema } from './common';

/**
 * IT it4 — «إدارة المشاريع» [IT §7.2] (docs/IT_PLAN.md §3.10, §4.3; DECISIONS §32 Q7–Q10). A project of IT with its
 * tasks in the one tasks store (`source.type = it_project`), its progress computed from them (a manual figure with a
 * reason allowed), its approved budget as information beside Finance's spend, its blockers, risks and requirements,
 * its tests and its deliverables approved by the executive («قبول الإدارة للمخرجات»).
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ بصيغة سنة-شهر-يوم');
const halalas = z.number({ invalid_type_error: 'المبلغ رقم' }).int('المبلغ بالهللات عدد صحيح').min(0, 'المبلغ لا يكون سالباً').max(10_000_000_000, 'المبلغ أكبر من المسموح');
const text = (max: number, label: string) => z.string().trim().max(max, `${label} لا يتجاوز ${max} حرف`);
const ids = (max: number, label: string) => z.array(objectIdSchema).max(max, `${label}: ${max} على الأكثر`).default([]);

/** Q10: the spec has none — MKT §7.1's words. */
export const IT_PROJECT_STATES = ['planned', 'in_progress', 'on_hold', 'completed', 'cancelled'] as const;
export type ItProjectState = (typeof IT_PROJECT_STATES)[number];
export const IT_PROJECT_STATE_AR: Record<ItProjectState, string> = {
  planned: 'مخطط',
  in_progress: 'قيد التنفيذ',
  on_hold: 'متوقف',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};
/** Who may move a project where (plan §4.3): «مكتمل» needs every deliverable approved; «ملغي» needs a reason. */
export const IT_PROJECT_TRANSITIONS: Record<ItProjectState, ItProjectState[]> = {
  planned: ['in_progress', 'on_hold', 'cancelled'],
  in_progress: ['on_hold', 'completed', 'cancelled'],
  on_hold: ['in_progress', 'cancelled'],
  completed: [],
  cancelled: [],
};

/** Q7: the project manager submits; the executive approves or returns with a reason. */
export const IT_DELIVERABLE_STATES = ['draft', 'submitted', 'approved', 'returned'] as const;
export type ItDeliverableState = (typeof IT_DELIVERABLE_STATES)[number];
export const IT_DELIVERABLE_STATE_AR: Record<ItDeliverableState, string> = {
  draft: 'قيد الإعداد',
  submitted: 'بانتظار الاعتماد',
  approved: 'معتمد',
  returned: 'مُعاد للتعديل',
};

/** «المعوقات»، «المخاطر»، «المتطلبات» — rows on the project, closed with a note, never deleted. */
export const IT_PROJECT_ITEM_KINDS = ['blocker', 'risk', 'requirement'] as const;
export type ItProjectItemKind = (typeof IT_PROJECT_ITEM_KINDS)[number];
export const IT_PROJECT_ITEM_KIND_AR: Record<ItProjectItemKind, string> = { blocker: 'معوق', risk: 'خطر', requirement: 'متطلب' };
/** The word for an open and a closed row of each kind. */
export const IT_PROJECT_ITEM_STATE_AR: Record<ItProjectItemKind, { open: string; closed: string }> = {
  blocker: { open: 'قائم', closed: 'تمت معالجته' },
  risk: { open: 'قائم', closed: 'زال' },
  requirement: { open: 'لم يتم توفيره', closed: 'تم توفيره' },
};

export const IT_TEST_RESULTS = ['passed', 'failed'] as const;
export type ItTestResult = (typeof IT_TEST_RESULTS)[number];
export const IT_TEST_RESULT_AR: Record<ItTestResult, string> = { passed: 'ناجح', failed: 'لم ينجح' };

const projectFields = {
  nameAr: z.string().trim().min(3, 'اسم المشروع مطلوب').max(200, 'الاسم لا يتجاوز 200 حرف'),
  description: z.string().trim().min(3, 'وصف المشروع والهدف منه مطلوب').max(5000, 'الوصف لا يتجاوز 5000 حرف'),
  /** «مدير المشروع / المسؤول عن التنفيذ» — a member of IT. */
  managerUserId: objectIdSchema,
  /** The department the project serves, when it serves one (information). */
  requestingDepartmentId: objectIdSchema.nullable().optional(),
  startDate: day,
  dueDate: day,
  /** «الميزانية / التكلفة المعتمدة» — information typed by the IT manager; spending is Finance's (Q9). */
  budgetHalalas: halalas.nullable().optional(),
  attachmentIds: ids(20, 'المرفقات'),
  notes: text(2000, 'الملاحظات').optional(),
};
export const itProjectInputSchema = z
  .object(projectFields)
  .strict()
  .refine((p) => p.startDate <= p.dueDate, { message: 'تاريخ التسليم بعد تاريخ البداية', path: ['dueDate'] });
export type ItProjectInput = z.infer<typeof itProjectInputSchema>;
export const itProjectUpdateSchema = z
  .object({
    nameAr: projectFields.nameAr.optional(),
    description: projectFields.description.optional(),
    managerUserId: objectIdSchema.optional(),
    requestingDepartmentId: objectIdSchema.nullable().optional(),
    startDate: day.optional(),
    dueDate: day.optional(),
    budgetHalalas: halalas.nullable().optional(),
    attachmentIds: z.array(objectIdSchema).max(20, 'المرفقات: 20 على الأكثر').optional(),
    notes: text(2000, 'الملاحظات').optional(),
  })
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: 'لا شيء لتعديله', path: ['nameAr'] });
export type ItProjectUpdateInput = z.infer<typeof itProjectUpdateSchema>;

export const itProjectStateSchema = z
  .object({ state: z.enum(IT_PROJECT_STATES, { errorMap: () => ({ message: 'الحالة غير معروفة' }) }), reason: text(1000, 'السبب').optional() })
  .strict()
  .refine((s) => s.state !== 'cancelled' || (s.reason ?? '').length >= 3, { message: 'سبب الإلغاء مطلوب', path: ['reason'] });
export type ItProjectStateInput = z.infer<typeof itProjectStateSchema>;

/** Q8: progress is computed from the tasks; a manual figure needs its reason; null goes back to the computed one. */
export const itProjectProgressSchema = z
  .object({
    manualPercent: z.number({ invalid_type_error: 'النسبة رقم' }).int('النسبة عدد صحيح').min(0, 'النسبة من 0 إلى 100').max(100, 'النسبة من 0 إلى 100').nullable(),
    reason: z.string().trim().min(3, 'سبب الإدخال اليدوي مطلوب').max(1000, 'السبب لا يتجاوز 1000 حرف'),
  })
  .strict();
export type ItProjectProgressInput = z.infer<typeof itProjectProgressSchema>;

export const itProjectItemInputSchema = z
  .object({
    kind: z.enum(IT_PROJECT_ITEM_KINDS, { errorMap: () => ({ message: 'النوع: معوق أو خطر أو متطلب' }) }),
    title: z.string().trim().min(3, 'الوصف مطلوب').max(300, 'الوصف لا يتجاوز 300 حرف'),
    /** For a risk: the likelihood and what would follow; for a blocker: its effect; for a requirement: from whom. */
    details: text(2000, 'التفاصيل').optional(),
  })
  .strict();
export type ItProjectItemInput = z.infer<typeof itProjectItemInputSchema>;
export const itProjectItemCloseSchema = z.object({ note: z.string().trim().min(3, 'اكتب ما تم').max(1000, 'الملاحظة لا تتجاوز 1000 حرف') }).strict();
export type ItProjectItemCloseInput = z.infer<typeof itProjectItemCloseSchema>;

/** «هل تم اختبار النظام قبل إطلاقه؟» — a test record (append-only). */
export const itProjectTestSchema = z
  .object({
    day,
    scope: z.string().trim().min(3, 'ما الذي اختُبر؟').max(500, 'النطاق لا يتجاوز 500 حرف'),
    result: z.enum(IT_TEST_RESULTS, { errorMap: () => ({ message: 'النتيجة: ناجح أو لم ينجح' }) }),
    notes: text(2000, 'الملاحظات').optional(),
    attachmentIds: ids(10, 'المرفقات'),
  })
  .strict();
export type ItProjectTestInput = z.infer<typeof itProjectTestSchema>;

/** «المخرجات / ما الذي سيتم تسليمه؟» */
export const itDeliverableInputSchema = z
  .object({
    title: z.string().trim().min(3, 'اسم المُخرج مطلوب').max(300, 'الاسم لا يتجاوز 300 حرف'),
    description: text(2000, 'الوصف').optional(),
    dueDate: day.nullable().optional(),
  })
  .strict();
export type ItDeliverableInput = z.infer<typeof itDeliverableInputSchema>;
/** Delivered for approval, with what was delivered (files). */
export const itDeliverableSubmitSchema = z.object({ note: text(1000, 'الملاحظة').optional(), attachmentIds: ids(10, 'المرفقات') }).strict();
export type ItDeliverableSubmitInput = z.infer<typeof itDeliverableSubmitSchema>;
/** «الاعتماد / قبول الإدارة للمخرجات»: approve, or return with a reason. */
export const itDeliverableDecisionSchema = z
  .object({ approve: z.boolean({ required_error: 'القرار مطلوب', invalid_type_error: 'القرار مطلوب' }), reason: text(1000, 'السبب').optional() })
  .strict()
  .refine((d) => d.approve || (d.reason ?? '').length >= 3, { message: 'سبب الإعادة مطلوب', path: ['reason'] });
export type ItDeliverableDecisionInput = z.infer<typeof itDeliverableDecisionSchema>;

export const itProjectListQuerySchema = z.object({
  state: z.enum(IT_PROJECT_STATES).optional(),
  q: z.string().trim().max(100).optional(),
  /** «هل المشروع يسير حسب الجدول الزمني؟» — only those off schedule. */
  offSchedule: z.enum(['true', 'false']).optional(),
});
