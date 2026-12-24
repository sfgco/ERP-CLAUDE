import { normalizeArabic } from '@eayni/shared';
import type { QueryFilter } from 'mongoose';
import { Position } from '../../core/org/model';
import { Employee } from './model';
import { HrRequest } from './requests.model';
import { AttendanceDay } from './attendance.model';
import { DisciplinaryAction } from './performance.model';
import { ON_STAFF } from './dashboard.queries';

/**
 * HR's read functions for other modules [CLAUDE.md «Architecture»: other modules call these, never HR's models]. Counts
 * and the staff directory only — no salary, identity, contact or bank field leaves HR through here (HR §6, EP §5.2).
 * Read by Governance's dashboards and hub (GOV §1.2, §1.3, §2) and, later, Business Development.
 */
type ByDept = Map<string, number>;
const idOf = (x: unknown) => (x == null ? '' : String(x));
const toMap = (rows: { _id: unknown; n: number }[]): ByDept => new Map(rows.map((r) => [idOf(r._id), r.n]));

/** Headcount on staff per department (status only — HR §5). */
export async function staffHeadcountByDepartment(): Promise<ByDept> {
  return toMap(await Employee.aggregate([{ $match: { deletedAt: null, ...ON_STAFF } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]));
}

/** Self-service requests open and late (past the state's time), per department [HR §3.5]. */
export async function hrRequestCountsByDepartment(now = new Date()): Promise<{ open: ByDept; late: ByDept }> {
  const open = { closedAt: null };
  const [o, l] = await Promise.all([
    HrRequest.aggregate([{ $match: open }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    HrRequest.aggregate([{ $match: { ...open, dueAt: { $ne: null, $lt: now } } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
  ]);
  return { open: toMap(o), late: toMap(l) };
}

/** Computed attendance days [HR §3.4] in a period: late arrivals, absences and missing punches of closed days. */
export interface AttendanceSummary {
  late: number;
  absent: number;
  missing: number;
  /** The computed attendance days counted (BD's «مخالفات الحضور» rate — BD Q32). */
  days?: number;
}
const ATTENDANCE_GROUP = {
  days: { $sum: 1 },
  late: { $sum: { $cond: [{ $eq: ['$status', 'late'] }, 1, 0] } },
  absent: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } },
  missing: { $sum: { $cond: [{ $and: [{ $in: ['$status', ['missing_in', 'missing_out']] }, { $eq: ['$final', true] }] }, 1, 0] } },
};
export async function attendanceSummaryByDepartment(fromDay: string, toDay: string): Promise<Map<string, AttendanceSummary>> {
  const rows = await AttendanceDay.aggregate<{ _id: unknown } & AttendanceSummary>([{ $match: { day: { $gte: fromDay, $lte: toDay }, departmentId: { $ne: null } } }, { $group: { _id: '$departmentId', ...ATTENDANCE_GROUP } }]);
  return new Map(rows.map((r) => [idOf(r._id), { late: r.late, absent: r.absent, missing: r.missing, days: r.days }]));
}
export async function attendanceSummaryByEmployee(employeeIds: unknown[], fromDay: string, toDay: string): Promise<Map<string, AttendanceSummary>> {
  if (!employeeIds.length) return new Map();
  const rows = await AttendanceDay.aggregate<{ _id: unknown } & AttendanceSummary>([{ $match: { employeeId: { $in: employeeIds }, day: { $gte: fromDay, $lte: toDay } } }, { $group: { _id: '$employeeId', ...ATTENDANCE_GROUP } }]);
  return new Map(rows.map((r) => [idOf(r._id), { late: r.late, absent: r.absent, missing: r.missing }]));
}

/**
 * «عدد الإنذارات» [HR §3.7; DECISIONS §34 GOV-r (b)]: the administrative actions delivered to each employee — the states
 * the employee's own «الإنذارات» lists (delivered, and after; a draft, one waiting for approval or a withdrawn one is not
 * counted). The count only: never the kind, the text, the dates or the penalty.
 */
const DELIVERED_ACTION_STATES = ['delivered', 'appealed', 'objection_window', 'court_objection', 'upheld'];
export async function disciplinaryCountsByEmployee(employeeIds: unknown[]): Promise<Map<string, number>> {
  if (!employeeIds.length) return new Map();
  return toMap(
    await DisciplinaryAction.aggregate([
      { $match: { employeeId: { $in: employeeIds }, deletedAt: null, state: { $in: DELIVERED_ACTION_STATES } } },
      { $group: { _id: '$employeeId', n: { $sum: 1 } } },
    ]),
  );
}
/** The same count per department (the department the action was issued in). */
export async function disciplinaryCountsByDepartment(): Promise<ByDept> {
  return toMap(
    await DisciplinaryAction.aggregate([
      { $match: { deletedAt: null, state: { $in: DELIVERED_ACTION_STATES }, departmentId: { $ne: null } } },
      { $group: { _id: '$departmentId', n: { $sum: 1 } } },
    ]),
  );
}

/**
 * The staff directory: name, number, department, job title, status and user — nothing personal. The job title is the
 * one HR's own screens and «الموظفون» report show (the position's `titleAr`).
 */
export interface StaffDirectoryRow {
  _id: unknown;
  employeeNumber: string;
  fullNameAr: string;
  departmentId: unknown;
  positionId?: unknown;
  positionTitleAr: string;
  status: string;
  userId?: unknown;
}
export async function staffDirectory(q: { departmentId?: string; q?: string; page: number; limit: number }): Promise<{ rows: StaffDirectoryRow[]; total: number }> {
  const filter: QueryFilter<unknown> = { deletedAt: null, ...ON_STAFF };
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.q) {
    const words = q.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [{ fullNameAr: { $regex: words } }, { fullNameAr: { $regex: normalizeArabic(words) } }, { employeeNumber: { $regex: words, $options: 'i' } }];
  }
  const [rows, total] = await Promise.all([
    Employee.find(filter).select('employeeNumber fullNameAr departmentId positionId status userId').sort({ fullNameAr: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Employee.countDocuments(filter),
  ]);
  const positionIds = [...new Set(rows.map((r) => r.positionId).filter(Boolean).map(String))];
  const titles = new Map((await Position.find({ _id: { $in: positionIds } }).select('titleAr').lean()).map((p) => [String(p._id), String(p.titleAr ?? '')]));
  return { rows: rows.map((r) => ({ ...r, positionTitleAr: r.positionId ? (titles.get(String(r.positionId)) ?? '') : '' })) as unknown as StaffDirectoryRow[], total };
}
