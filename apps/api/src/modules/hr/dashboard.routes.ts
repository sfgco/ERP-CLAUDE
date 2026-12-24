import { Router } from 'express';
import type { HrDrill, KpiComparison, KpiDayRange, RoleAssignment } from '@eayni/shared';
import {
  HR_DASHBOARD_CHANGES_DAYS,
  HR_DASHBOARD_PROBATION_DAYS,
  OPEN_TASK_STATUSES,
  hrDashboardDrills,
  hrDrillHref,
  isCalendarDay,
} from '@eayni/shared';
import type { SummaryFigureInput } from '../../core/insights/weeklySummary';
import { asyncHandler } from '../../core/http/async';
import { noStore } from '../../core/http/cache';
import { compareKpi, freshness, previousWindow } from '../../core/kpi/compare';
import { riyadhDate, riyadhDayRange, startOfRiyadhWeek } from '../../core/dates/businessDays';
import type { AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden } from '../../core/http/errors';
import { requireAuth } from '../../core/auth/middleware';
import { authorize } from '../../core/rbac/authorize';
import { effectivePermission, fieldRestrictions } from '../../core/rbac/service';
import { Task } from '../../core/tasks/model';
import { CalendarEvent } from '../../core/calendar/model';
import { DocumentRecord } from '../../core/documents/model';
import { Department, Branch } from '../../core/org/model';
import { Ticket } from '../tickets/model';
import { teamTicketsFilter } from '../tickets/service';
import { Contract, Employee, EmployeeEvent } from './model';
import { HrRequest } from './requests.model';
import { PENDING_STATES } from './requests.routes';
import { EXPIRING_KINDS, expiringRows, visibleExpiringKinds, type ExpiringKind } from './expiring';
import { EmployeeReport } from './reports.model';
import { AttendanceDay } from './attendance.model';
import { Appraisal, AppraisalCycle, Goal } from './performance.model';
import { Training } from './training.model';
import { Applicant, JobRequisition, Offer } from './recruitment.model';
import { Offboarding } from './offboarding.model';
import { legalSettingsStatus } from './offboarding.service';
import { saudizationStatus } from './recruitment.service';
import { ensureDaysComputed, summarizeDays } from './attendance.service';
import { ON_STAFF, leaveActiveOnFilter, probationEndingEmployeeIds } from './dashboard.queries';
import { User } from '../../core/auth/model';
import { isPresent, type FieldsOf } from '../../db';

export const dashboardRouter = Router();
type ChangeType = FieldsOf<typeof EmployeeEvent>['type'];
const CHANGE_TYPES: readonly ChangeType[] = ['transfer', 'promotion'];
const isChangeType = (t: string): t is ChangeType => (CHANGE_TYPES as readonly string[]).includes(t);
const DAY = 86_400_000;

/**
 * The figures of the HR dashboard that happened in a run of Riyadh days [HR §5 ثانياً، رابعاً، خامساً] — what a card
 * compares with its previous window [DECISIONS §45 Q1, Q2]. Counted with the same filters, over the same employees, as
 * the cards themselves: requests submitted and decided, the computed attendance days (days nobody opened yet are computed
 * first, as the list does) and the trainings that ended.
 */
async function hrPeriodFigures(range: KpiDayRange, employeeIds: string[], now: Date) {
  const inRange = riyadhDayRange(range.from, range.to)!;
  await ensureDaysComputed(employeeIds, range.from, range.to, now);
  const [created, decided, dayRows, trainingsCompleted] = await Promise.all([
    HrRequest.countDocuments({ deletedAt: null, createdAt: inRange }),
    HrRequest.find({ deletedAt: null, 'decision.at': inRange }).select('decision.outcome').lean(),
    AttendanceDay.find({ day: { $gte: range.from, $lte: range.to }, employeeId: { $in: employeeIds } })
      .select('status scheduled workedMinutes lateMinutes overtimeMinutes overtimeApprovedMinutes earlyLeaveMinutes final')
      .lean(),
    Training.countDocuments({ deletedAt: null, state: 'completed', endAt: inRange }),
  ]);
  const att = summarizeDays(dayRows as never);
  return {
    requestsNew: created,
    requestsApproved: decided.filter((r) => r.decision?.outcome === 'approved').length,
    requestsRejected: decided.filter((r) => r.decision?.outcome === 'rejected').length,
    absent: att.absentDays,
    late: att.lateDays,
    missingPunches: att.missingPunchDays,
    workedMinutes: att.workedMinutes,
    overtimeApprovedMinutes: att.overtimeApprovedMinutes,
    trainingsCompleted,
  };
}
type HrFigures = Awaited<ReturnType<typeof hrPeriodFigures>>;

/**
 * The dashboard's period cards for one week — what «الملخص الأسبوعي» compares with the week before [INSIGHTS_PLAN §3.6;
 * DECISIONS §45 Q30, «I9 built — part 3a»]: `hrPeriodFigures` over the dashboard's own employee list — every file on staff,
 * the list of whoever sees all employees — with the cards' labels and lists (`hrDashboardDrills`). HR declares no direction
 * for these counts, so every change is grey (Q20). Of the employee file only the id is read: no name, salary, identity or
 * bank field, and nothing of the payroll.
 */
export async function weeklyFigures(range: KpiDayRange, now = new Date()): Promise<SummaryFigureInput[]> {
  const ids = (await Employee.find({ deletedAt: null, ...ON_STAFF }).select('_id').lean()).map((e) => String(e._id));
  const f = await hrPeriodFigures(range, ids, now);
  const drill = hrDashboardDrills(range, riyadhDate(now));
  const card = (key: keyof HrFigures, labelAr: string, d: HrDrill): SummaryFigureInput => ({
    key,
    labelAr,
    unit: 'count',
    value: f[key],
    link: hrDrillHref(d),
  });
  return [
    card('requestsNew', 'الطلبات الجديدة', drill.reqNew),
    card('requestsApproved', 'الطلبات المعتمدة', drill.reqApproved),
    card('requestsRejected', 'الطلبات المرفوضة', drill.reqRejected),
    card('absent', 'عدد حالات الغياب', drill.attAbsent),
    card('late', 'عدد حالات التأخير', drill.attLate),
    // The card shows hours; the change is the same as on the minutes it compares.
    { key: 'workedHours', labelAr: 'إجمالي ساعات العمل', unit: 'hours', value: f.workedMinutes / 60, link: hrDrillHref(drill.attHours) },
    card('missingPunches', 'حالات عدم تسجيل الحضور أو الانصراف', drill.attMissing),
    card('trainingsCompleted', 'الدورات التدريبية المنفذة', drill.perfTrainings),
  ];
}

/**
 * Direct-manager dashboard [EP §16]: my team (direct reports, plus the department for a department manager),
 * their tasks by status and overdue, requests waiting on me, reports awaiting review, team meetings this week.
 */
dashboardRouter.get(
  '/manager',
  requireAuth(),
  noStore,
  asyncHandler(async (req: AuthedRequest, res) => {
    const user = req.auth.user;
    const me = await Employee.findOne({ userId: user._id, deletedAt: null }).select('_id').lean();
    const eff = await effectivePermission(
      user.roles as RoleAssignment[],
      user.departmentId ? String(user.departmentId) : undefined,
      'hr.employees',
      'view',
      String(user._id),
    );
    const or: Record<string, unknown>[] = [];
    if (me) or.push({ directManagerId: me._id });
    if (eff?.scope === 'department' && eff.departmentIds.length)
      or.push({ departmentId: { $in: eff.departmentIds } });
    if (!or.length) throw forbidden('هذه اللوحة للمديرين المباشرين ومديري الأقسام');
    const team = await Employee.find({ $or: or, deletedAt: null, _id: { $ne: me?._id } })
      .select('status userId secondment')
      .lean();
    if (!team.length && eff?.scope !== 'department')
      throw forbidden('هذه اللوحة للمديرين المباشرين ومديري الأقسام');
    const userIds = team.map((t) => t.userId).filter(isPresent);
    const now = new Date();
    const weekStart = startOfRiyadhWeek(now); // review G11: shared Riyadh helper
    const weekEnd = new Date(weekStart.getTime() + 7 * DAY);
    const [tasks, requestsPending, reportsPending, meetings, tickets] = await Promise.all([
      Task.find({ assigneeId: { $in: userIds }, deletedAt: null })
        .select('status dueAt')
        .lean(),
      HrRequest.countDocuments({ directManagerUserId: user._id, state: 'awaiting_manager', deletedAt: null }),
      EmployeeReport.countDocuments({ userId: { $in: userIds }, state: 'submitted', deletedAt: null }),
      CalendarEvent.countDocuments({
        deletedAt: null,
        status: { $in: ['scheduled', 'rescheduled'] },
        startAt: { $gte: weekStart, $lt: weekEnd },
        $or: [{ ownerId: user._id }, { participantIds: { $in: [user._id, ...userIds] } }],
      }),
      Ticket.countDocuments(await teamTicketsFilter(String(user._id), true)), // same filter as tickets?view=team (follow-up 5)
    ]);
    const byStatus: Record<string, number> = {};
    let overdue = 0;
    for (const t of tasks) {
      byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
      if ((OPEN_TASK_STATUSES as readonly string[]).includes(t.status) && t.dueAt && t.dueAt < now) overdue++;
    }
    res.json({
      team: {
        total: team.length,
        active: team.filter((t) => t.status === 'active' || t.status === 'field_work').length,
        onLeave: team.filter((t) => t.status === 'on_leave').length,
        seconded: team.filter((t) => t.status === 'seconded').length,
        other: team.filter((t) => !['active', 'field_work', 'on_leave', 'seconded'].includes(t.status))
          .length,
      },
      tasks: {
        byStatus,
        overdue,
        open: tasks.filter((t) => (OPEN_TASK_STATUSES as readonly string[]).includes(t.status)).length,
      },
      tickets: { open: tickets },
      requestsPending,
      reportsPending,
      meetingsThisWeek: meetings,
      // No period on this dashboard [DECISIONS §45 Q2 (a); INSIGHTS_PLAN §3.2]: every card counts «الآن» — «لقطة حالية» —
      // and «آخر تحديث» is the server's read time.
      snapshotCards: ['team', 'onLeave', 'seconded', 'tasksOpen', 'tasksOverdue', 'requestsPending', 'reportsPending', 'meetingsThisWeek', 'ticketsOpen'],
      ...freshness(null, now),
    });
  }),
);

/**
 * HR dashboard [HR §5]: headcount by department / branch / nationality / contract type, expiring documents and
 * contracts (30 / 60 / 90 days), request queues by type and age, secondments without report, probation ending,
 * recent transfers and promotions. Cards for modules not built yet are absent, not zero.
 */
dashboardRouter.get(
  '/hr',
  requireAuth(),
  noStore,
  authorize('hr.employees', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.authz!.scope !== 'all') throw forbidden('لوحة الموارد البشرية لمن يرى كل الموظفين');
    const now = new Date();
    const d = (days: number) => new Date(now.getTime() + days * DAY);
    // Period of the request cards [HR §5 رابعاً]: Riyadh days the calendar has (DECISIONS §38), default the current month.
    const today = riyadhDate(now);
    const period = {
      from: typeof req.query.from === 'string' && isCalendarDay(req.query.from) ? req.query.from : `${today.slice(0, 7)}-01`,
      to: typeof req.query.to === 'string' && isCalendarDay(req.query.to) ? req.query.to : today,
    };
    // A viewer whose field rules hide the identity (Finance — ERP-005) gets no identity card or count.
    const { hidden } = await fieldRestrictions(req.auth.user.roles as RoleAssignment[], 'hr.employees');
    const identityHidden = hidden.has('identity');
    const employees = await Employee.find({ deletedAt: null, ...ON_STAFF })
      .select('departmentId branchId nationality employmentType status secondment identity.expiryDate')
      .lean();
    const [depts, branches, contracts, documents, requests, probation, events, pending, needsCompletion] = await Promise.all([
      Department.find().select('nameAr').lean(),
      Branch.find().select('nameAr').lean(),
      Contract.find({ status: { $in: ['active', 'renewing'] } })
        .select('employeeId type endDate probationEndDate')
        .lean(),
      DocumentRecord.find({ deletedAt: null, ownerType: 'employee', expiryDate: { $ne: null, $lte: d(90) } })
        .select('expiryDate ownerId type version')
        .sort({ version: -1 })
        .lean()
        // Latest version per owner + type only (review G5).
        .then((rows) =>
          rows.filter(
            (r, i, arr) => arr.findIndex((x) => x.ownerId === r.ownerId && x.type === r.type) === i,
          ),
        ),
      HrRequest.find({ deletedAt: null, closedAt: null })
        .select('type state pendingWith createdAt stateEnteredAt')
        .lean(),
      probationEndingEmployeeIds(HR_DASHBOARD_PROBATION_DAYS, now),
      EmployeeEvent.find({ type: { $in: ['transfer', 'promotion'] }, at: { $gte: d(-HR_DASHBOARD_CHANGES_DAYS) } })
        .sort({ at: -1 })
        .lean(),
      HrRequest.countDocuments({ deletedAt: null, closedAt: null, state: { $in: PENDING_STATES } }),
      HrRequest.countDocuments({ deletedAt: null, state: 'needs_completion' }),
    ]);
    const count = <T>(items: T[], key: (x: T) => string | undefined) => {
      const m = new Map<string, number>();
      for (const i of items) {
        const k = key(i) ?? '—';
        m.set(k, (m.get(k) ?? 0) + 1);
      }
      return [...m.entries()].map(([k, v]) => ({ key: k, count: v })).sort((a, b) => b.count - a.count);
    };
    const deptName = new Map(depts.map((x) => [String(x._id), x.nameAr]));
    const branchName = new Map(branches.map((x) => [String(x._id), x.nameAr]));
    const buckets = (dates: (Date | null | undefined)[]) => ({
      d30: dates.filter((x) => x && x <= d(30)).length,
      d60: dates.filter((x) => x && x > d(30) && x <= d(60)).length,
      d90: dates.filter((x) => x && x > d(60) && x <= d(90)).length,
    });
    const ageDays = (r: { createdAt?: Date }) =>
      Math.floor((now.getTime() - new Date(r.createdAt ?? now).getTime()) / DAY);
    const employeeIds = new Set(employees.map((e) => String(e._id)));
    const liveContracts = contracts.filter((c) => employeeIds.has(String(c.employeeId)));
    const liveDocuments = documents.filter((x) => employeeIds.has(String(x.ownerId)));
    // «حسب نوع العقد» counts employees, so the bar equals the employee list it opens (one row per employee and type).
    const contractHolders = liveContracts.filter(
      (c, i, arr) => arr.findIndex((x) => String(x.employeeId) === String(c.employeeId) && x.type === c.type) === i,
    );
    // «الحضور والانصراف» [HR §5 ثانياً] over the period, from the computed days, with the requests and trainings of the
    // period (hrPeriodFigures); «في إجازة» = approved leave today.
    // The previous period [DECISIONS §45 Q1]: the period cut at today, against the same days of the period before, read
    // with the same function over the same employees. HR declares no direction for these counts, so their arrows are grey.
    const ids = [...employeeIds];
    const cmp = previousWindow(period.from, period.to, now);
    const shown = await hrPeriodFigures(period, ids, now);
    const [onLeaveToday, previous, current] = await Promise.all([
      HrRequest.countDocuments({ deletedAt: null, employeeId: { $in: ids }, ...leaveActiveOnFilter(today) }),
      cmp ? hrPeriodFigures(cmp.previous, ids, now) : null,
      cmp && cmp.current.to !== period.to ? hrPeriodFigures(cmp.current, ids, now) : shown,
    ]);
    const versus = (k: keyof HrFigures): KpiComparison | null =>
      previous ? compareKpi(current[k], previous[k], { unit: /Minutes$/.test(k) ? 'minutes' : 'count' }) : null;
    // «مؤشرات الأداء» [HR §5 خامساً]: appraisal completion of the open cycles, employees with goals, trainings done in the period.
    const openCycles = await AppraisalCycle.find({ state: 'open' }).select('_id').lean();
    const [apprTotal, apprDone, withGoals] = await Promise.all([
      Appraisal.countDocuments({ cycleId: { $in: openCycles.map((c) => c._id) }, state: { $ne: 'cancelled' } }),
      Appraisal.countDocuments({ cycleId: { $in: openCycles.map((c) => c._id) }, state: { $in: ['approved', 'acknowledged'] } }),
      Goal.distinct('employeeId', { deletedAt: null, state: { $in: ['active', 'achieved'] }, employeeId: { $in: [...employeeIds] } }).then((x) => x.length),
    ]);
    res.json({
      performance: {
        appraisalCompletionBp: apprTotal ? Math.round((apprDone / apprTotal) * 10_000) : null,
        appraisalsTotal: apprTotal,
        appraisalsDone: apprDone,
        employeesWithGoals: withGoals,
        trainingsCompleted: shown.trainingsCompleted,
        promotions: events.filter((e) => e.type === 'promotion').length,
      },
      attendance: {
        period,
        absent: shown.absent,
        late: shown.late,
        missingPunches: shown.missingPunches,
        workedMinutes: shown.workedMinutes,
        overtimeApprovedMinutes: shown.overtimeApprovedMinutes,
        onLeaveToday,
      },
      headcount: {
        total: employees.length,
        byDepartment: count(employees, (e) => deptName.get(String(e.departmentId))).map((x) => ({
          ...x,
          departmentId: depts.find((dd) => dd.nameAr === x.key)?._id,
        })),
        byBranch: count(employees, (e) => (e.branchId ? branchName.get(String(e.branchId)) : undefined)).map((x) => ({
          ...x,
          branchId: branches.find((bb) => bb.nameAr === x.key)?._id ?? null,
        })),
        byNationality: count(employees, (e) => e.nationality),
        byContractType: count(contractHolders, (c) => c.type),
        // «توزيع الموظفين حسب الجنسية ونوع التوظيف» [HR §5 أولاً]
        byEmploymentType: count(employees, (e) => e.employmentType),
        byStatus: count(employees, (e) => e.status),
      },
      expiring: {
        contracts: buckets(liveContracts.map((c) => c.endDate)),
        identities: identityHidden ? undefined : buckets(employees.map((e) => e.identity?.expiryDate)),
        documents: buckets(liveDocuments.map((x) => x.expiryDate)),
        // «المستندات التي تحتاج إلى تحديث» [HR §5 ثالثاً]: already past their expiry (documents and identities).
        needsUpdate:
          liveDocuments.filter((x) => x.expiryDate && x.expiryDate < now).length +
          (identityHidden ? 0 : employees.filter((e) => e.identity?.expiryDate && e.identity.expiryDate < now).length),
      },
      // «الطلبات الجديدة، المعلقة، المعتمدة، المرفوضة، التي تحتاج إلى استكمال» [HR §5 رابعاً]: new / approved / rejected
      // are counted in the period, pending and needs-completion are the live backlog whatever the submission date.
      requestsByState: {
        period,
        new: shown.requestsNew,
        pending,
        approved: shown.requestsApproved,
        rejected: shown.requestsRejected,
        needsCompletion,
      },
      requests: {
        open: requests.length,
        byType: count(requests, (r) => r.type),
        byPendingWith: count(requests, (r) => r.pendingWith ?? undefined),
        byAge: {
          d0_2: requests.filter((r) => ageDays(r) <= 2).length,
          d3_7: requests.filter((r) => ageDays(r) > 2 && ageDays(r) <= 7).length,
          d8plus: requests.filter((r) => ageDays(r) > 7).length,
        },
      },
      secondmentsWithoutReport: employees.filter((e) => e.secondment?.destination && !e.secondment.reportedAt)
        .length,
      probationEnding30: probation.filter((id) => employeeIds.has(String(id))).length,
      // H3b [HR §5 «التوظيف», «إنهاء الخدمة»; DECISIONS §22 O2]: queues, the Saudization rate and the blank legal settings.
      recruitment: {
        openRequisitions: await JobRequisition.countDocuments({ deletedAt: null, state: { $in: ['submitted', 'approved', 'posted'] } }),
        awaitingApproval: await JobRequisition.countDocuments({ deletedAt: null, state: 'submitted' }),
        applicantsInPipeline: await Applicant.countDocuments({ deletedAt: null, stage: { $in: ['new', 'screened', 'shortlisted', 'interviewing', 'offered'] } }),
        offersPending: await Offer.countDocuments({ deletedAt: null, state: 'pending_approval' }),
        offersAccepted: await Offer.countDocuments({ deletedAt: null, state: 'accepted' }),
        govRegistrationMissing: await Offer.countDocuments({ deletedAt: null, state: { $in: ['contracted', 'onboarded'] }, $or: [{ 'govRegistration.qiwaRef': null }, { 'govRegistration.gosiRef': null }] }),
      },
      offboarding: {
        resignationsPending: await Offboarding.countDocuments({ deletedAt: null, state: { $in: ['resignation_submitted', 'resignation_postponed'] } }),
        awaitingReview: await Offboarding.countDocuments({ deletedAt: null, state: 'under_review' }),
        inProgress: await Offboarding.countDocuments({ deletedAt: null, state: 'approved' }),
        settlementsDueSoon: await Offboarding.countDocuments({ deletedAt: null, state: 'approved', 'settlement.state': { $ne: 'paid' }, 'settlement.dueAt': { $lte: d(3) } }),
      },
      saudization: await saudizationStatus().then((s) => ({ ratePct: s.ratePct, requiredRatePct: s.setting.requiredRatePct, below: s.below })),
      legalSettings: await legalSettingsStatus(),
      recentChangesTotal: events.length,
      // The period cards against the same days of the period before (Q1), by the card's place in the answer; the figures
      // themselves keep their shape. The cards that count «الآن» are named in `snapshotCards` (Q2 (a)). The rolling
      // «الترقيات والتغييرات الوظيفية» (the last days, not the period) and the appraisal completion of the open cycles
      // have neither.
      compare: {
        'requestsByState.new': versus('requestsNew'),
        'requestsByState.approved': versus('requestsApproved'),
        'requestsByState.rejected': versus('requestsRejected'),
        'attendance.absent': versus('absent'),
        'attendance.late': versus('late'),
        'attendance.missingPunches': versus('missingPunches'),
        'attendance.workedMinutes': versus('workedMinutes'),
        'performance.trainingsCompleted': versus('trainingsCompleted'),
      },
      snapshotCards: [
        'headcount.total',
        'requests.open',
        'secondmentsWithoutReport',
        'probationEnding30',
        'expiring.contracts',
        'expiring.identities',
        'expiring.documents',
        'expiring.needsUpdate',
        'requestsByState.pending',
        'requestsByState.needsCompletion',
        'attendance.onLeaveToday',
        'performance.employeesWithGoals',
      ],
      ...freshness(cmp, now),
      recentChanges: events.slice(0, 20).map((e) => ({
        _id: e._id,
        employeeId: e.employeeId,
        type: e.type,
        at: e.at,
        effectiveDate: e.effectiveDate,
      })),
    });
  }),
);

/** Drill-down behind the HR expiry cards (go-live review H5): the records expiring within N days, by kind. */
dashboardRouter.get(
  '/expiring',
  requireAuth(),
  authorize('hr.employees', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.authz!.scope !== 'all') throw forbidden('لوحة الموارد البشرية لمن يرى كل الموظفين');
    const { hidden } = await fieldRestrictions(req.auth.user.roles as RoleAssignment[], 'hr.employees');
    // `expired` = «المستندات التي تحتاج إلى تحديث» [HR §5 ثالثاً]: identities and documents already past their expiry.
    if (req.query.kind === 'expired') {
      const now = new Date();
      const kinds = visibleExpiringKinds(['identities', 'documents'], hidden);
      const rows = (await expiringRows(kinds, 0, {}, now)).filter((r) => r.expiryDate < now);
      res.json({ kind: 'expired', within: 0, items: rows, total: rows.length });
      return;
    }
    const kind = String(req.query.kind ?? 'contracts') as ExpiringKind;
    if (!EXPIRING_KINDS.includes(kind)) throw badRequest('نوع غير معروف');
    const within = Math.min(Math.max(Number(req.query.within ?? 90) || 90, 1), 365);
    const rows = await expiringRows(visibleExpiringKinds([kind], hidden), within, {});
    res.json({ kind, within, items: rows, total: rows.length });
  }),
);

/**
 * «الترقيات والتغييرات الوظيفية» [HR §5 خامساً]: the job-history events behind the dashboard card — promotions and
 * transfers of the last N days, newest first, with the employee and what changed.
 */
dashboardRouter.get(
  '/changes',
  requireAuth(),
  authorize('hr.employees', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.authz!.scope !== 'all') throw forbidden('لوحة الموارد البشرية لمن يرى كل الموظفين');
    const days = Math.min(Math.max(Number(req.query.days ?? HR_DASHBOARD_CHANGES_DAYS) || HR_DASHBOARD_CHANGES_DAYS, 1), 366);
    const type = typeof req.query.type === 'string' ? req.query.type : undefined;
    if (type && !isChangeType(type)) throw badRequest('نوع غير معروف');
    const events = await EmployeeEvent.find({
      type: (type as ChangeType | undefined) ?? { $in: CHANGE_TYPES }, // checked by isChangeType above
      at: { $gte: new Date(Date.now() - days * DAY) },
    })
      .sort({ at: -1 })
      .limit(1000)
      .lean();
    const employees = await Employee.find({ _id: { $in: events.map((e) => e.employeeId) } })
      .select('fullNameAr employeeNumber departmentId')
      .lean();
    const byId = new Map(employees.map((e) => [String(e._id), e]));
    const actorIds = events.map((e) => e.actorUserId).filter((x): x is string => !!x && /^[0-9a-f]{24}$/i.test(x));
    const actors = await User.find({ _id: { $in: actorIds } })
      .select('displayNameAr')
      .lean();
    const actorName = new Map(actors.map((u) => [String(u._id), u.displayNameAr]));
    res.json({
      days,
      total: events.length,
      items: events.map((e) => ({
        _id: e._id,
        type: e.type,
        at: e.at,
        effectiveDate: e.effectiveDate,
        employeeId: e.employeeId,
        employee: byId.get(String(e.employeeId)),
        changedFields: e.changedFields,
        reason: e.reason,
        actorName: e.actorUserId ? actorName.get(String(e.actorUserId)) : undefined,
      })),
    });
  }),
);
