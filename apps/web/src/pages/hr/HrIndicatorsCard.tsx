import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { AppraisalHrIndicator, AppraisalHrIndicators } from '@eayni/shared';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Badge, Card, QueryError, Spinner, cx } from '@/shared/ui';
import { TAP } from './_ui';

/**
 * «مؤشرات الموارد البشرية» on the appraisal [HR §3.7, §3.4; DECISIONS §52 ي]: HR's own figures for the period, read by
 * the API from HR's records at view time. Read only for everyone — there is nothing to edit here. Each figure opens the
 * records behind it only when the API gave a link (the reader may see them). A reader who may not see the employee's
 * attendance gets none of its figures from the API, and the card says so.
 */
export function HrIndicatorsCard({ appraisalId }: { appraisalId: string }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({
    queryKey: ['perf', 'appraisal', appraisalId, 'hr-indicators'],
    queryFn: () => get<AppraisalHrIndicators>(`/hr/performance/appraisals/${appraisalId}/hr-indicators`),
  });
  const shown = (i: AppraisalHrIndicator) => {
    if (i.key === 'workedMinutes' || i.key === 'requiredMinutes')
      return t('performance.hrIndicators.hours', { n: Math.round(i.value / 6) / 10 });
    if (i.unit === 'minutes') return t('performance.hrIndicators.minutes', { n: i.value });
    if (i.unit === 'days') return t('performance.hrIndicators.days', { n: i.value });
    return String(i.value);
  };
  return (
    <Card
      title={t('performance.hrIndicators.title')}
      actions={
        q.data?.provisional ? (
          <Badge tone="amber">{t('performance.hrIndicators.provisional')}</Badge>
        ) : undefined
      }
    >
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : (
        <div className="space-y-3 text-sm">
          <p className="text-xs text-slate-500">
            {q.data.attendanceShown
              ? t('performance.hrIndicators.hint', {
                  from: formatDate(q.data.period.from),
                  to: formatDate(q.data.period.to),
                  days: q.data.attendanceDays ?? 0,
                })
              : t('performance.hrIndicators.hintNoAttendance', {
                  from: formatDate(q.data.period.from),
                  to: formatDate(q.data.period.to),
                })}
          </p>
          {!q.data.attendanceShown && (
            <p className="text-xs text-slate-600">{t('performance.hrIndicators.attendanceHidden')}</p>
          )}
          <ul className="grid gap-2 sm:grid-cols-2">
            {q.data.indicators.map((i) => (
              <li key={i.key} className="min-w-0 rounded-lg border border-slate-100 bg-slate-50 p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 break-words">{t(`performance.hrIndicators.keys.${i.key}`)}</span>
                  {i.link ? (
                    <Link
                      to={i.link}
                      className={cx('tabular shrink-0 font-semibold text-brand-700 hover:underline', TAP)}
                    >
                      {shown(i)}
                    </Link>
                  ) : (
                    <span className="tabular shrink-0 font-semibold">{shown(i)}</span>
                  )}
                </div>
                {!!i.breakdown?.length && (
                  <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                    {i.breakdown.map((b) => (
                      <li key={b.key} className="flex justify-between gap-2">
                        <span className="min-w-0 break-words">{b.labelAr}</span>
                        <span className="tabular">
                          {i.unit === 'days' ? t('performance.hrIndicators.days', { n: b.value }) : b.value}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {!!i.records?.length && (
                  <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {i.records.map((r) => (
                      <li key={r.id} className="min-w-0 break-words">
                        {r.link ? (
                          <Link to={r.link} className={cx('text-brand-700 hover:underline', TAP)}>
                            {r.label}
                          </Link>
                        ) : (
                          r.label
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          <div className="rounded-lg border border-slate-100 p-2">
            {q.data.score ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{t('performance.hrIndicators.score')}</span>
                  <span className="tabular text-base font-semibold">
                    {Math.round(q.data.score.scoreBp / 100)}%
                  </span>
                </div>
                <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                  {q.data.score.lines.map((l) => (
                    <li key={l.key} className="flex justify-between gap-2">
                      <span className="min-w-0 break-words">
                        {t(`performance.hrIndicators.weightKeys.${l.key}`, { units: l.units })}
                      </span>
                      <span className="tabular" dir="ltr">
                        {l.pointsBp > 0 ? '+' : ''}
                        {(l.pointsBp / 100).toFixed(2)}%
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-slate-500">{t('performance.hrIndicators.formula')}</p>
              </>
            ) : (
              <p className="text-xs text-slate-600">{t('performance.hrIndicators.noScore')}</p>
            )}
          </div>
          <p className="text-xs text-slate-500">{t('performance.hrIndicators.readOnly')}</p>
        </div>
      )}
    </Card>
  );
}
