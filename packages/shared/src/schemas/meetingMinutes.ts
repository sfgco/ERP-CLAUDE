import { z } from 'zod';
import { calendarDaySchema, zodMessages, strictAr } from './common';

/**
 * «محضر الاجتماع» — the minutes of a calendar meeting [EP §13; DECISIONS §40 Q22 (b), §47 NUM2 «محاضر الاجتماعات»].
 * The meeting's organizer writes the minutes (a draft is saved and completed later) and submits them; the manager of the
 * minutes' department approves them or returns them with a note. The approval issues the official code
 * `MIN-MTG-YYYY-NNN` from the coding service (POL-ADM-001), in the approval's transaction — no number before. Every
 * ruling here is «مؤقت حتى اعتماد المالك» (DECISIONS §47 NUM2 M1–M10).
 */

export const MEETING_MINUTES_CLASSIFICATION = 'MIN-MTG';
/** The minutes' kind key in «سجل الترميز». */
export const MEETING_MINUTES_DOCUMENT_TYPE = 'calendar.minutes';
/** Its owner type for files (record access, lock). */
export const MEETING_MINUTES_OWNER = 'calendar_minutes';

// ---- States ----------------------------------------------------------------------------------------------------------
export const MEETING_MINUTES_STATES = [
  'draft',
  'pending',
  'returned',
  'approved',
  'cancelled',
  'superseded',
] as const;
export type MeetingMinutesState = (typeof MEETING_MINUTES_STATES)[number];
export const MEETING_MINUTES_STATE_AR: Record<MeetingMinutesState, string> = {
  draft: 'مسودة',
  pending: 'بانتظار الاعتماد',
  returned: 'معاد للتعديل',
  approved: 'معتمد',
  cancelled: 'ملغي',
  superseded: 'مستبدل بإصدار معدّل',
};
/** The organizer edits the content while the minutes are a draft or returned for changes. */
export const MEETING_MINUTES_EDITABLE: readonly MeetingMinutesState[] = ['draft', 'returned'];
/** Before approval: no number, read by the organizer and the department's manager only (M8). */
export const MEETING_MINUTES_OPEN: readonly MeetingMinutesState[] = ['draft', 'pending', 'returned'];
/**
 * The states of issued minutes — approved, then possibly cancelled or superseded. Minutes are issued only when they carry
 * their code: a draft cancelled before approval has none and stays private (M8). Read by every reader of the minutes.
 */
export const MEETING_MINUTES_ISSUED: readonly MeetingMinutesState[] = ['approved', 'cancelled', 'superseded'];

/** «سجل المحضر»: every step, append-only. */
export const MEETING_MINUTES_EVENT_AR: Record<string, string> = {
  created: 'إنشاء المسودة',
  amendment_created: 'إنشاء مسودة الإصدار المعدّل',
  edited: 'تعديل المسودة',
  submitted: 'رفع للاعتماد',
  returned: 'إعادة للتعديل',
  approved: 'اعتماد وإصدار الرقم',
  self_approved: 'اعتماد منظّم الاجتماع بصفته مدير القسم وإصدار الرقم',
  cancelled: 'إلغاء',
  amendment_started: 'بدء إصدار معدّل',
  superseded: 'استُبدل بإصدار معدّل',
};

// ---- The content -----------------------------------------------------------------------------------------------------
const NO_NUMBER = 'لا يُقبل رقم أو حقل غير معروف: يصدر رقم المحضر من النظام عند اعتماده';
const need = (message: string) => zodMessages(message, message);
const line = (label: string, max: number) =>
  z
    .string(need(`${label} نص`))
    .trim()
    .min(1, `${label} فارغ`)
    .max(max, `${label} لا يتجاوز ${max} حرف`);
const objectId = (message: string) => z.string(need(message)).regex(/^[a-f\d]{24}$/i, message);

export const meetingMinutesAttendeeSchema = z
  .object(
    {
      userId: objectId('الحاضر غير صالح'),
      present: z.boolean(need('حدّد الحضور أو الغياب')),
    },
    need('بيانات الحضور غير صالحة'),
  )
  .apply(strictAr, NO_NUMBER);

export const meetingMinutesActionItemSchema = z
  .object(
    {
      text: line('نص المهمة', 1000),
      /** «المسؤول»: an employee (an active account); optional while the minutes are a draft. */
      ownerId: objectId('المسؤول غير صالح').nullable().optional(),
      /** «تاريخ الاستحقاق»: a Riyadh day. */
      dueDate: calendarDaySchema('تاريخ الاستحقاق بصيغة YYYY-MM-DD', need('تاريخ الاستحقاق غير صالح'))
        .nullable()
        .optional(),
    },
    need('المهمة غير صالحة'),
  )
  .apply(strictAr, NO_NUMBER);

const contentShape = {
  title: z
    .string(need('عنوان المحضر مطلوب'))
    .trim()
    .min(3, 'عنوان المحضر قصير: 3 أحرف على الأقل')
    .max(200, 'عنوان المحضر لا يتجاوز 200 حرف'),
  /** «الحضور والغياب»: one row per invitee of the meeting (the server keeps the invitees only). */
  attendees: z
    .array(meetingMinutesAttendeeSchema, need('الحضور قائمة'))
    .max(500, 'الحضور لا يتجاوز 500')
    .default([]),
  /** «جدول الأعمال». */
  agenda: z
    .array(line('بند جدول الأعمال', 500), need('جدول الأعمال قائمة'))
    .max(50, 'جدول الأعمال لا يتجاوز 50 بنداً')
    .default([]),
  /** «ملخص النقاش». */
  summary: z.string(need('ملخص النقاش نص')).trim().max(20_000, 'ملخص النقاش لا يتجاوز 20000 حرف').default(''),
  /** «القرارات». */
  decisions: z
    .array(line('القرار', 1000), need('القرارات قائمة'))
    .max(50, 'القرارات لا تتجاوز 50')
    .default([]),
  /** «المهام المترتبة»: plain items — no task is created in «مهامي» (M2). */
  actionItems: z
    .array(meetingMinutesActionItemSchema, need('المهام قائمة'))
    .max(50, 'المهام لا تتجاوز 50')
    .default([]),
  /** «المرفقات»: files uploaded by the organizer. */
  attachmentIds: z
    .array(objectId('مرفق غير صالح'), need('المرفقات قائمة ملفات'))
    .max(20, 'المرفقات لا تتجاوز 20 ملفاً')
    .default([]),
};

/** A draft saved whole (`PUT /calendar/minutes/:id`). Strict: a code, a number or a state is refused. */
export const meetingMinutesContentSchema = z
  .object(contentShape, need('بيانات المحضر مطلوبة'))
  .apply(strictAr, NO_NUMBER);
export type MeetingMinutesContent = z.infer<typeof meetingMinutesContentSchema>;

/** A new draft for a meeting (`POST /calendar/events/:id/minutes`): the title defaults to the meeting's. */
export const meetingMinutesCreateSchema = z
  .object({ ...contentShape, title: contentShape.title.optional() }, need('بيانات المحضر مطلوبة'))
  .apply(strictAr, NO_NUMBER);
export type MeetingMinutesCreate = z.infer<typeof meetingMinutesCreateSchema>;

/** A step without a body (submit, approve): nothing is accepted — the number is the system's alone. */
export const meetingMinutesStepSchema = z.object({}, need('طلب غير صالح')).apply(strictAr, NO_NUMBER);

/** A return, a cancellation or a substantive amendment: the reason is required (500 at most, as the coding service keeps). */
export const meetingMinutesReasonSchema = z
  .object(
    {
      reason: z.string(need('السبب مطلوب')).trim().min(1, 'السبب مطلوب').max(500, 'السبب لا يتجاوز 500 حرف'),
    },
    need('السبب مطلوب'),
  )
  .apply(strictAr, NO_NUMBER);

const blank = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());
export const meetingMinutesListQuerySchema = z.object({
  /** Search by code and title. */
  q: blank(z.string().trim().max(200, 'نص البحث لا يتجاوز 200 حرف')),
  state: blank(z.enum(MEETING_MINUTES_STATES, { error: 'حالة المحضر غير معروفة' })),
  departmentId: blank(objectId('القسم غير صالح')),
  page: z.coerce.number(zodMessages(undefined, 'رقم الصفحة رقم')).int().min(1, 'رقم الصفحة من 1').default(1),
  limit: z.coerce
    .number(zodMessages(undefined, 'عدد الصفوف رقم'))
    .int()
    .min(1)
    .max(100, 'عدد الصفوف حتى 100')
    .default(25),
});
export type MeetingMinutesListQuery = z.infer<typeof meetingMinutesListQuerySchema>;
