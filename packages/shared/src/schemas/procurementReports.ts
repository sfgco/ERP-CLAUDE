import { z } from 'zod';
import { objectIdSchema, requiredAr } from './common';

/**
 * Procurement P5 [PRC §7, §8, §10.6; docs/PRC_PLAN.md §7.9–§7.11; DECISIONS §31 Q20–Q22]: «لوحة التحكم» (the eight lines
 * of PRC §7, each counted with the filter of the list it opens), the six KPIs of PRC §8 (computed on read, monthly
 * targets empty until the owner sets them) and the seven short reports on the core export builder.
 */

// ---- Dashboard -----------------------------------------------------------------------------------------------
/** The eight lines of PRC §7, verbatim; a line with two figures carries two keys. */
export const PRC_DASHBOARD_LINES = [
  { line: 'إجمالي طلبات الشراء.', keys: ['total'] },
  { line: 'الطلبات الجديدة والمعلقة.', keys: ['new', 'pending'] },
  { line: 'الطلبات بانتظار اعتماد المالية.', keys: ['at_finance'] },
  { line: 'الطلبات المعتمدة والمرفوضة.', keys: ['approved', 'rejected'] },
  { line: 'الطلبات التي لم يتم توريدها.', keys: ['not_supplied'] },
  { line: 'عمليات الاستلام المكتملة والجزئية.', keys: ['received', 'partial'] },
  { line: 'إجمالي قيمة طلبات الشراء.', keys: ['value'] },
  { line: 'الفواتير المرفوعة للمالية.', keys: ['invoices'] },
] as const;
export type PrcDashboardKey = (typeof PRC_DASHBOARD_LINES)[number]['keys'][number];

/**
 * «المعلقة»: with Procurement before Finance — under review or back with the department. «لم يتم توريدها»: approved by
 * Finance and nothing received yet — waiting for its order, «بانتظار التوريد», «قيد التوريد».
 */
export const PRC_PENDING_PHASES = ['review', 'needs_info'] as const;
export const PRC_NOT_SUPPLIED_PHASES = ['approved', 'awaiting_supply', 'in_supply'] as const;
/** The same groups over the department's own purchase-request states. */
export const PRC_PENDING_STATES = ['under_review', 'needs_info'] as const;
export const PRC_NOT_SUPPLIED_STATES = ['approved', 'awaiting_supply', 'in_supply'] as const;

// ---- KPIs ----------------------------------------------------------------------------------------------------
/** PRC §8, verbatim names; measures in docs/PRC_PLAN.md §7.10 (Q21). Targets: empty until the owner sets them. */
export const PRC_KPIS = [
  { code: 'prc.processing_days', nameAr: 'متوسط مدة معالجة طلب الشراء', unit: 'days', direction: 'lower' },
  { code: 'prc.on_time_requests', nameAr: 'نسبة الطلبات المنفذة في الوقت المحدد', unit: 'percent', direction: 'higher' },
  { code: 'prc.supplier_on_time', nameAr: 'نسبة التوريد في الموعد المتفق عليه', unit: 'percent', direction: 'higher' },
  { code: 'prc.late_requests', nameAr: 'عدد الطلبات المتأخرة', unit: 'count', direction: 'lower' },
  { code: 'prc.full_receipt_rate', nameAr: 'نسبة الطلبات المستلمة بالكامل', unit: 'percent', direction: 'higher' },
  { code: 'prc.finance_approval_days', nameAr: 'متوسط مدة اعتماد الطلبات لدى المالية', unit: 'days', direction: 'lower' },
] as const;
export type PrcKpiCode = (typeof PRC_KPIS)[number]['code'];
export const prcPeriodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة YYYY-MM');
export const prcKpiQuerySchema = z.object({ period: prcPeriodSchema.optional() }).strict();
export const setPrcTargetSchema = z
  .object(
    {
      kpiCode: z.enum(PRC_KPIS.map((k) => k.code) as [PrcKpiCode, ...PrcKpiCode[]], { errorMap: () => ({ message: 'اختر مؤشراً من مؤشرات المشتريات' }) }),
      period: z.string(requiredAr('اختر الشهر', 'الشهر بصيغة YYYY-MM')).regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة YYYY-MM'),
      value: z.number(requiredAr('القيمة مطلوبة', 'القيمة رقم')).min(0, 'القيمة لا تكون سالبة').max(1_000_000, 'القيمة كبيرة جداً'),
      reason: z.string(requiredAr('السبب نص')).trim().max(1000, 'السبب لا يتجاوز 1000 حرف').optional(),
    },
    requiredAr('بيانات المستهدف مطلوبة'),
  )
  .strict('حقل غير معروف في المستهدف');
export type SetPrcTargetInput = z.infer<typeof setPrcTargetSchema>;

// ---- Reports -------------------------------------------------------------------------------------------------
/** «تقارير مختصرة» [PRC §10.6]: the seven of docs/PRC_PLAN.md §7.11 (Q22). */
export const PRC_REPORTS = [
  { resource: 'procurement.report.requests', labelAr: 'تقرير طلبات الشراء حسب القسم والنوع والحالة' },
  { resource: 'procurement.report.quotes', labelAr: 'تقرير عروض الأسعار والمقارنات' },
  { resource: 'procurement.report.orders', labelAr: 'تقرير أوامر الشراء والتوريد' },
  { resource: 'procurement.report.receipts', labelAr: 'تقرير الاستلام والإرجاع' },
  { resource: 'procurement.report.invoices', labelAr: 'تقرير الفواتير المرفوعة للمالية' },
  { resource: 'procurement.report.suppliers', labelAr: 'تقرير الموردين' },
  { resource: 'procurement.report.delays', labelAr: 'تقرير التأخير وأسبابه' },
] as const;
/** Filters: the period, the department, the supplier (a party), the source. */
export const prcReportFiltersSchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    department: z.string().trim().max(40).optional(),
    supplier: objectIdSchema.optional(),
    source: z.enum(['prc_request', 'sales_request', 'mkt_ticket']).optional(),
  })
  .passthrough();
export type PrcReportFilters = z.infer<typeof prcReportFiltersSchema>;
