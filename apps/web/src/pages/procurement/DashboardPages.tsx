import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PRC_DASHBOARD_LINES, PRC_KPIS, PRC_REPORTS, PRC_SOURCE_AR, type KpiComparison, type KpiComparisonWindow, type KpiFreshness, type PrcDashboardKey, type PrcSourceType } from '@eayni/shared';
import { api, get, post } from '@/lib/api';
import { riyadhToday } from '@/lib/dates';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, DateInput, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { DashboardFreshness, KpiDelta } from '@/shared/ui/KpiDelta';
import { query, sar, usePrcMeta } from './_data';
import { Sar, TAP_ROW } from './_ui';
import { useExportResources } from '@/lib/exportResources';
import { StaleCard } from '@/shared/ui/StaleCard';

/**
 * «لوحة تحكم وتقارير مختصرة» [PRC §7, §8, §10.6; plan §7.9–§7.11]: the eight lines of PRC §7 (each card opens the list
 * it counts), the six KPIs with their monthly targets (empty until the owner's values), and the seven short reports.
 */
interface Card1 {
  value: number;
  link: string;
  count?: number;
  amountHalalas?: number;
  /** «لقطة حالية»: the dashboard has no period, every line counts now (DECISIONS §45 Q2 (a)). */
  snapshot?: boolean;
}
interface Dashboard extends KpiFreshness {
  scope: 'procurement' | 'department';
  cards: Record<PrcDashboardKey, Card1>;
}
interface KpiRow {
  /** Against the same days of the month before (Q1), or «لقطة حالية» for «عدد الطلبات المتأخرة» (Q2). */
  compare?: KpiComparison | null;
  snapshot?: boolean;
  code: string;
  nameAr: string;
  unit: 'days' | 'percent' | 'count';
  actual: number | null;
  basis: number;
  target: number | null;
  status: string;
  note?: string;
  drill?: string;
  parts?: { labelAr: string; actual: number | null }[];
}
const STATUS_TONE: Record<string, 'slate' | 'green' | 'red' | 'amber' | 'blue'> = { achieved: 'green', exceeded: 'green', below: 'red', no_target: 'slate', no_data: 'slate' };
const nf = new Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 1 });
const fmt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : nf.format(v));
const monthOf = () => riyadhToday().slice(0, 7);
const DEPARTMENTS = ['ops', 'sales', 'marketing', 'cs', 'sustainability', 'finance', 'hr', 'it', 'procurement'] as const;

/** The eight lines as cards; a line with two figures shows both, each opening its own list. */
export function DashboardCards({ d }: { d: Dashboard }) {
  const { t } = useTranslation();
  const show = (k: PrcDashboardKey) => (k === 'value' ? <Sar halalas={d.cards.value.value} /> : fmt(d.cards[k].value));
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {PRC_DASHBOARD_LINES.map((l) => (
        <div key={l.keys[0]} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="text-xs text-slate-500">{t(`prc.dashboard.lines.${l.keys[0]}`)}</div>
          <div className="mt-1 flex flex-wrap gap-4">
            {l.keys.map((k) => (
              <Link key={k} to={d.cards[k].link} className="hover:underline max-md:min-w-11">
                <div className="text-2xl font-bold tabular">{show(k)}</div>
                {l.keys.length > 1 && <div className="text-xs text-slate-600">{t(`prc.dashboard.cards.${k}`)}</div>}
                <KpiDelta value={d.cards[k].value} snapshot={d.cards[k].snapshot} />
              </Link>
            ))}
          </div>
          {l.keys[0] === 'value' && <div className="mt-1 text-xs text-slate-500">{t('prc.dashboard.valueHint', { n: d.cards.value.count ?? 0 })}</div>}
          {l.keys[0] === 'invoices' && d.scope === 'procurement' && <div className="mt-1 text-xs text-slate-500">{t('prc.dashboard.invoicesHint', { amount: sar(d.cards.invoices.amountHalalas ?? 0), currency: t('common.currency') })}</div>}
          {l.keys[0] === 'invoices' && d.scope === 'department' && <div className="mt-1 text-xs text-slate-500">{t('prc.dashboard.invoicesDeptHint')}</div>}
        </div>
      ))}
    </div>
  );
}

/** A department manager's own figures, above his purchase-request list. */
export function DepartmentFigures() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['procurement', 'dashboard'], queryFn: () => get<Dashboard>('/procurement/dashboard', { cache: 'no-store' }) });
  if (!q.data || q.data.scope !== 'department') return null;
  return (
    <Card title={t('prc.dashboard.departmentTitle')}>
      <DashboardCards d={q.data} />
    </Card>
  );
}

function KpiTable({ rows, window }: { rows: KpiRow[]; window?: KpiComparisonWindow | null }) {
  const { t } = useTranslation();
  const val = (v: number | null, unit: KpiRow['unit']) => (v === null ? '—' : unit === 'percent' ? t('prc.kpi.percent', { n: fmt(v) }) : unit === 'days' ? t('prc.kpi.days', { n: fmt(v) }) : fmt(v));
  return (
    <Table primary={[0, 1, 3, 4]} head={[t('prc.kpi.name'), t('prc.kpi.actual'), t('prc.kpi.basis'), t('prc.kpi.target'), t('prc.kpi.status')]}>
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
            {k.parts && <div className="text-xs text-slate-500">{k.parts.map((p) => `${p.labelAr}: ${fmt(p.actual)}`).join(' · ')}</div>}
          </Td>
          <Td className="tabular">
            {val(k.actual, k.unit)}
            <KpiDelta compare={k.compare} value={k.actual} snapshot={k.snapshot} window={window} />
          </Td>
          <Td className="tabular">{fmt(k.basis)}</Td>
          <Td className="tabular">{val(k.target, k.unit)}</Td>
          <Td>
            <Badge tone={STATUS_TONE[k.status] ?? 'slate'}>{t(`prc.kpi.statuses.${k.status}`, { defaultValue: k.status })}</Badge>
          </Td>
        </tr>
      ))}
    </Table>
  );
}

export function PrcDashboardPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = usePrcMeta();
  const [period, setPeriod] = useState(monthOf());
  const dash = useQuery({ queryKey: ['procurement', 'dashboard'], queryFn: () => get<Dashboard>('/procurement/dashboard', { cache: 'no-store' }), refetchInterval: 120_000 });
  const reader = !!meta.data?.reader;
  const kpi = useQuery({ queryKey: ['procurement', 'kpi', period], queryFn: () => get<{ items: KpiRow[] } & KpiFreshness>(`/procurement/kpi${query({ period })}`, { cache: 'no-store' }), enabled: reader });
  const targets = useQuery({ queryKey: ['procurement', 'targets'], queryFn: () => get<{ items: { _id: string; kpiCode: string; period: string; value: number; version: number; previousValue: number | null; reason: string; byName: string; at: string }[] }>('/procurement/targets'), enabled: reader });
  const [f, setF] = useState({ kpiCode: PRC_KPIS[0].code as string, value: '', reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => post('/procurement/targets', { kpiCode: f.kpiCode, period, value: Number(f.value), reason: f.reason.trim() || undefined }),
    onSuccess: () => {
      toast(t('prc.kpi.saved'));
      setF((p) => ({ ...p, value: '', reason: '' }));
      void qc.invalidateQueries({ queryKey: ['procurement', 'kpi'] });
      void qc.invalidateQueries({ queryKey: ['procurement', 'targets'] });
    },
    onError: (e) => setErrors(fieldErrorsFrom(e)),
  });
  const name = new Map<string, string>(PRC_KPIS.map((k) => [k.code, k.nameAr]));
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  return (
    <>
      <PageHeader
        title={t('prc.dashboard.title')}
        subtitle={t('prc.dashboard.subtitle')}
        actions={
          <DashboardFreshness
            computedAt={dash.data?.computedAt}
            fetching={dash.isFetching || kpi.isFetching}
            onRefresh={() => {
              void dash.refetch();
              if (reader) void kpi.refetch();
            }}
          />
        }
      />
      <StaleCard department="procurement" />
      <div className="space-y-4">
        {dash.isError ? <QueryError error={dash.error} onRetry={() => dash.refetch()} /> : dash.data ? <DashboardCards d={dash.data} /> : <Spinner />}
        {reader && (
          <Card title={t('prc.kpi.title')} actions={<DateInput type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} aria-label={t('prc.kpi.period')} />}>
            {kpi.isError ? <QueryError error={kpi.error} onRetry={() => kpi.refetch()} /> : kpi.data ? <KpiTable rows={kpi.data.items} window={kpi.data.comparison} /> : <Spinner />}
            <p className="mt-2 text-xs text-slate-500">{t('prc.kpi.hint')}</p>
          </Card>
        )}
        {meta.data?.manager && (
          <Card title={t('prc.kpi.setTarget', { period })}>
            <form
              className="grid grid-cols-1 gap-3 sm:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                setErrors({});
                save.mutate();
              }}
            >
              <Field label={t('prc.kpi.name')}>
                <Select value={f.kpiCode} onChange={(e) => setF((p) => ({ ...p, kpiCode: e.target.value }))}>
                  {PRC_KPIS.map((k) => (
                    <option key={k.code} value={k.code}>
                      {k.nameAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('prc.kpi.target')} required error={errors.value}>
                <Input type="number" min={0} step="0.1" inputMode="decimal" value={f.value} onChange={(e) => setF((p) => ({ ...p, value: e.target.value }))} required />
              </Field>
              <Field label={t('prc.kpi.reason')} error={errors.reason} hint={t('prc.kpi.reasonHint')}>
                <Input value={f.reason} onChange={(e) => setF((p) => ({ ...p, reason: e.target.value }))} />
              </Field>
              <div className="flex items-end">
                <Button type="submit" loading={save.isPending}>
                  {t('actions.save')}
                </Button>
              </div>
              {save.isError && !Object.keys(errors).length && (
                <div className="sm:col-span-4">
                  <Alert kind="error">{errorMessage(save.error)}</Alert>
                </div>
              )}
            </form>
          </Card>
        )}
        {reader && (
          <Card title={t('prc.kpi.versions')}>
            {!targets.data?.items.length ? (
              <EmptyState title={t('prc.kpi.noTargets')} hint={t('prc.kpi.noTargetsHint')} />
            ) : (
              <Table head={[t('prc.kpi.name'), t('prc.kpi.period'), t('prc.kpi.target'), t('prc.kpi.version'), t('prc.kpi.reason'), t('prc.kpi.by')]}>
                {targets.data.items.map((r) => (
                  <tr key={r._id}>
                    <Td>{name.get(r.kpiCode) ?? r.kpiCode}</Td>
                    <Td className="tabular">{r.period}</Td>
                    <Td className="tabular">
                      {fmt(r.value)}
                      {r.previousValue !== null && <span className="ms-1 text-xs text-slate-500">{t('prc.kpi.was', { v: fmt(r.previousValue) })}</span>}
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
        )}
      </div>
    </>
  );
}

interface Preview {
  header: string[];
  columns: { key: string; kind?: 'date' | 'datetime' | 'money' }[];
  rows: unknown[][];
  total: number;
}
/** «تقارير مختصرة»: the seven reports, filters period / department / supplier / source, Excel and a printable page. */
export function PrcReportsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { formatDate, formatDateTime } = usePrefs();
  const [sp, setSp] = useSearchParams();
  const f = { from: sp.get('from') ?? `${monthOf()}-01`, to: sp.get('to') ?? riyadhToday(), department: sp.get('department') ?? '', source: sp.get('source') ?? '' };
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const resources = useExportResources<{ resource: string; labelAr: string; fields: { key: string; labelAr: string }[] }>();
  const available = useMemo(() => (resources.data?.items ?? []).filter((r) => r.resource.startsWith('procurement.report.')), [resources.data]);
  const [code, setCode] = useState<string>(PRC_REPORTS[0].resource);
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
  const cell = (v: unknown, k?: string) => (v === null || v === undefined || v === '' ? '—' : k === 'date' ? formatDate(v as string) : k === 'datetime' ? formatDateTime(v as string) : k === 'money' ? sar(v as number) : String(v));
  return (
    <>
      <PageHeader title={t('prc.reports.title')} subtitle={t('prc.reports.subtitle')} />
      {resources.isError ? (
        <QueryError error={resources.error} onRetry={() => resources.refetch()} />
      ) : !resources.data ? (
        <Spinner />
      ) : !current ? (
        <EmptyState title={t('prc.reports.none')} />
      ) : (
        <div className="space-y-4">
          <Card>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              <Field label={t('prc.reports.report')}>
                <Select value={current.resource} onChange={(e) => setCode(e.target.value)}>
                  {available.map((r) => (
                    <option key={r.resource} value={r.resource}>
                      {r.labelAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('prc.reports.from')}>
                <DateInput value={f.from} onChange={(e) => set('from', e.target.value)} />
              </Field>
              <Field label={t('prc.reports.to')}>
                <DateInput value={f.to} onChange={(e) => set('to', e.target.value)} />
              </Field>
              <Field label={t('prc.fields.department')}>
                <Select value={f.department} onChange={(e) => set('department', e.target.value)}>
                  <option value="">{t('prc.reports.allDepartments')}</option>
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {t(`departments.${d}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('prc.inbox.source')}>
                <Select value={f.source} onChange={(e) => set('source', e.target.value)}>
                  <option value="">{t('prc.inbox.allSources')}</option>
                  {(Object.keys(PRC_SOURCE_AR) as PrcSourceType[]).map((s) => (
                    <option key={s} value={s}>
                      {PRC_SOURCE_AR[s]}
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
                {t('prc.reports.preview')}
              </Button>
              <Button variant="secondary" loading={download.isPending} disabled={!fields.length} onClick={() => download.mutate('xlsx')}>
                {t('prc.reports.excel')}
              </Button>
              <Button variant="secondary" disabled={!fields.length} onClick={() => download.mutate('pdf')}>
                {t('prc.reports.pdf')}
              </Button>
            </div>
          </Card>
          {preview.data && (
            <Card title={t('prc.reports.rows', { n: preview.data.total })}>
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
