import { z } from 'zod';
import { EVENT_STATUSES, EVENT_TYPES } from '../enums';
import { objectIdSchema, strictDateSchema } from './common';
import { OPS_VISIT_TYPES } from './ops';

/** Calendar events [EP §13]. */
export const createEventSchema = z
  .object({
    title: z.string().trim().min(2).max(200),
    type: z.enum(EVENT_TYPES).default('meeting'),
    startAt: strictDateSchema,
    endAt: strictDateSchema,
    allDay: z.boolean().default(false),
    location: z.string().trim().max(500).optional(),
    locationUrl: z.string().url().optional(),
    meetingUrl: z.string().url().optional(),
    description: z.string().trim().max(5000).optional(),
    participantIds: z.array(objectIdSchema).default([]),
    departmentIds: z.array(objectIdSchema).default([]),
    reminderMinutes: z.array(z.number().int().min(0)).default([60]),
    link: z.object({ type: z.string(), id: z.string(), label: z.string().optional() }).optional(),
    /** «نوع الاجتماع» [SAL §9] from `sales.lists.meetingTypes` (free text while the list is empty, Q7). */
    meetingType: z.string().trim().max(120).optional(),
    /** Events that need Marketing [SAL §9 «إشعار قسم التسويق»]: name = title, date = startAt, location, organizer. */
    organizer: z.string().trim().max(200).optional(),
    needsMarketing: z.boolean().default(false),
    /**
     * Shared calendar of Marketing, Sales and «التنمية» [MKT §9]. A shared event is visible to the members of the
     * sharing departments (setting `marketing.sharedCalendarDepartments`); the server sets its `departmentIds`.
     */
    shared: z.boolean().default(false),
    /** «نوع المناسبة» from `marketing.eventKinds`. */
    eventKind: z.string().trim().max(80).optional(),
    /** «القسم المسؤول»; «الأقسام المشاركة» = `participatingDepartmentIds`. */
    responsibleDepartmentId: objectIdSchema.optional(),
    participatingDepartmentIds: z.array(objectIdSchema).max(20).default([]),
    /** «متطلبات التجهيز», «تاريخ بدء التجهيز», «حالة التجهيز» (`marketing.prepStatuses`). */
    prepRequirements: z.string().trim().max(5000).optional(),
    prepStartAt: strictDateSchema.optional(),
    prepStatus: z.string().trim().max(80).optional(),
    /** «المرفقات». */
    attachmentIds: z.array(objectIdSchema).max(20).default([]),
    /**
     * «اجتماع داخلي للقسم» [EP §13; DECISIONS §40 Q22 (b)]: a meeting of a department's own team, seen by every member of
     * that department without naming each one. The department is the organizer's own, or one in his scope.
     */
    departmentMeeting: z.boolean().default(false),
    /**
     * «اجتماع للجميع» [EP §13, §15; DECISIONS §52 ج]: a meeting whose audience is «جميع الموظفين» — every active employee
     * sees it and is told. Who creates it is the setting `calendar.allStaffMeetingRoles`; the server checks it.
     */
    allStaffMeeting: z.boolean().default(false),
    /** «نوع الزيارة» of an event of type «زيارة», from Operations' list [OPS §2.4; DECISIONS §52 هـ]. */
    visitType: z.enum(OPS_VISIT_TYPES).optional(),
  })
  .refine((e) => e.endAt >= e.startAt, { message: 'وقت النهاية قبل وقت البداية', path: ['endAt'] })
  .refine((e) => !e.visitType || e.type === 'visit', {
    message: 'نوع الزيارة لحدث من نوع «زيارة» فقط',
    path: ['visitType'],
  });
export const updateEventSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  type: z.enum(EVENT_TYPES).optional(),
  startAt: strictDateSchema.optional(),
  endAt: strictDateSchema.optional(),
  allDay: z.boolean().optional(),
  location: z.string().trim().max(500).optional(),
  locationUrl: z.string().url().optional(),
  meetingUrl: z.string().url().optional(),
  description: z.string().trim().max(5000).optional(),
  participantIds: z.array(objectIdSchema).optional(),
  departmentIds: z.array(objectIdSchema).optional(),
  reminderMinutes: z.array(z.number().int().min(0)).optional(),
  status: z.enum(EVENT_STATUSES).optional(),
  outcome: z.string().trim().max(5000).optional(),
  nextFollowUpAt: strictDateSchema.nullable().optional(),
  meetingType: z.string().trim().max(120).optional(),
  organizer: z.string().trim().max(200).optional(),
  needsMarketing: z.boolean().optional(),
  eventKind: z.string().trim().max(80).optional(),
  responsibleDepartmentId: objectIdSchema.optional(),
  participatingDepartmentIds: z.array(objectIdSchema).max(20).optional(),
  prepRequirements: z.string().trim().max(5000).optional(),
  prepStartAt: strictDateSchema.nullable().optional(),
  prepStatus: z.string().trim().max(80).optional(),
  attachmentIds: z.array(objectIdSchema).max(20).optional(),
  /**
   * The linked record, changed or removed by the organizer; the server resolves it for the caller and applies the
   * shared-calendar rules again [DECISIONS §40 Q23].
   */
  link: z.object({ type: z.string(), id: z.string() }).nullable().optional(),
  /** «نوع الزيارة» [DECISIONS §52 هـ]: set or removed (null) on an event of type «زيارة»; the server checks the type. */
  visitType: z.enum(OPS_VISIT_TYPES).nullable().optional(),
});
export const listEventsQuerySchema = z.object({
  from: strictDateSchema,
  to: strictDateSchema,
  departmentId: objectIdSchema.optional(),
  userId: objectIdSchema.optional(),
  type: z.enum(EVENT_TYPES).optional(),
  /** Extra sources to merge (comma-separated: tasks, secondments…); default all [EP §13.4–13.7]. */
  include: z.string().optional(),
  /** Only the events of the shared calendar [MKT §9]. */
  shared: z.coerce.boolean().optional(),
});
export const peopleQuerySchema = z.object({ q: z.string().trim().max(60).default('') });

const departmentCodeSchema = z.string().trim().min(1).max(40);
/**
 * «التقويم المشترك» by the linked request [EP §13; MKT §9; DECISIONS §40 Q23, Q24]. A rule is one of two kinds:
 * - `linkType`: an event linked to a record of that type is also seen by the members of `departmentCodes` when every
 *   part of the rule holds — one of `conditions` (names the record's owning module defines; empty = any record of the
 *   type), the event's own «يحتاج مشاركة قسم التسويق» when `needsMarketing` is set, and the organizer's department
 *   among `fromDepartmentCodes` (empty = any). The server applies the rules when the event is created and when its link
 *   changes; the organizer's department is always added.
 * - `source`: read-only items a module returns for the shared calendar (a module calendar source registered under that
 *   name), shown to the members of `departmentCodes` that the module returns them to.
 * Whoever the rules add sees the event only while the owning module says he may read the linked record.
 */
export const calendarSharedRuleSchema = z
  .object({
    key: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{2,60}$/),
    labelAr: z.string().trim().min(2).max(200),
    linkType: z.string().trim().min(1).max(60).optional(),
    conditions: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    needsMarketing: z.boolean().optional(),
    fromDepartmentCodes: z.array(departmentCodeSchema).max(20).optional(),
    source: z.string().trim().min(1).max(60).optional(),
    departmentCodes: z.array(departmentCodeSchema).min(1).max(20),
  })
  .refine((r) => !!r.linkType !== !!r.source, {
    message: 'حدّد نوع السجل المرتبط أو مصدر البنود، لا كليهما',
    path: ['linkType'],
  });
export type CalendarSharedRule = z.infer<typeof calendarSharedRuleSchema>;
export const calendarSharedRulesSchema = z
  .array(calendarSharedRuleSchema)
  .max(40)
  .refine((rules) => new Set(rules.map((r) => r.key)).size === rules.length, {
    message: 'رمز القاعدة مكرر',
  });
/**
 * The three rules of the owner's note, as read in DECISIONS §40 Q23 — «مؤقت حتى اعتماد المالك»:
 * 1. Sales + Procurement + Marketing: a Sales event that needs Marketing [SAL §9] and a purchase — linked to a purchase
 *    request [PRC §2] or a Marketing procurement ticket [MKT §10].
 * 2. Sales + Procurement: a Sales request whose route has a Procurement stage [SAL §6], or a purchase request [PRC §2].
 * 3. Sales + Operations: a signed contract [SAL §6.3] whose service is one Operations carries out (sorting, cleaning,
 *    container rental, destruction, scrap).
 */
export const DEFAULT_CALENDAR_SHARED_RULES: CalendarSharedRule[] = [
  {
    key: 'sales_marketing_purchase_request',
    labelAr: 'المبيعات + المشتريات + التسويق: فعالية للمبيعات تحتاج التسويق ومرتبطة بطلب شراء',
    linkType: 'prc_request',
    conditions: [],
    needsMarketing: true,
    fromDepartmentCodes: ['sales'],
    departmentCodes: ['sales', 'procurement', 'marketing'],
  },
  {
    key: 'sales_marketing_procurement_ticket',
    labelAr: 'المبيعات + المشتريات + التسويق: فعالية للمبيعات تحتاج التسويق ومرتبطة بتذكرة مشتريات تسويقية',
    linkType: 'marketing_ticket',
    conditions: [],
    needsMarketing: true,
    fromDepartmentCodes: ['sales'],
    departmentCodes: ['sales', 'procurement', 'marketing'],
  },
  {
    key: 'sales_request_procurement',
    labelAr: 'المبيعات + المشتريات: طلب مبيعات في مساره مرحلة المشتريات',
    linkType: 'sales_request',
    conditions: ['procurement_stage'],
    fromDepartmentCodes: [],
    departmentCodes: ['sales', 'procurement'],
  },
  {
    key: 'sales_purchase_request',
    labelAr: 'المبيعات + المشتريات: موعد للمبيعات مرتبط بطلب شراء',
    linkType: 'prc_request',
    conditions: [],
    fromDepartmentCodes: ['sales'],
    departmentCodes: ['sales', 'procurement'],
  },
  {
    key: 'sales_contract_operations',
    labelAr: 'المبيعات + التشغيل: عقد موقَّع لخدمة يتولاها التشغيل',
    linkType: 'sales_contract',
    conditions: [
      'signed:sortingContract',
      'signed:cleaningContract',
      'signed:containerRental',
      'signed:destruction',
      'signed:scrap',
    ],
    fromDepartmentCodes: [],
    departmentCodes: ['sales', 'ops'],
  },
  // CAL-ops [OPS §3; DECISIONS §44 Q45 (a), Q46 (b)]: the fourth rule — Operations' shared calendar.
  {
    key: 'ops_visits_sources',
    labelAr: 'التشغيل + القسم المحيل: زيارات التشغيل لطلبات المبيعات والتنمية المستدامة وكل ما تحيله خدمة العملاء',
    source: 'ops_visits',
    departmentCodes: ['ops', 'sales', 'sustainability', 'cs'],
  },
  {
    key: 'sales_request_operations',
    labelAr: 'المبيعات + التشغيل: موعد مرتبط بطلب مبيعات في مساره مرحلة التشغيل',
    linkType: 'sales_request',
    conditions: ['operations_stage'],
    fromDepartmentCodes: [],
    departmentCodes: ['sales', 'ops'],
  },
  {
    key: 'sustainability_initiative_operations',
    labelAr: 'التنمية المستدامة + التشغيل: موعد مرتبط بمبادرة يتولى التشغيل زيارتها',
    linkType: 'sustainability_initiative',
    conditions: [],
    fromDepartmentCodes: [],
    departmentCodes: ['sustainability', 'ops'],
  },
];
