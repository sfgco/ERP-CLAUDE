import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SUS_KPIS, SUS_REPORTS, SUS_WEIGHT_GROUPS, SUS_WEIGHT_GROUP_AR, type KpiComparison, type KpiComparisonWindow, type KpiFreshness, type SusWeightGroup } from '@eayni/shared';
import { api, get, post, put } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { riyadhToday } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { activeFilterCount, Alert, Badge, Button, Card, cx, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { DashboardFreshness, KpiDelta, LastEntry } from '@/shared/ui/KpiDelta';
import { kg, num, query, sar, tons, useEntities, useSusMeta, type Material, type Tone } from './_data';
import { useExportResources } from '@/lib/exportResources';
import { SusTabs, TAP, TAP_ROW } from './_ui';
import { StaleCard } from '@/shared/ui/StaleCard';

/**
 * التقارير ومؤشرات الأداء [SUS §5.4, §11, §14]: weights added up automatically by material, entity, initiative, region,
 * day, month and year with a date filter and Excel / PDF export; the impact factors with their source, methodology and
 * unit; and the department's KPI dashboard.
 */
interface Summary {
  groupBy: SusWeightGroup;
  items: { key: string; label: string; kg: number; receipts: number; byMaterial: { materialCode: string; materialName: string; kg: number }[] }[];
  totalKg: number;
  byMaterial: { materialCode: string; materialName: string; kg: number }[];
  receipts: number;
}
interface Preview {
  header: string[];
  columns: { key: string; kind?: 'date' | 'datetime' | 'money' }[];
  rows: unknown[][];
  total: number;
}
const yearStart = () => `${riyadhToday().slice(0, 4)}-01-01`;

export function SustainabilityReportsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { formatDate } = usePrefs();
  const meta = useSusMeta();
  const entities = useEntities(!!meta.data?.can.viewEntities);
  const [sp, setSp] = useSearchParams();
  const f = { from: sp.get('from') ?? yearStart(), to: sp.get('to') ?? riyadhToday(), groupBy: (sp.get('groupBy') as SusWeightGroup) ?? 'month', entityId: sp.get('entityId') ?? '', region: sp.get('region') ?? '', materialCode: sp.get('materialCode') ?? '' };
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    setSp(next, { replace: true });
  };
  const q = useQuery({ queryKey: ['sus', 'weights', f], queryFn: () => get<Summary>(`/sustainability/weights/summary${query(f)}`) });
  const resources = useExportResources<{ resource: string; labelAr: string; fields: { key: string; labelAr: string }[] }>(!!meta.data?.can.exportReports);
  const available = useMemo(() => (resources.data?.items ?? []).filter((r) => r.resource.startsWith('sustainability.')), [resources.data]);
  const [code, setCode] = useState('sustainability.report.weights_monthly');
  const current = available.find((r) => r.resource === code) ?? available[0];
  const [fields, setFields] = useState<string[]>([]);
  useEffect(() => setFields(current?.fields.map((x) => x.key) ?? []), [current]);
  const body = (format: 'preview' | 'xlsx' | 'pdf') => ({ resource: current!.resource, fields, filters: Object.fromEntries(Object.entries({ from: f.from, to: f.to, entityId: f.entityId, region: f.region, materialCode: f.materialCode }).filter(([, v]) => v)), format, limit: 5000 });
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
  const cell = (v: unknown, kind?: string) => (v === null || v === undefined || v === '' ? '—' : kind === 'date' ? formatDate(v as string) : typeof v === 'number' ? num(v) : String(v));
  const max = Math.max(1, ...(q.data?.items.map((i) => i.kg) ?? [1]));
  const later = SUS_REPORTS.filter((r) => !available.some((a) => a.resource === r.resource));
  return (
    <>
      <PageHeader
        title={t('sus.reports.title')}
        subtitle={t('sus.reports.subtitle')}
        actions={<Link to="/ops/weights"><Button variant="secondary">{t('sus.weights.daily')}</Button></Link>}
      />
      <SusTabs group="reports" />
      {/* On a phone the period and the filters fold behind the filter button [DECISIONS §46 M1, M6]; this year by month is the
          page's default, not a filter. */}
      <FilterBar
        className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-6"
        active={activeFilterCount(f, { defaults: { from: yearStart(), to: riyadhToday(), groupBy: 'month' } })}
        onClear={() => setSp(new URLSearchParams(), { replace: true })}
      >
        <Field label={t('sus.reports.from')}>
          <DateInput value={f.from} onChange={(e) => set('from', e.target.value)} />
        </Field>
        <Field label={t('sus.reports.to')}>
          <DateInput value={f.to} onChange={(e) => set('to', e.target.value)} />
        </Field>
        <Field label={t('sus.reports.groupBy')}>
          <Select value={f.groupBy} onChange={(e) => set('groupBy', e.target.value)}>
            {SUS_WEIGHT_GROUPS.map((g) => (
              <option key={g} value={g}>
                {SUS_WEIGHT_GROUP_AR[g]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('sus.common.material')}>
          <Select value={f.materialCode} onChange={(e) => set('materialCode', e.target.value)}>
            <option value="">{t('sus.common.allMaterials')}</option>
            {meta.data?.materials.map((m) => (
              <option key={m.code} value={m.code}>
                {m.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('sus.common.entity')}>
          <Select value={f.entityId} onChange={(e) => set('entityId', e.target.value)}>
            <option value="">{t('sus.reports.allEntities')}</option>
            {entities.data?.items.map((e) => (
              <option key={e._id} value={e._id}>
                {e.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('sus.common.region')}>
          <Select value={f.region} onChange={(e) => set('region', e.target.value)}>
            <option value="">{t('sus.common.allRegions')}</option>
            {meta.data?.regions.map((x) => <option key={x}>{x}</option>)}
          </Select>
        </Field>
      </FilterBar>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <Card title={`${t('sus.reports.totals')} — ${SUS_WEIGHT_GROUP_AR[q.data.groupBy]}`} actions={<span className="text-sm text-slate-600 tabular">{`${kg(q.data.totalKg)} · ${tons(q.data.totalKg)}`}</span>}>
            {!q.data.items.length ? (
              <EmptyState title={t('sus.reports.empty')} />
            ) : (
              <Table head={[SUS_WEIGHT_GROUP_AR[q.data.groupBy], t('sus.reports.kg'), t('sus.reports.tons'), t('sus.reports.share'), t('sus.reports.byMaterial'), t('sus.reports.receipts')]}>
                {q.data.items.map((i) => (
                  <tr key={i.key}>
                    <Td className="font-medium">{i.label}</Td>
                    <Td className="tabular">{num(i.kg)}</Td>
                    <Td className="tabular">{num(i.kg / 1000)}</Td>
                    <Td>
                      <div className="h-2 w-28 rounded bg-slate-100" role="img" aria-label={`${Math.round((i.kg * 100) / (q.data!.totalKg || 1))}%`}>
                        <div className="h-2 rounded bg-brand-600" style={{ width: `${(i.kg * 100) / max}%` }} />
                      </div>
                    </Td>
                    <Td className="text-xs text-slate-600">{q.data!.groupBy === 'material' ? '—' : i.byMaterial.map((m) => `${m.materialName}: ${num(m.kg)}`).join(' · ')}</Td>
                    <Td className="tabular">{i.receipts}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
          {meta.data?.can.exportReports && current && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
              <div className="space-y-4">
                <Card title={t('sus.reports.choose')}>
                  <ul className="space-y-1">
                    {available.map((r) => (
                      <li key={r.resource}>
                        <button type="button" onClick={() => setCode(r.resource)} aria-pressed={current.resource === r.resource} className={cx('w-full rounded-md px-2 py-1.5 text-start text-sm', TAP_ROW, current.resource === r.resource ? 'bg-brand-700 text-white' : 'hover:bg-slate-100')}>
                          {r.labelAr}
                        </button>
                      </li>
                    ))}
                    {later.map((r) => (
                      <li key={r.resource} className="flex items-center justify-between gap-2 px-2 py-1.5 text-sm text-slate-400">
                        <span>{r.labelAr}</span>
                        <Badge>{t('sus.home.soon')}</Badge>
                      </li>
                    ))}
                  </ul>
                </Card>
                <Card title={t('sus.reports.fields')}>
                  <div className="flex flex-wrap gap-2">
                    {current.fields.map((x) => (
                      <label key={x.key} className={cx('flex items-center gap-1.5 text-sm', TAP_ROW)}>
                        <input type="checkbox" className="size-4" checked={fields.includes(x.key)} onChange={() => setFields((s) => (s.includes(x.key) ? s.filter((y) => y !== x.key) : [...s, x.key]))} />
                        {x.labelAr}
                      </label>
                    ))}
                  </div>
                </Card>
              </div>
              <Card
                title={current.labelAr}
                actions={
                  <>
                    <Button variant="secondary" onClick={() => preview.mutate()} loading={preview.isPending} disabled={!fields.length}>
                      {t('sus.reports.preview')}
                    </Button>
                    <Button variant="secondary" onClick={() => download.mutate('pdf')} disabled={!fields.length}>
                      {t('sus.reports.pdf')}
                    </Button>
                    <Button onClick={() => download.mutate('xlsx')} disabled={!fields.length}>
                      {t('sus.reports.excel')}
                    </Button>
                  </>
                }
              >
                {!preview.data ? (
                  <EmptyState title={t('sus.reports.previewHint')} />
                ) : !preview.data.rows.length ? (
                  <EmptyState title={t('sus.reports.empty')} />
                ) : (
                  <Table head={preview.data.header}>
                    {preview.data.rows.map((row, i) => (
                      <tr key={i}>
                        {row.map((v, j) => (
                          <Td key={j} className="tabular">
                            {cell(v, preview.data!.columns[j]?.kind)}
                          </Td>
                        ))}
                      </tr>
                    ))}
                  </Table>
                )}
              </Card>
            </div>
          )}
        </div>
      )}
    </>
  );
}

// ---- Impact: materials, indicators, factors [SUS §11; Q4, Q10] -------------------------------------------
interface Factor {
  _id: string;
  materialCode: string;
  indicatorCode: string;
  value: number;
  unit: string;
  source: string;
  methodology: string;
  effectiveFrom: string;
  version: number;
  previousValue: number | null;
  reason: string;
  byName: string;
  at: string;
}
interface Indicator {
  code: string;
  nameAr: string;
  unit: string;
  active: boolean;
}
interface ImpactSetup {
  materials: Material[];
  indicators: Indicator[];
  factors: { materialCode: string; indicatorCode: string; current: Factor | null; history: Factor[] }[];
  can: { edit: boolean; editLists: boolean };
}
interface ImpactSummary {
  months: { period: string; totalKg: number; materials: { materialCode: string; materialName: string; kg: number; impact: { indicatorCode: string; value: number | null; factor: { value: number; unit: string } | null }[] }[] }[];
  totals: { indicatorCode: string; nameAr: string; unit: string; value: number | null; missingMaterials: string[] }[];
  totalKg: number;
}

export function ImpactPage() {
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const [sp] = useSearchParams();
  const year = riyadhToday().slice(0, 4);
  const range = { from: sp.get('from') ?? `${year}-01`, to: sp.get('to') ?? riyadhToday().slice(0, 7) };
  const q = useQuery({ queryKey: ['sus', 'impact'], queryFn: () => get<ImpactSetup>('/sustainability/impact') });
  const s = useQuery({ queryKey: ['sus', 'impact', 'summary', range], queryFn: () => get<ImpactSummary>(`/sustainability/impact/summary${query(range)}`) });
  const [editing, setEditing] = useState<{ materialCode: string; indicatorCode: string; current: Factor | null } | null>(null);
  const [history, setHistory] = useState<Factor[] | null>(null);
  const [dialog, setDialog] = useState<'materials' | 'indicator' | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const d = q.data;
  const cellOf = (m: string, i: string) => d.factors.find((x) => x.materialCode === m && x.indicatorCode === i);
  const none = d.factors.every((x) => !x.current);
  return (
    <>
      <PageHeader title={t('sus.impact.title')} subtitle={t('sus.impact.subtitle')} />
      <SusTabs group="reports" />
      {none && <Alert kind="warning">{t('sus.impact.noFactors')}</Alert>}
      <div className="mt-4 space-y-4">
        <Card
          title={t('sus.impact.factors')}
          actions={
            <>
              {d.can.editLists && <Button variant="secondary" onClick={() => setDialog('materials')}>{t('sus.impact.editMaterials')}</Button>}
              {d.can.edit && <Button variant="secondary" onClick={() => setDialog('indicator')}>{t('sus.impact.addIndicator')}</Button>}
            </>
          }
        >
          {/* A phone card per material shows every indicator's factor: they are the table's content (DECISIONS §46 M6). */}
          <Table primary={[0, ...d.indicators.filter((i) => i.active).map((_, n) => n + 1)]} head={[t('sus.common.material'), ...d.indicators.filter((i) => i.active).map((i) => `${i.nameAr}${i.unit ? ` (${i.unit})` : ''}`)]}>
            {d.materials.map((m) => (
              <tr key={m.code} className={m.active ? '' : 'opacity-60'}>
                <Td className="font-medium">
                  {m.nameAr}
                  {!m.active && <Badge>{t('sus.impact.inactive')}</Badge>}
                </Td>
                {d.indicators
                  .filter((i) => i.active)
                  .map((i) => {
                    const c = cellOf(m.code, i.code);
                    return (
                      <Td key={i.code}>
                        {c?.current ? (
                          <div className="text-sm">
                            <div className="font-semibold tabular">{`${num(c.current.value)} ${c.current.unit}`}</div>
                            <div className="text-xs text-slate-500">{`${t('sus.impact.from')} ${formatDate(c.current.effectiveFrom)} · ${c.current.source}`}</div>
                          </div>
                        ) : (
                          <span className="text-xs text-amber-700">{t('sus.impact.notSet')}</span>
                        )}
                        <div className="mt-1 flex gap-2">
                          {d.can.edit && (
                            <button type="button" className="text-xs text-brand-700 hover:underline" onClick={() => setEditing({ materialCode: m.code, indicatorCode: i.code, current: c?.current ?? null })}>
                              {c?.history.length ? t('sus.impact.change') : t('sus.impact.set')}
                            </button>
                          )}
                          {!!c?.history.length && (
                            <button type="button" className="text-xs text-slate-600 hover:underline" onClick={() => setHistory(c.history)}>
                              {t('sus.impact.history', { n: c.history.length })}
                            </button>
                          )}
                        </div>
                      </Td>
                    );
                  })}
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-slate-500">{t('sus.impact.perTon')}</p>
        </Card>
        <Card title={`${t('sus.impact.monthly')} — ${range.from} / ${range.to}`}>
          {s.isLoading || !s.data ? (
            <Spinner />
          ) : (
            <>
              <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="text-xs text-slate-500">{t('sus.impact.totalTons')}</div>
                  <div className="text-xl font-bold tabular">{tons(s.data.totalKg)}</div>
                </div>
                {s.data.totals.map((x) => (
                  <div key={x.indicatorCode} className="rounded-lg border border-slate-200 p-3">
                    <div className="text-xs text-slate-500">{x.nameAr}</div>
                    <div className="text-xl font-bold tabular">{x.value === null ? '—' : `${num(x.value)} ${x.unit}`}</div>
                    {(x.value === null || x.missingMaterials.length > 0) && <div className="text-xs text-amber-700">{x.value === null ? t('sus.impact.notSet') : `${t('sus.impact.missing')}: ${x.missingMaterials.join(t('common.listSeparator'))}`}</div>}
                  </div>
                ))}
              </div>
              <Table primary={[0, 1, 2, ...s.data.totals.map((_, n) => n + 3)]} head={[t('sus.reports.month'), t('sus.common.material'), t('sus.reports.tons'), ...s.data.totals.map((x) => x.nameAr)]}>
                {s.data.months.flatMap((m) =>
                  m.materials.map((r) => (
                    <tr key={`${m.period}-${r.materialCode}`}>
                      <Td className="tabular">{m.period}</Td>
                      <Td>{r.materialName}</Td>
                      <Td className="tabular">{num(r.kg / 1000)}</Td>
                      {r.impact.map((x) => (
                        <Td key={x.indicatorCode} className="tabular">
                          {x.value === null ? <span className="text-xs text-amber-700">{t('sus.impact.notSet')}</span> : `${num(x.value)} ${x.factor?.unit ?? ''}`}
                          {x.factor && <span className="ms-1 text-xs text-slate-400">{`× ${num(x.factor.value)}`}</span>}
                        </Td>
                      ))}
                    </tr>
                  )),
                )}
              </Table>
            </>
          )}
        </Card>
      </div>
      {editing && <FactorDialog cell={editing} indicators={d.indicators} materials={d.materials} onClose={() => setEditing(null)} />}
      {dialog === 'materials' && <MaterialsDialog materials={d.materials} onClose={() => setDialog(null)} />}
      {dialog === 'indicator' && <IndicatorDialog onClose={() => setDialog(null)} />}
      {history && (
        <Dialog open onClose={() => setHistory(null)} title={t('sus.impact.historyTitle')}>
          <ol className="space-y-2 text-sm">
            {history.map((h) => (
              <li key={h._id} className="rounded-lg border border-slate-100 p-2">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold tabular">{`${h.previousValue !== null ? `${num(h.previousValue)} ← ` : ''}${num(h.value)} ${h.unit}`}</span>
                  <span className="text-xs text-slate-500">{`${t('sus.impact.version')} ${h.version}`}</span>
                </div>
                <div className="text-xs text-slate-600">{`${t('sus.impact.from')} ${formatDate(h.effectiveFrom)} · ${h.byName} · ${formatDateTime(h.at)}`}</div>
                <div className="text-xs text-slate-600">{`${t('sus.impact.source')}: ${h.source}`}</div>
                <div className="text-xs text-slate-600">{`${t('sus.impact.methodology')}: ${h.methodology}`}</div>
                {h.reason && <div className="text-xs text-slate-600">{`${t('sus.common.reason')}: ${h.reason}`}</div>}
              </li>
            ))}
          </ol>
        </Dialog>
      )}
    </>
  );
}

function FactorDialog({ cell, indicators, materials, onClose }: { cell: { materialCode: string; indicatorCode: string; current: Factor | null }; indicators: Indicator[]; materials: Material[]; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const indicator = indicators.find((i) => i.code === cell.indicatorCode);
  const [f, setF] = useState({ value: cell.current ? String(cell.current.value) : '', unit: indicator?.unit || cell.current?.unit || '', source: cell.current?.source ?? '', methodology: cell.current?.methodology ?? '', effectiveFrom: riyadhToday(), reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () => post('/sustainability/impact/factors', { materialCode: cell.materialCode, indicatorCode: cell.indicatorCode, value: Number(f.value), unit: f.unit.trim(), source: f.source.trim(), methodology: f.methodology.trim(), effectiveFrom: f.effectiveFrom, ...(f.reason.trim() ? { reason: f.reason.trim() } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  return (
    <Dialog open onClose={onClose} title={`${t('sus.impact.factorOf')} — ${materials.find((m) => m.code === cell.materialCode)?.nameAr} × ${indicator?.nameAr}`}>
      <div className="space-y-3">
        <Alert kind="info">{t('sus.impact.factorHint')}</Alert>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('sus.impact.value')} required error={errors.value}>
            <Input type="number" dir="ltr" min="0" step="any" value={f.value} onChange={set('value')} />
          </Field>
          <Field label={t('sus.impact.unit')} required error={errors.unit} hint={indicator?.unit ? t('sus.impact.unitFixed') : undefined}>
            <Input value={f.unit} onChange={set('unit')} readOnly={!!indicator?.unit} />
          </Field>
        </div>
        <Field label={t('sus.impact.source')} required error={errors.source}>
          <Input value={f.source} onChange={set('source')} />
        </Field>
        <Field label={t('sus.impact.methodology')} required error={errors.methodology}>
          <Textarea rows={2} value={f.methodology} onChange={set('methodology')} />
        </Field>
        <Field label={t('sus.impact.effectiveFrom')} required error={errors.effectiveFrom}>
          <DateInput value={f.effectiveFrom} onChange={set('effectiveFrom')} />
        </Field>
        {cell.current && (
          <Field label={t('sus.impact.changeReason')} required error={errors.reason}>
            <Textarea rows={2} value={f.reason} onChange={set('reason')} />
          </Field>
        )}
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!(Number(f.value) > 0)}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

function MaterialsDialog({ materials, onClose }: { materials: Material[]; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [rows, setRows] = useState(materials.map((m) => ({ ...m, isNew: false })));
  const save = useMutation({
    mutationFn: () => put('/sustainability/materials', { items: rows.filter((r) => r.code.trim() && r.nameAr.trim()).map((r) => ({ code: r.code.trim(), nameAr: r.nameAr.trim(), active: r.active })) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  const upd = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((s) => s.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Dialog open onClose={onClose} title={t('sus.impact.editMaterials')}>
      <div className="space-y-3">
        <Alert kind="info">{t('sus.impact.materialsHint')}</Alert>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
            <Input placeholder={t('sus.impact.materialName')} value={r.nameAr} onChange={(e) => upd(i, { nameAr: e.target.value })} />
            <Input dir="ltr" placeholder={t('sus.impact.materialCode')} value={r.code} readOnly={!r.isNew} onChange={(e) => upd(i, { code: e.target.value.toLowerCase() })} />
            <label className={cx('flex items-center gap-1 text-sm', TAP_ROW)}>
              <input type="checkbox" checked={r.active} onChange={(e) => upd(i, { active: e.target.checked })} />
              {t('sus.impact.active')}
            </label>
          </div>
        ))}
        <Button variant="secondary" onClick={() => setRows((s) => [...s, { code: '', nameAr: '', active: true, isNew: true }])}>
          {t('sus.impact.addMaterial')}
        </Button>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

function IndicatorDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ code: '', nameAr: '', unit: '' });
  const save = useMutation({
    mutationFn: () => post('/sustainability/impact/indicators', { code: f.code.trim(), nameAr: f.nameAr.trim(), ...(f.unit.trim() ? { unit: f.unit.trim() } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), 'error'),
  });
  return (
    <Dialog open onClose={onClose} title={t('sus.impact.addIndicator')}>
      <div className="space-y-3">
        <Field label={t('sus.impact.indicatorName')} required>
          <Input value={f.nameAr} onChange={(e) => setF((s) => ({ ...s, nameAr: e.target.value }))} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('sus.impact.materialCode')} required>
            <Input dir="ltr" value={f.code} onChange={(e) => setF((s) => ({ ...s, code: e.target.value.toLowerCase() }))} />
          </Field>
          <Field label={t('sus.impact.unit')}>
            <Input value={f.unit} onChange={(e) => setF((s) => ({ ...s, unit: e.target.value }))} />
          </Field>
        </div>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!f.code.trim() || !f.nameAr.trim()}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

// ---- Dashboard [SUS §3, §14] ----------------------------------------------------------------------------------
interface KpiCard {
  code: string;
  nameAr: string;
  periodAr: string;
  period: string;
  actual: number | null;
  unit: string;
  target: number | null;
  achievementBp: number | null;
  remaining: number | null;
  status: string;
  expectedNow: number | null;
  pace: 'ahead' | 'behind' | null;
  note?: string;
  drill?: string;
  /** Against the KPI's previous period once complete (DECISIONS §45 Q1); `untilEnd` while it runs. */
  compare?: KpiComparison | null;
  untilEnd?: boolean;
  window?: KpiComparisonWindow | null;
  /** «آخر إدخال» of a typed figure (Q21). */
  enteredAt?: string | null;
}
interface Dashboard extends KpiFreshness {
  snapshotCards?: string[];
  year: number;
  month: string;
  cards: KpiCard[];
  months: { period: string; totalKg: number }[];
  yearTotalKg: number;
  byMaterial: { materialCode: string; materialName: string; kg: number }[];
  initiatives: Record<string, number>;
  destruction: Record<string, number>;
  can: { setTargets: boolean };
}
const STATUS_TONE: Record<string, Tone> = { achieved: 'green', exceeded: 'green', below: 'red', in_progress: 'blue', no_target: 'slate', no_data: 'amber', later: 'slate' };
const value = (c: KpiCard, v: number | null) => (v === null ? '—' : c.unit === 'halalas' ? sar(v) : `${num(v)}${c.unit ? ` ${c.unit}` : ''}`);

export function SustainabilityDashboardPage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const month = sp.get('month') ?? riyadhToday().slice(0, 7);
  const q = useQuery({ queryKey: ['sus', 'dashboard', month], queryFn: () => get<Dashboard>(`/sustainability/dashboard?year=${month.slice(0, 4)}&month=${Number(month.slice(5))}`, { cache: 'no-store' }) });
  const [target, setTarget] = useState<KpiCard | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const d = q.data;
  const max = Math.max(1, ...d.months.map((m) => m.totalKg));
  return (
    <>
      <PageHeader
        title={t('sus.dashboard.title')}
        subtitle={t('sus.dashboard.subtitle')}
        actions={
          <>
            <DashboardFreshness computedAt={d.computedAt} fetching={q.isFetching} onRefresh={() => void q.refetch()} />
            <Input type="month" dir="ltr" aria-label={t('sus.reports.month')} value={month} onChange={(e) => e.target.value && setSp({ month: e.target.value }, { replace: true })} />
            <Link to="/sustainability/targets"><Button variant="secondary">{t('nav.susTargets')}</Button></Link>
          </>
        }
      />
      <StaleCard department="sustainability" />
      <SusTabs group="reports" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {d.cards.map((c) => (
          <section key={c.code} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">{c.nameAr}</h2>
              <Badge tone={STATUS_TONE[c.status] ?? 'slate'}>{t(`sus.dashboard.status.${c.status}`)}</Badge>
            </div>
            <div className="mt-1 text-xs text-slate-500">{`${c.periodAr} · ${c.period}`}</div>
            <div className="mt-2 text-3xl font-bold tabular">{c.status === 'later' ? '—' : value(c, c.actual)}</div>
            {c.status !== 'later' && <KpiDelta compare={c.compare} value={c.actual} untilEnd={c.untilEnd} window={c.window} />}
            <LastEntry at={c.enteredAt} />
            <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
              <div>
                <dt className="text-slate-500">{t('sus.dashboard.target')}</dt>
                <dd className="tabular">{value(c, c.target)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">{t('sus.dashboard.achievement')}</dt>
                <dd className="tabular">{c.achievementBp === null ? '—' : `${num(c.achievementBp / 100)}%`}</dd>
              </div>
              <div>
                <dt className="text-slate-500">{t('sus.dashboard.remaining')}</dt>
                <dd className="tabular">{value(c, c.remaining)}</dd>
              </div>
            </dl>
            {c.pace && <div className={`mt-2 text-xs ${c.pace === 'ahead' ? 'text-green-700' : 'text-amber-700'}`}>{t(`sus.dashboard.pace.${c.pace}`, { expected: value(c, c.expectedNow === null ? null : Math.round(c.expectedNow * 100) / 100) })}</div>}
            {c.note && <div className="mt-1 text-xs text-slate-500">{c.note}</div>}
            <div className="mt-3 flex gap-3 text-sm">
              {c.drill && <Link className={cx('text-brand-700 hover:underline', TAP)} to={c.drill}>{t('sus.dashboard.details')}</Link>}
              {d.can.setTargets && c.status !== 'later' && (
                <button type="button" className={cx('text-brand-700 hover:underline', TAP)} onClick={() => setTarget(c)}>
                  {t('sus.dashboard.setTarget')}
                </button>
              )}
            </div>
          </section>
        ))}
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={`${t('sus.dashboard.monthly')} ${d.year}`} actions={<span className="text-sm tabular text-slate-600">{tons(d.yearTotalKg)}</span>}>
          <ul className="space-y-1.5">
            {d.months.map((m) => (
              <li key={m.period} className="grid grid-cols-[4.5rem_1fr_5.5rem] items-center gap-2 text-sm">
                <Link className={cx('tabular text-brand-700 hover:underline', TAP)} to={`/sustainability/reports?from=${m.period}-01&to=${m.period}-31&groupBy=material`}>{m.period}</Link>
                <div className="h-3 rounded bg-slate-100"><div className="h-3 rounded bg-brand-600" style={{ width: `${(m.totalKg * 100) / max}%` }} /></div>
                <span className="text-end tabular">{kg(m.totalKg)}</span>
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-4">
          <Card title={t('sus.dashboard.byMaterial')}>
            {!d.byMaterial.length ? <EmptyState title={t('sus.reports.empty')} /> : (
              <ul className="divide-y divide-slate-100 text-sm">
                {d.byMaterial.map((m) => (
                  <li key={m.materialCode} className="flex justify-between py-1.5">
                    <Link className={cx('text-brand-700 hover:underline', TAP)} to={`/sustainability/reports?from=${d.year}-01-01&to=${d.year}-12-31&groupBy=month&materialCode=${m.materialCode}`}>{m.materialName}</Link>
                    <span className="tabular">{`${kg(m.kg)} · ${tons(m.kg)}`}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={t('sus.dashboard.queues')}>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              {(['ops_new', 'ops_scheduled', 'ops_rejected', 'done'] as const).map((s) => (
                <Link key={s} to={`/sustainability/initiatives?state=${s}`} className="rounded-lg border border-slate-200 p-2 hover:border-brand-300">
                  <div className="text-xs text-slate-500">{t(`sus.dashboard.state.${s}`)}</div>
                  <div className="text-xl font-bold tabular">{d.initiatives[s] ?? 0}</div>
                  <KpiDelta value={d.initiatives[s] ?? 0} snapshot={d.snapshotCards?.includes('initiatives')} />
                </Link>
              ))}
            </div>
          </Card>
        </div>
      </div>
      {target && <TargetDialog card={target} onClose={() => setTarget(null)} />}
    </>
  );
}

function TargetDialog({ card, onClose }: { card: { code: string; nameAr: string; period: string; target: number | null; unit: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const money = card.unit === 'halalas';
  const [v, setV] = useState(card.target === null ? '' : String(money ? card.target / 100 : card.target));
  const [period, setPeriod] = useState(card.period);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => post('/sustainability/targets', { kpiCode: card.code, period: period.trim(), value: money ? Math.round(Number(v) * 100) : Number(v), ...(reason.trim() ? { reason: reason.trim() } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sus'] });
      toast(t('sus.common.saved'));
      onClose();
    },
    onError: (err) => {
      setErrors(fieldErrorsFrom(err));
      toast(errorMessage(err), 'error');
    },
  });
  return (
    <Dialog open onClose={onClose} title={`${t('sus.dashboard.setTarget')} — ${card.nameAr}`}>
      <div className="space-y-3">
        <Field label={t('sus.targets.period')} required error={errors.period} hint={t('sus.targets.periodHint')}>
          <Input dir="ltr" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </Field>
        <Field label={`${t('sus.dashboard.target')}${card.unit && !money ? ` (${card.unit})` : money ? ` (${t('common.currency')})` : ''}`} required>
          <Input type="number" dir="ltr" min="0" step="any" value={v} onChange={(e) => setV(e.target.value)} />
        </Field>
        <Field label={t('sus.targets.reason')} error={errors.reason} hint={t('sus.targets.reasonHint')}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={v === '' || Number(v) < 0}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

interface TargetRow {
  _id: string;
  kpiCode: string;
  kpiName: string;
  period: string;
  value: number;
  version: number;
  previousValue: number | null;
  reason: string;
  byName: string;
  at: string;
  current: boolean;
}
/** المستهدفات «حسب الخطة» [SUS §3]: every version with its old value, editor, time and reason. */
export function SustainabilityTargetsPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['sus', 'targets'], queryFn: () => get<{ items: TargetRow[]; can: { edit: boolean } }>('/sustainability/targets') });
  const [adding, setAdding] = useState<string | null>(null);
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const kpi = SUS_KPIS.find((k) => k.code === adding);
  const show = (r: TargetRow, v: number) => (SUS_KPIS.find((k) => k.code === r.kpiCode)?.unit === 'halalas' ? sar(v) : num(v));
  return (
    <>
      <PageHeader title={t('sus.targets.title')} subtitle={t('sus.targets.subtitle')} />
      <Card title={t('sus.targets.kpis')}>
        <Table head={[t('sus.targets.kpi'), t('sus.targets.periodicity'), '']}>
          {SUS_KPIS.map((k) => (
            <tr key={k.code}>
              <Td className="font-medium">{k.nameAr}</Td>
              <Td>{k.periodAr}</Td>
              <Td>{q.data!.can.edit && <Button variant="secondary" onClick={() => setAdding(k.code)}>{t('sus.dashboard.setTarget')}</Button>}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <div className="mt-4">
        <Card title={t('sus.targets.versions')}>
          {!q.data.items.length ? (
            <EmptyState title={t('sus.targets.empty')} hint={t('sus.targets.emptyHint')} />
          ) : (
            <Table head={[t('sus.targets.kpi'), t('sus.targets.period'), t('sus.dashboard.target'), t('sus.targets.previous'), t('sus.impact.version'), t('sus.targets.by'), t('sus.targets.reason')]}>
              {q.data.items.map((r) => (
                <tr key={r._id} className={r.current ? '' : 'opacity-60'}>
                  <Td>{r.kpiName}</Td>
                  <Td className="tabular">{r.period}</Td>
                  <Td className="font-semibold tabular">{show(r, r.value)}</Td>
                  <Td className="tabular">{r.previousValue === null ? '—' : show(r, r.previousValue)}</Td>
                  <Td className="tabular">{r.version}</Td>
                  <Td>{`${r.byName} — ${formatDateTime(r.at)}`}</Td>
                  <Td>{r.reason || '—'}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
      {kpi && <TargetDialog card={{ code: kpi.code, nameAr: kpi.nameAr, period: kpi.period === 'month' ? riyadhToday().slice(0, 7) : kpi.period === 'year' ? riyadhToday().slice(0, 4) : `${riyadhToday().slice(0, 4)}-Q${Math.ceil(Number(riyadhToday().slice(5, 7)) / 3)}`, target: null, unit: kpi.unit === 'halalas' ? 'halalas' : '' }} onClose={() => setAdding(null)} />}
    </>
  );
}
