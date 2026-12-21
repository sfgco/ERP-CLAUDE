import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CS_KPIS, CS_REPORTS, CS_CHANNELS, CS_CHANNEL_AR, CS_CONVERSATION_TYPES, CS_CONVERSATION_TYPE_AR, type KpiComparison, type KpiFreshness } from '@eayni/shared';
import { api, get, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, FormActions, DateInput, activeFilterCount } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { DashboardFreshness, KpiDelta } from '@/shared/ui/KpiDelta';
import { HeatmapCard } from '@/shared/ui/WeekHourHeatmap';
import { query, useCsMeta } from './_data';
import { useExportResources } from '@/lib/exportResources';
import { StaleCard } from '@/shared/ui/StaleCard';
import { FilterBar } from '@/shared/ui/FilterBar';
import { TAP, TAP_ROW } from './_ui';

/**
 * Customer Service management screens [CS §6.10–§6.13.10, §6.2]: the dashboard (twelve cards, each opening its list), the
 * KPIs with their target versions, the reports on the export builder, the inactive customers and the reactivation
 * requests answered by Marketing, and — outside production — the sandbox channel.
 */
const monthOf = () => riyadhToday().slice(0, 7);
const nf = new Intl.NumberFormat('ar-SA', { maximumFractionDigits: 1 });
const fmt = (v: number | null) => (v === null || v === undefined ? '—' : nf.format(v));

// ---- Dashboard [CS §6.10] -------------------------------------------------------------------------------
interface DashCard {
  key: string;
  labelAr: string;
  value: number | null;
  unit?: string;
  note?: string;
  detail?: Record<string, number | null>;
  drill: string;
  /** Against the same days of the month before [DECISIONS §45 Q1]. */
  compare?: KpiComparison | null;
  /** «لقطة حالية»: what is open now (Q2 (a)). */
  snapshot?: boolean;
}
export function CsDashboardPage() {
  const { t } = useTranslation();
  const [period, setPeriod] = useState(monthOf());
  const q = useQuery({ queryKey: ['cs', 'dashboard', period], queryFn: () => get<{ cards: DashCard[] } & KpiFreshness>(`/cs/dashboard${query({ period })}`, { cache: 'no-store' }) });
  const kpi = useQuery({ queryKey: ['cs', 'kpi', period], queryFn: () => get<{ items: KpiRow[] }>(`/cs/kpi${query({ period })}`) });
  return (
    <>
      <PageHeader
        title={t('cs.dash.title')}
        subtitle={t('cs.dash.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <DateInput type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} aria-label={t('cs.dash.period')} />
            <DashboardFreshness computedAt={q.data?.computedAt} fetching={q.isFetching || kpi.isFetching} onRefresh={() => void Promise.all([q.refetch(), kpi.refetch()])} />
          </div>
        }
      />
      <StaleCard department="cs" />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {q.data.cards.map((c) => (
              <Link key={c.key} to={c.drill} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:border-brand-300">
                <div className="text-xs text-slate-500">{c.labelAr}</div>
                <div className="text-2xl font-bold tabular">
                  {fmt(c.value)}
                  {c.unit && c.value !== null && <span className="ms-1 text-sm font-normal text-slate-500">{c.unit}</span>}
                </div>
                {c.key === 'customers' && c.detail && <div className="text-xs text-slate-500">{t('cs.dash.customersDetail', { individuals: c.detail.individuals, organizations: c.detail.organizations })}</div>}
                {c.key === 'complaints' && c.detail && <div className="text-xs text-slate-500">{t('cs.dash.openComplaints', { n: c.detail.open })}</div>}
                {c.key === 'lead_conversion' && c.detail && <div className="text-xs text-slate-500">{c.detail.percent === null ? '—' : t('cs.kpi.percent', { n: fmt(c.detail.percent) })}</div>}
                {c.note && <div className="text-xs text-amber-700">{c.note}</div>}
                <KpiDelta compare={c.compare} value={c.value} snapshot={c.snapshot} window={q.data.comparison} digits="arab" />
              </Link>
            ))}
          </div>
          {kpi.data && <KpiTable rows={kpi.data.items} />}
          <CsHeatmap />
        </div>
      )}
    </>
  );
}

/** «أوقات وصول المحادثات» [CS §6.10; DECISIONS §45 Q23]: weekday × hour in Riyadh, one channel or all. */
function CsHeatmap() {
  const { t } = useTranslation();
  const [channel, setChannel] = useState('');
  return (
    <HeatmapCard
      title={t('cs.dash.heatmap')}
      hint={t('cs.dash.heatmapHint')}
      path="/cs/dashboard/heatmap"
      params={{ channel: channel || undefined }}
      digits="arab"
      filters={
        <Select className="max-w-44" value={channel} onChange={(e) => setChannel(e.target.value)} aria-label={t('cs.dash.heatmapChannel')}>
          <option value="">{t('cs.dash.allChannels')}</option>
          {CS_CHANNELS.map((c) => (
            <option key={c} value={c}>
              {CS_CHANNEL_AR[c]}
            </option>
          ))}
        </Select>
      }
    />
  );
}

// ---- KPIs and targets [CS §6.11] ------------------------------------------------------------------------
interface KpiRow {
  code: string;
  nameAr: string;
  unit: 'hours' | 'percent' | 'count';
  direction: 'higher' | 'lower';
  actual: number | null;
  target: number | null;
  status: string;
  note?: string;
  drill?: string;
}
const STATUS_TONE: Record<string, 'slate' | 'green' | 'red' | 'amber' | 'blue'> = { achieved: 'green', exceeded: 'green', below: 'red', in_progress: 'blue', no_target: 'slate', no_data: 'slate' };
function KpiTable({ rows }: { rows: KpiRow[] }) {
  const { t } = useTranslation();
  const val = (v: number | null, unit: KpiRow['unit']) => (v === null ? '—' : unit === 'percent' ? t('cs.kpi.percent', { n: fmt(v) }) : unit === 'hours' ? t('cs.kpi.hours', { n: fmt(v) }) : fmt(v));
  return (
    <Card title={t('cs.kpi.title')}>
      <Table head={[t('cs.kpi.name'), t('cs.kpi.actual'), t('cs.kpi.target'), t('cs.kpi.status')]}>
        {rows.map((k) => (
          <tr key={k.code}>
            <Td>
              {k.drill ? (
                <Link to={k.drill} className="text-brand-700 hover:underline">
                  {k.nameAr}
                </Link>
              ) : (
                k.nameAr
              )}
              {k.note && <div className="text-xs text-slate-500">{k.note}</div>}
            </Td>
            <Td className="tabular">{val(k.actual, k.unit)}</Td>
            <Td className="tabular">{val(k.target, k.unit)}</Td>
            <Td>
              <Badge tone={STATUS_TONE[k.status] ?? 'slate'}>{t(`cs.kpi.statuses.${k.status}`, { defaultValue: k.status })}</Badge>
            </Td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}
export function CsKpiPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const [period, setPeriod] = useState(monthOf());
  const kpi = useQuery({ queryKey: ['cs', 'kpi', period], queryFn: () => get<{ items: KpiRow[] }>(`/cs/kpi${query({ period })}`) });
  const targets = useQuery({ queryKey: ['cs', 'targets'], queryFn: () => get<{ items: { _id: string; kpiCode: string; period: string; value: number; version: number; previousValue: number | null; reason: string; byName: string; at: string }[] }>('/cs/targets') });
  const meta = useCsMeta();
  const [f, setF] = useState({ kpiCode: CS_KPIS[0].code as string, value: '', reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: () => post('/cs/targets', { kpiCode: f.kpiCode, period, value: Number(f.value), reason: f.reason.trim() || undefined }),
    onSuccess: () => {
      toast(t('cs.kpi.saved'));
      setF((p) => ({ ...p, value: '', reason: '' }));
      void qc.invalidateQueries({ queryKey: ['cs'] });
    },
    onError: (e) => setErrors(fieldErrorsFrom(e)),
  });
  const name = new Map<string, string>(CS_KPIS.map((k) => [k.code, k.nameAr]));
  return (
    <>
      <PageHeader title={t('cs.kpi.title')} subtitle={t('cs.kpi.subtitle')} actions={<DateInput type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} aria-label={t('cs.dash.period')} />} />
      <div className="space-y-4">
        {kpi.isError ? <QueryError error={kpi.error} onRetry={() => kpi.refetch()} /> : kpi.data ? <KpiTable rows={kpi.data.items} /> : <Spinner />}
        {meta.data?.manager && (
          <Card title={t('cs.kpi.setTarget', { period })}>
            <form
              className="grid grid-cols-1 gap-3 sm:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                setErrors({});
                m.mutate();
              }}
            >
              <Field label={t('cs.kpi.name')}>
                <Select value={f.kpiCode} onChange={(e) => setF((p) => ({ ...p, kpiCode: e.target.value }))}>
                  {CS_KPIS.map((k) => (
                    <option key={k.code} value={k.code}>
                      {k.nameAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('cs.kpi.target')} required error={errors.value}>
                <Input type="number" min={0} step="0.1" inputMode="decimal" value={f.value} onChange={(e) => setF((p) => ({ ...p, value: e.target.value }))} required />
              </Field>
              <Field label={t('cs.kpi.reason')} error={errors.reason} hint={t('cs.kpi.reasonHint')}>
                <Input value={f.reason} onChange={(e) => setF((p) => ({ ...p, reason: e.target.value }))} />
              </Field>
              <div className="flex items-end">
                <Button type="submit" loading={m.isPending}>
                  {t('actions.save')}
                </Button>
              </div>
              {m.isError && !Object.keys(errors).length && (
                <div className="sm:col-span-4">
                  <Alert kind="error">{errorMessage(m.error)}</Alert>
                </div>
              )}
            </form>
          </Card>
        )}
        <Card title={t('cs.kpi.versions')}>
          {!targets.data?.items.length ? (
            <EmptyState title={t('cs.kpi.noTargets')} />
          ) : (
            <Table head={[t('cs.kpi.name'), t('cs.dash.period'), t('cs.kpi.target'), t('cs.kpi.version'), t('cs.kpi.reason'), t('cs.share.by')]}>
              {targets.data.items.map((r) => (
                <tr key={r._id}>
                  <Td>{name.get(r.kpiCode) ?? r.kpiCode}</Td>
                  <Td className="tabular">{r.period}</Td>
                  <Td className="tabular">
                    {fmt(r.value)}
                    {r.previousValue !== null && <span className="ms-1 text-xs text-slate-500">{t('cs.kpi.was', { v: fmt(r.previousValue) })}</span>}
                  </Td>
                  <Td className="tabular">{r.version}</Td>
                  <Td>{r.reason || '—'}</Td>
                  <Td>
                    {r.byName}
                    <div className="text-xs text-slate-500 tabular">{formatDateTime(r.at)}</div>
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}

// ---- Reports [CS §6.12] -------------------------------------------------------------------------------------
interface Preview {
  header: string[];
  columns: { key: string; kind?: 'date' | 'datetime' | 'money' }[];
  rows: unknown[][];
  total: number;
}
export function CsReportsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { formatDate, formatDateTime } = usePrefs();
  const meta = useCsMeta();
  const [sp, setSp] = useSearchParams();
  const f = { from: sp.get('from') ?? `${monthOf()}-01`, to: sp.get('to') ?? riyadhToday(), channel: sp.get('channel') ?? '', type: sp.get('type') ?? '', assignee: sp.get('assignee') ?? '' };
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    setSp(next, { replace: true });
  };
  const resources = useExportResources<{ resource: string; labelAr: string; fields: { key: string; labelAr: string }[] }>();
  const available = useMemo(() => (resources.data?.items ?? []).filter((r) => r.resource.startsWith('cs.report.')), [resources.data]);
  const [code, setCode] = useState<string>(CS_REPORTS[0].resource);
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
  const cell = (v: unknown, kind?: string) => (v === null || v === undefined || v === '' ? '—' : kind === 'date' ? formatDate(v as string) : kind === 'datetime' ? formatDateTime(v as string) : String(v));
  return (
    <>
      <PageHeader title={t('cs.reports.title')} subtitle={t('cs.reports.subtitle')} />
      {resources.isError ? (
        <QueryError error={resources.error} onRetry={() => resources.refetch()} />
      ) : !resources.data ? (
        <Spinner />
      ) : !current ? (
        <EmptyState title={t('cs.reports.none')} />
      ) : (
        <div className="space-y-4">
          <Card>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
              <Field label={t('cs.reports.report')}>
                <Select value={current.resource} onChange={(e) => setCode(e.target.value)}>
                  {available.map((r) => (
                    <option key={r.resource} value={r.resource}>
                      {r.labelAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('cs.reports.from')}>
                <DateInput value={f.from} onChange={(e) => set('from', e.target.value)} />
              </Field>
              <Field label={t('cs.reports.to')}>
                <DateInput value={f.to} onChange={(e) => set('to', e.target.value)} />
              </Field>
              <Field label={t('cs.conv.channel')}>
                <Select value={f.channel} onChange={(e) => set('channel', e.target.value)}>
                  <option value="">{t('cs.inbox.allChannels')}</option>
                  {CS_CHANNELS.map((c) => (
                    <option key={c} value={c}>
                      {CS_CHANNEL_AR[c]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('cs.conv.type')}>
                <Select value={f.type} onChange={(e) => set('type', e.target.value)}>
                  <option value="">{t('cs.inbox.allTypes')}</option>
                  {CS_CONVERSATION_TYPES.map((c) => (
                    <option key={c} value={c}>
                      {CS_CONVERSATION_TYPE_AR[c]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('cs.conv.assignee')}>
                <Select value={f.assignee} onChange={(e) => set('assignee', e.target.value)}>
                  <option value="">{t('cs.inbox.allAgents')}</option>
                  {meta.data?.agents.map((a) => (
                    <option key={a.userId} value={a.userId}>
                      {a.fullNameAr}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
              {current.fields.map((x) => (
                <label key={x.key} className={`flex items-center gap-1 text-sm ${TAP_ROW}`}>
                  <input type="checkbox" checked={fields.includes(x.key)} onChange={(e) => setFields(e.target.checked ? [...fields, x.key] : fields.filter((k) => k !== x.key))} />
                  {x.labelAr}
                </label>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button loading={preview.isPending} disabled={!fields.length} onClick={() => preview.mutate()}>
                {t('cs.reports.preview')}
              </Button>
              <Button variant="secondary" loading={download.isPending} disabled={!fields.length} onClick={() => download.mutate('xlsx')}>
                {t('cs.reports.excel')}
              </Button>
              <Button variant="secondary" disabled={!fields.length} onClick={() => download.mutate('pdf')}>
                {t('cs.reports.pdf')}
              </Button>
            </div>
          </Card>
          {preview.data && (
            <Card title={t('cs.reports.rows', { n: preview.data.total })}>
              {!preview.data.rows.length ? (
                <EmptyState title={t('cs.reports.empty')} />
              ) : (
                <Table head={preview.data.header}>
                  {preview.data.rows.map((row, i) => (
                    <tr key={i}>
                      {row.map((v, j) => (
                        <Td key={j}>{cell(v, preview.data.columns[j]?.kind)}</Td>
                      ))}
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          )}
        </div>
      )}
    </>
  );
}

// ---- Inactive customers and reactivation [CS §6.2] -----------------------------------------------------------------
interface InactiveRow {
  _id: string;
  customerId: string;
  customerNumber: string;
  customerName: string;
  region: string | null;
  segmentAr: string | null;
  lastActivityAt: string;
  lastActivityAr: string;
  days: number;
  reactivatedAt: string | null;
  reactivatedAr: string;
  requestNumber: string | null;
}
export function InactivePage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const meta = useCsMeta();
  const [sp, setSp] = useSearchParams();
  const [asking, setAsking] = useState(false);
  const f = { open: sp.get('open') ?? 'true', region: sp.get('region') ?? '', segment: sp.get('segment') ?? '', reactivatedFrom: sp.get('reactivatedFrom') ?? '', reactivatedTo: sp.get('reactivatedTo') ?? '', limit: 100 };
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    setSp(next, { replace: true });
  };
  const q = useQuery({ queryKey: ['cs', 'inactive', f], queryFn: () => get<{ items: InactiveRow[]; total: number; inactiveAfterDays: number }>(`/cs/inactive${query(f)}`) });
  return (
    <>
      <PageHeader
        title={t('cs.inactive.title')}
        subtitle={q.data ? t('cs.inactive.subtitle', { days: q.data.inactiveAfterDays }) : undefined}
        actions={
          <>
            <Link to="/cs/reactivation" className={`text-sm text-brand-700 hover:underline ${TAP}`}>
              {t('nav.csReactivation')}
            </Link>
            {meta.data?.manager && f.open === 'true' && <Button onClick={() => setAsking(true)}>{t('cs.inactive.ask')}</Button>}
          </>
        }
      />
      <Alert kind="info">{t('cs.inactive.activityHint')}</Alert>
      <FilterBar
        className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
        active={activeFilterCount(sp, { defaults: { open: 'true' } })}
        onClear={() => setSp({}, { replace: true })}
      >
        <Select value={f.open} onChange={(e) => set('open', e.target.value)} aria-label={t('cs.inactive.state')}>
          <option value="true">{t('cs.inactive.open')}</option>
          <option value="false">{t('cs.inactive.reactivated')}</option>
        </Select>
        <Input placeholder={t('cs.customer.region')} defaultValue={f.region} onBlur={(e) => set('region', e.target.value.trim())} />
        <Select value={f.segment} onChange={(e) => set('segment', e.target.value)} aria-label={t('cs.customer.segment')}>
          <option value="">{t('cs.customer.allSegments')}</option>
          {(meta.data?.segments ?? []).map((s) => (
            <option key={s.code} value={s.code}>
              {s.labelAr}
            </option>
          ))}
        </Select>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('cs.inactive.empty')} />
      ) : (
        // A phone card: the customer, the last activity, the days or the date and the request [DECISIONS §46 M4].
        <Table primary={[0, 1, 4, 5, 6]} head={[t('cs.customer.number'), t('cs.customer.name'), t('cs.customer.region'), t('cs.customer.segment'), t('cs.inactive.lastActivity'), f.open === 'true' ? t('cs.inactive.days') : t('cs.inactive.reactivatedAt'), t('cs.inactive.request')]}>
          {q.data.items.map((r) => (
            <tr key={r._id}>
              <Td>
                <Link to={`/cs/customers/${r.customerId}`} className="font-medium text-brand-700 hover:underline tabular">
                  {r.customerNumber}
                </Link>
              </Td>
              <Td>{r.customerName}</Td>
              <Td>{r.region ?? '—'}</Td>
              <Td>{r.segmentAr ?? '—'}</Td>
              <Td>
                <span className="tabular">{formatDate(r.lastActivityAt)}</span>
                <div className="text-xs text-slate-500">{r.lastActivityAr || t('cs.inactive.noActivity')}</div>
              </Td>
              <Td className="tabular">{f.open === 'true' ? r.days : r.reactivatedAt ? `${formatDate(r.reactivatedAt)} — ${r.reactivatedAr}` : '—'}</Td>
              <Td className="tabular">{r.requestNumber ?? '—'}</Td>
            </tr>
          ))}
        </Table>
      )}
      {asking && <ReactivationDialog filter={{ region: f.region, segment: f.segment }} onClose={() => setAsking(false)} />}
    </>
  );
}
function ReactivationDialog({ filter, onClose }: { filter: { region: string; segment: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const m = useMutation({
    mutationFn: () => post<{ number: string; count: number }>('/cs/reactivation', { region: filter.region || undefined, segment: filter.segment || undefined, note: note.trim() }),
    onSuccess: (r) => {
      toast(t('cs.inactive.sent', { number: r.number, n: r.count }));
      void qc.invalidateQueries({ queryKey: ['cs'] });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} title={t('cs.inactive.ask')}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">{t('cs.inactive.askHint')}</p>
        <Field label={t('cs.inactive.note')} required>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button loading={m.isPending} disabled={!note.trim()} onClick={() => m.mutate()}>
            {t('actions.send')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

interface Reactivation {
  _id: string;
  number: string;
  filter: { region?: string; segment?: string; since?: string };
  count: number;
  note: string;
  requestedByName: string;
  createdAt: string;
  state: string;
  stateAr: string;
  marketing: { campaignLabel: string; note: string; byName: string; at: string } | null;
}
/** «طلبات إعادة التنشيط» — Customer Service follows them; Marketing answers them [CS §6.2 step 7]. */
export function ReactivationsPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['cs', 'reactivation'], queryFn: () => get<{ items: Reactivation[]; canAnswer: boolean }>('/cs/reactivation') });
  return (
    <>
      <PageHeader title={t('nav.csReactivation')} subtitle={t('cs.reactivation.subtitle')} />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('cs.reactivation.empty')} />
      ) : (
        <ul className="space-y-2">
          {q.data.items.map((r) => (
            <li key={r._id}>
              <Link to={`/cs/reactivation/${r._id}`} className="block rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:border-brand-300">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium tabular">{r.number}</span>
                  <Badge tone={r.state === 'answered' ? 'green' : 'amber'}>{r.stateAr}</Badge>
                </div>
                <div className="mt-1 text-sm text-slate-700">{r.note}</div>
                <div className="mt-1 text-xs text-slate-500">
                  {t('cs.reactivation.count', { n: r.count })} · {r.requestedByName} · <span className="tabular">{formatDateTime(r.createdAt)}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
export function ReactivationPage() {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const key = ['cs', 'reactivation', id];
  const q = useQuery({ queryKey: key, queryFn: () => get<Reactivation & { customers: { customerId: string | null; number: string; nameAr: string; region: string | null; segmentAr: string | null; reactivatedAt: string | null }[]; reactivated: number; can: { answer: boolean } }>(`/cs/reactivation/${id}`) });
  const [f, setF] = useState({ campaignId: '', note: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const m = useMutation({ mutationFn: () => post(`/cs/reactivation/${id}/answer`, { campaignId: f.campaignId.trim() || undefined, note: f.note.trim() }), onSuccess: (d) => qc.setQueryData(key, d), onError: (e) => setErrors(fieldErrorsFrom(e)) });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const r = q.data;
  return (
    <>
      <PageHeader title={r.number} subtitle={r.stateAr} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title={t('cs.reactivation.request')}>
          <p className="whitespace-pre-wrap text-sm">{r.note}</p>
          <p className="mt-2 text-xs text-slate-500">
            {r.requestedByName} · <span className="tabular">{formatDateTime(r.createdAt)}</span>
          </p>
          <p className="mt-2 text-xs text-slate-500">{t('cs.reactivation.reactivated', { n: r.reactivated, of: r.count })}</p>
          {r.marketing && (
            <div className="mt-3 border-t border-slate-100 pt-3 text-sm">
              <div className="font-medium">{t('cs.reactivation.answer')}</div>
              {r.marketing.campaignLabel && <div>{r.marketing.campaignLabel}</div>}
              <p className="whitespace-pre-wrap">{r.marketing.note}</p>
              <div className="text-xs text-slate-500">
                {r.marketing.byName} · <span className="tabular">{formatDateTime(r.marketing.at)}</span>
              </div>
            </div>
          )}
          {r.can.answer && (
            <form
              className="mt-3 space-y-3 border-t border-slate-100 pt-3"
              onSubmit={(e) => {
                e.preventDefault();
                setErrors({});
                m.mutate();
              }}
            >
              <Field label={t('cs.reactivation.campaign')} hint={t('cs.reactivation.campaignHint')} error={errors.campaignId}>
                <Input value={f.campaignId} onChange={(e) => setF((p) => ({ ...p, campaignId: e.target.value }))} dir="ltr" />
              </Field>
              <Field label={t('cs.reactivation.answerNote')} required>
                <Textarea value={f.note} onChange={(e) => setF((p) => ({ ...p, note: e.target.value }))} rows={3} required />
              </Field>
              {m.isError && !Object.keys(errors).length && <Alert kind="error">{errorMessage(m.error)}</Alert>}
              <Button type="submit" loading={m.isPending}>
                {t('actions.send')}
              </Button>
            </form>
          )}
        </Card>
        <Card title={t('cs.reactivation.customers')} className="lg:col-span-2">
          <Table head={[t('cs.customer.number'), t('cs.customer.name'), t('cs.customer.region'), t('cs.customer.segment'), t('cs.inactive.reactivatedAt')]}>
            {r.customers.map((c, i) => (
              <tr key={i}>
                <Td className="tabular">{c.customerId ? <Link to={`/cs/customers/${c.customerId}`} className="text-brand-700 hover:underline">{c.number}</Link> : c.number}</Td>
                <Td>{c.nameAr}</Td>
                <Td>{c.region ?? '—'}</Td>
                <Td>{c.segmentAr ?? '—'}</Td>
                <Td className="tabular">{c.reactivatedAt ? formatDate(c.reactivatedAt) : '—'}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}

/** Outside production only: a message «arriving» on the sandbox channel, to walk the inbound path [Q1]. */
export function SandboxBox() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ name: '', phone: '', body: '' });
  const m = useMutation({
    mutationFn: () => post<{ created: boolean }>('/cs/sandbox/inbound', { name: f.name.trim(), phone: f.phone.trim() || undefined, body: f.body.trim() }),
    onSuccess: (r) => {
      toast(t(r.created ? 'cs.sandbox.created' : 'cs.sandbox.joined'));
      setF((p) => ({ ...p, body: '' }));
      void qc.invalidateQueries({ queryKey: ['cs'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Card title={t('cs.sandbox.title')}>
      <p className="mb-2 text-xs text-slate-500">{t('cs.sandbox.hint')}</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Input placeholder={t('cs.customer.callerName')} value={f.name} onChange={(e) => setF((p) => ({ ...p, name: e.target.value }))} />
        <Input placeholder={t('cs.customer.phone')} value={f.phone} dir="ltr" onChange={(e) => setF((p) => ({ ...p, phone: e.target.value }))} />
        <Input placeholder={t('cs.sandbox.body')} value={f.body} onChange={(e) => setF((p) => ({ ...p, body: e.target.value }))} />
      </div>
      <div className="mt-2 flex justify-end">
        <Button variant="secondary" loading={m.isPending} disabled={!f.name.trim() || !f.body.trim()} onClick={() => m.mutate()}>
          {t('cs.sandbox.send')}
        </Button>
      </div>
    </Card>
  );
}
