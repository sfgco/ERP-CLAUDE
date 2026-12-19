import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { EmptyState, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { DashboardFreshness } from '@/shared/ui/KpiDelta';
import { StaleList, useStale } from '@/shared/ui/StaleCard';

/**
 * «الطلبات الواقفة» — the drill-down behind a dashboard's card [DECISIONS §45 Q8, Q27; INSIGHTS_PLAN §3.5]:
 * `?department=` keeps what the department holds and, marked «عند <القسم>», what it owns and another holds.
 */
export function StalePage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const department = sp.get('department') ?? undefined;
  const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
  const q = useStale(department, page);
  const setPage = (p: number) => {
    const next = new URLSearchParams(sp);
    if (p > 1) next.set('page', String(p));
    else next.delete('page');
    setSp(next, { replace: true });
  };
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('stale.title')}
        subtitle={q.data?.enabled ? t('stale.rule', { n: q.data.businessDays ?? 0 }) : undefined}
        actions={
          <DashboardFreshness
            computedAt={q.data?.computedAt}
            fetching={q.isFetching}
            onRefresh={() => void q.refetch()}
          />
        }
      />
      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.enabled ? (
        <EmptyState title={t('stale.off')} hint={t('stale.offHint')} />
      ) : (
        <StaleList answer={q.data} department={department} onPage={setPage} />
      )}
    </div>
  );
}
