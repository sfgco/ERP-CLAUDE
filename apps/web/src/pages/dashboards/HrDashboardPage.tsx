import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { hrDashboardDrills, hrDrillHref, type HrRequestAgeBucket, type KpiComparison, type KpiFreshness } from '@eayni/shared';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { riyadhToday } from '@/lib/dates';
import { Card, PageHeader, QueryError, Spinner, cx } from '@/shared/ui';
import { DashboardFreshness, KpiDelta } from '@/shared/ui/KpiDelta';
import { useHrLookups } from '../hr/_data';
import { Bars, Kpi } from './_ui';
import { StaleCard } from '@/shared/ui/StaleCard';
import { TAP, TAP_PILL } from '../hr/_ui';

interface Count {
  key: string;
  count: number;
  departmentId?: string;
  branchId?: string | null;
}
interface Buckets {
  d30: number;
  d60: number;
  d90: number;
}
interface Data extends KpiFreshness {
  /** The period cards against the same days of the period before, by the card's place (DECISIONS §45 Q1). */
  compare?: Record<string, KpiComparison | null>;
  /** The cards that count «الآن» (Q2 (a)). */
  snapshotCards?: string[];
  headcount: {
    total: number;
    byDepartment: Count[];
    byBranch: Count[];
    byNationality: Count[];
    byContractType: Count[];
    byEmploymentType: Count[];
    byStatus: Count[];
  };
  /** `identities` is absent for a viewer whose field rules hide the identity (Finance — ERP-005). */
  expiring: { contracts: Buckets; identities?: Buckets; documents: Buckets; needsUpdate: number };
  requestsByState: {
    period: { from: string; to: string };
    new: number;
    pending: number;
    approved: number;
    rejected: number;
    needsCompletion: number;
  };
  requests: {
    open: number;
    byType: Count[];
    byPendingWith: Count[];
    byAge: { d0_2: number; d3_7: number; d8plus: number };
  };
  attendance: { period: { from: string; to: string }; absent: number; late: number; missingPunches: number; workedMinutes: number; overtimeApprovedMinutes: number; onLeaveToday: number };
  performance: { appraisalCompletionBp: number | null; appraisalsTotal: number; appraisalsDone: number; employeesWithGoals: number; trainingsCompleted: number; promotions: number };
  secondmentsWithoutReport: number;
  probationEnding30: number;
  recentChangesTotal: number;
  recentChanges: { _id: string; employeeId: string; type: string; at: string; effectiveDate?: string }[];
}

/**
 * HR dashboard [HR §5]: the five groups of indicators. Every tile and every bar opens the records it counted — the
 * links come from `hrDashboardDrills` (shared package), the same definitions the API test checks card by card.
 */
export function HrDashboardPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const lk = useHrLookups();
  const [period, setPeriod] = useState<'thisMonth' | 'lastMonth' | 'last90'>('thisMonth');
  const range = periodRange(period);
  const q = useQuery({
    queryKey: ['dashboard', 'hr', range.from, range.to],
    queryFn: () => get<Data>(`/hr/dashboard/hr?from=${range.from}&to=${range.to}`, { cache: 'no-store' }),
  });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const d = q.data;
  const delta = (key: string, value: number) => (
    <KpiDelta compare={d.compare?.[key]} value={value} snapshot={d.snapshotCards?.includes(key)} window={d.comparison} />
  );
  const drill = hrDashboardDrills(range, riyadhToday());
  const to = hrDrillHref;
  const b = (x: Buckets) => `${x.d30} / ${x.d60} / ${x.d90}`;
  return (
    <>
      <PageHeader
        title={t('dash.hr.title')}
        subtitle={t('dash.hr.hint')}
        actions={<DashboardFreshness computedAt={d.computedAt} fetching={q.isFetching} onRefresh={() => void q.refetch()} />}
      />
      <StaleCard department="hr" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi to={to(drill.headcount)} label={t('dash.hr.headcount')} value={d.headcount.total} footer={delta('headcount.total', d.headcount.total)} />
        <Kpi
          to={to(drill.reqOpen)}
          label={t('dash.hr.openRequests')}
          value={d.requests.open}
          footer={delta('requests.open', d.requests.open)}
          tone={d.requests.open ? 'amber' : 'slate'}
          hint={`${t('dash.hr.age8')}: ${d.requests.byAge.d8plus}`}
        />
        <Kpi
          to={to(drill.secondments)}
          label={t('dash.hr.secondmentsNoReport')}
          value={d.secondmentsWithoutReport}
          footer={delta('secondmentsWithoutReport', d.secondmentsWithoutReport)}
          tone={d.secondmentsWithoutReport ? 'red' : 'green'}
        />
        <Kpi
          to={to(drill.probation)}
          label={t('dash.hr.probation30')}
          value={d.probationEnding30}
          footer={delta('probationEnding30', d.probationEnding30)}
          tone="blue"
        />
        <Kpi
          to={to(drill.contractsExpiring)}
          label={t('dash.hr.contractsExpiring')}
          value={b(d.expiring.contracts)}
          footer={delta('expiring.contracts', d.expiring.contracts.d30)}
          hint={t('dash.hr.bucketsHint')}
          tone="amber"
        />
        {d.expiring.identities && (
          <Kpi
            to={to(drill.identitiesExpiring)}
            label={t('dash.hr.identitiesExpiring')}
            value={b(d.expiring.identities)}
            footer={delta('expiring.identities', d.expiring.identities.d30)}
            hint={t('dash.hr.bucketsHint')}
            tone="amber"
          />
        )}
        <Kpi
          to={to(drill.documentsExpiring)}
          label={t('dash.hr.documentsExpiring')}
          value={b(d.expiring.documents)}
          footer={delta('expiring.documents', d.expiring.documents.d30)}
          hint={t('dash.hr.bucketsHint')}
          tone="amber"
        />
        <Kpi
          to={to(drill.needsUpdate)}
          label={t('dash.hr.needsUpdate')}
          value={d.expiring.needsUpdate}
          footer={delta('expiring.needsUpdate', d.expiring.needsUpdate)}
          hint={t('dash.hr.needsUpdateHint')}
          tone={d.expiring.needsUpdate ? 'red' : 'green'}
        />
        <Kpi to="/hr/export" label={t('dash.hr.export')} value="↧" hint={t('dash.hr.exportHint')} />
      </div>
      {/* Request cards: new / pending / approved / rejected / needs completion [HR §5 fourth group] */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-700">{t('dash.hr.requestsByState')}</h2>
        <div className="flex rounded-lg border border-slate-200 p-0.5 text-xs max-md:flex-wrap" role="group" aria-label={t('dash.hr.period')}>
          {(['thisMonth', 'lastMonth', 'last90'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={period === k}
              onClick={() => setPeriod(k)}
              className={`rounded-md px-2.5 py-1.5 ${TAP_PILL} ${period === k ? 'bg-brand-700 text-white' : 'text-slate-600'}`}
            >
              {t(k === 'thisMonth' ? 'dash.hr.periodThisMonth' : k === 'lastMonth' ? 'dash.hr.periodLastMonth' : 'dash.hr.period90')}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi
          to={to(drill.reqNew)}
          label={t('dash.hr.reqNew')}
          value={d.requestsByState.new}
          footer={delta('requestsByState.new', d.requestsByState.new)}
          tone="blue"
        />
        <Kpi
          to={to(drill.reqPending)}
          label={t('dash.hr.reqPending')}
          value={d.requestsByState.pending}
          footer={delta('requestsByState.pending', d.requestsByState.pending)}
          tone={d.requestsByState.pending ? 'amber' : 'slate'}
          hint={t('dash.hr.reqPendingHint')}
        />
        <Kpi
          to={to(drill.reqApproved)}
          label={t('dash.hr.reqApproved')}
          value={d.requestsByState.approved}
          footer={delta('requestsByState.approved', d.requestsByState.approved)}
          tone="green"
        />
        <Kpi
          to={to(drill.reqRejected)}
          label={t('dash.hr.reqRejected')}
          value={d.requestsByState.rejected}
          footer={delta('requestsByState.rejected', d.requestsByState.rejected)}
          tone={d.requestsByState.rejected ? 'red' : 'slate'}
        />
        <Kpi
          to={to(drill.reqNeedsCompletion)}
          label={t('dash.hr.reqNeedsCompletion')}
          value={d.requestsByState.needsCompletion}
          footer={delta('requestsByState.needsCompletion', d.requestsByState.needsCompletion)}
          tone={d.requestsByState.needsCompletion ? 'amber' : 'slate'}
          hint={t('dash.hr.reqNeedsHint')}
        />
      </div>
      {/* Attendance cards [HR §5 second group]: absences, lateness, worked hours, missing punches, on leave today */}
      <h2 className="mt-4 text-sm font-semibold text-slate-700">{t('dash.hr.attendance')}</h2>
      <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi to={to(drill.attAbsent)} label={t('dash.hr.attAbsent')} value={d.attendance.absent} tone={d.attendance.absent ? 'red' : 'slate'} footer={delta('attendance.absent', d.attendance.absent)} />
        <Kpi to={to(drill.attLate)} label={t('dash.hr.attLate')} value={d.attendance.late} tone={d.attendance.late ? 'amber' : 'slate'} footer={delta('attendance.late', d.attendance.late)} />
        <Kpi to={to(drill.attHours)} label={t('dash.hr.attHours')} value={Math.round(d.attendance.workedMinutes / 60)} hint={`${t('attendance.overtimeApproved')}: ${Math.round(d.attendance.overtimeApprovedMinutes / 60)}`} footer={delta('attendance.workedMinutes', d.attendance.workedMinutes)} />
        <Kpi to={to(drill.attMissing)} label={t('dash.hr.attMissing')} value={d.attendance.missingPunches} tone={d.attendance.missingPunches ? 'amber' : 'slate'} footer={delta('attendance.missingPunches', d.attendance.missingPunches)} />
        <Kpi to={to(drill.onLeaveToday)} label={t('dash.hr.attOnLeave')} value={d.attendance.onLeaveToday} tone="blue" footer={delta('attendance.onLeaveToday', d.attendance.onLeaveToday)} />
      </div>
      {/* Performance cards [HR §5 fifth group] */}
      <h2 className="mt-4 text-sm font-semibold text-slate-700">{t('dash.hr.performance')}</h2>
      <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi to={to(drill.perfAppraisals)} label={t('dash.hr.perfCompletion')} value={d.performance.appraisalCompletionBp === null ? '—' : `${Math.round(d.performance.appraisalCompletionBp / 100)}%`} hint={`${d.performance.appraisalsDone} / ${d.performance.appraisalsTotal}`} tone="blue" />
        <Kpi to={to(drill.perfWithGoals)} label={t('dash.hr.perfWithGoals')} value={d.performance.employeesWithGoals} hint={t('dash.hr.perfOf', { n: d.headcount.total })} footer={delta('performance.employeesWithGoals', d.performance.employeesWithGoals)} />
        <Kpi to={to(drill.perfTrainings)} label={t('dash.hr.perfTrainings')} value={d.performance.trainingsCompleted} tone="green" footer={delta('performance.trainingsCompleted', d.performance.trainingsCompleted)} />
        <Kpi to={to(drill.perfPromotions)} label={t('dash.hr.perfPromotions')} value={d.performance.promotions} hint={t('dash.hr.recentChanges')} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={t('dash.hr.byDepartment')}>
          <Bars
            items={d.headcount.byDepartment}
            linkFor={(k) => {
              const id = d.headcount.byDepartment.find((x) => x.key === k.key)?.departmentId;
              return id ? to(drill.byDepartment(id)) : undefined;
            }}
          />
        </Card>
        <Card title={t('dash.hr.byBranch')}>
          <Bars
            items={d.headcount.byBranch.map((x) => ({
              key: x.branchId ? x.key : t('hr.drill.noBranch'),
              count: x.count,
              to: to(drill.byBranch(x.branchId ?? null)),
            }))}
          />
        </Card>
        <Card title={t('dash.hr.byNationality')}>
          <Bars
            items={d.headcount.byNationality.map((x) => ({
              ...x,
              to: to(drill.byNationality(x.key)),
            }))}
          />
        </Card>
        <Card title={t('dash.hr.byEmploymentType')}>
          <Bars
            items={d.headcount.byEmploymentType.map((x) => ({
              key: t(`hr.employmentTypes.${x.key}`, x.key),
              count: x.count,
              to: to(drill.byEmploymentType(x.key)),
            }))}
          />
        </Card>
        <Card title={t('dash.hr.byContractType')}>
          <Bars
            items={d.headcount.byContractType.map((x) => ({
              key: t(`hr.contractTypes.${x.key}`, x.key),
              count: x.count,
              to: to(drill.byContractType(x.key)),
            }))}
          />
        </Card>
        <Card title={t('dash.hr.byStatus')}>
          <Bars
            items={d.headcount.byStatus.map((x) => ({
              key: t(`hr.status.${x.key}`, x.key),
              count: x.count,
              to: to(drill.byStatus(x.key)),
            }))}
          />
        </Card>
        <Card title={t('dash.hr.requestsByType')}>
          <Bars
            items={d.requests.byType.map((x) => ({
              key: t(`requests.types.${x.key}`, x.key),
              count: x.count,
              to: to(drill.reqByType(x.key)),
            }))}
          />
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span>{t('dash.hr.pendingWith')}:</span>
            {d.requests.byPendingWith.length
              ? d.requests.byPendingWith.map((x) => (
                  <Link key={x.key} to={to(drill.reqByPendingWith(x.key === '—' ? 'none' : x.key))} className={cx('text-brand-800 hover:underline', TAP, 'max-md:gap-1')}>
                    {t(`requests.pendingWith.${x.key}`, x.key)} <span className="tabular">{x.count}</span>
                  </Link>
                ))
              : '—'}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span>{t('dash.hr.age')}:</span>
            {(
              [
                ['d0_2', '0–2'],
                ['d3_7', '3–7'],
                ['d8plus', '8+'],
              ] as [HrRequestAgeBucket, string][]
            ).map(([k, label]) => (
              <Link key={k} to={to(drill.reqByAge(k))} className={cx('text-brand-800 hover:underline', TAP, 'max-md:gap-1')}>
                <span>
                  <span dir="ltr">{label}</span>:
                </span>{' '}
                <span className="tabular">{d.requests.byAge[k]}</span>
              </Link>
            ))}
          </div>
        </Card>
        <Card
          title={t('dash.hr.recentChanges')}
          actions={
            <Link to={to(drill.recentChanges)} className={cx('text-xs text-brand-700 hover:underline', TAP)}>
              {t('dash.hr.allChanges', { n: d.recentChangesTotal })}
            </Link>
          }
        >
          {d.recentChanges.length ? (
            <ul className="divide-y divide-slate-100 text-sm">
              {d.recentChanges.map((c) => (
                <li key={c._id} className="flex items-center justify-between py-1.5">
                  <Link to={`/hr/employees/${c.employeeId}`} className={cx('text-brand-800 hover:underline', TAP)}>
                    {lk.employeeName(c.employeeId) || t(`hr.events.${c.type}`, c.type)}
                  </Link>
                  <span className="text-xs text-slate-500">
                    {t(`hr.events.${c.type}`, c.type)} · {formatDate(c.effectiveDate ?? c.at)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">{t('common.empty')}</p>
          )}
        </Card>
      </div>
    </>
  );
}

/** Riyadh-day window for the request cards: this month, last month, or the last 90 days. */
function periodRange(kind: 'thisMonth' | 'lastMonth' | 'last90'): { from: string; to: string } {
  const today = riyadhToday();
  const [y, m] = today.split('-').map(Number);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (kind === 'thisMonth') return { from: `${y}-${pad(m)}-01`, to: today };
  if (kind === 'lastMonth') {
    const py = m === 1 ? y - 1 : y;
    const pm = m === 1 ? 12 : m - 1;
    const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    return { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(last)}` };
  }
  return { from: riyadhToday(new Date(Date.now() - 90 * 86_400_000)), to: today };
}
