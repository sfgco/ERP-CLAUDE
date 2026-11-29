/**
 * Drill-downs of the HR dashboard [HR §5 «يجب أن تسمح لوحة التحكم بالانتقال من المؤشر الإجمالي إلى التفاصيل»].
 *
 * One definition per card, used by both sides: the web opens `page?query`, the list screen forwards the same query
 * to `api?query`. Because the two share the query, the number on a card and the rows behind it cannot drift apart;
 * `hr-h4.test.ts` asserts the equality for every card below.
 */
export interface HrDrill {
  /** Web route of the list screen. */
  page: string;
  /** API list endpoint under `/api/v1` that the screen calls. */
  api: string;
  query: Record<string, string>;
}

const qs = (q: Record<string, string>) => {
  const s = new URLSearchParams(q).toString();
  return s ? `?${s}` : '';
};
export const hrDrillHref = (d: HrDrill) => `${d.page}${qs(d.query)}`;
export const hrDrillApi = (d: HrDrill, extra: Record<string, string> = {}) =>
  `${d.api}${qs({ ...d.query, ...extra })}`;

/** Query keys a list screen forwards from its URL to the API (everything a drill-down may carry). */
export const HR_DRILL_PARAMS = {
  employees: [
    'onStaff',
    'departmentId',
    'branchId',
    'noBranch',
    'status',
    'nationality',
    'employmentType',
    'contractType',
    'withGoals',
    'probationWithinDays',
  ],
  requests: [
    'view',
    'type',
    'state',
    'open',
    'pending',
    'outcome',
    'from',
    'to',
    'decidedFrom',
    'decidedTo',
    'activeOn',
    'pendingWith',
    'minAgeDays',
    'maxAgeDays',
  ],
  attendance: ['from', 'to', 'status', 'departmentId', 'branchId', 'employeeId', 'exceptionsOnly', 'missingPunch'],
  appraisals: ['openCycles', 'done', 'cycleId', 'state'],
  trainings: ['state', 'endFrom', 'endTo', 'year'],
  changes: ['type', 'days'],
} as const;

/** Age buckets of the open requests card, in whole days since submission. */
export const HR_REQUEST_AGE_BUCKETS = {
  d0_2: { minAgeDays: '0', maxAgeDays: '2' },
  d3_7: { minAgeDays: '3', maxAgeDays: '7' },
  d8plus: { minAgeDays: '8' },
} as const;
export type HrRequestAgeBucket = keyof typeof HR_REQUEST_AGE_BUCKETS;

/** Window of «الترقيات والتغييرات الوظيفية» on the dashboard, in days. */
export const HR_DASHBOARD_CHANGES_DAYS = 30;
export const HR_DASHBOARD_PROBATION_DAYS = 30;
export const HR_DASHBOARD_EXPIRY_DAYS = 90;

export function hrDashboardDrills(period: { from: string; to: string }, today: string) {
  const emp = (q: Record<string, string> = {}): HrDrill => ({
    page: '/hr/employees',
    api: '/hr/employees',
    query: { onStaff: '1', ...q },
  });
  const req = (q: Record<string, string> = {}): HrDrill => ({
    page: '/hr/requests',
    api: '/hr/requests',
    query: { view: 'all', ...q },
  });
  const att = (q: Record<string, string> = {}): HrDrill => ({
    page: '/hr/attendance',
    api: '/hr/attendance/days',
    query: { from: period.from, to: period.to, ...q },
  });
  const exp = (kind: string): HrDrill => ({
    page: '/hr/expiring',
    api: '/hr/dashboard/expiring',
    query: { kind, ...(kind === 'expired' ? {} : { within: String(HR_DASHBOARD_EXPIRY_DAYS) }) },
  });
  const appraisals = (q: Record<string, string> = {}): HrDrill => ({
    page: '/hr/performance',
    api: '/hr/performance/appraisals',
    query: { openCycles: '1', ...q },
  });
  const changes = (q: Record<string, string> = {}): HrDrill => ({
    page: '/hr/changes',
    api: '/hr/dashboard/changes',
    query: { days: String(HR_DASHBOARD_CHANGES_DAYS), ...q },
  });
  return {
    // أولاً: بيانات الموظفين
    headcount: emp(),
    byDepartment: (departmentId: string) => emp({ departmentId }),
    byBranch: (branchId: string | null) => emp(branchId ? { branchId } : { noBranch: '1' }),
    byNationality: (nationality: string) => emp({ nationality }),
    byEmploymentType: (employmentType: string) => emp({ employmentType }),
    byContractType: (contractType: string) => emp({ contractType }),
    byStatus: (status: string) => emp({ status }),
    onLeaveToday: req({ type: 'leave', activeOn: today }),
    // ثانياً: الحضور والانصراف
    attAbsent: att({ status: 'absent' }),
    attLate: att({ status: 'late' }),
    attHours: att(),
    attMissing: att({ missingPunch: '1' }),
    // ثالثاً: العقود والوثائق
    contractsExpiring: exp('contracts'),
    identitiesExpiring: exp('identities'),
    documentsExpiring: exp('documents'),
    needsUpdate: exp('expired'),
    probation: emp({ probationWithinDays: String(HR_DASHBOARD_PROBATION_DAYS) }),
    // رابعاً: طلبات الموظفين
    reqNew: req({ from: period.from, to: period.to }),
    reqPending: req({ pending: '1' }),
    reqApproved: req({ outcome: 'approved', decidedFrom: period.from, decidedTo: period.to }),
    reqRejected: req({ outcome: 'rejected', decidedFrom: period.from, decidedTo: period.to }),
    reqNeedsCompletion: req({ state: 'needs_completion' }),
    reqOpen: req({ open: '1' }),
    reqByType: (type: string) => req({ open: '1', type }),
    reqByPendingWith: (pendingWith: string) => req({ open: '1', pendingWith }),
    reqByAge: (bucket: HrRequestAgeBucket) => req({ open: '1', ...HR_REQUEST_AGE_BUCKETS[bucket] }),
    // خامساً: مؤشرات الأداء
    perfAppraisals: appraisals(),
    perfAppraisalsDone: appraisals({ done: '1' }),
    perfWithGoals: emp({ withGoals: '1' }),
    perfTrainings: {
      page: '/hr/training',
      api: '/hr/training/trainings',
      query: { state: 'completed', endFrom: period.from, endTo: period.to },
    } as HrDrill,
    perfPromotions: changes({ type: 'promotion' }),
    recentChanges: changes(),
    secondments: {
      page: '/hr/secondments',
      api: '/hr/secondments',
      query: { missingReport: 'true' },
    } as HrDrill,
  };
}
