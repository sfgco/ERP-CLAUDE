import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { HEATMAP_DAYS, type WeekHourHeatmap as Grid } from '@eayni/shared';
import { get } from '@/lib/api';
import { Card, Input, QueryError, Spinner, cx } from '@/shared/ui';

/**
 * The weekday × hour heatmap [DECISIONS §45 Q23; INSIGHTS_PLAN §3.3]: one colour, darker where more arrived; each cell's
 * count in its tooltip and in the table itself for a screen reader; an empty cell stays empty, never a pale colour. On a
 * desktop the days are the rows and the hours the columns; on a phone it turns — 24 rows of hours, 7 columns of days —
 * so nothing scrolls sideways. The busiest three moments are written under it.
 */
/** The page's digits (DECISIONS §45 I3 «Digits»): Latin by default, Arabic-Indic on Customer Service's pages. */
export type HeatmapDigits = 'latn' | 'arab';
const formats: Record<HeatmapDigits, Intl.NumberFormat> = {
  latn: new Intl.NumberFormat('ar-SA-u-nu-latn'),
  arab: new Intl.NumberFormat('ar-SA-u-nu-arab'),
};
// Five steps of one hue (the brand), static classes so the stylesheet keeps them.
const STEPS = ['bg-brand-700/15', 'bg-brand-700/30', 'bg-brand-700/50', 'bg-brand-700/75', 'bg-brand-700'];
const step = (count: number, max: number) =>
  count <= 0 || max <= 0 ? -1 : Math.min(4, Math.ceil((count / max) * 5) - 1);

export function hourSpan(hour: number, digits: HeatmapDigits = 'latn'): string {
  const nf = formats[digits];
  return `${nf.format(hour)}–${nf.format((hour + 1) % 24)}`;
}

export function WeekHourHeatmap({ grid, digits = 'latn' }: { grid: Grid; digits?: HeatmapDigits }) {
  const { t } = useTranslation();
  const nf = formats[digits];
  const span = (h: number) => hourSpan(h, digits);
  const max = Math.max(0, ...grid.cells.flat());
  const day = (d: number) => t(`heatmap.days.${HEATMAP_DAYS[d]}`);
  const cell = (d: number, h: number, key: string) => {
    const count = grid.cells[d]?.[h] ?? 0;
    const s = step(count, max);
    const label = t('heatmap.cell', { day: day(d), hours: span(h), n: nf.format(count) });
    return (
      <td
        key={key}
        title={label}
        className={cx(
          'h-6 min-w-6 border border-white text-center text-[10px] leading-6 tabular',
          s < 0 ? 'bg-white outline outline-1 -outline-offset-1 outline-slate-100' : STEPS[s],
          s >= 3 ? 'text-white' : 'text-slate-700',
        )}
      >
        {count > 0 ? (
          <span className="sr-only">{label}</span>
        ) : (
          <span className="sr-only">{t('heatmap.none', { day: day(d), hours: span(h) })}</span>
        )}
      </td>
    );
  };
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const days = HEATMAP_DAYS.map((_, d) => d);
  return (
    <div>
      {/* Desktop: days × hours. */}
      <div className="hidden md:block">
        <table className="w-full table-fixed border-collapse" aria-label={t('heatmap.title')}>
          <thead>
            <tr>
              <th className="w-16" />
              {hours.map((h) => (
                <th
                  key={h}
                  scope="col"
                  className="text-center text-[10px] font-normal text-slate-500 tabular"
                >
                  {nf.format(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d}>
                <th scope="row" className="pe-2 text-start text-xs font-normal text-slate-600">
                  {day(d)}
                </th>
                {hours.map((h) => cell(d, h, `${d}-${h}`))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Phone: hours × days. */}
      <div className="md:hidden">
        <table className="w-full table-fixed border-collapse" aria-label={t('heatmap.title')}>
          <thead>
            <tr>
              <th className="w-14" />
              {days.map((d) => (
                <th key={d} scope="col" className="text-center text-[10px] font-normal text-slate-500">
                  {day(d)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hours.map((h) => (
              <tr key={h}>
                <th scope="row" className="pe-1 text-start text-[10px] font-normal text-slate-500 tabular">
                  {span(h)}
                </th>
                {days.map((d) => cell(d, h, `${h}-${d}`))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <span>{t('heatmap.less')}</span>
        {STEPS.map((c) => (
          <span key={c} className={cx('inline-block size-3 rounded-sm', c)} aria-hidden />
        ))}
        <span>{t('heatmap.more')}</span>
        <span className="ms-auto tabular">{t('heatmap.total', { n: nf.format(grid.total) })}</span>
      </div>
      <p className="mt-2 text-sm text-slate-700">
        {grid.busiest.length
          ? t('heatmap.busiest', {
              list: grid.busiest
                .map((b) =>
                  t('heatmap.moment', {
                    day: day(b.day),
                    hours: span(b.hour),
                    n: nf.format(b.count),
                  }),
                )
                .join(t('common.listSeparator')),
            })
          : t('heatmap.empty')}
      </p>
    </div>
  );
}

/**
 * The heatmap as a dashboard card: its own from–to (empty = the last four full weeks, the server's default) and any
 * filter the module adds (Customer Service's channel), read with no cache like the dashboard it sits on.
 */
export function HeatmapCard({
  title,
  hint,
  path,
  params = {},
  filters,
  digits,
}: {
  title: string;
  hint?: string;
  path: string;
  params?: Record<string, string | undefined>;
  filters?: ReactNode;
  digits?: HeatmapDigits;
}) {
  const { t } = useTranslation();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const query = new URLSearchParams();
  if (from && to) {
    query.set('from', from);
    query.set('to', to);
  }
  for (const [k, v] of Object.entries(params)) if (v) query.set(k, v);
  const qs = query.toString();
  const q = useQuery({
    queryKey: ['heatmap', path, qs],
    queryFn: () => get<Grid>(`${path}${qs ? `?${qs}` : ''}`, { cache: 'no-store' }),
  });
  return (
    <Card
      title={title}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {filters}
          <Input
            type="date"
            dir="ltr"
            className="max-w-40"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            aria-label={t('heatmap.from')}
          />
          <Input
            type="date"
            dir="ltr"
            className="max-w-40"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            aria-label={t('heatmap.to')}
          />
        </div>
      }
    >
      {hint && <p className="mb-2 text-xs text-slate-500">{hint}</p>}
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : (
        <>
          <p className="mb-2 text-xs text-slate-500 tabular">
            {t(from && to ? 'heatmap.range' : 'heatmap.defaultRange', {
              from: q.data.range.from,
              to: q.data.range.to,
            })}
          </p>
          <WeekHourHeatmap grid={q.data} digits={digits} />
        </>
      )}
    </Card>
  );
}
