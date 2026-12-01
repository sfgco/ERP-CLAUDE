import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { OPS_VISIT_TYPES, OPS_VISIT_TYPE_AR } from '@eayni/shared';
import { get, type Paged } from '@/lib/api';
import { addDays, riyadhParts, riyadhToday, startOfRiyadhWeek } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Card, EmptyState, Input, PageHeader, QueryError, Select, Spinner } from '@/shared/ui';
import { query, useOpsMeta } from './_data';
import { TYPE_TONE, VISIT_TONE, type VisitCard } from './VisitsPages';

type Range = 'day' | 'week' | 'month';
/** Riyadh calendar arithmetic through the shared helpers (no browser-zone dates — review C13). */
const noonOf = (day: string) => new Date(`${day}T12:00:00+03:00`);
const shift = (day: string, n: number) => riyadhToday(addDays(noonOf(day), n));
function bounds(day: string, range: Range): [string, string] {
  if (range === 'day') return [day, day];
  if (range === 'week') {
    // Sunday-first week in Riyadh (Friday–Saturday weekend).
    const from = riyadhToday(startOfRiyadhWeek(0, noonOf(day)));
    return [from, shift(from, 6)];
  }
  const { year, month } = riyadhParts(noonOf(day));
  const from = `${year}-${String(month).padStart(2, '0')}-01`;
  const nextMonth = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  return [from, shift(nextMonth, -1)];
}

/**
 * «تقويم تشغيلي موحد» [OPS §3, §8.7]: every visit, delivery and pickup by day, week or month; filters by department,
 * region and employee; a colour per type; late and done marked; reschedule from the visit (the desk).
 */
export function OpsCalendarPage() {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const meta = useOpsMeta();
  const [range, setRange] = useState<Range>('week');
  const [day, setDay] = useState(riyadhToday());
  const [f, setF] = useState({ department: '', region: '', assigneeUserId: '', teamId: '', type: '' });
  const [from, to] = bounds(day, range);
  const q = useQuery({ queryKey: ['ops', 'calendar', from, to, f], queryFn: () => get<Paged<VisitCard>>(`/ops/visits${query({ from, to, ...f, limit: 200 })}`), refetchInterval: 60_000 });
  const byDay = useMemo(() => {
    const m = new Map<string, VisitCard[]>();
    for (const v of q.data?.items ?? []) {
      const d = riyadhToday(new Date(v.scheduledStart));
      m.set(d, [...(m.get(d) ?? []), v]);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [q.data]);
  const step = range === 'day' ? 1 : range === 'week' ? 7 : 31;
  return (
    <>
      <PageHeader title={t('ops.calendar.title')} subtitle={t('ops.calendar.subtitle')} />
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          {(['day', 'week', 'month'] as const).map((r) => (
            <Button key={r} variant={r === range ? 'primary' : 'secondary'} onClick={() => setRange(r)}>
              {t(`ops.calendar.${r}`)}
            </Button>
          ))}
          <Button variant="secondary" onClick={() => setDay(shift(day, -step))}>
            {t('ops.common.previous')}
          </Button>
          <Input type="date" dir="ltr" className="max-w-44" value={day} onChange={(e) => setDay(e.target.value || riyadhToday())} aria-label={t('ops.field.day')} />
          <Button variant="secondary" onClick={() => setDay(shift(day, step))}>
            {t('ops.common.next')}
          </Button>
          <span className="text-sm text-slate-600">{`${formatDate(from)} — ${formatDate(to)}`}</span>
        </div>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <Select value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })} aria-label={t('ops.jobs.department')}>
            <option value="">{t('ops.calendar.allDepartments')}</option>
            {['sales', 'sustainability', 'cs'].map((d) => (
              <option key={d} value={d}>
                {t(`ops.calendar.dept.${d}`)}
              </option>
            ))}
          </Select>
          <Select value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} aria-label={t('ops.jobs.region')}>
            <option value="">{t('ops.jobs.allRegions')}</option>
            {meta.data?.regions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
          {meta.data?.reader && (
            <Select value={f.assigneeUserId} onChange={(e) => setF({ ...f, assigneeUserId: e.target.value })} aria-label={t('ops.jobs.assignee')}>
              <option value="">{t('ops.jobs.anyAssignee')}</option>
              {meta.data.people.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.fullNameAr}
                </option>
              ))}
            </Select>
          )}
          {!!meta.data?.teams.length && (
            <Select value={f.teamId} onChange={(e) => setF({ ...f, teamId: e.target.value })} aria-label={t('ops.job.team')}>
              <option value="">{t('ops.calendar.allTeams')}</option>
              {meta.data.teams.map((tm) => (
                <option key={tm._id} value={tm._id}>
                  {tm.nameAr}
                </option>
              ))}
            </Select>
          )}
          <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} aria-label={t('ops.visits.type')}>
            <option value="">{t('ops.visits.allTypes')}</option>
            {OPS_VISIT_TYPES.map((x) => (
              <option key={x} value={x}>
                {OPS_VISIT_TYPE_AR[x]}
              </option>
            ))}
          </Select>
        </div>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {OPS_VISIT_TYPES.map((x) => (
            <Badge key={x} tone={TYPE_TONE[x]}>
              {OPS_VISIT_TYPE_AR[x]}
            </Badge>
          ))}
        </div>
      </Card>
      <div className="mt-4">
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data ? (
          <Spinner />
        ) : !byDay.length ? (
          <EmptyState title={t('ops.calendar.empty')} />
        ) : (
          <div className="space-y-3">
            {byDay.map(([d, items]) => (
              <Card key={d} title={formatDate(d, { weekday: 'long', day: 'numeric', month: 'long' })}>
                <ul className="divide-y divide-slate-100">
                  {items.map((v) => (
                    <li key={v._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <div className="min-w-0">
                        <Link to={`/ops/visits/${v._id}`} className="text-sm font-medium text-brand-700 hover:underline">
                          {`${formatDateTime(v.scheduledStart)} — ${v.beneficiaryName}`}
                        </Link>
                        <div className="text-xs text-slate-500">{[v.departmentAr, v.region, v.city, v.teamName, ...v.assignees.map((a) => a.fullNameAr)].filter(Boolean).join(' — ')}</div>
                      </div>
                      <span className="flex flex-wrap gap-1">
                        <Badge tone={TYPE_TONE[v.type] ?? 'slate'}>{v.typeAr}</Badge>
                        <Badge tone={VISIT_TONE[v.state] ?? 'slate'}>{v.stateAr}</Badge>
                        {v.late && <Badge tone="red">{t('ops.visits.late')}</Badge>}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
