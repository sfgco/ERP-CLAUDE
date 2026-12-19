import { z } from 'zod';
import { govBlank, govFlag, govId, govLimit, govNeed, govOptText, govPage, govText } from './governance';

/**
 * The one target store [GOV §1.4, §1.5; answer a; docs/GOV_PLAN.md §4.4, §8; DECISIONS §34 Q16–Q19]: Governance
 * distributes targets by year and period, department, site and classification; the department's manager may change his
 * own department's bounds with a reason; every save is an append-only version. Actuals are never typed: they are read
 * from the owning module when the target is read.
 */
export const TARGET_PERIOD_KINDS = ['monthly', 'quarterly', 'yearly'] as const;
export type TargetPeriodKind = (typeof TARGET_PERIOD_KINDS)[number];
export const TARGET_PERIOD_KIND_AR: Record<TargetPeriodKind, string> = { monthly: 'شهري', quarterly: 'ربع سنوي', yearly: 'سنوي' };
export const TARGET_CLASSIFICATION_KINDS = ['material', 'service', 'project'] as const;
export type TargetClassificationKind = (typeof TARGET_CLASSIFICATION_KINDS)[number];
export const TARGET_CLASSIFICATION_AR: Record<TargetClassificationKind, string> = { material: 'مادة', service: 'خدمة', project: 'مشروع' };
export const TARGET_DIRECTIONS = ['higher', 'lower'] as const;
export type TargetDirection = (typeof TARGET_DIRECTIONS)[number];
/** Units of a measure; money is halalas, weights kilograms, ratios basis points (CLAUDE.md "Language and locale"). */
export const TARGET_UNITS = ['halalas', 'kg', 'bp', 'percent', 'days', 'hours', 'count', 'halalas_per_ton'] as const;
export type TargetUnit = (typeof TARGET_UNITS)[number];
/**
 * A unit as the targets screen shows it (`gov.targets.units` in the web locale; a count, shown bare on screen, reads «عدد»
 * in a report column) [GOV §1.4; owner 2026-12-09].
 */
export const TARGET_UNIT_AR: Record<TargetUnit, string> = {
  halalas: 'ر.س',
  kg: 'كجم',
  bp: '٪',
  percent: '٪',
  days: 'يوم',
  hours: 'ساعة',
  count: 'عدد',
  halalas_per_ton: 'ر.س/طن',
};
/** Stored value → what a person reads: SAR for halalas, percent for basis points (the screen's `scale`). */
export const targetDisplayValue = (v: number, unit: string): number => (unit === 'halalas' || unit === 'halalas_per_ton' || unit === 'bp' ? v / 100 : v);
export const TARGET_STATUSES = ['below', 'achieved', 'exceeded', 'no_source', 'no_data'] as const;
export type TargetStatus = (typeof TARGET_STATUSES)[number];
export const TARGET_STATUS_AR: Record<TargetStatus, string> = {
  below: 'دون المستهدف',
  achieved: 'محقق',
  exceeded: 'متجاوز',
  no_source: 'لا يوجد مصدر للفعلي بهذا التفصيل',
  no_data: 'لا توجد بيانات فعلية بعد',
};
/** GOV-a [DECISIONS §44]: Operations is a source of measures too («ops»), its targets set by its manager in the one store. */
export const TARGET_SOURCES = ['governance', 'business_development', 'sales', 'cs', 'procurement', 'it', 'marketing', 'sustainability', 'ops'] as const;
export type TargetSource = (typeof TARGET_SOURCES)[number];
/** Who made a version: Governance, the department's manager (answer a), Business Development or a module's own role. */
export const TARGET_EDITOR_ROLES = ['governance', 'department_manager', 'business_development', 'module'] as const;
export type TargetEditorRole = (typeof TARGET_EDITOR_ROLES)[number];
export const TARGET_EDITOR_ROLE_AR: Record<TargetEditorRole, string> = {
  governance: 'الحوكمة والرقابة',
  department_manager: 'مدير الإدارة',
  business_development: 'تطوير الأعمال',
  module: 'الإدارة المالكة للمؤشر',
};

/** `YYYY-MM`, `YYYY-Qn` or `YYYY` by kind — the period a target covers. */
export function targetPeriodsOf(kind: TargetPeriodKind, year: number): string[] {
  if (kind === 'yearly') return [String(year)];
  if (kind === 'quarterly') return [1, 2, 3, 4].map((q) => `${year}-Q${q}`);
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
}
export function targetPeriodAr(period: string): string {
  const q = /^(\d{4})-Q([1-4])$/.exec(period);
  if (q) return `الربع ${['الأول', 'الثاني', 'الثالث', 'الرابع'][Number(q[2]) - 1]} ${q[1]}`;
  if (/^\d{4}$/.test(period)) return `سنة ${period}`;
  return period;
}

const numberIn = (label: string) =>
  z
    .number({ required_error: `${label} مطلوب`, invalid_type_error: `${label} رقم` })
    .finite(`${label} رقم`)
    .min(0, `${label} لا يقل عن صفر`)
    .max(1e13, `${label} أكبر من المسموح`);
const bound = (label: string) => z.preprocess((v) => (v === '' ? null : v), numberIn(label).nullable().optional());

/** «توزيع المستهدفات» — the fields Governance fills [GOV §1.4]. Values arrive in the measure's stored unit. */
export const targetInputSchema = z
  .object(
    {
      year: z.preprocess((v) => (v === undefined || v === null || v === '' ? undefined : Number(v)), z.number({ required_error: 'السنة مطلوبة', invalid_type_error: 'السنة رقم' }).int('السنة عدد صحيح').min(2020, 'السنة من 2020').max(2100, 'السنة حتى 2100')),
      periodKind: z.enum(TARGET_PERIOD_KINDS, { errorMap: () => ({ message: 'اختر الفترة: شهري أو ربع سنوي أو سنوي' }) }),
      period: z.string(govNeed('اختر الفترة')).regex(/^\d{4}(-Q[1-4]|-(0[1-9]|1[0-2]))?$/, 'اختر الفترة'),
      departmentId: govId('اختر الإدارة المسؤولة'),
      siteId: govBlank(govId('المنطقة غير صالحة')),
      classificationKind: govBlank(z.enum(TARGET_CLASSIFICATION_KINDS, { errorMap: () => ({ message: 'التصنيف مادة أو خدمة أو مشروع' }) })),
      classificationRef: govBlank(govText('اختر عنصر التصنيف', 1, 120)),
      measure: govText('اختر المؤشر', 1, 80),
      minValue: bound('الحد الأدنى'),
      maxValue: bound('الحد الأقصى'),
      developmentActions: govBlank(govOptText(5000, 'الإجراءات التطويرية')),
      reason: govBlank(govOptText(1000, 'سبب التعديل')),
    },
    govNeed('بيانات المستهدف مطلوبة'),
  )
  .superRefine((v, ctx) => {
    if ((v.minValue ?? null) === null && (v.maxValue ?? null) === null) ctx.addIssue({ code: 'custom', path: ['minValue'], message: 'أدخل الحد الأدنى أو الحد الأقصى' });
    if (v.minValue != null && v.maxValue != null && v.minValue > v.maxValue) ctx.addIssue({ code: 'custom', path: ['maxValue'], message: 'الحد الأقصى لا يقل عن الحد الأدنى' });
    if (v.classificationKind && !v.classificationRef) ctx.addIssue({ code: 'custom', path: ['classificationRef'], message: 'اختر عنصر التصنيف' });
    if (!v.classificationKind && v.classificationRef) ctx.addIssue({ code: 'custom', path: ['classificationKind'], message: 'اختر نوع التصنيف: مادة أو خدمة أو مشروع' });
    if (v.period && v.year && !targetPeriodsOf(v.periodKind ?? 'monthly', v.year).includes(v.period) && v.periodKind)
      ctx.addIssue({ code: 'custom', path: ['period'], message: 'الفترة لا تطابق السنة ونوع الفترة' });
  });
export type TargetInput = z.infer<typeof targetInputSchema>;

/** A change of an existing target: its bounds and actions only, with a reason (required from version 2). */
export const targetChangeSchema = z
  .object(
    {
      minValue: bound('الحد الأدنى'),
      maxValue: bound('الحد الأقصى'),
      developmentActions: govBlank(govOptText(5000, 'الإجراءات التطويرية')),
      reason: govText('اذكر سبب التعديل', 3, 1000, 'سبب التعديل لا يتجاوز 1000 حرف', 'سبب التعديل قصير: 3 أحرف على الأقل'),
      version: z.number({ required_error: 'رقم النسخة مطلوب', invalid_type_error: 'رقم النسخة رقم' }).int('رقم النسخة عدد صحيح').min(1, 'رقم النسخة من 1'),
    },
    govNeed('بيانات التعديل مطلوبة'),
  )
  .superRefine((v, ctx) => {
    if ((v.minValue ?? null) === null && (v.maxValue ?? null) === null) ctx.addIssue({ code: 'custom', path: ['minValue'], message: 'أدخل الحد الأدنى أو الحد الأقصى' });
    if (v.minValue != null && v.maxValue != null && v.minValue > v.maxValue) ctx.addIssue({ code: 'custom', path: ['maxValue'], message: 'الحد الأقصى لا يقل عن الحد الأدنى' });
  });
export type TargetChange = z.infer<typeof targetChangeSchema>;

export const targetListQuerySchema = z.object({
  year: govBlank(z.coerce.number({ invalid_type_error: 'السنة رقم' }).int('السنة عدد صحيح').min(2020, 'السنة من 2020').max(2100, 'السنة حتى 2100')),
  periodKind: govBlank(z.enum(TARGET_PERIOD_KINDS, { errorMap: () => ({ message: 'الفترة شهري أو ربع سنوي أو سنوي' }) })),
  period: govBlank(z.string().regex(/^\d{4}(-Q[1-4]|-(0[1-9]|1[0-2]))?$/, 'الفترة غير صالحة')),
  departmentId: govBlank(govId('الإدارة غير صالحة')),
  siteId: govBlank(govId('المنطقة غير صالحة')),
  measure: govBlank(z.string().max(80, 'المؤشر غير صالح')),
  status: govBlank(z.enum(TARGET_STATUSES, { errorMap: () => ({ message: 'حالة المستهدف غير معروفة' }) })),
  mine: govFlag,
  page: govPage,
  limit: govLimit,
});
export type TargetListQuery = z.infer<typeof targetListQuerySchema>;
