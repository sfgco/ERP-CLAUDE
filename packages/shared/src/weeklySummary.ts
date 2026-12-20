import { z } from 'zod';
import type { HeatmapCell } from './heatmap';
import type { KpiComparison, KpiDayRange } from './kpiCompare';
import templates from './locales/ar/weeklySummary.json';

/**
 * «الملخص الأسبوعي» [DECISIONS §45 Q10, Q11 (d), Q14 (a), Q30; INSIGHTS_PLAN §3.6]: written inside the system by fixed
 * rules from the same figures the dashboards show; nothing leaves the system. The writer sits behind an interface
 * (`apps/api/src/core/insights/summary/`), so a later writer changes neither the facts pack, the job, the store nor the
 * page. The facts pack is an allow-list: department, the two weeks, the period cards with their comparison, the stuck
 * count and the busiest hours — counts and changes only, no person and no record.
 */

/** The sentence templates of the fixed rules (Q30), in the `ar` locale. */
export const WEEKLY_SUMMARY_AR = templates;

/** `rating` is an average of the 1–5 service ratings (IT's «متوسط تقييم الخدمة»): compared in percent, shown bare. */
export type WeeklyFigureUnit = 'count' | 'halalas' | 'kg' | 'hours' | 'days' | 'bp' | 'percent' | 'rating';

/** One period card of the department's dashboard, read for the week and the week before (§3.2). */
export interface WeeklyFigure {
  key: string;
  labelAr: string;
  unit: WeeklyFigureUnit;
  value: number | null;
  compare: KpiComparison;
  /** The card's own list for the week — what the line opens. */
  link: string | null;
}

export interface WeeklySummaryFacts {
  department: string;
  departmentAr: string;
  /** Sunday to Saturday in Riyadh, just ended. */
  week: KpiDayRange;
  /** The seven days before it (Q1 (a)). */
  previous: KpiDayRange;
  figures: WeeklyFigure[];
  /** «الطلبات الواقفة» held by the department (§3.5); null while X is empty. */
  stale: { businessDays: number; count: number; link: string } | null;
  /** The three busiest hours of the week (§3.3), Operations and Customer Service only. */
  busiest: HeatmapCell[] | null;
  busiestLink: string | null;
}

export interface WeeklySummaryLine {
  text: string;
  link: string | null;
}

export interface WeeklySummaryDto {
  id: string;
  department: string;
  departmentAr: string;
  week: KpiDayRange;
  facts: WeeklySummaryFacts;
  lines: WeeklySummaryLine[];
  /** The writer's name, e.g. `rules` (Q10). */
  writer: string;
  writtenAt: string;
}

export interface WeeklySummaryAnswer {
  /** The departments whose summaries the caller reads (Q14 (a)). */
  departments: { code: string; nameAr: string }[];
  department: string | null;
  /** Newest week first. */
  items: WeeklySummaryDto[];
  page: number;
  limit: number;
  total: number;
}

export const WEEKLY_SUMMARY_PAGE = 8;

export const weeklySummaryQuerySchema = z.object({
  department: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
