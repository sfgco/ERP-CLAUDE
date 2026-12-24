import { Schema, model, type InferSchemaType } from 'mongoose';
import { EVENT_STATUSES, EVENT_TYPES, OPS_VISIT_TYPES } from '@eayni/shared';

/** One events store for all calendars [EP §13, SAL §9, MKT §9, OPS §3]. */
const eventSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    type: { type: String, enum: EVENT_TYPES, default: 'meeting', index: true },
    status: { type: String, enum: EVENT_STATUSES, default: 'scheduled' },
    startAt: { type: Date, required: true, index: true },
    endAt: { type: Date, required: true },
    allDay: { type: Boolean, default: false },
    location: { type: String },
    locationUrl: { type: String },
    meetingUrl: { type: String },
    description: { type: String },
    outcome: { type: String },
    nextFollowUpAt: { type: Date },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    participantIds: { type: [Schema.Types.ObjectId], default: [], index: true },
    departmentIds: { type: [Schema.Types.ObjectId], default: [], index: true },
    reminderMinutes: { type: [Number], default: [60] },
    remindersSent: { type: [Number], default: [] },
    link: { type: { type: String }, id: { type: String }, label: { type: String } },
    /** «نوع الاجتماع» [SAL §9]: a value of `sales.lists.meetingTypes`, free text while the list is empty (Q7). */
    meetingType: { type: String },
    /** «الجهة المنظمة» of an exhibition, conference or event that needs Marketing [SAL §9 الربط مع قسم التسويق]. */
    organizer: { type: String },
    needsMarketing: { type: Boolean, default: false },
    /** Set once when Marketing was told; a later edit never sends the notice again. */
    marketingNotifiedAt: { type: Date, default: null },
    /**
     * Shared calendar of Marketing, Sales and «التنمية» [MKT §9]: a shared event is visible to the members of its
     * `departmentIds` («القسم المسؤول» + «الأقسام المشاركة»). Preparation fields are edited by the responsible department.
     */
    shared: { type: Boolean, default: false, index: true },
    eventKind: { type: String },
    responsibleDepartmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    prepRequirements: { type: String },
    prepStartAt: { type: Date },
    prepStatus: { type: String },
    prepNotifiedAt: { type: Date, default: null },
    attachmentIds: { type: [Schema.Types.ObjectId], default: [] },
    /**
     * «اجتماع داخلي للقسم» [EP §13; DECISIONS §40 Q22 (b)]: every member of the department in `departmentIds` (one) sees
     * it and is invited without being named; the organizer and the named participants act on it as on any meeting.
     */
    departmentMeeting: { type: Boolean, default: false },
    /**
     * «اجتماع للجميع» [EP §13, §15; DECISIONS §52 ج]: a meeting of every employee — every active account reads it and is
     * told at creation, on a reschedule and on a cancellation, and reminded, without being named. Created by the roles of
     * `calendar.allStaffMeetingRoles`; no department, no linked record, no shared-calendar rule; changed by its organizer
     * alone.
     */
    allStaffMeeting: { type: Boolean, default: false, index: true },
    /** «نوع الزيارة» of an event of type «زيارة» [OPS §2.4; DECISIONS §52 هـ]: Operations' list (`OPS_VISIT_TYPES`). */
    visitType: { type: String, enum: OPS_VISIT_TYPES },
    /**
     * «التقويم المشترك» by the linked request [DECISIONS §40 Q23]: the departments the rules of `calendar.sharedRules`
     * added when the event was created or its link changed (the organizer's department included), and the rules that
     * matched. Kept apart from `departmentIds` (the department calendars, read by department-scope managers): a member
     * of these departments sees the event only while the linked record's module says he may read that record.
     */
    ruleDepartmentIds: { type: [Schema.Types.ObjectId], default: [], index: true },
    sharedRuleKeys: { type: [String], default: [] },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
export type EventDoc = InferSchemaType<typeof eventSchema>;
export const CalendarEvent = model('CalendarEvent', eventSchema);
