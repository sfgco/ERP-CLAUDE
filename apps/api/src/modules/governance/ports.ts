import { OPEN_TICKET_STATES, normalizeArabic } from '@eayni/shared';
import type { FilterQuery } from 'mongoose';
import { riyadhDate } from '../../core/dates/businessDays';
import { Task } from '../../core/tasks/model';
import { Department } from '../../core/org/model';
import { Employee } from '../hr/model';
import { ON_STAFF } from '../hr/dashboard.queries';
import { HrRequest } from '../hr/requests.model';
import { AttendanceDay } from '../hr/attendance.model';
import { Ticket } from '../tickets/model';
import { OpsJob, OpsVisit } from '../ops/model';
import { jobFilter, syncJobs } from '../ops/jobs.service';
import { summarize } from '../ops/weights/service';
import { CsConversation } from '../cs/model';
import { conversationFilter } from '../cs/conversations.service';
import { kpiActuals as csKpiActuals } from '../cs/kpi.service';
import { PrcRequest } from '../procurement/model';
import { ItProject } from '../it/projects.model';
import { MktProject } from '../marketing/model';
import { revenueFacts } from '../finance/invoices.service';
import { revenueRows, revenueTotals } from '../finance/revenue.service';
import { duesFilter, expenseFilter, moneyTotals } from '../finance/payments.service';
import { syncCases } from '../finance/cases.service';
import type { FinReach } from '../finance/access';
import { systemReader } from './actuals';

/**
 * Governance's read ports [GOV §1.1, §1.2, §1.3; answer b; plan §10 «One door»]. Every figure Governance shows from another
 * department is read here, through the owning module's own functions where it has them and its collections otherwise —
 * nothing in this file writes another department's record. (Finance and Operations refresh their own mirrors when read,
 * exactly as their own dashboards do.) Personal data is never selected.
 */
const DONE_TASK = ['done', 'cancelled'];
const OPEN_PROJECT = { $nin: ['completed', 'cancelled'] };
const dayStart = (d: string) => new Date(`${d}T00:00:00+03:00`);
const dayEnd = (d: string) => new Date(`${d}T23:59:59.999+03:00`);
const idOf = (x: unknown) => (x == null ? '' : String(x));
type ByDept = Map<string, number>;
const toMap = (rows: { _id: unknown; n: number }[]): ByDept => new Map(rows.map((r) => [idOf(r._id), r.n]));

/** What the executive reads of Finance (read-only, the HR sources left to Finance — FIN §12). */
const EXECUTIVE_VIEW: FinReach = { userId: '', finance: false, financeManager: false, executive: true, reader: true, managed: [], delegated: [], raise: [] };

/** «الأداء المالي» [GOV §1.2]: Finance's own figures for the period; receivables and payables as of today. */
export async function financeFacts(fromDay: string, toDay: string, now = new Date()) {
  await syncCases();
  const today = riyadhDate(now);
  const revenue = await revenueFacts(systemReader() as never, { scope: 'all', departmentIds: [] }, { issuedFrom: fromDay, issuedTo: toDay });
  const expenses = await moneyTotals(expenseFilter(EXECUTIVE_VIEW, { from: fromDay, to: toDay } as never));
  const receivable = revenueTotals(await revenueRows({ side: 'invoiced' } as never)).remainingHalalas;
  const payable = await moneyTotals(duesFilter(EXECUTIVE_VIEW, {}, today, null));
  const overdue = await moneyTotals(duesFilter(EXECUTIVE_VIEW, { view: 'overdue' }, today, null));
  return {
    revenueHalalas: revenue.revenueHalalas,
    expensesApprovedHalalas: expenses.approvedHalalas,
    expensesPaidHalalas: expenses.paidHalalas,
    receivableHalalas: receivable,
    payableHalalas: payable.remainingHalalas,
    payableOverdueHalalas: overdue.remainingHalalas,
  };
}

/** Headcount on staff per department (HR's file; status only — HR §5). */
export async function headcountByDepartment(): Promise<ByDept> {
  return toMap(await Employee.aggregate([{ $match: { deletedAt: null, ...ON_STAFF } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]));
}

/** HR self-service requests open and late (past the state's time), per department. */
export async function hrRequestFacts(now = new Date()) {
  const open = { closedAt: null };
  const [o, l] = await Promise.all([
    HrRequest.aggregate([{ $match: open }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    HrRequest.aggregate([{ $match: { ...open, dueAt: { $ne: null, $lt: now } } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
  ]);
  return { open: toMap(o), late: toMap(l) };
}

/** Employee tickets [EP §9] open and late, per target department. */
export async function ticketFacts(now = new Date()) {
  const open = { deletedAt: null, state: { $in: [...OPEN_TICKET_STATES] } };
  const [o, l] = await Promise.all([
    Ticket.aggregate([{ $match: open }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    Ticket.aggregate([{ $match: { ...open, dueAt: { $ne: null, $lt: now } } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
  ]);
  return { open: toMap(o), late: toMap(l) };
}

const openTask = { deletedAt: null, status: { $nin: DONE_TASK } };
const lateTask = (now: Date) => ({ ...openTask, $or: [{ status: 'late' }, { dueAt: { $ne: null, $lt: now } }] });
/** The platform's tasks [EP §10] open and late, per department (or per assignee). */
export async function coreTaskFacts(now = new Date()) {
  const [o, l] = await Promise.all([
    Task.aggregate([{ $match: openTask }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    Task.aggregate([{ $match: lateTask(now) }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
  ]);
  return { open: toMap(o), late: toMap(l) };
}
export async function coreTasksByAssignee(userIds: unknown[], now = new Date()) {
  const [o, l] = await Promise.all([
    Task.aggregate([{ $match: { ...openTask, assigneeId: { $in: userIds } } }, { $group: { _id: '$assigneeId', n: { $sum: 1 } } }]),
    Task.aggregate([{ $match: { ...lateTask(now), assigneeId: { $in: userIds } } }, { $group: { _id: '$assigneeId', n: { $sum: 1 } } }]),
  ]);
  return { open: toMap(o), late: toMap(l) };
}

/** «الأداء التشغيلي» [GOV §1.2]: Operations' requests, visits and weights; Customer Service; Procurement; projects. */
export async function operationalFacts(fromDay: string, toDay: string, period: string, now = new Date()) {
  await syncJobs();
  const count = (q: Record<string, unknown>) => OpsJob.countDocuments(jobFilter(q, '', now));
  const window = { $gte: dayStart(fromDay), $lte: dayEnd(toDay) };
  const [incoming, open, late, completed] = await Promise.all([count({ from: fromDay, to: toDay }), count({ open: 'true' }), count({ late: 'true' }), count({ from: fromDay, to: toDay, phase: 'completed' })]);
  const visits = await OpsVisit.aggregate<{ _id: string; n: number }>([{ $match: { deletedAt: null, scheduledStart: window } }, { $group: { _id: '$state', n: { $sum: 1 } } }]);
  const v = new Map(visits.map((x) => [x._id, x.n]));
  const scheduled = visits.filter((x) => x._id !== 'cancelled').reduce((s, x) => s + x.n, 0);
  const weights = await summarize({ from: fromDay, to: toDay, groupBy: 'material' }, 'ops');
  // Customer Service reads need its department in the org chart (its own rule); without it the cards show «—».
  const csHere = !!(await Department.exists({ code: 'cs', deletedAt: null }));
  const [csReceived, csOpen] = csHere
    ? await Promise.all([CsConversation.countDocuments(conversationFilter({ from: fromDay, to: toDay } as never, '', now)), CsConversation.countDocuments(conversationFilter({ open: 'true' } as never, '', now))])
    : [null, null];
  // CS computes its KPIs per month (CS §6.10): a quarter or a year shows no response time.
  const kpis = csHere && /^\d{4}-\d{2}$/.test(period) ? await csKpiActuals(period) : null;
  const prcWindow = { $gte: dayStart(fromDay), $lte: dayEnd(toDay) };
  const [prcReceived, prcOpen] = await Promise.all([
    PrcRequest.countDocuments({ deletedAt: null, state: { $ne: 'draft' }, createdAt: prcWindow }),
    PrcRequest.countDocuments({ deletedAt: null, state: { $ne: 'draft' }, closedAt: null }),
  ]);
  const today = riyadhDate(now);
  const [itOpen, itLate, mktOpen, mktLate] = await Promise.all([
    ItProject.countDocuments({ state: OPEN_PROJECT }),
    ItProject.countDocuments({ state: OPEN_PROJECT, dueDate: { $lt: today } }),
    MktProject.countDocuments({ deletedAt: null, state: OPEN_PROJECT }),
    MktProject.countDocuments({ deletedAt: null, state: OPEN_PROJECT, endDate: { $nin: [null, ''], $lt: today } }),
  ]);
  return {
    ops: { incoming, open, late, completed, visitsScheduled: scheduled, visitsDone: v.get('done') ?? 0, weightKg: weights.totalKg },
    cs: { received: csReceived, open: csOpen, responseTime: kpis?.['cs.response_time']?.actual ?? null, withinTarget: kpis?.['cs.within_target']?.actual ?? null },
    procurement: { received: prcReceived, open: prcOpen },
    projects: { itOpen, itLate, mktOpen, mktLate },
  };
}

/** HR's computed attendance days [HR §3.4] in a period: late arrivals, absences and missing punches of closed days. */
const ATTENDANCE_GROUP = {
  late: { $sum: { $cond: [{ $eq: ['$status', 'late'] }, 1, 0] } },
  absent: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } },
  missing: { $sum: { $cond: [{ $and: [{ $in: ['$status', ['missing_in', 'missing_out']] }, { $eq: ['$final', true] }] }, 1, 0] } },
};
export interface AttendanceFacts {
  late: number;
  absent: number;
  missing: number;
}
export async function attendanceByDepartment(fromDay: string, toDay: string): Promise<Map<string, AttendanceFacts>> {
  const rows = await AttendanceDay.aggregate<{ _id: unknown } & AttendanceFacts>([{ $match: { day: { $gte: fromDay, $lte: toDay }, departmentId: { $ne: null } } }, { $group: { _id: '$departmentId', ...ATTENDANCE_GROUP } }]);
  return new Map(rows.map((r) => [idOf(r._id), { late: r.late, absent: r.absent, missing: r.missing }]));
}
export async function attendanceByEmployee(employeeIds: unknown[], fromDay: string, toDay: string): Promise<Map<string, AttendanceFacts>> {
  if (!employeeIds.length) return new Map();
  const rows = await AttendanceDay.aggregate<{ _id: unknown } & AttendanceFacts>([{ $match: { employeeId: { $in: employeeIds }, day: { $gte: fromDay, $lte: toDay } } }, { $group: { _id: '$employeeId', ...ATTENDANCE_GROUP } }]);
  return new Map(rows.map((r) => [idOf(r._id), { late: r.late, absent: r.absent, missing: r.missing }]));
}

/** The employees of the hub [GOV §2 «الاطلاع على الموظفين»]: name, number, department, position and status — nothing else. */
export async function staffList(q: { departmentId?: string; q?: string; page: number; limit: number }) {
  const filter: FilterQuery<unknown> = { deletedAt: null, ...ON_STAFF };
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.q) {
    const words = q.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [{ fullNameAr: { $regex: words } }, { fullNameAr: { $regex: normalizeArabic(words) } }, { employeeNumber: { $regex: words, $options: 'i' } }];
  }
  const [rows, total] = await Promise.all([
    Employee.find(filter).select('employeeNumber fullNameAr departmentId positionId status userId').sort({ fullNameAr: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Employee.countDocuments(filter),
  ]);
  return { rows: rows as unknown as { _id: unknown; employeeNumber: string; fullNameAr: string; departmentId: unknown; positionId?: unknown; status: string; userId?: unknown }[], total };
}

/** «تأخر تنفيذ المهام والمشاريع» [GOV §1.6; Q20]: the platform's tasks and the IT and Marketing projects past their date. */
export async function lateWork(now = new Date(), cap = 500) {
  const today = riyadhDate(now);
  const [tasks, it, mkt] = await Promise.all([
    Task.find({ ...openTask, dueAt: { $ne: null, $lt: now } }).select('number title departmentId dueAt').limit(cap).lean(),
    ItProject.find({ state: OPEN_PROJECT, dueDate: { $lt: today } }).select('number nameAr dueDate').limit(cap).lean(),
    MktProject.find({ deletedAt: null, state: OPEN_PROJECT, endDate: { $nin: [null, ''], $lt: today } }).select('number nameAr departmentId endDate').limit(cap).lean(),
  ]);
  return [
    ...tasks.map((t) => ({ kind: 'task' as const, refId: t._id, departmentId: t.departmentId ?? null, number: t.number, titleAr: t.title, due: riyadhDate(t.dueAt as Date) })),
    ...it.map((p) => ({ kind: 'it_project' as const, refId: p._id, departmentId: null, departmentCode: 'it', number: p.number, titleAr: p.nameAr, due: String(p.dueDate) })),
    ...mkt.map((p) => ({ kind: 'mkt_project' as const, refId: p._id, departmentId: p.departmentId ?? null, number: p.number, titleAr: p.nameAr, due: String(p.endDate) })),
  ];
}
