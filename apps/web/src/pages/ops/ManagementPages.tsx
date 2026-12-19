import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { OPS_REPORTS, type KpiComparison, type KpiFreshness } from '@eayni/shared';
import { api, get } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { Button, Card, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { DashboardFreshness, KpiDelta } from '@/shared/ui/KpiDelta';
import { HeatmapCard } from '@/shared/ui/WeekHourHeatmap';
import { kg, num, query, useOpsMeta } from './_data';
import { Stat } from './_ui';
import { useExportResources } from '@/lib/exportResources';
import { StaleCard } from '@/shared/ui/StaleCard';

/** «لوحة تحكم وتقارير تشغيلية» [OPS §5, §6, §8.8] and Finance's «العمليات المنفذة» [§4]; DECISIONS §28 Q9, Q15, Q16. */
const monthStart = () => `${riyadhToday().slice(0, 7)}-01`;
const CARD_KEYS = ['incoming', 'new', 'open', 'waiting', 'late', 'completed', 'visitsScheduled', 'visitsDone', 'collections', 'receipts', 'containersAvailable', 'containersInUse', 'containersMaintenance', 'vehiclesAvailable', 'vehiclesBusy'] as const;
interface Perf {
  assigned: number;
  done: number;
  notDone: number;
  postponed: number;
  onDayShareBp: number | null;
  avgHoursToSchedule: number | null;
  avgHoursToFinish: number | null;
  openPastDay: number;
}
/** A card's change against the days before (DECISIONS §45 Q1), or «لقطة حالية» for what is open or available now (Q2). */
type Compared = { compare?: KpiComparison | null; snapshot?: boolean };
interface Dashboard extends KpiFreshness {
  period: { from: string; to: string };
  cards: Record<(typeof CARD_KEYS)[number], { value: number; link: string } & Compared>;
  weights: { totalKg: number; byMaterial: { materialCode: string; materialName: string; kg: number }[]; link: string } & Compared;
  distribution: { requests: { region: string; city: string; open: number }[]; containers: ({ region: string } & Record<string, number>)[]; vehicles: { region: string; available: number; busy: number }[] };
  performance: { employees: (Perf & { userId: string; fullNameAr: string; kgRecorded: number; link: string })[]; teams: (Perf & { teamId: string; nameAr: string })[] };
}
const pct = (bp: number | null) => (bp === null ? '—' : `${num(Math.round(bp / 100))}%`);
const hrs = (h: number | null) => (h === null ? '—' : num(h));

export function OpsDashboardPage() {
  const { t } = useTranslation();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(riyadhToday());
  const q = useQuery({ queryKey: ['ops', 'dashboard', from, to], queryFn: () => get<Dashboard>(`/ops/dashboard${query({ from, to })}`, { cache: 'no-store' }), refetchInterval: 120_000 });
  const d = q.data;
  return (
    <>
      <PageHeader title={t('ops.dashboard.title')} subtitle={t('ops.dashboard.subtitle')} actions={<DashboardFreshness computedAt={d?.computedAt} fetching={q.isFetching} onRefresh={() => void q.refetch()} />} />
      <StaleCard department="ops" />
      <div className="mb-3 flex flex-wrap gap-2">
        <Input type="date" dir="ltr" className="max-w-44" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t('ops.visits.from')} />
        <Input type="date" dir="ltr" className="max-w-44" value={to} onChange={(e) => setTo(e.target.value)} aria-label={t('ops.visits.to')} />
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !d ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {CARD_KEYS.map((k) => (
              <Link key={k} to={d.cards[k].link}>
                <Stat
                  label={t(`ops.dashboard.cards.${k}`)}
                  value={num(d.cards[k].value)}
                  tone={k === 'late' && d.cards[k].value ? 'red' : undefined}
                  footer={<KpiDelta compare={d.cards[k].compare} value={d.cards[k].value} snapshot={d.cards[k].snapshot} window={d.comparison} />}
                />
              </Link>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card title={t('ops.dashboard.weights')} actions={<Link className="text-sm text-brand-700 hover:underline" to={d.weights.link}>{t('ops.dashboard.open')}</Link>}>
              <div className="text-2xl font-bold tabular">{kg(d.weights.totalKg)}</div>
              <KpiDelta compare={d.weights.compare} value={d.weights.totalKg} window={d.comparison} />
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {d.weights.byMaterial.map((m) => (
                  <li key={m.materialCode} className="flex justify-between py-1">
                    <span>{m.materialName}</span>
                    <span className="tabular">{kg(m.kg)}</span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title={t('ops.dashboard.distribution')}>
              <Table head={[t('ops.jobs.region'), t('ops.jobs.city'), t('ops.dashboard.openRequests')]}>
                {d.distribution.requests.map((r) => (
                  <tr key={`${r.region}-${r.city}`}>
                    <Td>
                      <Link className="text-brand-700 hover:underline" to={`/ops/requests?open=true&region=${encodeURIComponent(r.region)}${r.city ? `&city=${encodeURIComponent(r.city)}` : ''}`}>
                        {r.region || '—'}
                      </Link>
                    </Td>
                    <Td>{r.city || '—'}</Td>
                    <Td>{r.open}</Td>
                  </tr>
                ))}
              </Table>
              <Table head={[t('ops.jobs.region'), t('ops.dashboard.containersAvailable'), t('ops.dashboard.vehiclesAvailable'), t('ops.dashboard.vehiclesBusy')]}>
                {[...new Set([...d.distribution.containers.map((c) => c.region), ...d.distribution.vehicles.map((v) => v.region)])].map((region) => {
                  const c = d.distribution.containers.find((x) => x.region === region);
                  const v = d.distribution.vehicles.find((x) => x.region === region);
                  return (
                    <tr key={region}>
                      <Td>{region || '—'}</Td>
                      <Td>{c?.available ?? 0}</Td>
                      <Td>{v?.available ?? 0}</Td>
                      <Td>{v?.busy ?? 0}</Td>
                    </tr>
                  );
                })}
              </Table>
            </Card>
          </div>
          <Card title={t('ops.dashboard.performance')}>
            <p className="mb-2 text-xs text-slate-500">{t('ops.dashboard.performanceHint')}</p>
            <Table head={[t('ops.dashboard.p.who'), t('ops.dashboard.p.assigned'), t('ops.dashboard.p.done'), t('ops.dashboard.p.notDone'), t('ops.dashboard.p.postponed'), t('ops.dashboard.p.onDay'), t('ops.dashboard.p.toSchedule'), t('ops.dashboard.p.toFinish'), t('ops.dashboard.p.kg'), t('ops.dashboard.p.open')]}>
              {d.performance.employees.map((e) => (
                <tr key={e.userId}>
                  <Td>
                    <Link className="text-brand-700 hover:underline" to={e.link}>
                      {e.fullNameAr}
                    </Link>
                  </Td>
                  <Td>{e.assigned}</Td>
                  <Td>{e.done}</Td>
                  <Td>{e.notDone}</Td>
                  <Td>{e.postponed}</Td>
                  <Td>{pct(e.onDayShareBp)}</Td>
                  <Td>{hrs(e.avgHoursToSchedule)}</Td>
                  <Td>{hrs(e.avgHoursToFinish)}</Td>
                  <Td>{kg(e.kgRecorded)}</Td>
                  <Td>{e.openPastDay}</Td>
                </tr>
              ))}
              {d.performance.teams.map((e) => (
                <tr key={e.teamId} className="bg-slate-50">
                  <Td>{e.nameAr}</Td>
                  <Td>{e.assigned}</Td>
                  <Td>{e.done}</Td>
                  <Td>{e.notDone}</Td>
                  <Td>{e.postponed}</Td>
                  <Td>{pct(e.onDayShareBp)}</Td>
                  <Td>{hrs(e.avgHoursToSchedule)}</Td>
                  <Td>{hrs(e.avgHoursToFinish)}</Td>
                  <Td>—</Td>
                  <Td>{e.openPastDay}</Td>
                </tr>
              ))}
            </Table>
          </Card>
          <HeatmapCard title={t('ops.dashboard.heatmap')} hint={t('ops.dashboard.heatmapHint')} path="/ops/dashboard/heatmap" />
        </div>
      )}
    </>
  );
}

interface Preview {
  header: string[];
  columns: { key: string; kind?: 'date' | 'datetime' | 'money' }[];
  rows: unknown[][];
  total: number;
}
/** «التقارير» [OPS §6]: the seven reports, filters period / region / city / service / employee, Excel and PDF. */
export function OpsReportsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const meta = useOpsMeta();
  const { formatDate, formatDateTime } = usePrefs();
  const [sp, setSp] = useSearchParams();
  const f = { from: sp.get('from') ?? monthStart(), to: sp.get('to') ?? riyadhToday(), region: sp.get('region') ?? '', city: sp.get('city') ?? '', service: sp.get('service') ?? '', employee: sp.get('employee') ?? '' };
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const resources = useExportResources<{ resource: string; labelAr: string; fields: { key: string; labelAr: string }[] }>();
  const available = useMemo(() => (resources.data?.items ?? []).filter((r) => r.resource.startsWith('ops.report.')), [resources.data]);
  const [code, setCode] = useState<string>(OPS_REPORTS[0].resource);
  const current = available.find((r) => r.resource === code) ?? available[0];
  const [fields, setFields] = useState<string[]>([]);
  useEffect(() => setFields(current?.fields.map((x) => x.key) ?? []), [current]);
  const body = (format: 'preview' | 'xlsx' | 'pdf') => ({ resource: current!.resource, fields, filters: Object.fromEntries(Object.entries(f).filter(([, v]) => v)), format, limit: 5000 });
  const preview = useMutation({ mutationFn: () => api<Preview>('/export', { method: 'POST', body: body('preview') }), onError: (e) => toast(errorMessage(e), 'error') });
  const download = useMutation({
    mutationFn: async (format: 'xlsx' | 'pdf') => {
      const res = await api<Response>('/export', { method: 'POST', body: body(format), raw: true });
      const blob = await res.blob();
      const url = URL.createObjectURL(format === 'pdf' ? new Blob([blob], { type: 'text/html' }) : blob);
      if (format === 'pdf') window.open(url, '_blank', 'noopener');
      else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `${current!.resource}-${f.from}-${f.to}.xlsx`;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  useEffect(() => preview.reset(), [code]); // eslint-disable-line react-hooks/exhaustive-deps
  const cell = (v: unknown, k?: string) => (v === null || v === undefined || v === '' ? '—' : k === 'date' ? formatDate(v as string) : k === 'datetime' ? formatDateTime(v as string) : String(v));
  return (
    <>
      <PageHeader title={t('ops.reports.title')} subtitle={t('ops.reports.subtitle')} />
      {resources.isError ? (
        <QueryError error={resources.error} onRetry={() => resources.refetch()} />
      ) : !resources.data ? (
        <Spinner />
      ) : !current ? (
        <EmptyState title={t('ops.reports.none')} />
      ) : (
        <div className="space-y-4">
          <Card>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              <Field label={t('ops.reports.report')}>
                <Select value={current.resource} onChange={(e) => setCode(e.target.value)}>
                  {available.map((r) => (
                    <option key={r.resource} value={r.resource}>
                      {r.labelAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('ops.visits.from')}>
                <Input type="date" dir="ltr" value={f.from} onChange={(e) => set('from', e.target.value)} />
              </Field>
              <Field label={t('ops.visits.to')}>
                <Input type="date" dir="ltr" value={f.to} onChange={(e) => set('to', e.target.value)} />
              </Field>
              <Field label={t('ops.jobs.region')}>
                <Select value={f.region} onChange={(e) => set('region', e.target.value)}>
                  <option value="">{t('ops.jobs.allRegions')}</option>
                  {meta.data?.regions.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('ops.jobs.city')}>
                <Input value={f.city} onChange={(e) => set('city', e.target.value)} />
              </Field>
              <Field label={t('ops.reports.service')}>
                <Input value={f.service} onChange={(e) => set('service', e.target.value)} placeholder={t('ops.reports.serviceHint')} />
              </Field>
              <Field label={t('ops.jobs.assignee')}>
                <Select value={f.employee} onChange={(e) => set('employee', e.target.value)}>
                  <option value="">{t('ops.jobs.anyAssignee')}</option>
                  {meta.data?.people.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.fullNameAr}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
              {current.fields.map((x) => (
                <label key={x.key} className="flex items-center gap-1 text-sm">
                  <input type="checkbox" checked={fields.includes(x.key)} onChange={(e) => setFields(e.target.checked ? [...fields, x.key] : fields.filter((k) => k !== x.key))} />
                  {x.labelAr}
                </label>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button loading={preview.isPending} disabled={!fields.length} onClick={() => preview.mutate()}>
                {t('ops.reports.preview')}
              </Button>
              <Button variant="secondary" loading={download.isPending} disabled={!fields.length} onClick={() => download.mutate('xlsx')}>
                {t('ops.reports.excel')}
              </Button>
              <Button variant="secondary" disabled={!fields.length} onClick={() => download.mutate('pdf')}>
                {t('ops.reports.pdf')}
              </Button>
            </div>
          </Card>
          {preview.data && (
            <Card title={t('ops.reports.rows', { n: preview.data.total })}>
              <Table head={preview.data.header}>
                {preview.data.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <Td key={j}>{cell(v, preview.data!.columns[j]?.kind)}</Td>
                    ))}
                  </tr>
                ))}
              </Table>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

interface FinanceOps {
  period: { from: string; to: string };
  items: { number: string; departmentCode: string; serviceAr: string; beneficiaryName: string; completedNoticeAt: string; totalKg: number; byMaterial: { materialCode: string; materialName: string; kg: number }[]; receipts: string[]; visits: { id: string; number: string; typeAr: string; finishedAt: string | null; documents: string[] }[] }[];
}
/** «العمليات المنفذة» for Finance [OPS §4]: weights and documents; no amount is typed by Operations (golden rule 5). */
export function FinanceOperationsPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const [sp] = useSearchParams();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(riyadhToday());
  const number = sp.get('number') ?? '';
  const q = useQuery({ queryKey: ['ops', 'finance', from, to, number], queryFn: () => get<FinanceOps>(`/ops/finance/operations${query({ from, to, number })}`) });
  return (
    <>
      <PageHeader title={t('ops.finance.title')} subtitle={t('ops.finance.subtitle')} />
      {!number && (
        <div className="mb-3 flex flex-wrap gap-2">
          <Input type="date" dir="ltr" className="max-w-44" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t('ops.visits.from')} />
          <Input type="date" dir="ltr" className="max-w-44" value={to} onChange={(e) => setTo(e.target.value)} aria-label={t('ops.visits.to')} />
        </div>
      )}
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('ops.finance.empty')} />
      ) : (
        <div className="space-y-3">
          {q.data.items.map((j) => (
            <Card key={j.number} title={`${j.number} — ${j.serviceAr} — ${j.beneficiaryName}`}>
              <p className="text-sm text-slate-600">{`${t('ops.finance.noticeAt')}: ${formatDateTime(j.completedNoticeAt)} — ${t('ops.weights.total')}: ${kg(j.totalKg)}`}</p>
              <p className="text-sm">{j.byMaterial.map((m) => `${m.materialName}: ${kg(m.kg)}`).join(t('ops.common.sep'))}</p>
              <ul className="mt-2 space-y-1 text-sm">
                {j.visits.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center gap-2">
                    <span className="font-mono" dir="ltr">
                      {v.number}
                    </span>
                    {`— ${v.typeAr}`}
                    {v.documents.map((d, i) => (
                      <Button key={d} variant="secondary" onClick={() => downloadAttachment(d)}>
                        {t('ops.common.attachment', { n: i + 1 })}
                      </Button>
                    ))}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
