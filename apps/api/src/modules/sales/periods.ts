import { salesPeriodMonths, type SalesPeriodKind } from '@eayni/shared';
import {
  elapsedShare,
  kpiValue,
  periodBounds,
  periodDays,
  riyadhPeriod,
  type KpiValue,
} from '../../core/kpi/service';

/**
 * The period of the Sales dashboard, «مؤشرات الأداء» and the performance report [SAL §13; DECISIONS §42 Q5, Q6]: a month, a
 * calendar quarter, a Gregorian year, or a free range of months. Targets stay monthly [SAL §11.1]; a longer period is the
 * sum of its months, for the target and for the actual alike.
 */
export interface SalesWindow {
  kind: SalesPeriodKind;
  /** `YYYY-MM`, `YYYY-Qn`, `YYYY`, or `YYYY-MM..YYYY-MM` for a free range. */
  key: string;
  months: string[];
  /** Riyadh days, inclusive — what the list filters take. */
  days: { from: string; to: string };
  /** The first instant, and the first instant after the period (Riyadh). */
  from: Date;
  to: Date;
  /** The query that asks for the same period again: what every link of the answer carries. */
  params: { period?: string; from?: string; to?: string };
}

export function salesWindow(
  q: { period?: string; from?: string; to?: string },
  now = new Date(),
): SalesWindow {
  const { kind, months } = salesPeriodMonths(q, riyadhPeriod(now));
  const first = months[0];
  const last = months[months.length - 1];
  const single = months.length === 1;
  return {
    kind,
    key: single ? first : kind === 'range' ? `${first}..${last}` : (q.period as string),
    months,
    days: { from: periodDays(first).from, to: periodDays(last).to },
    from: periodBounds(first).from,
    to: periodBounds(last).to,
    params: single ? { period: first } : kind === 'range' ? { from: first, to: last } : { period: q.period },
  };
}

/** What the screens print beside a figure of a period, and the key the report's notes are kept under. */
export const windowFacts = (w: SalesWindow) => ({
  kind: w.kind,
  key: w.key,
  months: w.months.length,
  firstMonth: w.months[0],
  lastMonth: w.months[w.months.length - 1],
  from: w.days.from,
  to: w.days.to,
});

/**
 * A target over a period [DECISIONS §42 Q7 (a)]: the sum of the months that have one, with how many of the period's months
 * they are — «مستهدف 2 من 3 أشهر». No month entered is no target (null), never zero.
 */
export interface WindowTarget {
  value: number | null;
  monthsEntered: number;
  months: number;
  /** The targets of the months already begun, each scaled by the share of its month that has passed. */
  expectedNow: number | null;
}
export async function windowTarget(
  w: SalesWindow,
  read: (month: string) => Promise<number | null>,
  now = new Date(),
): Promise<WindowTarget> {
  const values = await Promise.all(w.months.map((m) => read(m)));
  const entered = values.filter((v): v is number => v !== null);
  if (!entered.length) return { value: null, monthsEntered: 0, months: w.months.length, expectedNow: null };
  return {
    value: entered.reduce((a, v) => a + v, 0),
    monthsEntered: entered.length,
    months: w.months.length,
    expectedNow: Math.round(
      values.reduce<number>((a, v, i) => a + (v ?? 0) * elapsedShare(w.months[i], now), 0),
    ),
  };
}

/**
 * A KPI of a period. One month is the core's own value, unchanged; over several months the pace of a cumulative figure is
 * read against the monthly targets — a year's target is not expected evenly when its months differ.
 */
export function windowKpi(
  def: Parameters<typeof kpiValue>[0],
  actual: number | null,
  target: number | null,
  w: SalesWindow,
  now: Date,
  expectedNow?: number | null,
): KpiValue {
  const base = kpiValue(def, actual, target, w.months[0], now);
  if (w.months.length === 1 || !def.cumulative || def.direction !== 'higher') return base;
  if (actual === null || target === null || expectedNow === null || expectedNow === undefined)
    return { ...base, expectedNow: null, pace: null };
  return { ...base, expectedNow, pace: actual >= expectedNow ? 'ahead' : 'behind' };
}
