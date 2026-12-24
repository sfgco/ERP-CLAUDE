import {
  LEAVE_TYPE_AR,
  appraisalHrScore,
  type AppraisalHrIndicator,
  type AppraisalHrIndicatorKey,
  type AppraisalHrIndicators,
  type AppraisalHrRecord,
  type AppraisalHrWeightKey,
  type AppraisalHrWeights,
  type DisciplinaryState,
  type LeaveType,
  type RoleAssignment,
} from '@eayni/shared';
import type { UserDoc } from '../../core/auth/model';
import { effectivePermission } from '../../core/rbac/service';
import { getSettingMeta } from '../../core/settings/service';
import { StageLog } from '../../core/workflow/model';
import { Employee } from './model';
import { HR_ROLE_CODES, employeeScopeFilter } from './service';
import { AttendanceDay } from './attendance.model';
import { MAX_EMPLOYEE_DAYS_WINDOW, ensureDaysComputed, summarizeDays } from './attendance.service';
import { leaveDaysInWindow } from './leave.service';
import { HrRequest } from './requests.model';
import { DisciplinaryAction, type AppraisalDoc } from './performance.model';
import { Training, TrainingParticipant } from './training.model';

/**
 * «مؤشرات الموارد البشرية» on the appraisal [HR §3.7, §3.4, §3.5, §3.8; DECISIONS §52 ي]. HR owns the section: every
 * figure is read at view time from HR's own records of the appraisal's period (the cycle's `from`–`to`, Riyadh days) —
 * the computed attendance days, the requests, the delivered actions and the training participations — and nothing is
 * written to the appraisal. There is no write path: the direct manager and the employee read it, nobody edits it.
 */

const DAY_MS = 86_400_000;
const dayStart = (day: string) => new Date(`${day}T00:00:00+03:00`);
const dayEnd = (day: string) => new Date(`${day}T23:59:59.999+03:00`);
const APPROVED = { $or: [{ state: 'approved' }, { state: 'closed', 'decision.outcome': 'approved' }] };
/** The actions delivered to the employee and after — what his own «الإنذارات» lists (as `reads.ts` counts them). */
const DELIVERED_ACTION_STATES: DisciplinaryState[] = [
  'delivered',
  'appealed',
  'objection_window',
  'court_objection',
  'upheld',
];
const RECORDS_CAP = 50;

export type IndicatorReader = AppraisalHrIndicators['reader'];

/** The figures that reveal the employee's attendance: shown only to a reader who may see his attendance days. */
const ATTENDANCE_KEYS: readonly AppraisalHrIndicatorKey[] = [
  'lateDays',
  'lateMinutes',
  'absentDays',
  'missingPunchDays',
  'correctionRequests',
  'workedMinutes',
  'requiredMinutes',
];
/** The figures a weight is computed from: a weight counts only when every one of them is shown. */
const WEIGHT_NEEDS = (key: AppraisalHrWeightKey): AppraisalHrIndicatorKey[] =>
  key === 'hoursShortfall' ? ['workedMinutes', 'requiredMinutes'] : [key];

/**
 * Who reads the section («مؤقت حتى اعتماد المالك»): HR (officer, manager); the employee's direct manager — the manager
 * the appraisal was given to (`managerUserId`, who scores it and keeps the card after a manager change) or the current
 * one by the org chart (`directManagerId` → that employee's account — never a role); the employee himself only once the
 * appraisal is approved, as for the appraisal itself. Anyone else — another manager, the department manager who is not
 * the direct manager, the executive, the system admin without an HR role, a Governance member — gets `null` (the route
 * answers 404). The route checks the appraisal's own visibility first (`visibleAppraisal`).
 */
export async function indicatorReaderOf(user: UserDoc, a: AppraisalDoc): Promise<IndicatorReader | null> {
  const employee = await Employee.findById(a.employeeId).select('userId directManagerId').lean();
  if (!employee) return null;
  if (employee.userId && String(employee.userId) === String(user._id))
    return ['approved', 'acknowledged'].includes(a.state) ? 'subject' : null;
  if (user.roles.some((r) => HR_ROLE_CODES.includes(r.role))) return 'hr';
  if (a.managerUserId && String(a.managerUserId) === String(user._id)) return 'direct_manager';
  if (employee.directManagerId) {
    const manager = await Employee.findOne({ _id: employee.directManagerId, deletedAt: null })
      .select('userId')
      .lean();
    if (manager?.userId && String(manager.userId) === String(user._id)) return 'direct_manager';
  }
  return null;
}

/**
 * The employees among `ids` whose records of `resource` the reader may see — the same scope the records' own screens
 * apply (scope caps included, e.g. Governance's attendance — GOV-r ب): one permission check and one query.
 */
async function visibleEmployeeIds(user: UserDoc, resource: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const eff = await effectivePermission(
    user.roles as RoleAssignment[],
    user.departmentId ? String(user.departmentId) : undefined,
    resource,
    'view',
    String(user._id),
  );
  if (!eff) return new Set();
  if (eff.scope === 'all') return new Set(ids);
  const filter = await employeeScopeFilter(
    { resource, action: 'view', scope: eff.scope, departmentIds: eff.departmentIds },
    user,
  );
  const rows = await Employee.find({ _id: { $in: ids }, deletedAt: null, ...filter })
    .select('_id')
    .lean();
  return new Set(rows.map((r) => String(r._id)));
}
const canSee = async (user: UserDoc, resource: string, employeeId: unknown) =>
  (await visibleEmployeeIds(user, resource, [String(employeeId)])).has(String(employeeId));

const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();

/** The figures of one employee for one period, with the links the reader may open. */
export async function appraisalHrIndicators(
  a: AppraisalDoc,
  period: { from: string; to: string },
  user: UserDoc,
  reader: IndicatorReader,
  now = new Date(),
): Promise<AppraisalHrIndicators> {
  const { from, to } = period;
  const employeeId = a.employeeId;
  const employee = await Employee.findById(employeeId).select('userId').lean();
  const subject = reader === 'subject';
  const [seeAttendance, seeRequests, seeDiscipline, seeTraining] = await Promise.all(
    ['hr.attendance', 'hr.requests', 'hr.discipline', 'hr.training'].map((r) => canSee(user, r, employeeId)),
  );

  // ---- attendance [HR §3.4 رابعاً]: the computed days of the period — only for a reader who may see this employee's
  // attendance (GOV-r ب: Governance reads no one's attendance but its own, also as a direct manager). The days nobody
  // opened yet are computed first, as the linked list does, so the figures match the page behind them.
  if (seeAttendance) await ensureDaysComputed([employeeId], from, to, now, MAX_EMPLOYEE_DAYS_WINDOW);
  const days = seeAttendance
    ? await AttendanceDay.find({ employeeId, day: { $gte: from, $lte: to } })
        .select(
          'day status scheduled workedMinutes lateMinutes overtimeMinutes overtimeApprovedMinutes earlyLeaveMinutes final expectedStart expectedEnd',
        )
        .lean()
    : [];
  const s = summarizeDays(days as never);
  // Required hours: the expected window of each scheduled working day, after approved permissions (computeDay sets it);
  // leave, remote work, weekends and holidays require none.
  const requiredMinutes = days.reduce(
    (sum, d) =>
      d.expectedStart && d.expectedEnd
        ? sum + Math.max(0, Math.round((d.expectedEnd.getTime() - d.expectedStart.getTime()) / 60_000))
        : sum,
    0,
  );
  const attendanceLink = (extra: Record<string, string> = {}) =>
    !seeAttendance
      ? null
      : subject
        ? `/me/profile/attendance?${qs({ from, to })}`
        : `/hr/attendance?${qs({ employeeId: String(employeeId), from, to, ...extra })}`;

  // ---- requests [HR §3.4 ثالثاً, §3.5]
  const requestLink = (r: { _id: unknown }) => (subject ? `/me/requests/${r._id}` : `/hr/requests/${r._id}`);
  // Correction requests tell of the attendance too: counted only where the attendance figures are shown.
  const corrections = seeAttendance
    ? await HrRequest.find({
        employeeId,
        type: 'attendance_correction',
        deletedAt: null,
        'details.day': { $gte: from, $lte: to },
      })
        .select('number state')
        .sort({ createdAt: 1 })
        .lean()
    : [];
  const leaves = await HrRequest.find({
    employeeId,
    type: 'leave',
    deletedAt: null,
    ...APPROVED,
    'details.startDate': { $lte: dayEnd(to) },
    'details.endDate': { $gte: new Date(dayStart(from).getTime() - DAY_MS) },
  })
    .select('number details')
    .sort({ 'details.startDate': 1 })
    .lean();
  const leaveRows = leaves
    .map((r) => {
      const d = r.details as { startDate: Date; endDate: Date; leaveType: LeaveType };
      return {
        r,
        leaveType: d.leaveType,
        days: leaveDaysInWindow(new Date(d.startDate), new Date(d.endDate), from, to),
      };
    })
    .filter((x) => x.days > 0);
  const byLeaveType = new Map<string, number>();
  for (const x of leaveRows) byLeaveType.set(x.leaveType, (byLeaveType.get(x.leaveType) ?? 0) + x.days);

  // «الطلبات المتأخرة» («مؤقت حتى اعتماد المالك»): the HR requests that waited on this employee and passed their stage's
  // time — the existing SLA notion, nothing new: a stage he acted on after its `dueAt` (the stage log's `overdue`) in the
  // period, and a request still waiting on him as direct manager whose time ran out in the period.
  const userId = employee?.userId ? String(employee.userId) : null;
  let lateRequests: { _id: unknown; number: string; employeeId: unknown }[] = [];
  if (userId) {
    const actedLate = await StageLog.distinct('recordId', {
      recordType: 'hr_request',
      overdue: true,
      actorUserId: userId,
      at: { $gte: dayStart(from), $lte: dayEnd(to) },
    });
    const until = new Date(Math.min(now.getTime(), dayEnd(to).getTime()));
    const stillWaiting = await HrRequest.find({
      directManagerUserId: userId,
      pendingWith: 'manager',
      closedAt: null,
      deletedAt: null,
      dueAt: { $gte: dayStart(from), $lt: until },
    }).distinct('_id');
    const ids = [...new Set([...actedLate.map(String), ...stillWaiting.map(String)])];
    lateRequests = ids.length
      ? await HrRequest.find({ _id: { $in: ids }, deletedAt: null })
          .select('number employeeId')
          .sort({ createdAt: 1 })
          .lean()
      : [];
  }
  // A late request may be another employee's (his team's): its link opens only for a reader who may see that request —
  // the reader's scope over those employees is resolved once.
  const shownLate = lateRequests.slice(0, RECORDS_CAP);
  const seeRequestsOf = await visibleEmployeeIds(user, 'hr.requests', [
    ...new Set(shownLate.map((r) => String(r.employeeId))),
  ]);
  const lateRecords: AppraisalHrRecord[] = shownLate
    .filter((r) => seeRequestsOf.has(String(r.employeeId)))
    .map((r) => ({ id: String(r._id), label: r.number, link: `/hr/requests/${r._id}` }));

  // ---- warnings and penalties [HR §3.7 «تسجيل الإنذارات والإجراءات الإدارية»]: delivered, by violation date
  const actions = await DisciplinaryAction.find({
    employeeId,
    deletedAt: null,
    state: { $in: DELIVERED_ACTION_STATES },
    violationDate: { $gte: from, $lte: to },
  })
    .select('number kind kindLabelAr violationDate')
    .sort({ violationDate: 1 })
    .lean();
  const byKind = new Map<string, { labelAr: string; value: number }>();
  for (const d of actions)
    byKind.set(d.kind, { labelAr: d.kindLabelAr, value: (byKind.get(d.kind)?.value ?? 0) + 1 });

  // ---- completed trainings [HR §3.8]: participations completed, of courses that ended in the period
  const participations = await TrainingParticipant.find({ employeeId, status: 'completed' })
    .select('trainingId')
    .lean();
  const trainings = participations.length
    ? await Training.find({
        _id: { $in: participations.map((p) => p.trainingId) },
        deletedAt: null,
        endAt: { $gte: dayStart(from), $lte: dayEnd(to) },
      })
        .select('number title endAt')
        .sort({ endAt: 1 })
        .lean()
    : [];

  const values: Record<AppraisalHrIndicatorKey, number> = {
    lateDays: s.lateDays,
    lateMinutes: s.lateMinutes,
    absentDays: s.absentDays,
    missingPunchDays: s.missingPunchDays,
    correctionRequests: corrections.length,
    workedMinutes: s.workedMinutes,
    requiredMinutes,
    disciplinaryActions: actions.length,
    leaveDays: leaveRows.reduce((sum, x) => sum + x.days, 0),
    trainingsCompleted: trainings.length,
    lateRequests: lateRequests.length,
  };
  const all: AppraisalHrIndicator[] = [
    { key: 'lateDays', value: values.lateDays, unit: 'days', link: attendanceLink({ status: 'late' }) },
    {
      key: 'lateMinutes',
      value: values.lateMinutes,
      unit: 'minutes',
      // Late arrivals are counted on `missing_out` days too: the exceptions list holds every day with late minutes.
      link: attendanceLink({ exceptionsOnly: '1' }),
    },
    { key: 'absentDays', value: values.absentDays, unit: 'days', link: attendanceLink({ status: 'absent' }) },
    {
      key: 'missingPunchDays',
      value: values.missingPunchDays,
      unit: 'days',
      link: attendanceLink({ missingPunch: '1' }),
    },
    {
      key: 'correctionRequests',
      value: values.correctionRequests,
      unit: 'requests',
      link: null,
      records: seeRequests
        ? corrections
            .slice(0, RECORDS_CAP)
            .map((r) => ({ id: String(r._id), label: r.number, link: requestLink(r) }))
        : undefined,
    },
    { key: 'workedMinutes', value: values.workedMinutes, unit: 'minutes', link: attendanceLink() },
    { key: 'requiredMinutes', value: values.requiredMinutes, unit: 'minutes', link: attendanceLink() },
    {
      key: 'disciplinaryActions',
      value: values.disciplinaryActions,
      unit: 'actions',
      link: seeDiscipline && subject ? '/me/profile/warnings' : null,
      breakdown: [...byKind].map(([key, v]) => ({ key, labelAr: v.labelAr, value: v.value })),
      records:
        seeDiscipline && !subject
          ? actions.slice(0, RECORDS_CAP).map((d) => ({
              id: String(d._id),
              label: `${d.number} — ${d.kindLabelAr}`,
              link: `/hr/discipline/${d._id}`,
            }))
          : undefined,
    },
    {
      key: 'leaveDays',
      value: values.leaveDays,
      unit: 'days',
      link: null,
      breakdown: [...byLeaveType].map(([key, value]) => ({
        key,
        labelAr: LEAVE_TYPE_AR[key as LeaveType] ?? key,
        value,
      })),
      records: seeRequests
        ? leaveRows.slice(0, RECORDS_CAP).map((x) => ({
            id: String(x.r._id),
            label: `${x.r.number} — ${LEAVE_TYPE_AR[x.leaveType] ?? x.leaveType}`,
            link: requestLink(x.r),
          }))
        : undefined,
    },
    {
      key: 'trainingsCompleted',
      value: values.trainingsCompleted,
      unit: 'trainings',
      link: seeTraining && subject ? '/me/profile/performance' : null,
      records:
        seeTraining && !subject
          ? trainings.slice(0, RECORDS_CAP).map((t) => ({
              id: String(t._id),
              label: `${t.number} — ${t.title}`,
              link: `/hr/training/${t._id}`,
            }))
          : undefined,
    },
    { key: 'lateRequests', value: values.lateRequests, unit: 'requests', link: null, records: lateRecords },
  ];
  // A reader who may not see the attendance gets none of its figures, and the score counts only what he is shown.
  const indicators = seeAttendance ? all : all.filter((i) => !ATTENDANCE_KEYS.includes(i.key));
  const shownKeys = new Set(indicators.map((i) => i.key));

  const weights = await getSettingMeta('hr.appraisal.hrWeights');
  const usedWeights = Object.fromEntries(
    Object.entries(weights.value ?? {}).filter(([k]) =>
      WEIGHT_NEEDS(k as AppraisalHrWeightKey).every((x) => shownKeys.has(x)),
    ),
  ) as AppraisalHrWeights;
  return {
    appraisalId: String(a._id),
    period: { from, to },
    reader,
    indicators,
    attendanceShown: seeAttendance,
    ...(seeAttendance ? { attendanceDays: days.length } : {}),
    weights: usedWeights,
    score: appraisalHrScore(usedWeights, values),
    provisional: weights.provisional,
  };
}
