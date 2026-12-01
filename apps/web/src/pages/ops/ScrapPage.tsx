import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, type Paged } from '@/lib/api';
import { Card, EmptyState, PageHeader, QueryError, Spinner } from '@/shared/ui';
import type { JobCard } from './_data';
import { JobItem } from './_ui';

/** Steps of OPS §2.2 as the Sales scrap workflow names them, in order. */
const STEPS: { key: string; states: string[] }[] = [
  { key: 'inspection', states: ['ops_new', 'ops_review', 'ops_scheduled', 'ops_in_progress', 'ops_postponed'] },
  { key: 'price', states: ['assessed'] },
  { key: 'pickup', states: ['price_agreed', 'pickup_scheduled'] },
  { key: 'collected', states: ['collected', 'transferred'] },
];

/**
 * «صفحة إدارة خدمة بيع السكراب» [OPS §2.2, §8.2]: every scrap request that reached Operations by step — inspection due,
 * waiting for Sales' price, pickup due, collected. The agreed price is Sales' and read-only (DECISIONS §28 Q2).
 */
export function ScrapPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['ops', 'requests', 'scrap'], queryFn: () => get<Paged<JobCard>>('/ops/requests?service=scrap&limit=100') });
  return (
    <>
      <PageHeader title={t('ops.scrap.title')} subtitle={t('ops.scrap.subtitle')} />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('ops.scrap.empty')} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {STEPS.map((s) => {
            const items = q.data!.items.filter((j) => s.states.includes(j.state));
            return (
              <Card key={s.key} title={`${t(`ops.scrap.step.${s.key}`)} (${items.length})`}>
                {!items.length ? (
                  <p className="text-sm text-slate-500">{t('ops.scrap.none')}</p>
                ) : (
                  <ul className="space-y-2">
                    {items.map((j) => (
                      <li key={j._id}>
                        <JobItem j={j} />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
