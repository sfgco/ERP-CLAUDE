import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { WeeklyFigure, WeeklySummaryAnswer, WeeklySummaryDto } from '@eayni/shared';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Button, Card, EmptyState, PageHeader, QueryError, Spinner, Table, Td, cx } from '@/shared/ui';
import { KpiDelta } from '@/shared/ui/KpiDelta';
import { TAP } from '../_phone';

/**
 * «الملخص الأسبوعي» [DECISIONS §45 Q10, Q14 (a), Q30; INSIGHTS_PLAN §3.6]: the reader's latest summaries and the weeks
 * before them. The text the server wrote sits beside the facts it was written from; each line opens its dashboard card.
 * The screen writes nothing itself — the department and its weeks come from the API, which checks the reader.
 */
const nf = new Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 1 });

export const weeklyPath = (department?: string, page = 1) => {
  const p = new URLSearchParams();
  if (department) p.set('department', department);
  if (page > 1) p.set('page', String(page));
  const s = p.toString();
  return `/insights/weekly${s ? `?${s}` : ''}`;
};

function useWeekly(department?: string, page = 1) {
  return useQuery({
    queryKey: ['insights', 'weekly', department ?? '', page],
    queryFn: () => get<WeeklySummaryAnswer>(weeklyPath(department, page), { cache: 'no-store' }),
  });
}

/** A figure as its card shows it: money in riyals, rates in percent, kilograms and hours with their unit. */
export function figureValue(f: Pick<WeeklyFigure, 'value' | 'unit'>, units: Record<string, string>): string {
  if (f.value === null) return '—';
  if (f.unit === 'halalas') return `${nf.format(f.value / 100)} ${units.halalas}`;
  if (f.unit === 'bp') return `${nf.format(f.value / 100)}${units.percent}`;
  if (f.unit === 'percent') return `${nf.format(f.value)}${units.percent}`;
  const unit = units[f.unit];
  return unit ? `${nf.format(f.value)} ${unit}` : nf.format(f.value);
}

/** One department's week: the lines on one side, the facts table on the other; stacked on a phone. */
export function WeeklySummaryCard({ summary }: { summary: WeeklySummaryDto }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const day = (d: string) =>
    formatDate(`${d}T12:00:00+03:00`, { day: 'numeric', month: 'short', year: 'numeric' });
  const units = t('weekly.units', { returnObjects: true }) as Record<string, string>;
  const f = summary.facts;
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{summary.departmentAr}</h2>
        <p className="text-sm text-slate-600">
          {t('weekly.week', { from: day(summary.week.from), to: day(summary.week.to) })}
        </p>
      </div>
      <div className="mt-3 grid gap-4 lg:grid-cols-2">
        <section aria-label={t('weekly.summary')}>
          <h3 className="mb-2 text-sm font-medium text-slate-700">{t('weekly.summary')}</h3>
          <ul className="space-y-2 text-sm leading-6">
            {summary.lines.map((l, i) => (
              <li key={i} className="rounded-lg bg-slate-50 px-3 py-2">
                {l.link ? (
                  <Link to={l.link} className={`text-brand-700 hover:underline ${TAP}`}>
                    {l.text}
                  </Link>
                ) : (
                  l.text
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">{t('weekly.rules')}</p>
        </section>
        <section aria-label={t('weekly.facts')} className="min-w-0">
          <h3 className="mb-2 text-sm font-medium text-slate-700">{t('weekly.facts')}</h3>
          <Table head={[t('weekly.cols.figure'), t('weekly.cols.value'), t('weekly.cols.change')]}>
            {f.figures.map((x) => (
              <tr key={x.key}>
                <Td>
                  {x.link ? (
                    <Link to={x.link} className="text-brand-700 hover:underline">
                      {x.labelAr}
                    </Link>
                  ) : (
                    x.labelAr
                  )}
                </Td>
                <Td className="tabular">
                  <bdi>{figureValue(x, units)}</bdi>
                </Td>
                <Td>
                  <KpiDelta
                    compare={x.compare}
                    value={x.value}
                    window={{ current: f.week, previous: f.previous }}
                    className="mt-0"
                  />
                </Td>
              </tr>
            ))}
            {f.stale && (
              <tr>
                <Td>
                  <Link to={f.stale.link} className="text-brand-700 hover:underline">
                    {t('weekly.stale', { n: nf.format(f.stale.businessDays) })}
                  </Link>
                </Td>
                <Td className="tabular">
                  <bdi>{nf.format(f.stale.count)}</bdi>
                </Td>
                <Td />
              </tr>
            )}
          </Table>
        </section>
      </div>
    </Card>
  );
}

export function WeeklySummaryPage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const department = sp.get('department') ?? undefined;
  const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
  const q = useWeekly(department, page);
  const go = (next: { department?: string; page?: number }) => {
    const p = new URLSearchParams();
    if (next.department) p.set('department', next.department);
    if (next.page && next.page > 1) p.set('page', String(next.page));
    setSp(p, { replace: true });
  };
  const d = q.data;
  const pages = d ? Math.max(1, Math.ceil(d.total / d.limit)) : 1;
  return (
    <div className="space-y-4">
      <PageHeader title={t('weekly.title')} subtitle={t('weekly.subtitle')} />
      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : d ? (
        <>
          {d.departments.length > 1 && (
            <div className="flex flex-wrap gap-2" role="tablist">
              {[{ code: '', nameAr: t('weekly.all') }, ...d.departments].map((x) => {
                const current = (department ?? '') === x.code;
                return (
                  <button
                    key={x.code || 'all'}
                    type="button"
                    role="tab"
                    aria-selected={current}
                    onClick={() => go({ department: x.code || undefined })}
                    className={cx(
                      'rounded-full border px-3 py-1 text-sm max-md:min-h-11',
                      current
                        ? 'border-brand-600 bg-brand-50 text-brand-800'
                        : 'border-slate-200 bg-white text-slate-700',
                    )}
                  >
                    {x.nameAr}
                  </button>
                );
              })}
            </div>
          )}
          {d.items.length ? (
            <div className="space-y-4">
              {d.items.map((s) => (
                <WeeklySummaryCard key={s.id} summary={s} />
              ))}
            </div>
          ) : (
            <EmptyState title={t('weekly.empty')} hint={t('weekly.emptyHint')} />
          )}
          {pages > 1 && (
            <div className="flex justify-between gap-2">
              <Button
                variant="secondary"
                disabled={page <= 1}
                onClick={() => go({ department, page: page - 1 })}
              >
                {t('weekly.previous')}
              </Button>
              <Button
                variant="secondary"
                disabled={page >= pages}
                onClick={() => go({ department, page: page + 1 })}
              >
                {t('weekly.next')}
              </Button>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
