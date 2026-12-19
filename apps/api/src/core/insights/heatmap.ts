import type { PipelineStage } from 'mongoose';
import type { HeatmapCell, WeekHourHeatmap } from '@eayni/shared';
import { riyadhDate, riyadhDayEndOf, riyadhDayStartOf, riyadhWeekday } from '../dates/businessDays';

/**
 * The weekday × hour heatmap [DECISIONS §45 Q23; INSIGHTS_PLAN §3.3]: a pipeline that buckets one date field by the
 * Riyadh weekday and hour, and a pure fold of its rows into a 7 × 24 grid, Sunday first. A module matches its own
 * records (its scope, its filters, the indexed date field in the range) and hands the rows here; nothing else is read.
 */
export const HEATMAP_TZ = 'Asia/Riyadh';
const DAY = 86_400_000;

/** `$match` on the indexed date field for an inclusive range of Riyadh days. */
export const heatmapWindow = (range: { from: string; to: string }) => ({
  $gte: riyadhDayStartOf(range.from),
  $lte: riyadhDayEndOf(range.to),
});

/** At most 168 groups: `{ _id: { d: 1–7 (Sunday = 1), h: 0–23 }, n }` in Riyadh time. */
export function heatmapStages(field: string): PipelineStage[] {
  return [
    {
      $group: {
        _id: {
          d: { $dayOfWeek: { date: `$${field}`, timezone: HEATMAP_TZ } },
          h: { $hour: { date: `$${field}`, timezone: HEATMAP_TZ } },
        },
        n: { $sum: 1 },
      },
    },
  ];
}

/** The rows of `heatmapStages` as the grid the screen draws, with the three busiest cells. */
export function foldHeatmap(
  rows: { _id: { d: number; h: number }; n: number }[],
  range: { from: string; to: string },
  now = new Date(),
): WeekHourHeatmap {
  const cells = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  let total = 0;
  for (const r of rows) {
    const day = r._id.d - 1; // MongoDB's $dayOfWeek: 1 = Sunday … 7 = Saturday.
    if (day < 0 || day > 6 || r._id.h < 0 || r._id.h > 23) continue;
    cells[day][r._id.h] += r.n;
    total += r.n;
  }
  const busiest: HeatmapCell[] = cells
    .flatMap((hours, day) => hours.map((count, hour) => ({ day, hour, count })))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count || a.day - b.day || a.hour - b.hour)
    .slice(0, 3);
  return { range, cells, total, busiest, computedAt: now.toISOString() };
}

/**
 * The default range: the last four full weeks, Sunday to Saturday in Riyadh — the week in progress is left out, even on
 * its Saturday.
 */
export function lastFourFullWeeks(now = new Date()): { from: string; to: string } {
  const today = riyadhDayStartOf(riyadhDate(now));
  const lastSaturday = new Date(today.getTime() - (riyadhWeekday(now) + 1) * DAY);
  const firstSunday = new Date(lastSaturday.getTime() - 27 * DAY);
  return { from: riyadhDate(firstSunday), to: riyadhDate(lastSaturday) };
}

/** The range asked for, or the default. */
export const heatmapRange = (q: { from?: string; to?: string }, now = new Date()) =>
  q.from && q.to ? { from: q.from, to: q.to } : lastFourFullWeeks(now);
