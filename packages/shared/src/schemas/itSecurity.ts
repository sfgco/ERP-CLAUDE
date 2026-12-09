import { z } from 'zod';
import { objectIdSchema } from './common';
import { itDay, itId, itNeed } from './it';

/**
 * IT it5 — «الأمن والصلاحيات / الوصول والنسخ الاحتياطي والحوادث» [IT §7.5], «التقارير ومؤشرات الأداء» [IT §7.5] and the
 * KPIs of IT §7.1, §7.2 and the §7.4 KPI table (docs/IT_PLAN.md §3.9, §7; DECISIONS §32 Q25–Q30). The owner's values —
 * backup frequency, review frequency, KPI targets — ship empty; nothing is «فائت» or below target on an empty rule.
 */
const day = itDay();
const note = (min: number, msg: string, max = 2000) => z.string(itNeed(msg)).trim().min(min, msg).max(max, `لا يتجاوز ${max} حرف`);
const optNote = (max: number, label: string) => z.string(itNeed(`${label} نص`)).trim().max(max, `${label} لا يتجاوز ${max} حرف`);

// ---- The register of vulnerabilities and incidents (Q25) -----------------------------------------------------------
export const IT_SEC_KINDS = ['vulnerability', 'incident'] as const;
export type ItSecKind = (typeof IT_SEC_KINDS)[number];
export const IT_SEC_KIND_AR: Record<ItSecKind, string> = { vulnerability: 'ثغرة أمنية', incident: 'حادثة أمنية' };
export const IT_SEC_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type ItSecSeverity = (typeof IT_SEC_SEVERITIES)[number];
export const IT_SEC_SEVERITY_AR: Record<ItSecSeverity, string> = { critical: 'حرجة', high: 'عالية', medium: 'متوسطة', low: 'منخفضة' };
export const IT_SEC_STATES = ['open', 'in_progress', 'closed'] as const;
export type ItSecState = (typeof IT_SEC_STATES)[number];
export const IT_SEC_STATE_AR: Record<ItSecState, string> = { open: 'مفتوحة', in_progress: 'قيد المعالجة', closed: 'مغلقة' };

export const itSecurityItemInputSchema = z
  .object({
    kind: z.enum(IT_SEC_KINDS, { errorMap: () => ({ message: 'النوع: ثغرة أمنية أو حادثة أمنية' }) }),
    title: note(3, 'العنوان مطلوب', 300),
    severity: z.enum(IT_SEC_SEVERITIES, { errorMap: () => ({ message: 'الخطورة: حرجة أو عالية أو متوسطة أو منخفضة' }) }),
    /** When and how it was found. */
    foundOn: itDay('تاريخ الاكتشاف مطلوب'),
    foundHow: note(3, 'كيف اكتُشفت؟', 1000),
    details: optNote(5000, 'التفاصيل').optional(),
    systemIds: z.array(objectIdSchema, itNeed('الأنظمة قائمة')).max(20, 'عشرون نظاماً على الأكثر').default([]),
    assetIds: z.array(objectIdSchema, itNeed('الأجهزة قائمة')).max(50, 'خمسون جهازاً على الأكثر').default([]),
    /** The IT member who follows it. */
    ownerUserId: itId('اختر من يتابعها من التقنية'),
  })
  .strict();
export type ItSecurityItemInput = z.infer<typeof itSecurityItemInputSchema>;

export const IT_SEC_ACTIONS = ['start', 'note', 'close', 'reopen'] as const;
export type ItSecAction = (typeof IT_SEC_ACTIONS)[number];
/** Closing needs what was done; reopening needs the reason; a note needs its text (plan §4.3). */
export const itSecurityActionSchema = z
  .object({
    action: z.enum(IT_SEC_ACTIONS, { errorMap: () => ({ message: 'اختر الإجراء: بدء المعالجة أو ملاحظة أو إغلاق أو إعادة فتح' }) }),
    note: optNote(2000, 'الملاحظة').optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const n = (v.note ?? '').length;
    if (v.action === 'close' && n < 3) ctx.addIssue({ code: 'custom', path: ['note'], message: 'اكتب ما الذي تم لمعالجتها قبل الإغلاق' });
    if (v.action === 'reopen' && n < 3) ctx.addIssue({ code: 'custom', path: ['note'], message: 'سبب إعادة الفتح مطلوب' });
    if (v.action === 'note' && n < 3) ctx.addIssue({ code: 'custom', path: ['note'], message: 'اكتب الملاحظة' });
  });
export type ItSecurityActionInput = z.infer<typeof itSecurityActionSchema>;
export const itSecurityListQuerySchema = z.object({
  kind: z.enum(IT_SEC_KINDS).optional(),
  severity: z.enum(IT_SEC_SEVERITIES).optional(),
  state: z.enum(IT_SEC_STATES).optional(),
  open: z.enum(['true', 'false']).optional(),
});

// ---- Backups (Q26) — an append-only log per system -----------------------------------------------------------------
export const IT_BACKUP_KINDS = ['full', 'incremental'] as const;
export type ItBackupKind = (typeof IT_BACKUP_KINDS)[number];
export const IT_BACKUP_KIND_AR: Record<ItBackupKind, string> = { full: 'كامل', incremental: 'تزايدي' };
export const IT_BACKUP_RESULTS = ['success', 'failed'] as const;
export type ItBackupResult = (typeof IT_BACKUP_RESULTS)[number];
export const IT_BACKUP_RESULT_AR: Record<ItBackupResult, string> = { success: 'ناجح', failed: 'فاشل' };
export const itBackupInputSchema = z
  .object({
    systemId: itId('اختر النظام'),
    day: itDay('تاريخ النسخة مطلوب'),
    kind: z.enum(IT_BACKUP_KINDS, { errorMap: () => ({ message: 'النوع: كامل أو تزايدي' }) }),
    result: z.enum(IT_BACKUP_RESULTS, { errorMap: () => ({ message: 'النتيجة: ناجح أو فاشل' }) }),
    /** «اختبار الاسترجاع» and its result, when one was done. */
    restoreResult: z.enum(IT_BACKUP_RESULTS, { errorMap: () => ({ message: 'نتيجة اختبار الاسترجاع: ناجح أو فاشل' }) }).nullable().default(null),
    note: optNote(1000, 'الملاحظة').optional(),
  })
  .strict()
  .refine((b) => b.result === 'success' || (b.note ?? '').length >= 3, { message: 'اكتب سبب فشل النسخة', path: ['note'] });
export type ItBackupInput = z.infer<typeof itBackupInputSchema>;

// ---- Access reviews (Q27) — append-only records ---------------------------------------------------------------------
export const IT_REVIEW_SCOPES = ['all', 'role', 'department', 'system'] as const;
export type ItReviewScope = (typeof IT_REVIEW_SCOPES)[number];
export const IT_REVIEW_SCOPE_AR: Record<ItReviewScope, string> = { all: 'كل الحسابات', role: 'دور', department: 'قسم', system: 'نظام' };
export const itAccessReviewInputSchema = z
  .object({
    day: itDay('تاريخ المراجعة مطلوب'),
    scope: z.enum(IT_REVIEW_SCOPES, { errorMap: () => ({ message: 'النطاق: كل الحسابات أو دور أو قسم أو نظام' }) }),
    /** The role code, the department id or the system id; empty for «كل الحسابات». */
    scopeRef: optNote(60, 'الدور أو القسم أو النظام').optional(),
    findings: note(3, 'ما الذي وجدته المراجعة؟', 5000),
    /** Accounts disabled or roles removed — as text; the change itself is made in the admin screens and audited there. */
    actions: optNote(5000, 'الإجراءات').optional(),
    nextReviewOn: day.nullable().optional(),
  })
  .strict()
  .refine((r) => r.scope === 'all' || !!r.scopeRef, { message: 'حدّد الدور أو القسم أو النظام', path: ['scopeRef'] })
  .refine((r) => !r.nextReviewOn || r.nextReviewOn > r.day, { message: 'موعد المراجعة القادمة بعد تاريخ المراجعة', path: ['nextReviewOn'] });
export type ItAccessReviewInput = z.infer<typeof itAccessReviewInputSchema>;

/** `it.backups.expectedEveryDays`: per system id, the days within which a successful backup is expected — empty. */
export const itBackupFrequencySchema = z.record(objectIdSchema, z.number(itNeed('عدد الأيام مطلوب', 'عدد الأيام رقم')).int('عدد صحيح').min(1, 'يوم واحد على الأقل').max(365, 'لا يتجاوز سنة'), itNeed('القيمة مطلوبة'));
export type ItBackupFrequency = z.infer<typeof itBackupFrequencySchema>;

// ---- KPIs (Q29; plan §7.2) — the words of the spec, targets empty ---------------------------------------------------
export const IT_KPIS = [
  { code: 'it.k1_resolution_hours', nameAr: 'متوسط الوقت اللازم لمعالجة الطلب', spec: '§7.1، §7.4', unit: 'hours', direction: 'lower' },
  { code: 'it.k2_top_faults', nameAr: 'أكثر الأعطال', spec: '§7.1', unit: 'count', direction: 'lower' },
  { code: 'it.k3_late_rate', nameAr: 'نسبة الطلبات المتأخرة', spec: '§7.1، §7.4', unit: 'percent', direction: 'lower' },
  { code: 'it.k4_confirmed_close', nameAr: 'هل يتم إغلاق الطلب بعد التأكد من المشكلة؟', spec: '§7.1', unit: 'percent', direction: 'higher' },
  { code: 'it.k5_closure_rate', nameAr: 'نسبة إغلاق الطلبات', spec: '§7.4', unit: 'percent', direction: 'higher' },
  { code: 'it.k6_repeat_faults', nameAr: 'تكرار الأعطال', spec: '§7.4', unit: 'percent', direction: 'lower' },
  { code: 'it.k7_project_completion', nameAr: 'نسبة إنجاز المشاريع', spec: '§7.4', unit: 'percent', direction: 'higher' },
  { code: 'it.k8_availability', nameAr: 'جاهزية الأنظمة', spec: '§7.4', unit: 'percent', direction: 'higher' },
  { code: 'it.k9_vuln_closure', nameAr: 'نسبة إغلاق الثغرات الأمنية', spec: '§7.4', unit: 'percent', direction: 'higher' },
  { code: 'it.k10_satisfaction', nameAr: 'رضا الموظفين', spec: '§7.1، §7.4', unit: 'percent', direction: 'higher' },
  { code: 'it.k11_preventive', nameAr: 'نسبة صيانة الأجهزة', spec: '§7.4', unit: 'percent', direction: 'higher' },
  { code: 'it.p1_off_schedule', nameAr: 'هل المشروع يسير حسب الجدول الزمني؟', spec: '§7.2', unit: 'count', direction: 'lower' },
  { code: 'it.p2_late_tasks', nameAr: 'هل توجد مهام متأخرة؟', spec: '§7.2', unit: 'count', direction: 'lower' },
  { code: 'it.p3_missing_requirements', nameAr: 'هل توجد متطلبات لم يتم توفيرها؟', spec: '§7.2', unit: 'count', direction: 'lower' },
  { code: 'it.p4_tested', nameAr: 'هل تم اختبار النظام قبل إطلاقه؟', spec: '§7.2', unit: 'percent', direction: 'higher' },
  { code: 'it.p5_delivered', nameAr: 'هل تم تسليم المشروع واعتماده؟', spec: '§7.2', unit: 'count', direction: 'higher' },
] as const;
export type ItKpiCode = (typeof IT_KPIS)[number]['code'];
export const itPeriodSchema = z.string(itNeed('الشهر مطلوب')).regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة سنة-شهر');
export const itKpiQuerySchema = z.object({ period: itPeriodSchema.optional() }).strict();
export const setItTargetSchema = z
  .object({
    kpiCode: z.enum(IT_KPIS.map((k) => k.code) as [ItKpiCode, ...ItKpiCode[]], { errorMap: () => ({ message: 'اختر مؤشراً من مؤشرات التقنية' }) }),
    period: itPeriodSchema,
    value: z.number(itNeed('القيمة مطلوبة', 'القيمة رقم')).min(0, 'القيمة لا تكون سالبة').max(1_000_000, 'القيمة كبيرة جداً'),
    reason: optNote(1000, 'السبب').optional(),
  })
  .strict('حقل غير معروف في المستهدف');
export type SetItTargetInput = z.infer<typeof setItTargetSchema>;

// ---- Reports (Q30; plan §7.3) on the core export builder ------------------------------------------------------------
export const IT_REPORTS = [
  { resource: 'it.report.support', labelAr: 'طلبات الدعم الفني' },
  { resource: 'it.report.assets', labelAr: 'الأصول والأجهزة' },
  { resource: 'it.report.maintenance', labelAr: 'سجل الصيانة' },
  { resource: 'it.report.custody', labelAr: 'الأجهزة المسلّمة (العهد)' },
  { resource: 'it.report.subscriptions', labelAr: 'الاشتراكات وميزانيتها لكل جهاز' },
  { resource: 'it.report.contracts', labelAr: 'العقود وتقييمها' },
  { resource: 'it.report.systems', labelAr: 'الأنظمة وتحديثاتها' },
  { resource: 'it.report.outages', labelAr: 'الأعطال والانقطاعات والجاهزية' },
  { resource: 'it.report.projects', labelAr: 'المشاريع التقنية' },
  { resource: 'it.report.security', labelAr: 'الأمن: الثغرات والحوادث والنسخ الاحتياطي' },
] as const;
export const itReportFiltersSchema = z
  .object({ from: day.optional(), to: day.optional(), branchId: objectIdSchema.optional() })
  .passthrough();
