import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { HR_REQUEST_TYPES } from '@eayni/shared';
import { get, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Select,
  Spinner,
  Table,
  Td,
  QueryError,
  cx,
} from '@/shared/ui';
import { HR_DRILL_PARAMS } from '@eayni/shared';
import { drillParams } from '../hr/_drill';
import { TAP } from '../hr/_ui';
import { offboardingTone, type OffboardingRow } from '../hr/_h3b';
import { NewRequestDialog } from './NewRequestDialog';
import { annualBalances, useTeamLeaveBalances, wide } from '../manager/teamLeave';
import { stateTone, type HrRequestRow } from './_data';

type View = 'mine' | 'inbox' | 'queue' | 'all';

/** Requests list in three guises: my requests [HR §3.5], the direct manager's inbox, the HR/Finance queue. */
export function RequestsListPage({ view: routeView }: { view: View }) {
  const { t } = useTranslation();
  const [search] = useSearchParams();
  // The HR dashboard opens «كل الطلبات» on the HR screen (`/hr/requests?view=all…`) [HR §5]: its cards count every
  // request, not only the ones waiting on HR. The API still limits the rows to what the caller may see.
  const view: View = routeView === 'queue' && search.get('view') === 'all' ? 'all' : routeView;
  const { formatDate } = usePrefs();
  const [type, setType] = useState(search.get('type') ?? '');
  const [state, setState] = useState(search.get('state') ?? '');
  const [open, setOpen] = useState(false);
  // Dashboard drill-downs [HR §5 رابعاً] arrive as URL filters: a submission window, an outcome, or «pending».
  const from = search.get('from') ?? '';
  const to = search.get('to') ?? '';
  const outcome = search.get('outcome') ?? '';
  const pending = search.get('pending') ?? '';
  const drill = drillParams(search, HR_DRILL_PARAMS.requests, ['view', 'type', 'state']);
  const params = new URLSearchParams({
    limit: '100',
    ...drill,
    view,
    ...(type ? { type } : {}),
    ...(state ? { state } : {}),
  });
  const extraFilters = Object.keys(drill).length > 0;
  // «طلباتي» lists my resignation / end of service among my requests [HR §3.10] (DECISIONS §40 Q11): still the `EOS-…`
  // record with its own page and legal dates (§22 note 1), so only while no type, state or drill filter narrows the list.
  const { can, user } = useAuth();
  const withEos = view === 'mine' && can('hr.offboarding', 'create') && !type && !state && !extraFilters;
  const eos = useQuery({
    queryKey: ['me', 'offboarding'],
    queryFn: () => get<{ items: OffboardingRow[] }>('/me/offboarding'),
    enabled: withEos,
  });
  const eosRows = withEos ? (eos.data?.items ?? []) : [];
  const q = useQuery({
    queryKey: ['hr-requests', view, type, state, JSON.stringify(drill)],
    queryFn: () => get<Paged<HrRequestRow>>(`/hr/requests?${params}`),
  });
  const leaveScope = user?.permissions.find((p) => p.resource === 'hr.leave')?.scope;
  const leave = useTeamLeaveBalances(view === 'inbox' && wide(leaveScope) && !!q.data?.items.some((r) => r.type === 'leave'));
  const balances = annualBalances(leave.data);
  const titles: Record<View, string> = {
    mine: t('requests.mine'),
    inbox: t('requests.inbox'),
    queue: t('requests.queue'),
    all: t('requests.all'),
  };
  const states = [
    'awaiting_manager',
    'awaiting_hr',
    'awaiting_final',
    'needs_completion',
    'approved',
    'rejected',
  ];
  return (
    <>
      <PageHeader
        title={titles[view]}
        subtitle={
          view === 'inbox' ? t('requests.inboxHint') : view === 'queue' ? t('requests.queueHint') : undefined
        }
        actions={view === 'mine' && <Button onClick={() => setOpen(true)}>{t('requests.new')}</Button>}
      />
      <Card>
        {extraFilters && (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            {(from || to) && <Badge tone="blue">{t('requests.filterPeriod', { from, to })}</Badge>}
            {outcome && <Badge tone="blue">{t('requests.filterOutcome', { outcome: t(`requests.states.${outcome}`) })}</Badge>}
            {pending && <Badge tone="blue">{t('requests.filterPending')}</Badge>}
            {(drill.decidedFrom || drill.decidedTo) && <Badge tone="blue">{t('requests.filterDecided', { from: drill.decidedFrom ?? '…', to: drill.decidedTo ?? '…' })}</Badge>}
            {drill.activeOn && <Badge tone="blue">{t('requests.filterActiveOn', { day: drill.activeOn })}</Badge>}
            {drill.open && <Badge tone="blue">{t('requests.filterOpen')}</Badge>}
            {drill.pendingWith && <Badge tone="blue">{t('requests.filterPendingWith', { who: t(`requests.pendingWith.${drill.pendingWith}`, drill.pendingWith) })}</Badge>}
            {(drill.minAgeDays || drill.maxAgeDays) && <Badge tone="blue">{t('requests.filterAge', { range: drill.maxAgeDays ? `${drill.minAgeDays ?? 0}–${drill.maxAgeDays}` : `${drill.minAgeDays}+` })}</Badge>}
            <Link to={routeView === 'queue' ? '/hr/requests' : routeView === 'inbox' ? '/manager/requests' : '/me/profile/requests'} className={cx('text-brand-700 hover:underline', TAP)}>
              {t('requests.clearFilters')}
            </Link>
          </div>
        )}
        <div className="mb-3 grid gap-2 sm:grid-cols-3">
          <Select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">
              {t('requests.type')}: {t('common.all')}
            </option>
            {HR_REQUEST_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`requests.types.${x}`)}
              </option>
            ))}
          </Select>
          {view !== 'inbox' && (
            <Select value={state} onChange={(e) => setState(e.target.value)}>
              <option value="">
                {t('common.status')}: {t('common.all')}
              </option>
              {states.map((s) => (
                <option key={s} value={s}>
                  {t(`requests.states.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </div>
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading ? (
          <Spinner />
        ) : !q.data?.items.length && !eosRows.length ? (
          <EmptyState title={t('requests.empty')} />
        ) : (
          <Table
            head={[
              '#',
              t('requests.type'),
              ...(view !== 'mine' ? [t('hr.employee')] : []),
              t('common.date'),
              t('requests.dueAt'),
              t('common.status'),
            ]}
          >
            {eosRows.map((o) => (
              <tr key={o._id}>
                <Td className="tabular text-xs">
                  <Link to="/me/offboarding" className="text-brand-800 hover:underline">
                    {o.number}
                  </Link>
                </Td>
                <Td className="font-medium">{o.reasonLabel}</Td>
                <Td className="tabular text-xs">{formatDate(o.resignation?.submittedAt ?? o.createdAt)}</Td>
                <Td className="tabular text-xs">
                  <span className="text-slate-500">{t('profile.resignationDates')}</span> {formatDate(o.lastWorkingDay)}
                </Td>
                <Td>
                  <Badge tone={offboardingTone[o.state] ?? 'slate'}>{t(`offboarding.states.${o.state}`)}</Badge>
                </Td>
              </tr>
            ))}
            {(q.data?.items ?? []).map((r) => (
              <tr key={r._id}>
                <Td className="tabular text-xs">
                  <Link to={`/me/requests/${r._id}`} className="text-brand-800 hover:underline">
                    {r.number}
                  </Link>
                </Td>
                <Td className="font-medium">
                  {t(`requests.types.${r.type}`)}
                  {r.flags?.length > 0 && <span className="ms-1 text-xs text-amber-700">⚑</span>}
                  {/* DECISIONS §43 Q19 (a): the requester's annual balance beside a leave request, in the team's requests. */}
                  {r.type === 'leave' && r.employee && balances.has(r.employee.employeeNumber) && (
                    <div className="text-xs font-normal text-slate-500 tabular">
                      {t('team.balanceBeside', { n: balances.get(r.employee.employeeNumber) })}
                    </div>
                  )}
                </Td>
                {view !== 'mine' && (
                  <Td>
                    {r.employee?.fullNameAr}
                    <div className="text-xs text-slate-500">{r.employee?.employeeNumber}</div>
                  </Td>
                )}
                <Td className="tabular text-xs">{formatDate(r.createdAt)}</Td>
                <Td className="tabular text-xs">
                  {r.dueAt && !r.closedAt ? (
                    <span className={new Date(r.dueAt) < new Date() ? 'font-semibold text-red-700' : ''}>
                      {formatDate(r.dueAt)}
                    </span>
                  ) : (
                    '—'
                  )}
                </Td>
                <Td>
                  <Badge tone={stateTone[r.state] ?? 'slate'}>{t(`requests.states.${r.state}`)}</Badge>
                  {r.handoff?.status === 'waiting' && <Badge tone="brand">{t('requests.withFinance')}</Badge>}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <NewRequestDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}
