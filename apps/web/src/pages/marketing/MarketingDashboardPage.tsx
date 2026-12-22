import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { KpiFreshness } from '@eayni/shared';
import { get } from '@/lib/api';
import { DashboardFreshness } from '@/shared/ui/KpiDelta';
import { Badge, Card, DateInput, EmptyState, PageHeader, QueryError, Select, Spinner, Table, Td } from '@/shared/ui';
import { currentPeriod, figure, pct, projectTone, query, statusTone, type KpiCard } from './_data';
import { KpiGrid } from './KpiCards';
import { StaleCard } from '@/shared/ui/StaleCard';

interface Dashboard extends KpiFreshness {
  period: string;
  cards: KpiCard[];
  projects: { _id: string; number: string; nameAr: string; state: string; posts: KpiCard; link: string }[];
  filters: { projects: { _id: string; nameAr: string }[] };
  scopeWide: boolean;
}

/**
 * لوحة مؤشرات الأداء لقسم التسويق [MKT §13, MKT-04]: the thirteen indicators of the spec for a month, each with target,
 * actual, ratio, status and pace, each opening the list, project or report behind it; then one line per project.
 */
export function MarketingDashboardPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const period = params.get('period') || currentPeriod();
  const projectId = params.get('projectId') ?? '';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const q = useQuery({
    queryKey: ['mkt', 'dashboard', period, projectId],
    queryFn: () => get<Dashboard>(`/marketing/dashboard${query({ period, projectId })}`, { cache: 'no-store' }),
  });
  const all = useQuery({
    queryKey: ['mkt', 'dashboard', 'projects'],
    queryFn: () => get<Dashboard>(`/marketing/dashboard${query({ period })}`),
    enabled: !!projectId,
  });
  const projects = (projectId ? all.data : q.data)?.filters.projects ?? [];
  return (
    <>
      <PageHeader
        title={t('mkt.dashboard.title')}
        subtitle={t('mkt.dashboard.subtitle')}
        actions={<DashboardFreshness computedAt={q.data?.computedAt} fetching={q.isFetching} onRefresh={() => void q.refetch()} />}
      />
      <StaleCard department="marketing" />
      <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="space-y-1 text-sm text-slate-600">
          <span>{t('mkt.common.period')}</span>
          <DateInput type="month" value={period} onChange={(e) => e.target.value && set('period', e.target.value)} />
        </label>
        <label className="space-y-1 text-sm text-slate-600">
          <span>{t('mkt.common.project')}</span>
          <Select value={projectId} onChange={(e) => set('projectId', e.target.value)}>
            <option value="">{t('mkt.dashboard.allProjects')}</option>
            {projects.map((p) => (
              <option key={p._id} value={p._id}>
                {p.nameAr}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          {!q.data.scopeWide && <p className="text-xs text-slate-500">{t('mkt.dashboard.ownScope')}</p>}
          <KpiGrid cards={q.data.cards} window={q.data.comparison} />
          <Card title={t('mkt.dashboard.byProject')}>
            {!q.data.projects.length ? (
              <EmptyState title={t('mkt.projects.empty')} />
            ) : (
              <Table primary={[0, 1, 2, 4, 5]} head={[t('mkt.common.project'), t('mkt.common.status'), t('mkt.dashboard.published'), t('mkt.kpi.target'), t('mkt.kpi.achievement'), t('mkt.dashboard.indicator')]}>
                {q.data.projects.map((p) => (
                  <tr key={p._id} className="border-t border-slate-100">
                    <Td>
                      <Link to={p.link} className="font-medium text-brand-700 hover:underline">
                        {p.nameAr}
                      </Link>
                      <div className="text-xs text-slate-500 tabular">{p.number}</div>
                    </Td>
                    <Td>
                      <Badge tone={projectTone[p.state]}>{t(`mkt.projectStates.${p.state}`)}</Badge>
                    </Td>
                    <Td className="tabular">{figure('count', p.posts.actual)}</Td>
                    <Td className="tabular">{figure('count', p.posts.target)}</Td>
                    <Td className="tabular">{pct(p.posts.achievementBp)}</Td>
                    <Td>
                      <Badge tone={statusTone[p.posts.status]}>{p.posts.statusAr}</Badge>
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
