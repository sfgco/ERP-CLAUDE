import { useTranslation } from 'react-i18next';
import type { RequestRoute } from '@eayni/shared';
import { cx } from '@/shared/ui';

/**
 * «مسار الطلب» [SAL §6.1; DECISIONS §42 Q16]: the departments the request passes with the same number, in order — what
 * it passed, where it is now, what is ahead — as the server computed it from the type's workflow, the two answers of
 * the form and the request's own log. Nothing here is stored or typed.
 */
export function RouteStrip({ route, compact = false }: { route: RequestRoute; compact?: boolean }) {
  const { t } = useTranslation();
  if (!route.stages.length) return <p className="text-xs text-slate-500">{t('sales.requests.route.none')}</p>;
  return (
    <div className="space-y-1">
      <ol
        className={cx('flex flex-wrap items-center gap-1', compact ? 'text-xs' : 'text-sm')}
        aria-label={t('sales.requests.route.title')}
      >
        {route.stages.map((s, i) => (
          <li key={`${s.holder}-${i}`} className="flex items-center gap-1">
            {i > 0 && (
              <span aria-hidden className="text-slate-400">
                ←
              </span>
            )}
            <span
              className={cx(
                'rounded-full border px-2 py-0.5',
                s.status === 'current' && 'border-brand-600 bg-brand-50 font-semibold text-brand-800',
                s.status === 'done' && 'border-slate-200 bg-slate-50 text-slate-500',
                s.status === 'next' && 'border-slate-300 text-slate-700',
              )}
              title={t(`sales.requests.route.statuses.${s.status}`)}
            >
              {s.status === 'done' && <span aria-hidden>✓ </span>}
              {t(`sales.requests.holders.${s.holder}`)}
              <span className="sr-only"> — {t(`sales.requests.route.statuses.${s.status}`)}</span>
            </span>
          </li>
        ))}
      </ol>
      {!compact && (route.atSales || route.closed) && (
        <p className="text-xs text-slate-500">
          {route.closed ? t('sales.requests.route.closed') : t('sales.requests.route.atSales')}
        </p>
      )}
    </div>
  );
}
