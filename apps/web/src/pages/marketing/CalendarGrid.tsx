import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { addDays, riyadhParts, riyadhToday, sameRiyadhDay, startOfRiyadhDay, startOfRiyadhWeek } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { cx } from '@/shared/ui';
import { Segmented } from '@/shared/ui/Segmented';
import { PeriodNav } from '../calendar/PeriodNav';

/**
 * Day / week / month grid in Riyadh time, shared by the Marketing task calendar [MKT §11 «تظهر المهام في التقويم اليومي
 * والأسبوعي والشهري»] and the shared calendar [MKT §9 «عرض التقويم بشكل يومي وأسبوعي وشهري»].
 */
export type CalView = 'day' | 'week' | 'month';
const OFFSET_MS = 3 * 3_600_000;
const startOfRiyadhMonth = (offset: number, now = new Date()) => {
  const { year, month } = riyadhParts(now);
  return new Date(Date.UTC(year, month - 1 + offset, 1) - OFFSET_MS);
};

export function useCalendarRange(initial: CalView = 'month') {
  const { formatDate } = usePrefs();
  const [view, setViewState] = useState<CalView>(initial);
  const [offset, setOffset] = useState(0);
  const range = useMemo(() => {
    if (view === 'day') {
      const start = addDays(startOfRiyadhDay(), offset);
      return { start, end: addDays(start, 1) };
    }
    if (view === 'week') {
      const start = startOfRiyadhWeek(offset);
      return { start, end: addDays(start, 7) };
    }
    return { start: startOfRiyadhMonth(offset), end: startOfRiyadhMonth(offset + 1) };
  }, [view, offset]);
  const title =
    view === 'month'
      ? formatDate(new Date(range.start.getTime() + OFFSET_MS), { month: 'long', year: 'numeric' })
      : view === 'day'
        ? formatDate(range.start, { dateStyle: 'full' })
        : `${formatDate(range.start, { day: 'numeric', month: 'short' })} – ${formatDate(addDays(range.end, -1), { day: 'numeric', month: 'short', year: 'numeric' })}`;
  return {
    view,
    setView: (v: CalView) => {
      setViewState(v);
      setOffset(0);
    },
    offset,
    setOffset,
    range,
    title,
    /** Move the view to the period that contains a date (deep links). */
    jumpTo: (d: Date) => {
      const days = Math.round((startOfRiyadhDay(d).getTime() - startOfRiyadhDay().getTime()) / 86_400_000);
      if (view === 'day') setOffset(days);
      else if (view === 'week') setOffset(Math.floor((startOfRiyadhDay(d).getTime() - startOfRiyadhWeek(0).getTime()) / (7 * 86_400_000)));
      else {
        const a = riyadhParts(d);
        const b = riyadhParts();
        setOffset((a.year - b.year) * 12 + (a.month - b.month));
      }
    },
  };
}

export function CalendarToolbar({ cal }: { cal: ReturnType<typeof useCalendarRange> }) {
  const { t } = useTranslation();
  return (
    <>
      <Segmented
        items={(['day', 'week', 'month'] as CalView[]).map((v) => ({ key: v, label: t(`calendar.views.${v}`) }))}
        value={cal.view}
        onChange={cal.setView}
        label={t('calendar.viewLabel')}
      />
      <PeriodNav onMove={(step) => cal.setOffset((o) => (step ? o + step : 0))} />
    </>
  );
}

export interface CalItem {
  id: string;
  at: string | Date;
  node: ReactNode;
}

export function CalendarGrid({ cal, items, empty }: { cal: ReturnType<typeof useCalendarRange>; items: CalItem[]; empty: string }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const gridStart = cal.view === 'month' ? startOfRiyadhWeek(0, new Date(cal.range.start.getTime() + OFFSET_MS)) : cal.range.start;
  const count = cal.view === 'day' ? 1 : cal.view === 'week' ? 7 : 42;
  const days = Array.from({ length: count }, (_, i) => addDays(gridStart, i));
  const byDay = new Map<string, CalItem[]>();
  for (const it of items) {
    const k = riyadhToday(new Date(it.at));
    byDay.set(k, [...(byDay.get(k) ?? []), it]);
  }
  const of = (d: Date) => byDay.get(riyadhToday(new Date(d.getTime() + 60_000))) ?? [];
  if (cal.view === 'month') {
    // A phone shows the month as a list of the days that have items: seven columns are too narrow to read or tap, as
    // the portal's calendar does (DECISIONS §40 Q22 (a); §46 M3). The grid from the `md` width up, unchanged.
    const listed = days.filter((d) => d >= cal.range.start && d < cal.range.end && of(d).length);
    return (
      <>
        <div className="space-y-2 md:hidden">
          {listed.length ? (
            listed.map((d) => (
              <section key={`l${d.toISOString()}`} className="rounded-xl border border-slate-200 bg-white p-3">
                <h3 className={cx('mb-2 text-sm font-semibold', sameRiyadhDay(new Date(d.getTime() + 60_000)) && 'text-brand-800')}>{formatDate(d, { weekday: 'long', day: 'numeric', month: 'short' })}</h3>
                <div className="space-y-1.5">{of(d).map((it) => <div key={it.id}>{it.node}</div>)}</div>
              </section>
            ))
          ) : (
            <p className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-400">{empty}</p>
          )}
        </div>
        <div className="hidden grid-cols-7 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 md:grid">
          {(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const).map((d) => (
            <div key={d} className="bg-slate-50 px-1 py-1 text-center text-[11px] font-medium text-slate-600 sm:px-2 sm:text-xs">
              {t(`mkt.weekdays.${d}`)}
            </div>
          ))}
          {days.map((d) => {
            const inMonth = d >= cal.range.start && d < cal.range.end;
            return (
              <div key={d.toISOString()} className={cx('min-h-20 bg-white p-1 sm:min-h-28 sm:p-1.5', !inMonth && 'bg-slate-50 text-slate-400')}>
                <div className={cx('mb-1 inline-flex size-6 items-center justify-center rounded-full text-xs tabular', sameRiyadhDay(new Date(d.getTime() + 60_000)) && 'bg-brand-700 text-white')}>{riyadhParts(new Date(d.getTime() + 60_000)).day}</div>
                <div className="space-y-1">{of(d).map((it) => <div key={it.id}>{it.node}</div>)}</div>
              </div>
            );
          })}
        </div>
      </>
    );
  }
  return (
    <div className={cx('grid gap-3', cal.view === 'week' && 'md:grid-cols-2 xl:grid-cols-4')}>
      {days.map((d) => (
        <section key={d.toISOString()} className="rounded-xl border border-slate-200 bg-white p-3">
          <h3 className={cx('mb-2 text-sm font-semibold', sameRiyadhDay(new Date(d.getTime() + 60_000)) && 'text-brand-800')}>{formatDate(d, { weekday: 'long', day: 'numeric', month: 'short' })}</h3>
          {of(d).length ? <div className="space-y-1.5">{of(d).map((it) => <div key={it.id}>{it.node}</div>)}</div> : <p className="text-xs text-slate-400">{empty}</p>}
        </section>
      ))}
    </div>
  );
}
