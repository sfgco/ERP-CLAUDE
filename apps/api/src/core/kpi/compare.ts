import type { KpiComparison, KpiComparisonWindow, KpiDayRange, KpiFreshness } from '@eayni/shared';
import { riyadhDate } from '../dates/businessDays';

/**
 * The previous period on KPI cards [DECISIONS §45 Q1, Q2, Q20; INSIGHTS_PLAN §3.2]. Pure functions on Riyadh days: the
 * modules read the previous window with the same function and the same scope as the current one, and this file says
 * which window that is and how the change is written. Nothing is stored (Q2 (a)): a card that counts «الآن» has no past
 * value and gets no comparison.
 */

const DAY_MS = 86_400_000;
const utc = (day: string) =>
  Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
const ofUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => ofUtc(utc(day) + n * DAY_MS);
const daysInclusive = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY_MS) + 1;
const minDay = (a: string, b: string) => (a < b ? a : b);
/** The first of the month `n` months from the month of `day` (negative goes back). */
function shiftMonth(day: string, n: number): string {
  const index = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 + n;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`;
}
/**
 * The month `n` months from a month `YYYY-MM` (negative goes back) — the one month shift BD, Marketing and payroll reuse
 * (INSIGHTS_PLAN §3.2), in place of their local copies when a slice touches them.
 */
export function shiftMonthPeriod(period: string, n: number): string {
  return shiftMonth(`${period}-01`, n).slice(0, 7);
}
/** Calendar months from the month of `from` to the month of `to`, inclusive. */
const monthsSpan = (from: string, to: string) =>
  Number(to.slice(0, 4)) * 12 +
  Number(to.slice(5, 7)) -
  (Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7))) +
  1;
const isMonthEnd = (day: string) => addDays(day, 1).endsWith('-01');

/**
 * The window of a comparison (Q1 (a)), Riyadh days inclusive:
 * - the current period is cut at today when it is still running (its later days have no data yet);
 * - a period that starts on the 1st is compared with the same calendar period before it — as many months back as it
 *   spans — cut at the same number of days: 1–17 December against 1–17 November; when the previous period is shorter
 *   than the elapsed days, all of it;
 * - a period of whole months that has ended is compared with the whole months before it: a full month against the full
 *   month before, whatever their lengths;
 * - any other range of N days is compared with the N days just before it.
 *
 * Null when the period has not begun: there is nothing to compare yet.
 */
export function previousWindow(from: string, to: string, now = new Date()): KpiComparisonWindow | null {
  const today = riyadhDate(now);
  if (from > to || from > today) return null;
  const end = minDay(to, today);
  const elapsed = daysInclusive(from, end);
  const current: KpiDayRange = { from, to: end };
  if (from.endsWith('-01')) {
    const prevFrom = shiftMonth(from, -monthsSpan(from, to));
    const dayBefore = addDays(from, -1);
    const wholeMonths = end === to && isMonthEnd(to);
    return {
      current,
      previous: {
        from: prevFrom,
        to: wholeMonths ? dayBefore : minDay(addDays(prevFrom, elapsed - 1), dayBefore),
      },
    };
  }
  return { current, previous: { from: addDays(from, -elapsed), to: addDays(from, -1) } };
}

/**
 * The window of figures kept per whole period — Marketing's monthly cells [MKT §12.2] and Sustainability's monthly,
 * quarterly and yearly KPIs [SUS §3] — whose typed or imported numbers have no day to cut at: the whole period against
 * the whole period before (Q1 (a): a full month against the full month before), once the period is complete. While it
 * runs there is no window and `untilEnd` is set, so a period in progress is never set against a whole one; before it
 * begins there is neither.
 */
export function completedPeriodWindow(
  current: KpiDayRange,
  previous: KpiDayRange,
  now = new Date(),
): { window: KpiComparisonWindow | null; untilEnd: boolean } {
  const today = riyadhDate(now);
  if (current.from > today) return { window: null, untilEnd: false };
  if (current.to >= today) return { window: null, untilEnd: true };
  return { window: { current, previous }, untilEnd: false };
}

/** The first instant of a Riyadh day and the first instant after the last one — what a date filter on a field takes. */
export function dayRangeBounds(range: KpiDayRange): { from: Date; to: Date } {
  return {
    from: new Date(`${range.from}T00:00:00+03:00`),
    to: new Date(`${addDays(range.to, 1)}T00:00:00+03:00`),
  };
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * The change of one card (Q20):
 * - no arrow (`trend: null`) when the previous value is 0 or empty, or the current one has no data;
 * - rates (`bp`, `percent`) change in points — 10000 bp is 100 points' worth of 100% — never a percentage of a percentage;
 *   counts, money, kilograms, days and hours change in percent of the previous value, with one decimal;
 * - up on a `higher` KPI or down on a `lower` one is «جيد», the reverse «سيئ»; a card with no declared direction is grey,
 *   and so is no change at all. The direction is the KPI's declared one, never inferred from the figure.
 */
export function compareKpi(
  current: number | null | undefined,
  previous: number | null | undefined,
  opts: { direction?: 'higher' | 'lower' | null; unit?: string } = {},
): KpiComparison {
  const changeKind = opts.unit === 'bp' || opts.unit === 'percent' ? 'points' : 'pct';
  const prev = previous ?? null;
  if (current === null || current === undefined || prev === null || prev === 0)
    return { previous: prev, change: null, changeKind, trend: null, tone: 'neutral' };
  const diff = current - prev;
  const trend = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
  const change =
    changeKind === 'points'
      ? round1(opts.unit === 'bp' ? diff / 100 : diff)
      : round1((diff / Math.abs(prev)) * 100);
  const tone =
    trend === 'flat' || !opts.direction
      ? 'neutral'
      : (trend === 'up') === (opts.direction === 'higher')
        ? 'good'
        : 'bad';
  return { previous: prev, change, changeKind, trend, tone };
}

/** «آخر تحديث» and the comparison window of a dashboard answer (Q21): the server's read time, in ISO. */
export function freshness(window: KpiComparisonWindow | null, now = new Date()): KpiFreshness {
  return { computedAt: now.toISOString(), comparison: window };
}
