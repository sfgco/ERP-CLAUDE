import { z } from 'zod';
import validationAr from '../locales/ar/validation.json';

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'معرّف غير صالح');
/**
 * The words of a value left out (`required`) and of a value of the wrong kind (`wrongKind`: `null`, a number for a text, a
 * text for a number or a list), as zod 3's `required_error` / `invalid_type_error` said them (DECISIONS §48 «zod 4»). Every
 * other issue of the schema keeps its own message, or zod's default when it has none — as on zod 3. A word left
 * `undefined` keeps zod's default too.
 */
export function zodMessages(required?: string, wrongKind?: string): { error: z.core.$ZodErrorMap } {
  return {
    error: (issue) => {
      if (issue.input === undefined) return required;
      // zod 3 called an invalid `Date` «Invalid date», not the wrong kind.
      if (issue.code === 'invalid_type') return issue.input instanceof Date ? undefined : wrongKind;
      // zod 3 checked that an enum's value is a text before it checked the list.
      const type = (issue.inst?._zod.def as { type?: string } | undefined)?.type;
      if (issue.code === 'invalid_value' && type === 'enum' && typeof issue.input !== 'string') return wrongKind;
      // zod 3 answered a record's bad key with the key schema's own words; zod 4 wraps them in `invalid_key`.
      if (issue.code === 'invalid_key') return issue.issues[0]?.message;
      return undefined;
    },
  };
}
/**
 * The issues of a refused value in the order and number zod 3 listed them (DECISIONS §48 «zod 4»), so the headline and
 * each field's first message stay the ones zod 3 gave:
 * - zod 4 still runs a text's or a list's length checks when the value is of the wrong kind (a list sent for a text, a
 *   text for a list), so the field answered twice; zod 3 stopped at the wrong kind. Those length issues are dropped.
 * - zod 4 checks a list's size after its items, zod 3 before them: the size issue moves back before its items' issues.
 */
export function zodIssues<T extends { readonly code?: string; readonly path: readonly PropertyKey[] }>(issues: readonly T[]): T[] {
  const key = (path: readonly PropertyKey[]) => path.map(String).join('\u0000');
  const wrongKind = new Set<string>();
  const out: T[] = [];
  for (const issue of issues) {
    const at = key(issue.path);
    const size = issue.code === 'too_small' || issue.code === 'too_big';
    if (size && wrongKind.has(at)) continue;
    if (issue.code === 'invalid_type') wrongKind.add(at);
    if (size && (issue as { origin?: string }).origin === 'array') {
      const n = issue.path.length;
      const item = out.findIndex(
        (o) => o.path.length > n && typeof o.path[n] === 'number' && key(o.path.slice(0, n)) === at,
      );
      if (item >= 0) {
        out.splice(item, 0, issue);
        continue;
      }
    }
    out.push(issue);
  }
  return out;
}
/** zod's «Required» / «Expected …» in Arabic: what a missing or mistyped field answers (CLAUDE.md "Language and locale"). */
export const requiredAr = (message: string, typeMessage = message) => zodMessages(message, typeMessage);
/** zod 3's calendar day of a date-time (leap years included). */
const DATE_TIME_DAY =
  '((\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\\d|3[01])|(0[469]|11)-(0[1-9]|[12]\\d|30)|(02)-(0[1-9]|1\\d|2[0-8])))';
const DATE_TIME_OFFSET = new RegExp(`^${DATE_TIME_DAY}T([01]\\d|2[0-3]):[0-5]\\d(:[0-5]\\d(\\.\\d+)?)?(Z|([+-]\\d{2}:?\\d{2}))$`);
/**
 * zod 3's `.datetime({ offset: true })` on zod 4, as `.apply(dateTimeAr)` (DECISIONS §48 «zod 4»): a calendar day, `T`, the
 * time to the minute (seconds and their fractions optional), then `Z` or an offset `+03:00` / `+0300`. zod 4's own
 * `.datetime()` refuses a time without seconds (`2026-12-24T10:00+03:00`) and `+0300`, which zod 3 read.
 */
export const dateTimeAr = (schema: z.ZodString, message?: string) => schema.refine((v) => DATE_TIME_OFFSET.test(v), message);
/** The schema under its `.default()`: zod 3's optional field never reached it. */
function withoutDefault(schema: z.ZodType): z.ZodType {
  const def = schema._zod.def as { type: string; innerType?: z.ZodType; checks?: unknown[] };
  if ((def.type !== 'default' && def.type !== 'prefault') || !def.innerType) return schema;
  // A check written after `.default()` sits on the default itself and would leave with it: refused, so a test meets it.
  if (def.checks?.length) throw new Error('optionalAr: a check written after a default');
  return withoutDefault(def.innerType);
}
/**
 * zod 3's `.optional()` on a field with a `.default()` (DECISIONS §48 «zod 4»): left out, the field stays out. zod 4's
 * `.optional()` fills the default in, so an edit that does not send the field would reset it.
 */
export function optionalAr<T extends z.ZodType>(schema: T): z.ZodOptional<T> {
  const inner = withoutDefault(schema);
  // A default below another wrapper would still be filled in: refused here so a test meets it, not an edit.
  if (inner._zod.optin === 'defaulted') throw new Error('optionalAr: a default below another wrapper');
  return inner.optional() as unknown as z.ZodOptional<T>;
}
/**
 * zod 3's `.partial()` on zod 4, as `.apply(partialAr)`: every field optional, and a field left out stays out — zod 4's
 * `.partial()` fills in each field's `.default()`, so an edit would reset what it does not send (DECISIONS §48 «zod 4»).
 */
export function partialAr<S extends z.ZodRawShape, C extends z.core.$ZodObjectConfig>(schema: z.ZodObject<S, C>) {
  const partial = schema.partial();
  const shape = Object.fromEntries(Object.entries(schema.shape).map(([key, field]) => [key, optionalAr(field as z.ZodType)]));
  return partial.extend(shape) as unknown as typeof partial;
}
/**
 * zod 3's `.strict(message)` on zod 4, as `.apply(strictAr, message)`: the object refuses unknown keys with `message`;
 * every other issue of the object keeps the words it had.
 */
export function strictAr<S extends z.ZodRawShape, C extends z.core.$ZodObjectConfig>(
  schema: z.ZodObject<S, C>,
  message: string,
): z.ZodObject<S, z.core.$strict> {
  const strict = schema.strict();
  const previous = strict._zod.def.error as z.core.$ZodErrorMap | undefined;
  const error: z.core.$ZodErrorMap = (issue) => (issue.code === 'unrecognized_keys' ? message : previous?.(issue));
  return strict.clone({ ...strict._zod.def, error } as typeof strict._zod.def);
}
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
export const calendarDaySchema = (formatMessage?: string, params?: string | z.core.$ZodStringParams) =>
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
  z.date(zodMessages(DATE_REQUIRED, INVALID_DATE)),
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
