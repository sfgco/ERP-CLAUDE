import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import validationAr from '../locales/ar/validation.json';
import { calendarDaySchema, isCalendarDay, isoDateSchema, NOT_A_CALENDAR_DAY, riyadhDaySchema, zodMessages } from './common';
import { csPeriodSchema } from './cs';
import { finStatementOverviewQuerySchema } from './finance';
import { govDay } from './governance';
import { itDay } from './it';
import { listOpsReceiptsQuerySchema } from './ops';

const NOT_IN_CALENDAR = ['2026-13-01', '2026-02-30', '2026-04-31', '2027-02-29', '2026-00-10', '2026-06-00', '1900-02-29', '2100-02-29'];
const IN_CALENDAR = ['2028-02-29', '2000-02-29', '2024-02-29', '2026-02-28', '2026-04-30', '2026-12-31', '2027-01-01'];
const messagesOf = (r: { success: boolean; error?: { issues: { message: string }[] } }) => (r.success ? [] : r.error!.issues.map((i) => i.message));

describe('shared days: a YYYY-MM-DD day must exist in the calendar (owner 2026-12-13)', () => {
  it('isCalendarDay knows month lengths and leap years', () => {
    for (const v of NOT_IN_CALENDAR) expect(isCalendarDay(v), v).toBe(false);
    for (const v of IN_CALENDAR) expect(isCalendarDay(v), v).toBe(true);
    for (const v of ['2026-1-01', '26-01-01', '2026-01-01T00:00', '', 'abc']) expect(isCalendarDay(v), v).toBe(false);
  });

  it('riyadhDaySchema and isoDateSchema refuse a day the calendar does not have, with the Arabic message of the translation file, and nothing else', () => {
    expect(NOT_A_CALENDAR_DAY).toBe(validationAr.day.notInCalendar);
    expect(NOT_A_CALENDAR_DAY).toMatch(/[؀-ۿ]/);
    for (const schema of [riyadhDaySchema, isoDateSchema]) {
      for (const v of NOT_IN_CALENDAR) expect(messagesOf(schema.safeParse(v)), v).toEqual([NOT_A_CALENDAR_DAY]);
      for (const v of IN_CALENDAR) expect(schema.safeParse(v).success, v).toBe(true);
    }
  });

  it('one message per field: another shape keeps its format message and never adds the calendar one', () => {
    expect(messagesOf(riyadhDaySchema.safeParse('13/01/2026'))).toEqual(['التاريخ بصيغة YYYY-MM-DD']);
    expect(messagesOf(isoDateSchema.safeParse('2026-1-1'))).toEqual(['تاريخ غير صالح (YYYY-MM-DD)']);
    expect(messagesOf(calendarDaySchema('صيغة', zodMessages('مطلوب')).safeParse(undefined))).toEqual(['مطلوب']);
  });

  it('the module helpers and inline day fields use the same rule', () => {
    expect(messagesOf(itDay('تاريخ البداية مطلوب').safeParse('2026-02-30'))).toEqual([NOT_A_CALENDAR_DAY]);
    expect(messagesOf(itDay('تاريخ البداية مطلوب').safeParse(undefined))).toEqual(['تاريخ البداية مطلوب']);
    expect(messagesOf(govDay('تاريخ الاستحقاق').safeParse('2027-02-29'))).toEqual([NOT_A_CALENDAR_DAY]);
    expect(messagesOf(govDay('تاريخ الاستحقاق').safeParse('2027/02/28'))).toEqual(['تاريخ الاستحقاق بصيغة سنة-شهر-يوم']);
    expect(govDay('تاريخ الاستحقاق').safeParse('2028-02-29').success).toBe(true);
    expect(messagesOf(listOpsReceiptsQuerySchema.safeParse({ from: '2026-04-31' }))).toEqual([NOT_A_CALENDAR_DAY]);
  });

  it('a month period refuses month 13 and month 00', () => {
    for (const v of ['2026-13', '2026-00']) {
      expect(csPeriodSchema.safeParse(v).success, v).toBe(false);
      expect(finStatementOverviewQuerySchema.safeParse({ month: v }).success, v).toBe(false);
    }
    expect(csPeriodSchema.safeParse('2026-12').success).toBe(true);
  });

  it('no shared schema checks a day or a month by its shape alone (every day goes through calendarDaySchema)', () => {
    const dir = fileURLToPath(new URL('.', import.meta.url));
    const offenders: string[] = [];
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
      readFileSync(join(dir, file), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const dayRegex = line.includes('.regex(/^\\d{4}-\\d{2}-\\d{2}$/');
          const loneMonth = /\\d\{4\}(\(-Q\[1-4\]\|)?-\\d\{2\}(\)\?)?\$\//.test(line);
          if (dayRegex || loneMonth) offenders.push(`${file}:${i + 1}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});
