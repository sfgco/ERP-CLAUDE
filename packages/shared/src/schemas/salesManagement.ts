import { z } from 'zod';
import { objectIdSchema, paginationSchema, requiredAr, riyadhDaySchema } from './common';
import { SALES_SERVICE_TYPES } from './sales';

/**
 * Sales S4 — management and follow-up [SAL §17 المرحلة الرابعة]: targets with versions (§11.1), the KPI board
 * (§11, §11.2), the Sales dashboard (§13), department discussions (§10.3) and the Sales documents library (§8.2).
 */

/** A month in Riyadh time, `YYYY-MM`. */
export const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الفترة بصيغة YYYY-MM');

// ------------------------------------------------------------------------------------------------
// Periods of the dashboard, «مؤشرات الأداء» and the performance report [SAL §13; DECISIONS §42 Q5, Q6]
// ------------------------------------------------------------------------------------------------
/**
 * One period choice for the three screens: a month `YYYY-MM`, a calendar quarter `YYYY-Q1`…`YYYY-Q4`, a Gregorian year
 * `YYYY`, or a free range «من شهر – إلى شهر» sent as `from` and `to`. Targets stay monthly [SAL §11.1]: a longer period is
 * the sum of its months.
 */
export const SALES_PERIOD_KINDS = ['month', 'quarter', 'year', 'range'] as const;
export type SalesPeriodKind = (typeof SALES_PERIOD_KINDS)[number];
/** The longest period one answer covers. */
export const SALES_PERIOD_MAX_MONTHS = 24;
export const salesPeriodKeySchema = z
  .string()
  .regex(/^\d{4}(-(0[1-9]|1[0-2])|-Q[1-4])?$/, 'الفترة شهر (YYYY-MM) أو ربع (YYYY-Q1) أو سنة (YYYY)');

const monthOf = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;
/** Months from `from` to `to` inclusive (`YYYY-MM`); empty when `from` is after `to`. Not capped. */
export function salesMonthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(monthOf(y, m));
    m += 1;
    if (m === 13) {
      m = 1;
      y += 1;
    }
    if (out.length > 1200) break;
  }
  return out;
}
/**
 * The months a period choice covers. `period` wins nothing over `from`/`to`: the query schema refuses both together.
 * With neither, the month given as `currentMonth` (the caller's Riyadh month).
 */
export function salesPeriodMonths(
  q: { period?: string; from?: string; to?: string },
  currentMonth: string,
): { kind: SalesPeriodKind; months: string[] } {
  if (q.from && q.to) {
    const months = salesMonthsBetween(q.from, q.to);
    return { kind: months.length === 1 ? 'month' : 'range', months };
  }
  const p = q.period ?? currentMonth;
  const quarter = /^(\d{4})-Q([1-4])$/.exec(p);
  if (quarter) {
    const first = (Number(quarter[2]) - 1) * 3 + 1;
    return { kind: 'quarter', months: [0, 1, 2].map((i) => monthOf(Number(quarter[1]), first + i)) };
  }
  if (/^\d{4}$/.test(p))
    return { kind: 'year', months: Array.from({ length: 12 }, (_, i) => monthOf(Number(p), i + 1)) };
  return { kind: 'month', months: [p] };
}
/** The three query fields of a period choice, and the rules they follow together. */
export const salesPeriodFields = {
  period: salesPeriodKeySchema.optional(),
  /** «من شهر – إلى شهر»: both, inclusive. */
  from: periodSchema.optional(),
  to: periodSchema.optional(),
};
export function refineSalesPeriod(
  q: { period?: string; from?: string; to?: string },
  ctx: z.RefinementCtx,
): void {
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  if (!!q.from !== !!q.to) return issue(q.from ? 'to' : 'from', 'اختر شهر البداية وشهر النهاية معاً');
  if (!q.from || !q.to) return;
  if (q.period) return issue('period', 'اختر فترة واحدة: شهراً أو ربعاً أو سنة، أو من شهر إلى شهر');
  if (q.from > q.to) return issue('from', 'شهر البداية بعد شهر النهاية');
  if (salesMonthsBetween(q.from, q.to).length > SALES_PERIOD_MAX_MONTHS)
    return issue('to', `الفترة لا تتجاوز ${SALES_PERIOD_MAX_MONTHS} شهراً`);
}

// ------------------------------------------------------------------------------------------------
// Targets — every edit or withdrawal is a new version [SAL §11.1]
// ------------------------------------------------------------------------------------------------
export const SALES_TARGET_SCOPES = ['department', 'user'] as const;
export type SalesTargetScope = (typeof SALES_TARGET_SCOPES)[number];
/** «توزيع المستهدف حسب نوع الخدمة أو المادة» [SAL §11.1]. */
export const SALES_TARGET_DIMENSIONS = ['none', 'service', 'material'] as const;
export type SalesTargetDimension = (typeof SALES_TARGET_DIMENSIONS)[number];
/** Revenue in halalas, or a quantity in kilograms (tons are a display unit — CLAUDE.md "weights as integer kg"). */
export const SALES_TARGET_METRICS = ['revenue', 'quantity'] as const;
export type SalesTargetMetric = (typeof SALES_TARGET_METRICS)[number];
export const SALES_TARGET_METRIC_AR: Record<SalesTargetMetric, string> = {
  revenue: 'المبيعات (ريال)',
  quantity: 'الكمية (طن)',
};
export const SALES_TARGET_DIMENSION_AR: Record<SalesTargetDimension, string> = {
  none: 'إجمالي',
  service: 'حسب نوع الخدمة',
  material: 'حسب المادة',
};

export const setSalesTargetSchema = z
  .object(
    {
      // Every missing or mistyped field answers in Arabic (the one target store's module door — GOV g6).
      period: z.string(requiredAr('اختر الشهر', 'الفترة بصيغة YYYY-MM')).regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الفترة بصيغة YYYY-MM'),
      scope: z.enum(SALES_TARGET_SCOPES, { errorMap: () => ({ message: 'اختر المستهدف: للقسم أو لموظف' }) }),
      userId: z.string(requiredAr('اختر الموظف')).regex(/^[a-f\d]{24}$/i, 'معرّف غير صالح').optional(),
      dimension: z.enum(SALES_TARGET_DIMENSIONS, { errorMap: () => ({ message: 'التوزيع إجمالي أو حسب نوع الخدمة أو المادة' }) }).default('none'),
      /** Service type for `service`, price-list item id for `material`. */
      dimensionKey: z.string(requiredAr('اختر نوع الخدمة أو المادة')).trim().max(60, 'اختر نوع الخدمة أو المادة').optional(),
      metric: z.enum(SALES_TARGET_METRICS, { errorMap: () => ({ message: 'المستهدف مبيعات (ريال) أو كمية (طن)' }) }).default('revenue'),
      /** Halalas for revenue, kilograms for quantity. */
      value: z.number(requiredAr('القيمة مطلوبة', 'القيمة رقم')).int('القيمة عدد صحيح').min(0, 'القيمة لا تكون سالبة').max(1_000_000_000_000, 'القيمة كبيرة جداً'),
      /** Required by the server when the target already has a version [SAL §11.1 «سبب التعديل»]. */
      reason: z.string(requiredAr('سبب التعديل نص')).trim().max(1000, 'السبب لا يتجاوز 1000 حرف').optional(),
    },
    requiredAr('بيانات المستهدف مطلوبة'),
  )
  .refine((t) => t.scope === 'department' || !!t.userId, { message: 'اختر الموظف', path: ['userId'] })
  .refine((t) => t.dimension === 'none' || !!t.dimensionKey, {
    message: 'اختر نوع الخدمة أو المادة',
    path: ['dimensionKey'],
  })
  .refine(
    (t) =>
      t.dimension !== 'service' || (SALES_SERVICE_TYPES as readonly string[]).includes(t.dimensionKey ?? ''),
    {
      message: 'نوع خدمة غير معروف',
      path: ['dimensionKey'],
    },
  )
  .refine((t) => t.dimension !== 'material' || objectIdSchema.safeParse(t.dimensionKey).success, {
    message: 'اختر مادة من قائمة الأسعار',
    path: ['dimensionKey'],
  });
export type SetSalesTargetInput = z.infer<typeof setSalesTargetSchema>;

export const withdrawSalesTargetSchema = z.object(
  {
    reason: z.string(requiredAr('سبب السحب مطلوب')).trim().min(3, 'سبب السحب مطلوب').max(1000, 'السبب لا يتجاوز 1000 حرف'),
  },
  requiredAr('سبب السحب مطلوب'),
);

export const listSalesTargetsQuerySchema = z.object({
  period: periodSchema.optional(),
  /** Compare several months [SAL §11.1 «مقارنة أداء الموظفين بين الأشهر»]: `from`..`to` inclusive. */
  from: periodSchema.optional(),
  to: periodSchema.optional(),
  userId: objectIdSchema.optional(),
});

// ------------------------------------------------------------------------------------------------
// KPIs [SAL §11, §11.2] and the dashboard [SAL §13]
// ------------------------------------------------------------------------------------------------
export const SALES_KPI_CODES = [
  'sales.revenue',
  'sales.tons_sold',
  'sales.quote_conversion',
  'sales.avg_price_per_ton',
  'sales.avg_collection_days',
] as const;
export type SalesKpiCode = (typeof SALES_KPI_CODES)[number];
export const SALES_KPI_AR: Record<SalesKpiCode, string> = {
  'sales.revenue': 'إجمالي الإيرادات',
  'sales.tons_sold': 'الكمية المباعة',
  'sales.quote_conversion': 'نسبة تحويل العروض',
  'sales.avg_price_per_ton': 'متوسط سعر الطن',
  'sales.avg_collection_days': 'متوسط مدة التحصيل',
};
/** Core KPI status: below / achieved / exceeded (CLAUDE.md "KPI framework"). */
export const KPI_STATUSES = ['below', 'achieved', 'exceeded', 'no_target', 'no_data'] as const;
export type KpiStatus = (typeof KPI_STATUSES)[number];
export const KPI_STATUS_AR: Record<KpiStatus, string> = {
  below: 'أقل من المستهدف',
  achieved: 'تحقق',
  exceeded: 'تجاوز المستهدف',
  no_target: 'لا يوجد مستهدف',
  no_data: 'لا توجد بيانات',
};

export const salesKpiQuerySchema = z
  .object({
    ...salesPeriodFields,
    userId: objectIdSchema.optional(),
    serviceType: z.enum(SALES_SERVICE_TYPES).optional(),
  })
  .superRefine(refineSalesPeriod);
export type SalesKpiQuery = z.infer<typeof salesKpiQuerySchema>;

/**
 * «مستندات المبيعات المحققة»: the documents behind one achieved figure. `noService` asks for the documents that carry no
 * service type — the row «غير محدد» of the performance report [SAL §13; DECISIONS §42 Q8].
 */
export const salesAchievedQuerySchema = z
  .object({
    ...salesPeriodFields,
    userId: objectIdSchema.optional(),
    serviceType: z.enum(SALES_SERVICE_TYPES).optional(),
    noService: z.literal('1').optional(),
  })
  .superRefine(refineSalesPeriod)
  .refine((q) => !(q.noService && q.serviceType), { message: 'اختر نوع خدمة واحداً', path: ['serviceType'] });
export type SalesAchievedQuery = z.infer<typeof salesAchievedQuerySchema>;

export const salesDashboardQuerySchema = z.object({ ...salesPeriodFields }).superRefine(refineSalesPeriod);
export type SalesDashboardQuery = z.infer<typeof salesDashboardQuerySchema>;

// ------------------------------------------------------------------------------------------------
// «تقرير أداء القسم» [SAL §12, §13; DECISIONS §42 Q5–Q12]
// ------------------------------------------------------------------------------------------------
export const salesPerformanceQuerySchema = z.object({ ...salesPeriodFields }).superRefine(refineSalesPeriod);
export type SalesPerformanceQuery = z.infer<typeof salesPerformanceQuerySchema>;
/** The row of invoices that carry no service type, and the total block. */
export const SALES_PERFORMANCE_UNSPECIFIED = 'unspecified';
export const SALES_PERFORMANCE_TOTAL = 'total';
export const SALES_PERFORMANCE_ROW_KEYS = [
  ...SALES_SERVICE_TYPES,
  SALES_PERFORMANCE_UNSPECIFIED,
  SALES_PERFORMANCE_TOTAL,
] as const;
export type SalesPerformanceRowKey = (typeof SALES_PERFORMANCE_ROW_KEYS)[number];
/** What the Sales manager types on a row: «ملاحظات», and a reference beside «موقع الشاهد» (Q9, provisional). */
export const SALES_PERFORMANCE_NOTE_KINDS = ['note', 'evidence'] as const;
export type SalesPerformanceNoteKind = (typeof SALES_PERFORMANCE_NOTE_KINDS)[number];
export const SALES_PERFORMANCE_NOTE_KIND_AR: Record<SalesPerformanceNoteKind, string> = {
  note: 'ملاحظات',
  evidence: 'موقع الشاهد',
};
/** Each save is a new version; an empty text withdraws the wording and keeps its history. */
export const saveSalesPerformanceNoteSchema = z
  .object(
    {
      ...salesPeriodFields,
      rowKey: z.enum(SALES_PERFORMANCE_ROW_KEYS, { errorMap: () => ({ message: 'اختر سطراً من التقرير' }) }),
      kind: z.enum(SALES_PERFORMANCE_NOTE_KINDS, {
        errorMap: () => ({ message: 'النوع ملاحظة أو موقع شاهد' }),
      }),
      text: z.string(requiredAr('النص مطلوب', 'النص نص')).trim().max(2000, 'النص لا يتجاوز 2000 حرف'),
    },
    requiredAr('بيانات الملاحظة مطلوبة'),
  )
  .superRefine(refineSalesPeriod);
export type SaveSalesPerformanceNoteInput = z.infer<typeof saveSalesPerformanceNoteSchema>;

// ------------------------------------------------------------------------------------------------
// Department discussions [SAL §10.3] — core capability, any record type the caller may access
// ------------------------------------------------------------------------------------------------
export const DISCUSSION_STATES = ['new', 'in_progress', 'awaiting_reply', 'resolved', 'closed'] as const;
export type DiscussionState = (typeof DISCUSSION_STATES)[number];
/** Verbatim SAL §10.3 «جديدة، قيد المعالجة، بانتظار الرد، تم الحل، مغلقة». */
export const DISCUSSION_STATE_AR: Record<DiscussionState, string> = {
  new: 'جديدة',
  in_progress: 'قيد المعالجة',
  awaiting_reply: 'بانتظار الرد',
  resolved: 'تم الحل',
  closed: 'مغلقة',
};
/**
 * `record`: a thread on a record (SAL §10.3, unchanged). `general`: «موضوع عام» — a thread addressed to a department
 * without a record, seen only by the opener, the target department and the participants [DECISIONS §40 Q25]. A row
 * stored before EP8 has no kind and reads as `record`.
 */
export const DISCUSSION_KINDS = ['record', 'general'] as const;
export type DiscussionKind = (typeof DISCUSSION_KINDS)[number];
export const createDiscussionSchema = z
  .object({
    kind: z.enum(DISCUSSION_KINDS).default('record'),
    recordType: z.string().trim().min(1).max(40).optional(),
    recordId: z.string().trim().min(1).max(60).optional(),
    title: z.string().trim().min(3).max(200),
    details: z.string().trim().min(3).max(5000),
    targetDepartmentId: objectIdSchema,
    participantUserIds: z.array(objectIdSchema).max(20).default([]),
    attachmentIds: z.array(objectIdSchema).max(20).default([]),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'record') {
      // A record thread names its record, as before EP8.
      if (!v.recordType) ctx.addIssue({ code: 'custom', path: ['recordType'], message: 'مطلوب' });
      if (!v.recordId) ctx.addIssue({ code: 'custom', path: ['recordId'], message: 'مطلوب' });
    } else {
      // A general thread has no record; one sent with a record is refused rather than silently dropped.
      if (v.recordType)
        ctx.addIssue({ code: 'custom', path: ['recordType'], message: 'الموضوع العام لا يرتبط بسجل' });
      if (v.recordId)
        ctx.addIssue({ code: 'custom', path: ['recordId'], message: 'الموضوع العام لا يرتبط بسجل' });
    }
  });
export type CreateDiscussionInput = z.infer<typeof createDiscussionSchema>;
export const discussionMessageSchema = z.object({
  body: z.string().trim().min(1).max(5000),
  attachmentIds: z.array(objectIdSchema).max(20).default([]),
});
export const discussionStateSchema = z.object({
  state: z.enum(DISCUSSION_STATES),
  note: z.string().trim().max(2000).optional(),
});
export const discussionParticipantsSchema = z.object({
  userIds: z.array(objectIdSchema).min(1).max(20),
});
export const listDiscussionsQuerySchema = paginationSchema.extend({
  /** mine = opened by me or I take part; department = to or from my department. */
  view: z.enum(['mine', 'department']).default('mine'),
  state: z.enum(DISCUSSION_STATES).optional(),
  open: z.coerce.boolean().optional(),
  /** Only general threads, or only threads on a record [DECISIONS §40 Q25]; both when absent. */
  kind: z.enum(DISCUSSION_KINDS).optional(),
  recordType: z.string().trim().max(40).optional(),
  recordId: z.string().trim().max(60).optional(),
});

// ------------------------------------------------------------------------------------------------
// Sales documents library [SAL §8.2 «رفع إجراءات العمل والتعليمات بصيغة PDF»]
// ------------------------------------------------------------------------------------------------
export const SALES_LIBRARY_CATEGORIES = ['procedure', 'instruction', 'other'] as const;
export type SalesLibraryCategory = (typeof SALES_LIBRARY_CATEGORIES)[number];
export const SALES_LIBRARY_CATEGORY_AR: Record<SalesLibraryCategory, string> = {
  procedure: 'إجراءات العمل',
  instruction: 'التعليمات',
  other: 'أخرى',
};
export const createLibraryDocSchema = z.object({
  title: z.string().trim().min(3).max(200),
  category: z.enum(SALES_LIBRARY_CATEGORIES),
  description: z.string().trim().max(2000).optional(),
  attachmentId: objectIdSchema,
  /** Upload a new version of an existing document; the old one stays in the history. */
  replacesId: objectIdSchema.optional(),
});
export type CreateLibraryDocInput = z.infer<typeof createLibraryDocSchema>;

// ------------------------------------------------------------------------------------------------
// Reports [SAL §12]: five groups on the core export builder (field picker, preview, Excel, PDF)
// ------------------------------------------------------------------------------------------------
export const SALES_REPORT_GROUPS = ['sales', 'customers', 'opportunities', 'employees', 'financial'] as const;
export type SalesReportGroup = (typeof SALES_REPORT_GROUPS)[number];
export const SALES_REPORT_GROUP_AR: Record<SalesReportGroup, string> = {
  sales: 'تقارير المبيعات',
  customers: 'تقارير العملاء',
  opportunities: 'تقارير الفرص البيعية',
  employees: 'تقارير الموظفين',
  financial: 'التقارير المالية',
};
/** Each report is an export resource `sales.report.<code>`; `segments` are the report's own variants. */
export const SALES_REPORTS: {
  code: string;
  group: SalesReportGroup;
  segments?: readonly string[];
  granularity?: boolean;
}[] = [
  { code: 'sales_by_period', group: 'sales', granularity: true },
  { code: 'revenue_by_material', group: 'sales' },
  { code: 'revenue_by_service', group: 'sales' },
  { code: 'quantities', group: 'sales' },
  { code: 'avg_prices', group: 'sales' },
  // R2 [SAL §12, §13; DECISIONS §42 Q5–Q12]: target, actual revenue and % achieved by service line, with its own panel.
  { code: 'performance', group: 'sales' },
  { code: 'customers', group: 'customers', segments: ['all', 'new', 'active', 'not_cooperating'] },
  { code: 'customers_by_classification', group: 'customers' },
  // bd-b1 [BD §2; DECISIONS §35 P10]: the contract register, read by Sales and, read-only, by the oversight departments.
  { code: 'contracts', group: 'customers' },
  { code: 'opportunities', group: 'opportunities', segments: ['new', 'in_progress', 'won', 'lost'] },
  { code: 'quotes', group: 'opportunities', segments: ['sent', 'accepted', 'rejected'] },
  { code: 'loss_reasons', group: 'opportunities' },
  { code: 'employees', group: 'employees' },
  { code: 'invoices', group: 'financial', segments: ['all', 'paid', 'unpaid', 'overdue'] },
  { code: 'financial_summary', group: 'financial' },
];
export const SALES_REPORT_GRANULARITIES = ['day', 'week', 'month'] as const;
/** «تحديد الفترة الزمنية، اختيار القسم أو الموظف، اختيار نوع الخدمة، تطبيق الفلاتر» [SAL §12 متطلبات التصدير]. */
export const salesReportFiltersSchema = z.object({
  from: riyadhDaySchema.optional(),
  to: riyadhDaySchema.optional(),
  ownerUserId: objectIdSchema.optional(),
  serviceType: z.enum(SALES_SERVICE_TYPES).optional(),
  granularity: z.enum(SALES_REPORT_GRANULARITIES).optional(),
  segment: z.string().trim().max(40).optional(),
  classification: z.string().trim().max(40).optional(),
});
export type SalesReportFilters = z.infer<typeof salesReportFiltersSchema>;
