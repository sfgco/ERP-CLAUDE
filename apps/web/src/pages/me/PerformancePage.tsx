import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { Badge, Card, EmptyState, QueryError, Spinner } from '@/shared/ui';
import { appraisalTone, pct, type AppraisalRow } from '../hr/_h3a';
import { TAP } from '../_phone';

interface Me {
  appraisals: (AppraisalRow & { actions: string[] })[];
}

/**
 * My appraisals in «الأداء والتدريب» [HR §3.7] (DECISIONS §40 Q15): the ones HR approved, read-only. The
 * acknowledgement and its comment are given on the appraisal's own page, where an improvement plan shows inside the
 * appraisal that opened it. Goals and plans are no longer cards of their own here: the direct manager records goal
 * progress, and the actions delivered to me have their own tab «الإنذارات».
 */
export function MyAppraisalsCard() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['perf', 'me'], queryFn: () => get<Me>('/hr/performance/me') });
  return (
    <Card title={t('performance.tabs.appraisals')}>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : !q.data.appraisals.length ? (
        <EmptyState title={t('performance.noMyAppraisals')} hint={t('performance.noMyAppraisalsHint')} />
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {q.data.appraisals.map((a) => (
            <li key={a._id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <Link
                  to={`/hr/performance/appraisals/${a._id}`}
                  className={`font-medium text-brand-800 hover:underline ${TAP}`}
                >
                  {a.cycleName}
                </Link>
                {a.managerNotes && <div className="text-xs text-slate-500">{a.managerNotes}</div>}
              </div>
              <div className="shrink-0 text-end">
                <div className="font-bold tabular">
                  {pct(a.overallScoreBp)} {a.overallRatingLabel ? `· ${a.overallRatingLabel}` : ''}
                </div>
                {a.actions.includes('acknowledge') ? (
                  <Badge tone="amber">{t('performance.awaitingAck')}</Badge>
                ) : (
                  <Badge tone={appraisalTone[a.state]}>{t(`performance.states.${a.state}`)}</Badge>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
