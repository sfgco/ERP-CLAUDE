import { csPeriodSchema } from '@eayni/shared';
import { riyadhDate, riyadhDayRange } from '../../core/dates/businessDays';
import { Task } from '../../core/tasks/model';
import { executiveFinanceSummary } from '../finance/reads';
import { attendanceSummaryByDepartment, attendanceSummaryByEmployee, disciplinaryCountsByDepartment, disciplinaryCountsByEmployee, hrRequestCountsByDepartment, staffDirectory, staffHeadcountByDepartment, type AttendanceSummary } from '../hr/reads';
import { ticketCountsByDepartment } from '../tickets/reads';
import { operationsSummary } from '../ops/reads';
import { conversationCounts, customerServiceActive } from '../cs/reads';
import { kpiActualsBetween as csKpiActualsBetween } from '../cs/kpi.service';
import { purchaseRequestCounts } from '../procurement/reads';
import { itProjectCounts, lateItProjects } from '../it/reads';
import { lateMarketingProjects, marketingProjectCounts } from '../marketing/reads';
import { lateBdProjects } from '../bd/reads';

/**
 * Governance's read ports [GOV §1.1, §1.2, §1.3; answer b; plan §10 «One door»; owner 2026-12-09]. Every figure Governance
 * shows from another department is read here, and only through the read functions that department exports (its
 * `reads.ts`, or a service function such as `kpiActuals()`) — never its models (CLAUDE.md «Architecture»). Nothing here
 * writes another department's record; personal data is never selected. The platform's own tasks (core) are read directly.
 */
const DONE_TASK = ['done', 'cancelled'] as const;
const idOf = (x: unknown) => (x == null ? '' : String(x));
type ByDept = Map<string, number>;
const toMap = (rows: { _id: unknown; n: number }[]): ByDept => new Map(rows.map((r) => [idOf(r._id), r.n]));

/** «الأداء المالي» [GOV §1.2]: Finance's own figures as the executive reads them. */
export async function financeFacts(fromDay: string, toDay: string, now = new Date()) {
  return executiveFinanceSummary(fromDay, toDay, riyadhDate(now));
}

/** Headcount on staff per department (HR's file; status only — HR §5). */
export const headcountByDepartment = staffHeadcountByDepartment;

/** HR self-service requests open and late (past the state's time), per department. */
export const hrRequestFacts = hrRequestCountsByDepartment;

/** Employee tickets [EP §9] open and late, per target department. */
export const ticketFacts = ticketCountsByDepartment;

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

/**
 * «المهام المنجزة» [DECISIONS §34 GOV-r (b)]: the platform's tasks done in a run of Riyadh days, per department and per
 * assignee — `completedAt` inside the days (a cancelled task is not done).
 */
export async function coreTasksDone(fromDay: string, toDay: string, userIds?: unknown[]) {
  const match = { deletedAt: null, status: 'done', completedAt: riyadhDayRange(fromDay, toDay), ...(userIds ? { assigneeId: { $in: userIds } } : {}) };
  const [byDept, byUser] = await Promise.all([
    userIds ? [] : Task.aggregate([{ $match: match }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]),
    userIds ? Task.aggregate([{ $match: match }, { $group: { _id: '$assigneeId', n: { $sum: 1 } } }]) : [],
  ]);
  return { byDepartment: toMap(byDept), byAssignee: toMap(byUser) };
}
/** «عدد الإنذارات» [HR §3.7; GOV-r (b)]: HR's count of the actions delivered — per employee and per department, nothing else. */
export const warningsByEmployee = disciplinaryCountsByEmployee;
export const warningsByDepartment = disciplinaryCountsByDepartment;

/** «الأداء التشغيلي» [GOV §1.2]: Operations' requests, visits and weights; Customer Service; Procurement; projects. */
export async function operationalFacts(fromDay: string, toDay: string, period: string, now = new Date()) {
  const today = riyadhDate(now);
  // Customer Service reads need its department in the org chart (its own rule); without it the cards show «—».
  const [ops, cs, csHere, procurement, it, mkt] = await Promise.all([
    operationsSummary(fromDay, toDay, now),
    conversationCounts(fromDay, toDay, now),
    customerServiceActive(),
    purchaseRequestCounts(fromDay, toDay),
    itProjectCounts(today),
    marketingProjectCounts(today),
  ]);
  // CS computes its KPIs per month (CS §6.10): a quarter or a year shows no response time. The month goes through CS's
  // shared strict month schema — month 13 and 00 are not months (DECISIONS §38.1; INSIGHTS_PLAN §5 C11). The KPIs are
  // read over the days asked: the whole month for the card, the same days of the month before for its comparison
  // (DECISIONS §45 Q1) — for a whole month the same figure as CS's monthly one.
  const kpis = csHere && csPeriodSchema.safeParse(period).success ? await csKpiActualsBetween({ from: fromDay, to: toDay }) : null;
  return {
    ops,
    cs: { received: cs?.received ?? null, open: cs?.open ?? null, responseTime: kpis?.['cs.response_time']?.actual ?? null, withinTarget: kpis?.['cs.within_target']?.actual ?? null },
    procurement,
    projects: { itOpen: it.open, itLate: it.late, mktOpen: mkt.open, mktLate: mkt.late },
  };
}

/**
 * HR's computed attendance days [HR §3.4] in a period: late arrivals, absences and missing punches of closed days. Read by
 * Business Development only (its «مخالفات الحضور» alert, BD Q32, and the attendance counts of its door): Governance and
 * Oversight reads no attendance since the reviewer's note of 2026-12-20 (DECISIONS §34 GOV-r (b)).
 */
export type AttendanceFacts = AttendanceSummary;
export const attendanceByDepartment = attendanceSummaryByDepartment;
export const attendanceByEmployee = attendanceSummaryByEmployee;

/** The employees of the hub [GOV §2 «الاطلاع على الموظفين»]: name, number, department, position and status — nothing else. */
export const staffList = staffDirectory;

/** «تأخر تنفيذ المهام والمشاريع» [GOV §1.6; Q20]: the platform's tasks and the IT and Marketing projects past their date. */
export async function lateWork(now = new Date(), cap = 500) {
  const today = riyadhDate(now);
  const [tasks, it, mkt, bd] = await Promise.all([
    Task.find({ ...openTask, dueAt: { $ne: null, $lt: now } }).select('number title departmentId dueAt').limit(cap).lean(),
    lateItProjects(today, cap),
    lateMarketingProjects(today, cap),
    lateBdProjects(today, cap),
  ]);
  return [
    ...tasks.map((t) => ({ kind: 'task' as const, refId: t._id, departmentId: t.departmentId ?? null, number: t.number, titleAr: t.title, due: riyadhDate(t.dueAt as Date) })),
    ...it.map((p) => ({ kind: 'it_project' as const, refId: p._id, departmentId: null, departmentCode: 'it', number: p.number, titleAr: p.nameAr, due: p.dueDate })),
    ...mkt.map((p) => ({ kind: 'mkt_project' as const, refId: p._id, departmentId: p.departmentId ?? null, number: p.number, titleAr: p.nameAr, due: p.endDate })),
    // bd-b3 (port P4): Business Development's development projects past their end date [BD §1.5].
    ...bd.map((p) => ({ kind: 'bd_project' as const, refId: p._id, departmentId: p.departmentId ?? null, number: p.number, titleAr: p.nameAr, due: p.endDate })),
  ];
}
