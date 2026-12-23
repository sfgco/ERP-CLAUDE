import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { StaleGovernanceAnswer } from '@eayni/shared';
import { get } from '@/lib/api';
import { Card, EmptyState, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { DashboardFreshness } from '@/shared/ui/KpiDelta';
import { StaleList } from '@/shared/ui/StaleCard';
import { ReaderOnly, TAP } from './_ui';

/**
 * «الطلبات الواقفة في الإدارات» [INSIGHTS_PLAN §3.5; DECISIONS §45 Q8, Q9]: every department's stuck records but Legal's,
 * counted once under the department that holds it. Read-only: no action is taken from here.
 */
const nf = new Intl.NumberFormat('ar-SA');
const govStalePath = (department?: string, page = 1) => {
  const p = new URLSearchParams();
  if (department) p.set('department', department);
  if (page > 1) p.set('page', String(page));
  const s = p.toString();
  return `/governance/stale${s ? `?${s}` : ''}`;
};
const useGovStale = (department?: string, page = 1) =>
  useQuery({
    queryKey: ['governance', 'stale', department ?? '', page],
    queryFn: () => get<StaleGovernanceAnswer>(govStalePath(department, page), { cache: 'no-store' }),
  });

/** The card on Governance's board: the count per holding department; hidden while X is empty. */
export function GovStaleCard() {
  const { t } = useTranslation();
  const q = useGovStale();
  if (!q.data?.enabled) return null;
  return (
    <Card
      title={t('gov.stale.card')}
      actions={
        <Link to="/governance/stale" className={`text-sm text-brand-700 hover:underline ${TAP}`}>
          {t('gov.stale.open')}
        </Link>
      }
    >
      {q.data.byDepartment.length ? (
        <ul className="divide-y divide-slate-100 text-sm">
          {q.data.byDepartment.map((d) => (
            <li key={d.code} className="flex items-center justify-between py-2">
              <Link to={govStalePath(d.code)} className={`text-slate-800 hover:underline ${TAP}`}>
                {d.nameAr}
              </Link>
              <bdi className="font-semibold">{nf.format(d.count)}</bdi>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-600">{t('stale.empty')}</p>
      )}
    </Card>
  );
}

export function GovStalePage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const department = sp.get('department') ?? undefined;
  const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
  const q = useGovStale(department, page);
  const go = (d?: string, p = 1) =>
    setSp(new URLSearchParams(govStalePath(d, p).split('?')[1] ?? ''), { replace: true });
  return (
    <ReaderOnly>
      <div className="space-y-4">
        <PageHeader
          title={t('gov.stale.title')}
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
          <>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('gov.stale.byDepartment')}>
              <button
                type="button"
                onClick={() => go()}
                className={`min-h-11 rounded-full border px-3 text-sm ${!department ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-300'}`}
              >
                {t('gov.stale.all')}
              </button>
              {q.data.byDepartment.map((d) => (
                <button
                  key={d.code}
                  type="button"
                  onClick={() => go(d.code)}
                  className={`min-h-11 rounded-full border px-3 text-sm ${department === d.code ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-300'}`}
                >
                  {d.nameAr} (<bdi>{nf.format(d.count)}</bdi>)
                </button>
              ))}
            </div>
            <StaleList answer={q.data} onPage={(p) => go(department, p)} showHolder />
          </>
        )}
      </div>
    </ReaderOnly>
  );
}
