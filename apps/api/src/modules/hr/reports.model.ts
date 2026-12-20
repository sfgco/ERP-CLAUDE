import { Schema, model } from 'mongoose';
import { REPORT_STATES } from '@eayni/shared';

/** Employee report to the direct manager [EP §14]; kept in the employee's record; manager notes are append-only. */
const employeeReportSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', index: true },
    /** Direct manager at submission (user and employee ids). */
    managerUserId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    managerEmployeeId: { type: Schema.Types.ObjectId, ref: 'Employee' },
    type: { type: String, required: true, index: true },
    title: { type: String, required: true },
    periodFrom: { type: Date },
    periodTo: { type: Date },
    body: { type: String, required: true },
    attachmentIds: { type: [Schema.Types.ObjectId], default: [] },
    /**
     * «حضور مؤتمر أو فعالية» (MKT-r ب, DECISIONS §25): the event's name, date and place, and its photos — images the
     * author uploaded, claimed by the report, read by whoever reads the report. Absent on every other type.
     */
    event: {
      type: new Schema({ name: String, date: Date, place: String }, { _id: false }),
      default: undefined,
    },
    photoIds: { type: [Schema.Types.ObjectId], default: [] },
    state: { type: String, enum: REPORT_STATES, default: 'submitted', index: true },
    notes: {
      type: [
        {
          by: Schema.Types.ObjectId,
          byEmail: String,
          byName: String,
          note: String,
          at: { type: Date, default: () => new Date() },
        },
      ],
      default: [],
    },
    reviewedAt: { type: Date },
    requestId: { type: Schema.Types.ObjectId },
    /**
     * Who asked for this report (EP4, DECISIONS §40 Q3): copied from the request at submission and never edited. The
     * requester reads the report and is told it arrived; the direct manager still receives it (EP §14.2.6).
     */
    requestedByUserId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    submittedAt: { type: Date, default: () => new Date(), index: true },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);
employeeReportSchema.index({ userId: 1, submittedAt: -1 });
export const EmployeeReport = model('EmployeeReport', employeeReportSchema);
export type EmployeeReportDoc = InstanceType<typeof EmployeeReport>;

/** A manager's request for a report [EP §15.13 "طلب رفع تقرير"]. */
const reportRequestSchema = new Schema(
  {
    employeeUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    managerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /**
     * «الإدارة العليا» or a manager (EP4, DECISIONS §40 Q3): a snapshot of the requester's roles when asking — the home
     * card «التقارير المطلوبة للإدارة العليا» lists the `executive` ones. Absent on older requests: a manager's.
     */
    requesterKind: { type: String, enum: ['executive', 'manager'] },
    type: { type: String, required: true },
    dueDate: { type: Date },
    note: { type: String },
    fulfilledReportId: { type: Schema.Types.ObjectId },
    /** The reminders of Q5, once each (the tasks' rule, DECISIONS §15). */
    remindedDueSoon: { type: Boolean, default: false },
    remindedOverdue: { type: Boolean, default: false },
    createdAt: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
export const ReportRequest = model('ReportRequest', reportRequestSchema);
