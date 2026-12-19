import { z } from 'zod';
import { riyadhDaySchema } from './schemas/common';

/**
 * The weekday × hour heatmap [DECISIONS §45 Q23; INSIGHTS_PLAN §3.3]: when things arrive, in Riyadh time, the week
 * starting on Sunday. Counts, never averages, and no personal data. The grid is computed in the API
 * (`apps/api/src/core/insights/heatmap.ts`); the screen only draws it.
 */

/** Days in grid order: Sunday first, as the week is read in the cooperative (CLAUDE.md «Weekend is Friday–Saturday»). */
export const HEATMAP_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type HeatmapDay = (typeof HEATMAP_DAYS)[number];

/** One busy moment: a day (0 = Sunday … 6 = Saturday), an hour (0–23, Riyadh) and its count. */
export interface HeatmapCell {
  day: number;
  hour: number;
  count: number;
}

export interface WeekHourHeatmap {
  /** Riyadh days, inclusive. */
  range: { from: string; to: string };
  /** `cells[day][hour]`, 7 × 24, Sunday first; 0 where nothing arrived. */
  cells: number[][];
  total: number;
  /** The three busiest cells, most first (fewer when fewer cells have anything) — «أكثر الأوقات ازدحامًا». */
  busiest: HeatmapCell[];
  /** The server's read time — «آخر تحديث» (§45 Q21). */
  computedAt: string;
}

/** The longest range one heatmap reads: a year. */
export const HEATMAP_MAX_DAYS = 366;

/**
 * `from` and `to` together, or neither (the last four full weeks, Sunday to Saturday in Riyadh). A range longer than a
 * year, or one that ends before it starts, is refused. Exported as a check so a module adds its own filters (Customer
 * Service's channel) to the same range.
 */
export const heatmapRangeShape = { from: riyadhDaySchema.optional(), to: riyadhDaySchema.optional() };
export function checkHeatmapRange(v: { from?: string; to?: string }, ctx: z.RefinementCtx): void {
  if (!!v.from !== !!v.to)
    ctx.addIssue({ code: 'custom', message: 'اختر بداية الفترة ونهايتها معًا', path: ['to'] });
  else if (v.from && v.to && v.from > v.to)
    ctx.addIssue({ code: 'custom', message: 'نهاية الفترة قبل بدايتها', path: ['to'] });
  else if (
    v.from &&
    v.to &&
    (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000 >= HEATMAP_MAX_DAYS
  )
    ctx.addIssue({ code: 'custom', message: 'الفترة أطول من سنة', path: ['to'] });
}
export const heatmapQuerySchema = z.object(heatmapRangeShape).superRefine(checkHeatmapRange);
export type HeatmapQuery = z.infer<typeof heatmapQuerySchema>;
