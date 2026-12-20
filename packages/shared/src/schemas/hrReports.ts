import { z } from 'zod';
import { objectIdSchema, strictDateSchema } from './common';

/** Employee reports to the direct manager [EP §14]. Types are a setting (`hr.reportTypes`); these are the defaults. */
export const DEFAULT_REPORT_TYPES = [
  { code: 'daily', labelAr: 'تقرير يومي' },
  { code: 'weekly', labelAr: 'تقرير أسبوعي' },
  { code: 'monthly', labelAr: 'تقرير شهري' },
  { code: 'visit', labelAr: 'تقرير زيارة' },
  { code: 'task', labelAr: 'تقرير مهمة' },
  { code: 'secondment', labelAr: 'تقرير انتداب' },
  { code: 'event_attendance', labelAr: 'حضور مؤتمر أو فعالية' },
  { code: 'other', labelAr: 'أخرى' },
] as const;

/**
 * «حضور مؤتمر أو فعالية» (MKT-r ب, DECISIONS §25 — «مؤقت حتى تمشيها المراجِعة على رابط التجربة»): a fixed type with
 * its own fields — the event's name, date and place, and its photos shown as thumbnails inside the report. Its code
 * never changes, so it is always offered, even where the stored `hr.reportTypes` predates it.
 */
export const EVENT_REPORT_TYPE = 'event_attendance';
export const EVENT_REPORT_TYPE_LABEL_AR = 'حضور مؤتمر أو فعالية';
/** The types offered: the setting, plus the fixed event type when the stored list predates it (nothing is written). */
export function withFixedReportTypes<T extends { code: string; labelAr: string }>(
  types: readonly T[],
): { code: string; labelAr: string }[] {
  const list: { code: string; labelAr: string }[] = [...types];
  if (list.some((t) => t.code === EVENT_REPORT_TYPE)) return list;
  const other = list.findIndex((t) => t.code === 'other');
  const fixed = { code: EVENT_REPORT_TYPE, labelAr: EVENT_REPORT_TYPE_LABEL_AR };
  if (other < 0) list.push(fixed);
  else list.splice(other, 0, fixed);
  return list;
}
export const reportTypesSchema = z
  .array(z.object({ code: z.string().regex(/^[a-z_]{2,30}$/), labelAr: z.string().min(1) }))
  .min(1);

export const REPORT_STATES = ['submitted', 'reviewed'] as const;
export type ReportState = (typeof REPORT_STATES)[number];
/** The labels the reports screens show (`reports.states` in the web locale) [EP §14; GOV §2; owner 2026-12-09]. */
export const REPORT_STATE_AR: Record<ReportState, string> = { submitted: 'مرسل', reviewed: 'تمت المراجعة' };

export const createEmployeeReportSchema = z
  .object({
    type: z.string().min(1),
    title: z.string().trim().min(2).max(200),
    periodFrom: strictDateSchema.nullable().optional(),
    periodTo: strictDateSchema.nullable().optional(),
    body: z.string().trim().min(2).max(20000),
    attachmentIds: z.array(objectIdSchema).default([]),
    /** When the report answers a manager's request. */
    requestId: objectIdSchema.optional(),
    /** «حضور مؤتمر أو فعالية» only (MKT-r ب): the event's name, date and place — all three required for that type. */
    event: z
      .object({
        name: z.string().trim().max(200).optional(),
        date: strictDateSchema.nullable().optional(),
        place: z.string().trim().max(300).optional(),
      })
      .optional(),
    /** «حضور مؤتمر أو فعالية» only: the photos, images uploaded by the author, shown as thumbnails in the report. */
    photoIds: z.array(objectIdSchema).default([]),
  })
  .refine((r) => !r.periodFrom || !r.periodTo || r.periodTo >= r.periodFrom, {
    message: 'نهاية الفترة قبل بدايتها',
    path: ['periodTo'],
  })
  .superRefine((r, ctx) => {
    if (r.type === EVENT_REPORT_TYPE) {
      if (!r.event?.name || r.event.name.length < 2)
        ctx.addIssue({ code: 'custom', path: ['event', 'name'], message: 'اسم الفعالية مطلوب' });
      if (!r.event?.date)
        ctx.addIssue({ code: 'custom', path: ['event', 'date'], message: 'تاريخ الفعالية مطلوب' });
      if (!r.event?.place || r.event.place.length < 2)
        ctx.addIssue({ code: 'custom', path: ['event', 'place'], message: 'مكان الفعالية مطلوب' });
      return;
    }
    if (r.event && (r.event.name || r.event.date || r.event.place))
      ctx.addIssue({
        code: 'custom',
        path: ['event'],
        message: 'بيانات الفعالية لتقرير «حضور مؤتمر أو فعالية» فقط',
      });
    if (r.photoIds.length)
      ctx.addIssue({
        code: 'custom',
        path: ['photoIds'],
        message: 'الصور لتقرير «حضور مؤتمر أو فعالية» فقط؛ أرفق الملفات في المرفقات',
      });
  });
export type CreateEmployeeReportInput = z.infer<typeof createEmployeeReportSchema>;

export const reportNoteSchema = z.object({ note: z.string().trim().min(1).max(5000) });
export const requestReportSchema = z.object({
  employeeUserId: objectIdSchema,
  type: z.string().min(1),
  dueDate: strictDateSchema.optional(),
  note: z.string().trim().max(1000).optional(),
});
export const listEmployeeReportsQuerySchema = z.object({
  view: z.enum(['mine', 'team', 'all']).default('mine'),
  employeeId: objectIdSchema.optional(),
  type: z.string().optional(),
  from: strictDateSchema.optional(),
  to: strictDateSchema.optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(25),
});
