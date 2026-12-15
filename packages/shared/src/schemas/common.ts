import { z } from 'zod';
import validationAr from '../locales/ar/validation.json';

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'معرّف غير صالح');
/** zod's «Required» / «Expected …» in Arabic: what a missing or mistyped field answers (CLAUDE.md "Language and locale"). */
export const requiredAr = (message: string, typeMessage = message) => ({ required_error: message, invalid_type_error: typeMessage });
// An empty address is «required», not «invalid» (QA ERP-030); the first message is the one a form shows.
export const emailSchema = z.string().trim().toLowerCase().min(1, 'البريد الإلكتروني مطلوب').email('بريد إلكتروني غير صالح');
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?\d{9,15}$/, 'رقم جوال غير صالح');
const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * True when a `YYYY-MM-DD` string names a day the Gregorian calendar has: 2026-13-01, 2026-02-30, 2026-04-31 and 2027-02-29
 * do not, 2028-02-29 does. JavaScript's `Date` would quietly roll 2026-02-30 over to 2 March and turn 2026-13-01 into an
 * invalid date, so a day is checked before it reaches one.
 */
export function isCalendarDay(value: string): boolean {
  if (!DAY_SHAPE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const at = new Date(0);
  at.setUTCFullYear(y, m - 1, d);
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}
/** The message of a well-shaped day the calendar does not have, from the shared Arabic translation file. */
export const NOT_A_CALENDAR_DAY: string = validationAr.day.notInCalendar;
/**
 * Every shared `YYYY-MM-DD` day: the shape, then a day the calendar has. One message per field, never both (the rule of
 * the owner's walk 2026-12-09, point 3): a value in another shape answers `formatMessage`, a well-shaped day that does not
 * exist answers {@link NOT_A_CALENDAR_DAY}. `params` carries the field's own «مطلوب» words where it has them.
 */
export const calendarDaySchema = (formatMessage?: string, params?: z.RawCreateParams) =>
  z
    .string(params)
    .regex(DAY_SHAPE, formatMessage)
    .refine((v) => !DAY_SHAPE.test(v) || isCalendarDay(v), NOT_A_CALENDAR_DAY);
export const isoDateSchema = calendarDaySchema('تاريخ غير صالح (YYYY-MM-DD)');
/** The message of a date that cannot be read, and of a required date left out — from the shared Arabic translation file. */
export const INVALID_DATE: string = validationAr.date.invalid;
export const DATE_REQUIRED: string = validationAr.date.required;
/**
 * The ISO 8601 forms a date field reads: the day alone, or the day with its time (minutes, seconds, fractions) and zone
 * (`Z` or `±HH:mm`) — the web sends `2026-12-13T10:00:00+03:00` (`apps/web/src/lib/dates.ts`). Other shapes are left to
 * each engine's own guessing (`2026/02/30` and `02/30/2026` both become 2 March in V8), so they are not read.
 */
const ISO_DATE_OR_DATE_TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
/**
 * Every shared date or date-time field (owner's decision 2026-12-13, DECISIONS §38): what `z.coerce.date()` read before —
 * a `Date`, a timestamp in milliseconds, the day alone (UTC midnight, as before) or the full ISO date-time — read the same
 * way and stored the same way, except that **a day the calendar does not have is refused** with
 * {@link NOT_A_CALENDAR_DAY} instead of rolling over (`2026-02-30` is not 2 March, `2027-02-29T10:00:00+03:00` is not
 * 1 March). A string in another shape, a time that does not exist (`T25:00`) or an invalid `Date` answers
 * {@link INVALID_DATE}; a required date left out answers {@link DATE_REQUIRED}. One message per field. `.optional()` and
 * `.nullable()` chain on it as they did on `z.coerce.date()`.
 */
export const strictDateSchema = z.preprocess(
  (value, ctx) => {
    const refuse = (message: string) => {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, fatal: true });
      return z.NEVER;
    };
    let date: Date;
    if (value instanceof Date) date = value;
    else if (typeof value === 'number') date = new Date(value);
    else if (typeof value === 'string') {
      const day = ISO_DATE_OR_DATE_TIME.exec(value)?.[1];
      if (!day) return refuse(INVALID_DATE);
      if (!isCalendarDay(day)) return refuse(NOT_A_CALENDAR_DAY);
      date = new Date(value);
    } else return value;
    return Number.isNaN(date.getTime()) ? refuse(INVALID_DATE) : date;
  },
  z.date({ required_error: DATE_REQUIRED, invalid_type_error: INVALID_DATE }),
);
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(25),
});
export type Pagination = z.infer<typeof paginationSchema>;

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

/** A Riyadh calendar day, `YYYY-MM-DD` (list filters, dashboard drill-downs). */
export const riyadhDaySchema = calendarDaySchema('التاريخ بصيغة YYYY-MM-DD');
