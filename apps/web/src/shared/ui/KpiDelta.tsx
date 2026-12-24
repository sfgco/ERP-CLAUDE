import { ArrowDown, ArrowUp, Loader2, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { KpiComparison, KpiComparisonWindow, KpiDayRange } from '@eayni/shared';
import { usePrefs } from '@/lib/preferences';
import { cx } from './index';
import { DELTA_TONE_CLASS, deltaView, type Digits } from './kpiDeltaView';

/**
 * The change of a KPI card against the same days of the previous period [DECISIONS §45 Q1, Q2, Q20; INSIGHTS_PLAN §3.2]:
 * one line under the value. The tooltip names both ranges; the tone is said in words for screen readers, not only in
 * colour.
 */
export function KpiDelta({
  compare,
  value,
  snapshot,
  untilEnd,
  window,
  digits,
  className,
}: {
  compare?: KpiComparison | null;
  value: number | null | undefined;
  snapshot?: boolean;
  /**
   * A figure kept per whole period (a monthly cell, a quarter's KPI) while its period runs: it is compared with the period
   * before once complete, never a part against a whole (Q1 (a)).
   */
  untilEnd?: boolean;
  window?: KpiComparisonWindow | null;
  digits?: Digits;
  className?: string;
}) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const view =
    untilEnd && !snapshot ? ({ kind: 'until_end' } as const) : deltaView(compare, value, snapshot, digits);
  const range = (r: KpiDayRange) =>
    t('dash.compare.range', {
      from: formatDate(`${r.from}T12:00:00+03:00`, { day: 'numeric', month: 'short' }),
      to: formatDate(`${r.to}T12:00:00+03:00`, { day: 'numeric', month: 'short', year: 'numeric' }),
    });
  const title = window
    ? t('dash.compare.versus', { current: range(window.current), previous: range(window.previous) })
    : undefined;
  const base = 'mt-0.5 flex items-center gap-1 text-[11px] leading-4';
  if (view.kind === 'none') return null;
  if (view.kind === 'until_end')
    return <div className={cx(base, 'text-slate-400', className)}>{t('dash.compare.untilEnd')}</div>;
  if (view.kind === 'snapshot')
    return (
      <div className={cx(base, 'text-slate-400', className)} title={t('dash.compare.snapshotHint')}>
        {t('dash.compare.snapshot')}
      </div>
    );
  if (view.kind === 'no_previous')
    return (
      <div className={cx(base, 'text-slate-400', className)} title={title}>
        {t('dash.compare.noPrevious')}
      </div>
    );
  if (view.kind === 'flat')
    return (
      <div className={cx(base, 'text-slate-500', className)} title={title}>
        {t('dash.compare.flat')}
      </div>
    );
  const Arrow = view.arrow === 'up' ? ArrowUp : ArrowDown;
  return (
    <div className={cx(base, 'font-medium tabular', DELTA_TONE_CLASS[view.tone], className)} title={title}>
      <Arrow className="size-3.5 shrink-0" aria-hidden />
      <span>{t(`dash.compare.${view.unitKey}`, { value: view.label })}</span>
      {view.tone !== 'neutral' && <span className="sr-only">{t(`dash.compare.${view.tone}`)}</span>}
    </div>
  );
}

/**
 * «آخر إدخال» (Q21): on a card fed by a typed or imported number, the time that number was last entered — when the
 * figure last changed — in the user's calendar. Nothing for a figure the system counts.
 */
export function LastEntry({ at, className }: { at?: string | null; className?: string }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  if (!at) return null;
  return (
    <div className={cx('mt-0.5 text-[11px] leading-4 text-slate-500 tabular', className)}>
      {t('dash.compare.lastEntry', { time: formatDateTime(at) })}
    </div>
  );
}

/**
 * «آخر تحديث» — the server's read time in Riyadh, in the user's calendar — and «تحديث», which refetches the dashboard
 * (Q21, Q22). No automatic refresh is added here.
 */
export function DashboardFreshness({
  computedAt,
  fetching,
  onRefresh,
}: {
  computedAt?: string | null;
  fetching: boolean;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  return (
    <div className="flex items-center gap-2 text-xs text-slate-500">
      {computedAt && (
        <span className="tabular">{t('dash.compare.lastUpdated', { time: formatDateTime(computedAt) })}</span>
      )}
      <button
        type="button"
        onClick={onRefresh}
        disabled={fetching}
        aria-busy={fetching}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 max-md:min-h-11"
      >
        {fetching ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <RefreshCw className="size-4" aria-hidden />
        )}
        {fetching ? t('dash.compare.refreshing') : t('dash.compare.refresh')}
      </button>
    </div>
  );
}
