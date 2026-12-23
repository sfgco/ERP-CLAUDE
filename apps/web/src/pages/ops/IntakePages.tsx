import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { OPS_PHASES, OPS_PHASE_AR } from '@eayni/shared';
import { get, type Paged } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Card, DateInput, EmptyState, Input, PageHeader, QueryError, Select, Spinner, Table, Td, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useCanOpen } from '@/shared/layout/guards';
import { PHASE_TONE, jobPath, query, useOpsMeta, type JobCard } from './_data';
import { FILTER_CARD, JobItem, Stat } from './_ui';

interface Home {
  counts: Record<'mine' | 'new' | 'open' | 'late' | 'unassigned' | 'completed', number>;
  mine: JobCard[];
}

/** «الصفحة الرئيسية للتشغيل»: what waits for me and for the department; every figure opens the intake with its filter. */
export function OpsHomePage() {
  const { t } = useTranslation();
  const meta = useOpsMeta();
  const q = useQuery({ queryKey: ['ops', 'home'], queryFn: () => get<Home>('/ops/home'), refetchInterval: 60_000 });
  const d = q.data;
  const desk = !!meta.data?.reader;
  return (
    <>
      <PageHeader title={t('ops.home.title')} subtitle={t('ops.home.subtitle')} />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Link to="/ops/requests?mine=true&open=true">
              <Stat label={t('ops.home.mine')} value={d.counts.mine} />
            </Link>
            {desk && (
              <>
                <Link to="/ops/requests?phase=new">
                  <Stat label={t('ops.home.new')} value={d.counts.new} />
                </Link>
                <Link to="/ops/requests?open=true">
                  <Stat label={t('ops.home.open')} value={d.counts.open} />
                </Link>
                <Link to="/ops/requests?late=true">
                  <Stat label={t('ops.home.late')} value={d.counts.late} tone={d.counts.late ? 'red' : undefined} />
                </Link>
                <Link to="/ops/requests?unassigned=true&open=true">
                  <Stat label={t('ops.home.unassigned')} value={d.counts.unassigned} tone={d.counts.unassigned ? 'amber' : undefined} />
                </Link>
                <Link to="/ops/requests?phase=completed">
                  <Stat label={t('ops.home.completed')} value={d.counts.completed} />
                </Link>
              </>
            )}
          </div>
          <Card title={t('ops.home.mineList')}>
            {!d.mine.length ? (
              <EmptyState title={t('ops.home.noMine')} />
            ) : (
              <ul className="space-y-2">
                {d.mine.map((j) => (
                  <li key={j._id}>
                    <JobItem j={j} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

const FILTERS = ['source', 'department', 'phase', 'open', 'late', 'region', 'city', 'unassigned', 'mine', 'assigneeUserId', 'q', 'from', 'to', 'service', 'kind'] as const;

/** «صفحة استقبال الطلبات والإشعارات من الأقسام المرتبطة» [OPS §2.1, §8.1]. */
export function IntakePage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  // QA-c OPS-2 [OPS §7]: field staff list their jobs here; the request page is Operations' readers'.
  const canOpen = useCanOpen();
  const meta = useOpsMeta();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const filters = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ''])) as Record<(typeof FILTERS)[number], string>;
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
    setPage(1);
  };
  const q = useQuery({
    queryKey: ['ops', 'requests', filters, page],
    queryFn: () => get<Paged<JobCard>>(`/ops/requests${query({ ...filters, page, limit: 25 })}`),
    refetchInterval: 60_000,
  });
  const cities = filters.region ? (meta.data?.cities[filters.region] ?? []) : [];
  return (
    <>
      <PageHeader title={t('ops.jobs.title')} subtitle={t('ops.jobs.subtitle')} />
      {/* On a phone the filters fold behind one filter button [DECISIONS §46 M1, M2]; from `md` up the card as it was. */}
      <Card className={FILTER_CARD}>
        <FilterBar
          active={activeFilterCount(filters)}
          onClear={() => {
            setParams(new URLSearchParams(), { replace: true });
            setPage(1);
          }}
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Input placeholder={t('ops.jobs.search')} value={filters.q} onChange={(e) => set('q', e.target.value)} />
            <Select value={filters.source} onChange={(e) => set('source', e.target.value)} aria-label={t('ops.jobs.source')}>
              <option value="">{t('ops.jobs.allSources')}</option>
              {meta.data?.sources.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.labelAr}
                </option>
              ))}
            </Select>
            <Select value={filters.phase} onChange={(e) => set('phase', e.target.value)} aria-label={t('ops.jobs.phase')}>
              <option value="">{t('ops.jobs.allPhases')}</option>
              {OPS_PHASES.map((p) => (
                <option key={p} value={p}>
                  {OPS_PHASE_AR[p]}
                </option>
              ))}
            </Select>
            <Select value={filters.region} onChange={(e) => (set('region', e.target.value), set('city', ''))} aria-label={t('ops.jobs.region')}>
              <option value="">{t('ops.jobs.allRegions')}</option>
              {meta.data?.regions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
            {cities.length > 0 ? (
              <Select value={filters.city} onChange={(e) => set('city', e.target.value)} aria-label={t('ops.jobs.city')}>
                <option value="">{t('ops.jobs.allCities')}</option>
                {cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            ) : (
              <Input placeholder={t('ops.jobs.city')} value={filters.city} onChange={(e) => set('city', e.target.value)} />
            )}
            {/* OR1 [DECISIONS §44 Q3]: the customer's kind, the period of referral and the service type. */}
            <Select value={filters.kind} onChange={(e) => set('kind', e.target.value)} aria-label={t('ops.jobs.kind')}>
              <option value="">{t('ops.jobs.allKinds')}</option>
              {(['individual', 'organization'] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`ops.jobs.kinds.${k}`)}
                </option>
              ))}
            </Select>
            <Select value={filters.service} onChange={(e) => set('service', e.target.value)} aria-label={t('ops.jobs.service')}>
              <option value="">{t('ops.jobs.allServices')}</option>
              {meta.data?.services?.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.labelAr}
                </option>
              ))}
            </Select>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <span className="shrink-0">{t('ops.jobs.from')}</span>
              <DateInput value={filters.from} max={filters.to || undefined} onChange={(e) => set('from', e.target.value)} aria-label={t('ops.jobs.from')} />
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <span className="shrink-0">{t('ops.jobs.to')}</span>
              <DateInput value={filters.to} min={filters.from || undefined} onChange={(e) => set('to', e.target.value)} aria-label={t('ops.jobs.to')} />
            </label>
            {meta.data?.reader && (
              <Select value={filters.assigneeUserId} onChange={(e) => set('assigneeUserId', e.target.value)} aria-label={t('ops.jobs.assignee')}>
                <option value="">{t('ops.jobs.anyAssignee')}</option>
                {meta.data.people.map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.fullNameAr}
                  </option>
                ))}
              </Select>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-sm">
            {(['open', 'late', 'unassigned', 'mine'] as const).map((k) => (
              <label key={k} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3">
                <input type="checkbox" checked={filters[k] === 'true'} onChange={(e) => set(k, e.target.checked ? 'true' : '')} />
                {t(`ops.jobs.only.${k}`)}
              </label>
            ))}
          </div>
        </FilterBar>
      </Card>
      <div className="mt-4">
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading || !q.data ? (
          <Spinner />
        ) : !q.data.items.length ? (
          <EmptyState title={t('ops.jobs.empty')} />
        ) : (
          <>
            <p className="mb-2 text-sm text-slate-600">{t('ops.jobs.total', { n: q.data.total })}</p>
            <ul className="space-y-2 md:hidden">
              {q.data.items.map((j) => (
                <li key={j._id}>
                  <JobItem j={j} />
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table head={[t('ops.jobs.number'), t('ops.jobs.department'), t('ops.jobs.beneficiary'), t('ops.jobs.kind'), t('ops.jobs.service'), t('ops.jobs.region'), t('ops.jobs.referredAt'), t('ops.jobs.assignee'), t('ops.jobs.state')]}>
                {q.data.items.map((j) => (
                  <tr key={j._id} className="hover:bg-slate-50">
                    <Td>
                      {canOpen(jobPath(j)) ? (
                        <Link to={jobPath(j)} className="font-mono text-brand-700 hover:underline" dir="ltr">
                          {j.number}
                        </Link>
                      ) : (
                        <span className="font-mono" dir="ltr">
                          {j.number}
                        </span>
                      )}
                    </Td>
                    <Td>{j.departmentAr}</Td>
                    <Td>{j.beneficiaryName}</Td>
                    <Td>{j.customerKind ? t(`ops.jobs.kinds.${j.customerKind}`) : '—'}</Td>
                    <Td>{j.serviceAr}</Td>
                    <Td>{[j.region, j.city].filter(Boolean).join(' — ')}</Td>
                    <Td>{formatDate(j.referredAt)}</Td>
                    <Td>{j.assigneeName || '—'}</Td>
                    <Td>
                      <span className="flex flex-wrap gap-1">
                        <Badge tone={PHASE_TONE[j.phase] ?? 'slate'}>{j.stateAr}</Badge>
                        {j.late && <Badge tone="red">{t('ops.jobs.late')}</Badge>}
                      </span>
                    </Td>
                  </tr>
                ))}
              </Table>
            </div>
            {q.data.total > q.data.limit && (
              <div className="mt-3 flex justify-center gap-2">
                <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  {t('ops.common.previous')}
                </Button>
                <Button variant="secondary" disabled={page * q.data.limit >= q.data.total} onClick={() => setPage(page + 1)}>
                  {t('ops.common.next')}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
