import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import validationAr from '../locales/ar/validation.json';
import { DATE_REQUIRED, INVALID_DATE, NOT_A_CALENDAR_DAY, strictDateSchema } from './common';
import { manualPunchSchema } from './attendance';
import { createEventSchema, listEventsQuerySchema, updateEventSchema } from './calendar';
import {
  changeManagerSchema,
  changeStatusSchema,
  contractSchema,
  createEmployeeSchema,
  custodyReturnSchema,
  custodySchema,
  promoteEmployeeSchema,
  transferEmployeeSchema,
} from './hr';
import { createEmployeeReportSchema, listEmployeeReportsQuerySchema, requestReportSchema } from './hrReports';
import { HR_REQUEST_DETAIL_SCHEMAS } from './hrRequests';
import {
  importMktActualsSchema,
  importMktTrackingResultsSchema,
  publishMktContentSchema,
  recordMktActualSchema,
  scheduleMktContentSchema,
} from './marketing';
import { createDocumentSchema } from './misc';
import { createNewsSchema } from './news';
import { payrollRunTransitionSchema } from './payroll';
import { scheduleInterviewSchema } from './recruitment';
import { createTaskSchema, listTasksQuerySchema, updateTaskSchema } from './tasks';
import { createTrainingSchema, updateTrainingSchema } from './training';

/**
 * Owner's decision 2026-12-13 (DECISIONS §38): every shared date or date-time field refuses a day the calendar does not
 * have — `2026-02-30` is not 2 March — and reads everything else exactly as `z.coerce.date()` did.
 */
type Schema = z.ZodTypeAny;
/** Every field that was `z.coerce.date()`: [file, schema, path to the field]. 54 fields on 53 lines of 12 files. */
const FIELDS: [string, Schema, string[]][] = [
  ['hr', createEmployeeSchema, ['birthDate']],
  ['hr', createEmployeeSchema, ['identity', 'expiryDate']],
  ['hr', createEmployeeSchema, ['hireDate']],
  ['hr', createEmployeeSchema, ['workPermit', 'expiryDate']],
  ['hr', createEmployeeSchema, ['medicalInsurancePolicy', 'expiryDate']],
  ['hr', createEmployeeSchema, ['gosiJoinDate']],
  ['hr', transferEmployeeSchema, ['effectiveDate']],
  ['hr', promoteEmployeeSchema, ['effectiveDate']],
  ['hr', changeManagerSchema, ['effectiveDate']],
  ['hr', changeStatusSchema, ['effectiveDate']],
  ['hr', changeStatusSchema, ['secondment', 'startDate']],
  ['hr', changeStatusSchema, ['secondment', 'endDate']],
  ['hr', custodySchema, ['issuedAt']],
  ['hr', custodyReturnSchema, ['returnedAt']],
  ['hr', contractSchema, ['startDate']],
  ['hr', contractSchema, ['endDate']],
  ['hr', contractSchema, ['probationEndDate']],
  ['calendar', createEventSchema, ['startAt']],
  ['calendar', createEventSchema, ['endAt']],
  ['calendar', createEventSchema, ['prepStartAt']],
  ['calendar', updateEventSchema, ['startAt']],
  ['calendar', updateEventSchema, ['endAt']],
  ['calendar', updateEventSchema, ['nextFollowUpAt']],
  ['calendar', updateEventSchema, ['prepStartAt']],
  ['calendar', listEventsQuerySchema, ['from']],
  ['calendar', listEventsQuerySchema, ['to']],
  ['tasks', createTaskSchema, ['startAt']],
  ['tasks', createTaskSchema, ['dueAt']],
  ['tasks', updateTaskSchema, ['startAt']],
  ['tasks', updateTaskSchema, ['dueAt']],
  ['tasks', listTasksQuerySchema, ['dueFrom']],
  ['tasks', listTasksQuerySchema, ['dueTo']],
  ['hrReports', createEmployeeReportSchema, ['periodFrom']],
  ['hrReports', createEmployeeReportSchema, ['periodTo']],
  ['hrReports', requestReportSchema, ['dueDate']],
  ['hrReports', listEmployeeReportsQuerySchema, ['from']],
  ['hrReports', listEmployeeReportsQuerySchema, ['to']],
  ['marketing', publishMktContentSchema, ['publishedAt']],
  ['marketing', recordMktActualSchema, ['asOf']],
  ['marketing', importMktActualsSchema, ['asOf']],
  ['marketing', importMktTrackingResultsSchema, ['asOf']],
  ['marketing', scheduleMktContentSchema, ['scheduledAt']],
  ['training', createTrainingSchema, ['startAt']],
  ['training', createTrainingSchema, ['endAt']],
  ['training', updateTrainingSchema, ['startAt']],
  ['training', updateTrainingSchema, ['endAt']],
  ['misc', createDocumentSchema, ['issueDate']],
  ['misc', createDocumentSchema, ['expiryDate']],
  ['news', createNewsSchema, ['publishFrom']],
  ['news', createNewsSchema, ['publishTo']],
  ['attendance', manualPunchSchema, ['at']],
  ['payroll', payrollRunTransitionSchema, ['paidAt']],
  ['recruitment', scheduleInterviewSchema, ['scheduledAt']],
  // hrRequests.ts: the one `dateStr` behind five fields of three request types.
  ['hrRequests', HR_REQUEST_DETAIL_SCHEMAS.leave, ['startDate']],
];
/** The other four `dateStr` fields of hrRequests.ts (one line, five fields — counted with the line above). */
const HR_REQUEST_DATE_FIELDS: [Schema, string[]][] = [
  [HR_REQUEST_DETAIL_SCHEMAS.leave, ['endDate']],
  [HR_REQUEST_DETAIL_SCHEMAS.leave, ['eventDate']],
  [HR_REQUEST_DETAIL_SCHEMAS.permission, ['date']],
  [HR_REQUEST_DETAIL_SCHEMAS.remote_work, ['startDate']],
];

const NOT_IN_CALENDAR = [
  '2026-02-30',
  '2027-02-29',
  '2026-04-31',
  '2026-13-01',
  '2026-00-10',
  '2026-02-30T10:00:00+03:00',
  '2027-02-29T00:00:00.000Z',
  '2026-04-31T09:30',
  '2026-06-31 08:00',
];
/** What the fields accept today, read to the same instant as `z.coerce.date()` reads it. */
const VALID = [
  '2026-02-28',
  '2028-02-29',
  '2026-12-31',
  '2026-12-13T10:00:00+03:00',
  '2026-12-13T10:00+03:00',
  '2026-12-13T07:00:00.000Z',
  '2026-12-13T07:00:00Z',
  '2026-12-13T10:00',
  '2026-12-13T10:00:00',
  '2026-12-13 10:00',
  '2026-12-13T10:00:00+0300',
  '2026-02-28T24:00:00Z',
  1_765_609_200_000,
];

/** The value at `path`, nested in plain objects (the other fields are left out: only this field's own issues count). */
const at = (path: string[], value: unknown): Record<string, unknown> =>
  path.reduceRight<unknown>((v, key) => ({ [key]: v }), value) as Record<string, unknown>;
const messagesAt = (schema: Schema, path: string[], value: unknown) => {
  const r = schema.safeParse(at(path, value));
  return r.success
    ? []
    : r.error.issues.filter((i) => i.path.join('.') === path.join('.')).map((i) => i.message);
};

describe('shared dates: a day the calendar does not have is refused, everything else reads as before (owner 2026-12-13)', () => {
  it('lists every former z.coerce.date() field: 54 fields on 53 lines of 12 files', () => {
    expect(FIELDS.length + HR_REQUEST_DATE_FIELDS.length).toBe(58); // 53 lines, one of them (dateStr) behind 5 fields
    expect(new Set(FIELDS.map(([file]) => file)).size).toBe(12);
  });

  it('strictDateSchema refuses a day the calendar does not have, alone or with its time, with the message of the translation file', () => {
    expect(NOT_A_CALENDAR_DAY).toBe(validationAr.day.notInCalendar);
    for (const v of NOT_IN_CALENDAR) {
      const r = strictDateSchema.safeParse(v);
      expect(r.success, v).toBe(false);
      expect(
        r.error!.issues.map((i) => i.message),
        v,
      ).toEqual([NOT_A_CALENDAR_DAY]);
    }
    // z.coerce.date() read the same days as 2 March, 1 March, 1 May…
    expect(z.coerce.date().parse('2026-02-30').toISOString()).toBe('2026-03-02T00:00:00.000Z');
  });

  it('every former z.coerce.date() field refuses 2026-02-30 and 2027-02-29T10:00:00+03:00 on its own path', () => {
    for (const [file, schema, path] of FIELDS) {
      for (const v of ['2026-02-30', '2027-02-29T10:00:00+03:00', '2026-04-31'])
        expect(messagesAt(schema, path, v), `${file} ${path.join('.')} ${v}`).toEqual([NOT_A_CALENDAR_DAY]);
    }
    for (const [schema, path] of HR_REQUEST_DATE_FIELDS)
      expect(messagesAt(schema, path, '2026-02-30'), path.join('.')).toEqual([NOT_A_CALENDAR_DAY]);
  });

  it('every field still takes a day alone, a date-time and a Date with no issue on its path', () => {
    for (const [file, schema, path] of [
      ...FIELDS,
      ...HR_REQUEST_DATE_FIELDS.map(([s, p]) => ['hrRequests', s, p] as [string, Schema, string[]]),
    ]) {
      for (const v of [
        '2026-02-28',
        '2028-02-29',
        '2026-12-13T10:00:00+03:00',
        '2026-12-13T07:00:00.000Z',
        new Date('2026-12-13T07:00:00Z'),
      ])
        expect(messagesAt(schema, path, v), `${file} ${path.join('.')} ${String(v)}`).toEqual([]);
    }
  });

  it('valid dates and date-times read to the same instant as z.coerce.date() — stored values unchanged', () => {
    for (const v of VALID)
      expect(strictDateSchema.parse(v).getTime(), String(v)).toBe(z.coerce.date().parse(v).getTime());
    const d = new Date('2026-12-13T07:00:00Z');
    expect(strictDateSchema.parse(d).getTime()).toBe(d.getTime());
    // A day alone is UTC midnight, as before; the Riyadh day of a date-time is computed by the services as before.
    expect(strictDateSchema.parse('2026-02-28').toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(strictDateSchema.parse('2026-12-13T00:30:00+03:00').toISOString()).toBe(
      '2026-12-12T21:30:00.000Z',
    );
  });

  it('a whole valid record parses to the same values as before', () => {
    const task = {
      title: 'مهمة تجريبية',
      assigneeId: 'a'.repeat(24),
      startAt: '2026-12-13T08:00:00+03:00',
      dueAt: '2026-12-14',
    };
    const parsed = createTaskSchema.parse(task);
    expect(parsed.startAt?.toISOString()).toBe('2026-12-13T05:00:00.000Z');
    expect(parsed.dueAt?.toISOString()).toBe('2026-12-14T00:00:00.000Z');
    const q = listEventsQuerySchema.parse({ from: '2026-12-01', to: '2026-12-31T23:59:59+03:00' });
    expect([q.from.toISOString(), q.to.toISOString()]).toEqual([
      '2026-12-01T00:00:00.000Z',
      '2026-12-31T20:59:59.000Z',
    ]);
  });

  it('one message per field: another shape or a time that does not exist answers «التاريخ غير صالح», a required date left out «التاريخ مطلوب»', () => {
    expect([INVALID_DATE, DATE_REQUIRED]).toEqual([validationAr.date.invalid, validationAr.date.required]);
    for (const v of [
      '2026/02/30',
      '02/30/2026',
      '30-02-2026',
      '2026-1-1',
      'tomorrow',
      '',
      '2026-12-13T25:00:00Z',
      new Date('x'),
      Number.NaN,
      Number.POSITIVE_INFINITY,
      true,
      {},
    ]) {
      const r = strictDateSchema.safeParse(v);
      expect(r.success, String(v)).toBe(false);
      expect(
        r.error!.issues.map((i) => i.message),
        String(v),
      ).toEqual([INVALID_DATE]);
    }
    expect(strictDateSchema.safeParse(undefined).error!.issues.map((i) => i.message)).toEqual([
      DATE_REQUIRED,
    ]);
    expect(messagesAt(createEventSchema, ['startAt'], undefined)).toEqual([DATE_REQUIRED]);
    // .optional() and .nullable() keep their meaning.
    expect(strictDateSchema.optional().parse(undefined)).toBeUndefined();
    expect(strictDateSchema.nullable().optional().parse(null)).toBeNull();
  });

  it('no shared schema reads a date with z.coerce.date() again', () => {
    const dir = fileURLToPath(new URL('.', import.meta.url));
    const offenders: string[] = [];
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
      readFileSync(join(dir, file), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/z\.coerce\.date\(/.test(line) && !line.trim().startsWith('*'))
            offenders.push(`${file}:${i + 1}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});
