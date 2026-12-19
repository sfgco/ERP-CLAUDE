import { isCalendarDay } from '@eayni/shared';
import { addDays, riyadhParts, riyadhToday, startOfRiyadhWeek } from '@/lib/dates';

/**
 * «التقويم التشغيلي» — its period and its link (OR8) [OPS §3; DECISIONS §44 Q37 (c)]. Riyadh calendar arithmetic
 * through the shared helpers (no browser-zone dates — review C13).
 */
export type Range = 'day' | 'week' | 'month';
export const RANGES: readonly Range[] = ['day', 'week', 'month'];

const noonOf = (day: string) => new Date(`${day}T12:00:00+03:00`);
const shift = (day: string, n: number) => riyadhToday(addDays(noonOf(day), n));
const pad = (n: number) => String(n).padStart(2, '0');

/** The first and last day of the period that holds `day`: the day, its Sunday-first week, or its month. */
export function bounds(day: string, range: Range): [string, string] {
  if (range === 'day') return [day, day];
  if (range === 'week') {
    // Sunday-first week in Riyadh (Friday–Saturday weekend).
    const from = riyadhToday(startOfRiyadhWeek(0, noonOf(day)));
    return [from, shift(from, 6)];
  }
  const { year, month } = riyadhParts(noonOf(day));
  return [`${year}-${pad(month)}-01`, shift(monthStart(year, month + 1), -1)];
}
function monthStart(year: number, month: number): string {
  const i = year * 12 + (month - 1);
  return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}-01`;
}

/**
 * One press of «السابق» or «التالي»: a day, a week, or one month — to the first day of the month before or after,
 * so no month is skipped (from 31 January the next press shows February).
 */
export function stepDay(day: string, range: Range, dir: 1 | -1): string {
  if (range === 'day') return shift(day, dir);
  if (range === 'week') return shift(day, 7 * dir);
  const { year, month } = riyadhParts(noonOf(day));
  return monthStart(year, month + dir);
}

/** The filters the calendar keeps in its link: its own, then the list's — the state and the three boxes. */
export const CALENDAR_FILTERS = [
  'department',
  'region',
  'assigneeUserId',
  'teamId',
  'type',
  'state',
  'open',
  'late',
  'mine',
] as const;
export type CalendarFilter = (typeof CALENDAR_FILTERS)[number];
export const CALENDAR_BOXES = ['open', 'late', 'mine'] as const;

/** The view the link holds; an unknown range or a day that is not in the calendar falls back to this week. */
export function calendarView(
  sp: URLSearchParams,
  today = riyadhToday(),
): { range: Range; day: string; filters: Record<CalendarFilter, string> } {
  const r = sp.get('range') as Range | null;
  const d = sp.get('day');
  const filters = Object.fromEntries(CALENDAR_FILTERS.map((k) => [k, sp.get(k) ?? ''])) as Record<
    CalendarFilter,
    string
  >;
  return { range: r && RANGES.includes(r) ? r : 'week', day: d && isCalendarDay(d) ? d : today, filters };
}
