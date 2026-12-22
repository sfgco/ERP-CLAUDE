import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { OPS_VISIT_STATES, OPS_VISIT_STATE_AR, OPS_VISIT_TYPES, OPS_VISIT_TYPE_AR } from '@eayni/shared';
import { get } from '@/lib/api';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Card, DateInput, EmptyState, PageHeader, QueryError, Select, Spinner, activeFilterCount, cx } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { query, useOpsMeta } from './_data';
import { TAP } from './_ui';
import { TYPE_TONE, VISIT_TONE, type VisitCard } from './VisitsPages';
import { CALENDAR_BOXES, RANGES, bounds, calendarView, stepDay } from './calendarPeriod';

interface DayGroup {
  key: string;
  kind: 'employee' | 'team' | 'none';
  nameAr: string;
  items: VisitCard[];
}
/** `GET /ops/visits/calendar`: every visit of the period; the day by employee and team for the desk (OR3, OR8). */
interface Period {
  from: string;
  to: string;
  items: VisitCard[];
  total: number;
  groups?: DayGroup[];
}

/**
 * «تقويم تشغيلي موحد» [OPS §3, §8.7]: every visit, delivery and pickup by day, week or month; filters by department,
 * region, employee, team and type, and the list's — the state, «المفتوحة فقط», «المتأخرة فقط», «المسندة إليّ» — in one
 * view (OR8, DECISIONS §44 Q37 (c)). Every visit of the period, one month at a press; the view and its filters are kept
 * in the link. The scope is the server's: a field employee sees his visits and his teams'.
 */
export function OpsCalendarPage() {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const meta = useOpsMeta();
  const [sp, setSp] = useSearchParams();
  const { range, day, filters: f } = calendarView(sp);
  const [from, to] = bounds(day, range);
  const set = (changes: Record<string, string>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(changes)) {
      if (v) n.set(k, v);
      else n.delete(k);
    }
    setSp(n, { replace: true });
  };
  const q = useQuery({ queryKey: ['ops', 'calendar', from, to, f], queryFn: () => get<Period>(`/ops/visits/calendar${query({ from, to, ...f })}`), refetchInterval: 60_000 });
  const byDay = useMemo(() => {
    const m = new Map<string, VisitCard[]>();
    for (const v of q.data?.items ?? []) {
      const d = riyadhToday(new Date(v.scheduledStart));
      m.set(d, [...(m.get(d) ?? []), v]);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [q.data]);
  const groups = range === 'day' ? q.data?.groups : undefined;
  const groupName = (g: DayGroup) => (g.kind === 'none' ? t('ops.field.unassigned') : g.kind === 'team' ? t('ops.field.teamGroup', { name: g.nameAr }) : g.nameAr);
  const lines = (items: VisitCard[]) => (
    <ul className="divide-y divide-slate-100">
      {items.map((v) => (
        <li key={v._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0">
            <Link to={`/ops/visits/${v._id}`} className={cx('text-sm font-medium text-brand-700 hover:underline', TAP)}>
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
  );
  return (
    <>
      <PageHeader title={t('ops.calendar.title')} subtitle={t('ops.calendar.subtitle')} />
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          {RANGES.map((r) => (
            <Button key={r} variant={r === range ? 'primary' : 'secondary'} onClick={() => set({ range: r })} aria-pressed={r === range}>
              {t(`ops.calendar.${r}`)}
            </Button>
          ))}
          <Button variant="secondary" onClick={() => set({ day: stepDay(day, range, -1) })}>
            {t('ops.common.previous')}
          </Button>
          <DateInput className="max-w-44" value={day} onChange={(e) => set({ day: e.target.value || riyadhToday() })} aria-label={t('ops.field.day')} />
          <Button variant="secondary" onClick={() => set({ day: stepDay(day, range, 1) })}>
            {t('ops.common.next')}
          </Button>
          <span className="text-sm text-slate-600">{`${formatDate(from)} — ${formatDate(to)}`}</span>
          {q.data && <span className="text-sm font-medium text-slate-700">{t('ops.calendar.count', { count: q.data.total })}</span>}
        </div>
        {/* On a phone the filters fold behind one filter button; the period and its arrows stay in view (DECISIONS §46 M1, M2). */}
        <div className="max-md:mt-3">
          <FilterBar active={activeFilterCount(f)} onClear={() => set(Object.fromEntries(Object.keys(f).map((k) => [k, ''])))}>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <Select value={f.department} onChange={(e) => set({ department: e.target.value })} aria-label={t('ops.jobs.department')}>
                <option value="">{t('ops.calendar.allDepartments')}</option>
                {['sales', 'sustainability', 'cs'].map((d) => (
                  <option key={d} value={d}>
                    {t(`ops.calendar.dept.${d}`)}
                  </option>
                ))}
              </Select>
              <Select value={f.region} onChange={(e) => set({ region: e.target.value })} aria-label={t('ops.jobs.region')}>
                <option value="">{t('ops.jobs.allRegions')}</option>
                {meta.data?.regions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
              {meta.data?.reader && (
                <Select value={f.assigneeUserId} onChange={(e) => set({ assigneeUserId: e.target.value })} aria-label={t('ops.jobs.assignee')}>
                  <option value="">{t('ops.jobs.anyAssignee')}</option>
                  {meta.data.people.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.fullNameAr}
                    </option>
                  ))}
                </Select>
              )}
              {!!meta.data?.teams.length && (
                <Select value={f.teamId} onChange={(e) => set({ teamId: e.target.value })} aria-label={t('ops.job.team')}>
                  <option value="">{t('ops.calendar.allTeams')}</option>
                  {meta.data.teams.map((tm) => (
                    <option key={tm._id} value={tm._id}>
                      {tm.nameAr}
                    </option>
                  ))}
                </Select>
              )}
              <Select value={f.type} onChange={(e) => set({ type: e.target.value })} aria-label={t('ops.visits.type')}>
                <option value="">{t('ops.visits.allTypes')}</option>
                {OPS_VISIT_TYPES.map((x) => (
                  <option key={x} value={x}>
                    {OPS_VISIT_TYPE_AR[x]}
                  </option>
                ))}
              </Select>
              <Select value={f.state} onChange={(e) => set({ state: e.target.value })} aria-label={t('ops.visits.state')}>
                <option value="">{t('ops.visits.allStates')}</option>
                {OPS_VISIT_STATES.map((s) => (
                  <option key={s} value={s}>
                    {OPS_VISIT_STATE_AR[s]}
                  </option>
                ))}
              </Select>
            </div>
            <div className="mt-2 flex flex-wrap gap-2 text-sm">
              {CALENDAR_BOXES.map((k) => (
                <label key={k} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3">
                  <input type="checkbox" checked={f[k] === 'true'} onChange={(e) => set({ [k]: e.target.checked ? 'true' : '' })} />
                  {t(`ops.visits.only.${k}`)}
                </label>
              ))}
            </div>
          </FilterBar>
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
        ) : !q.data.items.length ? (
          <EmptyState title={t('ops.calendar.empty')} />
        ) : groups ? (
          <div className="space-y-3">
            {groups.map((g) => (
              <Card key={g.key} title={`${groupName(g)} — ${t('ops.field.count', { count: g.items.length })}`}>
                {lines(g.items)}
              </Card>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {byDay.map(([d, items]) => (
              <Card key={d} title={formatDate(d, { weekday: 'long', day: 'numeric', month: 'long' })}>
                {lines(items)}
              </Card>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
