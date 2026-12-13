import { z } from 'zod';
import validationAr from '../locales/ar/validation.json';

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'معرّف غير صالح');
/** zod's «Required» / «Expected …» in Arabic: what a missing or mistyped field answers (CLAUDE.md "Language and locale"). */
export const requiredAr = (message: string, typeMessage = message) => ({ required_error: message, invalid_type_error: typeMessage });
export const emailSchema = z.string().trim().toLowerCase().email('بريد إلكتروني غير صالح');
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
