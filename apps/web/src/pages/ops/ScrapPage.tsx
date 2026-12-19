import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { get, type Paged } from '@/lib/api';
import { Card, EmptyState, PageHeader, QueryError, Spinner } from '@/shared/ui';
import type { JobCard } from './_data';
import { JobItem } from './_ui';
import { STEPS, scrapPlace } from './scrapBoard';

/** The closed requests shown on the board; the older ones are one press away in the intake. */
const CLOSED_SHOWN = 30;
/** The intake serves pages of 100: the board reads every page (the 100 cut), up to a bound no service reaches. */
const PAGE = 100;
const MAX_PAGES = 50;

async function allScrap(): Promise<JobCard[]> {
  const items: JobCard[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const p = await get<Paged<JobCard>>(`/ops/requests?service=scrap&limit=${PAGE}&page=${page}`);
    items.push(...p.items);
    if (!p.items.length || items.length >= p.total) break;
  }
  return items;
}

/**
 * «صفحة إدارة خدمة بيع السكراب» [OPS §2.2, §8.2]: every scrap request that reached Operations by step — inspection due,
 * waiting for Sales' price, pickup due, collected, then «المتابعة المالية» (OR9, DECISIONS §44 Q38 (c)): the requests at
 * Finance with the state Sales and Finance give them, then the closed ones. No amount is shown: the agreed price is
 * Sales' and read-only (DECISIONS §28 Q2, §30 Q8).
 */
export function ScrapPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['ops', 'requests', 'scrap', 'all'], queryFn: allScrap });
  const items = q.data ?? [];
  const money = items.filter((j) => scrapPlace(j.state) === 'money');
  const closed = items.filter((j) => scrapPlace(j.state) === 'closed');
  const list = (rows: JobCard[]) =>
    !rows.length ? (
      <p className="text-sm text-slate-500">{t('ops.scrap.none')}</p>
    ) : (
      <ul className="space-y-2">
        {rows.map((j) => (
          <li key={j._id}>
            <JobItem j={j} />
          </li>
        ))}
      </ul>
    );
  return (
    <>
      <PageHeader title={t('ops.scrap.title')} subtitle={t('ops.scrap.subtitle')} />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : !items.length ? (
        <EmptyState title={t('ops.scrap.empty')} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {STEPS.map((s) => {
            const rows = items.filter((j) => s.states.includes(j.state));
            return (
              <Card key={s.key} title={`${t(`ops.scrap.step.${s.key}`)} (${rows.length})`}>
                {list(rows)}
              </Card>
            );
          })}
          <div className="lg:col-span-2">
            <Card title={`${t('ops.scrap.step.money')} (${money.length + closed.length})`}>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section>
                  <h3 className="mb-2 text-sm font-semibold text-slate-700">{`${t('ops.scrap.atFinance')} (${money.length})`}</h3>
                  {list(money)}
                </section>
                <section>
                  <h3 className="mb-2 text-sm font-semibold text-slate-700">{`${t('ops.scrap.closed')} (${closed.length})`}</h3>
                  {list(closed.slice(0, CLOSED_SHOWN))}
                  {closed.length > CLOSED_SHOWN && (
                    <Link
                      to="/ops/requests?service=scrap"
                      className="mt-2 inline-flex min-h-11 items-center text-sm text-brand-700 hover:underline"
                    >
                      {t('ops.scrap.moreClosed', { n: closed.length - CLOSED_SHOWN })}
                    </Link>
                  )}
                </section>
              </div>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
