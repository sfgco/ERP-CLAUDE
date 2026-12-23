import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { KpiComparison, KpiFreshness } from '@eayni/shared';
import { api, get, post, put } from '@/lib/api';
import { DashboardFreshness, KpiDelta } from '@/shared/ui/KpiDelta';
import { Alert, Badge, Button, Card, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { BdNumber, BdReaderOnly, TAP, When, reason } from './_ui';
import { PeriodPicker } from '../governance/HomePage';
import { arNum, kpiValue, sar, type KpiFigure } from './_format';
import type { Paged } from './_data';
import { useExportResources } from '@/lib/exportResources';

/**
 * b6 [BD §1.6, §5, §6; DECISIONS §35 Q27–Q36, Q38; port P9]: «مؤشرات الأداء», «التنبيهات الذكية», «السجل», Finance's
 * confirmation of savings and BD's settings. The server decides who reads and who acts; empty owner values read «غير محدد».
 */
function useParam() {
  const [sp, setSp] = useSearchParams();
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n, { replace: true });
  };
  return { sp, setSp, set };
}

// ---- «مؤشرات الأداء» [BD §6] -------------------------------------------------------------------------------------------
interface Kpi extends KpiFigure {
  code: string;
  nameAr: string;
  detail?: Record<string, number | null>;
  /** Against the same days of the period before (DECISIONS §45 Q1); absent on «نسبة تحسن أداء الإدارات». */
  compare?: KpiComparison | null;
}
export function BdKpiPage() {
  const { t } = useTranslation();
  const { sp, set } = useParam();
  const period = sp.get('period') ?? '';
  const q = useQuery({ queryKey: ['bd', 'kpi', period], queryFn: () => get<{ period: string; periodAr: string; from: string; to: string; items: Kpi[] } & KpiFreshness>(`/bd/kpi${period ? `?period=${encodeURIComponent(period)}` : ''}`, { cache: 'no-store' }) });
  return (
    <BdReaderOnly>
      <div className="space-y-4">
        <PageHeader
          title={t('bd.kpi.title')}
          subtitle={q.data ? t('bd.kpi.subtitle', { period: q.data.periodAr }) : ''}
          actions={<DashboardFreshness computedAt={q.data?.computedAt} fetching={q.isFetching} onRefresh={() => void q.refetch()} />}
        />
        {/* The same period picker as Governance's performance board (owner's walk 2026-12-09, point 2): period type, then month, quarter or year. */}
        <PeriodPicker current={q.data?.period ?? period} setPeriod={(p) => set('period', p)} range={q.data ? t('gov.dash.range', { period: q.data.periodAr, from: q.data.from, to: q.data.to }) : ''} />
        <Link className={`inline-block text-sm text-emerald-700 hover:underline ${TAP}`} to="/bd/targets">
          {t('bd.kpi.targets')}
        </Link>
        {q.isLoading ? (
          <Spinner />
        ) : q.error || !q.data ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {q.data.items.map((k) => (
              <Card key={k.code} title={k.nameAr}>
                <p className="text-2xl font-semibold">
                  <bdi>{kpiValue(k, t)}</bdi>
                </p>
                <KpiDelta compare={k.compare} value={k.actual} window={q.data.comparison} digits="arab" />
                {k.code === 'bd.savings' && !!k.detail?.pendingHalalas && <p className="mt-1 text-sm text-amber-700">{t('bd.kpi.pending', { v: sar(k.detail.pendingHalalas) })}</p>}
                <p className="mt-1 text-xs text-slate-500">{t(`bd.kpi.how.${k.code.slice(3)}`)}</p>
              </Card>
            ))}
          </div>
        )}
      </div>
    </BdReaderOnly>
  );
}

// ---- «التنبيهات الذكية» [BD §5] ---------------------------------------------------------------------------------------
interface AlertRow {
  _id: string;
  rule: string;
  departmentAr: string;
  reasonAr: string;
  period: string;
  scopeLabel: string;
  messageAr: string;
  link: string;
  at: string;
}
interface Rule {
  code: string;
  departmentAr: string;
  reasonAr: string;
  threshold: number | null;
}
export function BdAlertsPage() {
  const { t } = useTranslation();
  const { sp, set } = useParam();
  const page = Number(sp.get('page') ?? 1);
  const params = new URLSearchParams(sp);
  params.set('limit', '25');
  const q = useQuery({ queryKey: ['bd', 'alerts', params.toString()], queryFn: () => get<Paged<AlertRow> & { rules: Rule[]; viaGovernance: { code: string; departmentAr: string; reasonAr: string; viaAr: string }[] }>(`/bd/alerts?${params.toString()}`) });
  return (
    <BdReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('bd.alerts.title')} subtitle={t('bd.alerts.subtitle')} />
        {q.isLoading ? (
          <Spinner />
        ) : q.error || !q.data ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <>
            <Card title={t('bd.alerts.rules')}>
              <Table head={[t('bd.alerts.department'), t('bd.alerts.reason'), t('bd.alerts.threshold')]}>
                {q.data.rules.map((r) => (
                  <tr key={r.code}>
                    <Td>{r.departmentAr}</Td>
                    <Td>
                      <button type="button" className="text-start hover:underline" onClick={() => set('rule', sp.get('rule') === r.code ? '' : r.code)}>
                        {r.reasonAr}
                      </button>
                    </Td>
                    <Td>{r.threshold === null ? <Badge tone="amber">{t('bd.alerts.empty')}</Badge> : <Badge tone="green">{t('bd.alerts.set')}</Badge>}</Td>
                  </tr>
                ))}
                {q.data.viaGovernance.map((r) => (
                  <tr key={r.code}>
                    <Td>{r.departmentAr}</Td>
                    <Td>{r.reasonAr}</Td>
                    <Td className="text-xs text-slate-500">{r.viaAr}</Td>
                  </tr>
                ))}
              </Table>
              <p className="mt-2 text-xs text-slate-500">
                {t('bd.alerts.settingsHint')}{' '}
                <Link className="text-emerald-700 hover:underline" to="/bd/settings">
                  {t('bd.settings.title')}
                </Link>
              </p>
            </Card>
            {!q.data.items.length ? (
              <EmptyState title={t('bd.alerts.none')} />
            ) : (
              <Card>
                {/* On a phone every column, the message and the period too (DECISIONS §46 M8). */}
                <Table primary={[0, 1, 2, 3, 4]} head={[t('bd.alerts.at'), t('bd.alerts.department'), t('bd.alerts.reason'), t('bd.alerts.period'), t('bd.alerts.message')]}>
                  {q.data.items.map((a) => (
                    <tr key={a._id}>
                      <Td>
                        <When at={a.at} />
                      </Td>
                      <Td>{a.departmentAr}</Td>
                      <Td>{a.reasonAr}</Td>
                      <Td>{a.period === 'late' ? t('bd.alerts.onDate') : a.period}</Td>
                      <Td className="min-w-64">{a.link ? <Link className="hover:underline" to={a.link}>{a.messageAr}</Link> : a.messageAr}</Td>
                    </tr>
                  ))}
                </Table>
                <Pager page={page} total={q.data.total} onPage={(p) => set('page', String(p))} />
              </Card>
            )}
          </>
        )}
      </div>
    </BdReaderOnly>
  );
}

function Pager({ page, total, onPage }: { page: number; total: number; onPage: (p: number) => void }) {
  const { t } = useTranslation();
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
      <span>{t('bd.common.total', { n: arNum(total) })}</span>
      <span className="flex gap-2">
        <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          {t('bd.common.prev')}
        </Button>
        <Button variant="secondary" disabled={page * 25 >= total} onClick={() => onPage(page + 1)}>
          {t('bd.common.next')}
        </Button>
      </span>
    </div>
  );
}

// ---- «السجل» [BD §1.6] -----------------------------------------------------------------------------------------------
interface LogRow {
  at: string;
  recordType: string;
  recordTypeAr: string;
  recordId: string;
  number: string;
  title: string;
  type: string;
  note: string;
  byName: string;
  link: string;
}
const LOG_TYPES = ['project', 'plan', 'improvement', 'risk', 'recommendation', 'growth', 'document'] as const;
const EXPORTS = ['bd.log', 'bd.projects', 'bd.plans', 'bd.improvements', 'bd.risks', 'bd.recommendations', 'bd.growth', 'bd.alerts', 'bd.kpi'] as const;
export function BdLogPage() {
  const { t } = useTranslation();
  const { sp, setSp, set } = useParam();
  const [text, setText] = useState(sp.get('q') ?? '');
  const [resource, setResource] = useState<(typeof EXPORTS)[number]>('bd.log');
  const [error, setError] = useState('');
  useEffect(() => setError(''), [resource, sp]);
  const page = Number(sp.get('page') ?? 1);
  const params = new URLSearchParams(sp);
  params.set('limit', '25');
  const q = useQuery({ queryKey: ['bd', 'log', params.toString()], queryFn: () => get<Paged<LogRow>>(`/bd/log?${params.toString()}`) });
  const resources = useExportResources<{ resource: string; fields: { key: string }[] }>();
  const download = async (format: 'xlsx' | 'pdf') => {
    const fields = resources.data?.items.find((r) => r.resource === resource)?.fields.map((f) => f.key) ?? [];
    const filters = Object.fromEntries(['q', 'type', 'from', 'to'].map((k) => [k, sp.get(k) ?? '']).filter(([, v]) => v));
    try {
      const res = await api<Response>('/export', { method: 'POST', body: { resource, fields, filters, format, limit: 5000 }, raw: true });
      const blob = await res.blob();
      const url = URL.createObjectURL(format === 'pdf' ? new Blob([blob], { type: 'text/html' }) : blob);
      if (format === 'pdf') window.open(url, '_blank', 'noopener');
      else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `${resource}.xlsx`;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setError('');
    } catch (e) {
      setError(reason(e));
    }
  };
  return (
    <BdReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('bd.log.title')} subtitle={t('bd.log.subtitle')} />
        <Card>
          {/* On a phone the filters fold behind the filter button; the export row stays in the card (DECISIONS §46 M1, M8). */}
          <FilterBar
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
            active={activeFilterCount(sp)}
            onClear={() => {
              setText('');
              setSp({}, { replace: true });
            }}
          >
            <Field label={t('bd.log.search')}>
              <Input value={text} placeholder={t('bd.log.searchHint')} onChange={(e) => setText(e.target.value)} onBlur={() => set('q', text.trim())} onKeyDown={(e) => e.key === 'Enter' && set('q', text.trim())} />
            </Field>
            <Field label={t('bd.log.type')}>
              <Select value={sp.get('type') ?? ''} onChange={(e) => set('type', e.target.value)}>
                <option value="">{t('bd.common.all')}</option>
                {LOG_TYPES.map((x) => (
                  <option key={x} value={x}>
                    {t(`bd.log.types.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('bd.log.from')}>
              <Input type="date" value={sp.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} />
            </Field>
            <Field label={t('bd.log.to')}>
              <Input type="date" value={sp.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} />
            </Field>
          </FilterBar>
          <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3 max-md:mt-0 max-md:border-t-0 max-md:pt-0">
            <Field label={t('bd.log.exportWhat')}>
              <Select value={resource} onChange={(e) => setResource(e.target.value as (typeof EXPORTS)[number])}>
                {EXPORTS.map((k) => (
                  <option key={k} value={k}>
                    {t(`bd.log.exports.${k.slice(3)}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Button variant="secondary" onClick={() => void download('xlsx')} disabled={!resources.data}>
              {t('bd.log.excel')}
            </Button>
            <Button variant="secondary" onClick={() => void download('pdf')} disabled={!resources.data}>
              {t('bd.log.pdf')}
            </Button>
          </div>
          {error && <Alert kind="error">{error}</Alert>}
        </Card>
        {q.isLoading ? (
          <Spinner />
        ) : q.error || !q.data ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data.items.length ? (
          <EmptyState title={t('bd.log.empty')} />
        ) : (
          <Card>
            {/* On a phone: the time, the record's type, its number, its title and the step (DECISIONS §46 M8). */}
            <Table primary={[0, 1, 2, 3, 4]} head={[t('bd.log.at'), t('bd.log.type'), t('bd.log.number'), t('bd.log.titleCol'), t('bd.log.step'), t('bd.log.note'), t('bd.log.by')]}>
              {q.data.items.map((r, i) => (
                <tr key={`${r.recordId}-${r.at}-${i}`}>
                  <Td>
                    <When at={r.at} />
                  </Td>
                  <Td>{r.recordTypeAr}</Td>
                  <Td>
                    <BdNumber value={r.number} to={r.link} />
                  </Td>
                  <Td className="min-w-48">{r.title}</Td>
                  <Td>{t(`bd.events.${r.type}`, { defaultValue: r.type })}</Td>
                  <Td className="min-w-48 text-sm text-slate-600">{r.note || '—'}</Td>
                  <Td>{r.byName || '—'}</Td>
                </tr>
              ))}
            </Table>
            <Pager page={page} total={q.data.total} onPage={(p) => set('page', String(p))} />
          </Card>
        )}
      </div>
    </BdReaderOnly>
  );
}

// ---- Finance confirms a saving (port P9; Q31) ------------------------------------------------------------------------
interface Saving {
  _id: string;
  number: string;
  title: string;
  implementedAt: string | null;
  estimateHalalas: number | null;
  state: 'pending' | 'confirmed' | 'rejected';
  stateAr: string;
  confirmedHalalas: number | null;
  byName: string;
  at: string | null;
  note: string;
}
export function BdSavingsPage() {
  const { t } = useTranslation();
  const { sp, set } = useParam();
  const page = Number(sp.get('page') ?? 1);
  const params = new URLSearchParams(sp);
  params.set('limit', '25');
  const q = useQuery({ queryKey: ['bd', 'savings', params.toString()], queryFn: () => get<Paged<Saving> & { canDecide: boolean; pending: number }>(`/bd/savings?${params.toString()}`) });
  return (
    <div className="space-y-4">
      <PageHeader title={t('bd.savings.title')} subtitle={t('bd.savings.subtitle')} />
      <Card>
        <Field label={t('bd.savings.state')}>
          <Select value={sp.get('state') ?? ''} onChange={(e) => set('state', e.target.value)}>
            <option value="">{t('bd.common.all')}</option>
            {(['pending', 'confirmed', 'rejected'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`bd.savings.states.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
      </Card>
      {q.isLoading ? (
        <Spinner />
      ) : q.error || !q.data ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data.items.length ? (
        <EmptyState title={t('bd.savings.empty')} />
      ) : (
        <div className="space-y-3">
          {q.data.items.map((s) => (
            <SavingCard key={s._id} s={s} canDecide={q.data.canDecide} />
          ))}
          <Pager page={page} total={q.data.total} onPage={(p) => set('page', String(p))} />
        </div>
      )}
    </div>
  );
}
function SavingCard({ s, canDecide }: { s: Saving; canDecide: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [amount, setAmount] = useState(s.estimateHalalas === null ? '' : String(s.estimateHalalas / 100));
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const decide = useMutation({
    mutationFn: (decision: 'confirmed' | 'rejected') => post(`/bd/savings/${s._id}/decision`, { decision, confirmedHalalas: decision === 'confirmed' && amount.trim() !== '' ? Math.round(Number(amount) * 100) : null, note }),
    onSuccess: () => {
      setError('');
      void qc.invalidateQueries({ queryKey: ['bd', 'savings'] });
    },
    onError: (e) => setError(reason(e)),
  });
  return (
    <Card title={`${s.number} — ${s.title}`} actions={<Badge tone={s.state === 'confirmed' ? 'green' : s.state === 'rejected' ? 'red' : 'amber'}>{s.stateAr}</Badge>}>
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-slate-500">{t('bd.savings.estimate')}</dt>
          <dd>{s.estimateHalalas === null ? '—' : `${sar(s.estimateHalalas)} ${t('bd.common.sar')}`}</dd>
        </div>
        <div>
          <dt className="text-slate-500">{t('bd.savings.confirmed')}</dt>
          <dd>{s.confirmedHalalas === null ? '—' : `${sar(s.confirmedHalalas)} ${t('bd.common.sar')}`}</dd>
        </div>
        <div>
          <dt className="text-slate-500">{t('bd.savings.implementedAt')}</dt>
          <dd>{s.implementedAt ? <When at={s.implementedAt} /> : '—'}</dd>
        </div>
      </dl>
      {s.state !== 'pending' && (
        <p className="mt-2 text-sm text-slate-600">
          {s.byName} {s.at && <When at={s.at} />} {s.note && `— ${s.note}`}
        </p>
      )}
      {s.state === 'pending' && canDecide && (
        <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
          {error && <Alert kind="error">{error}</Alert>}
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label={t('bd.savings.amount')}>
              <Input type="number" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label={t('bd.savings.note')}>
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          <FormActions className="flex-wrap md:justify-start">
            <Button loading={decide.isPending} onClick={() => decide.mutate('confirmed')}>
              {t('bd.savings.confirm')}
            </Button>
            <Button variant="secondary" loading={decide.isPending} onClick={() => decide.mutate('rejected')}>
              {t('bd.savings.reject')}
            </Button>
          </FormActions>
        </div>
      )}
    </Card>
  );
}

// ---- «إعدادات تطوير الأعمال» [Q27–Q34, Q38] ----------------------------------------------------------------------------
interface SettingItem {
  key: string;
  labelAr: string;
  descriptionAr: string;
  kind: 'number' | 'list';
  value: number | null | { code: string; labelAr: string }[];
  provisional: boolean;
}
export function BdSettingsPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['bd', 'settings'], queryFn: () => get<{ canEdit: boolean; items: SettingItem[] }>('/bd/settings') });
  return (
    <BdReaderOnly>
      {q.isLoading ? (
        <Spinner />
      ) : q.error || !q.data ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="space-y-4">
          <PageHeader title={t('bd.settings.title')} subtitle={q.data.canEdit ? t('bd.settings.subtitleEdit') : t('bd.settings.subtitleRead')} />
          {q.data.items.map((i) => (i.kind === 'list' ? <ListSetting key={i.key} item={i} canEdit={q.data.canEdit} /> : <NumberSetting key={i.key} item={i} canEdit={q.data.canEdit} />))}
        </div>
      )}
    </BdReaderOnly>
  );
}
const scaleOf = (key: string) => (key.endsWith('Bp') ? 100 : 1);
function useSave(key: string, onError: (m: string) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value: unknown) => put(`/bd/settings/${key}`, { value }),
    onSuccess: () => {
      onError('');
      void qc.invalidateQueries({ queryKey: ['bd'] });
    },
    onError: (e) => onError(reason(e)),
  });
}
function NumberSetting({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const { t } = useTranslation();
  const scale = scaleOf(item.key);
  const [value, setValue] = useState(typeof item.value === 'number' ? String(item.value / scale) : '');
  const [refusal, setRefusal] = useState('');
  const save = useSave(item.key, setRefusal);
  return (
    <Card title={item.labelAr} actions={item.provisional ? <Badge tone="amber">{t('bd.settings.provisional')}</Badge> : null}>
      <p className="mb-3 text-sm text-slate-600">{item.descriptionAr}</p>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <div className="flex flex-wrap items-end gap-2">
        <Field label={scale === 100 ? t('bd.settings.percent') : t('bd.settings.value')}>
          <Input
            type="number"
            inputMode="decimal"
            disabled={!canEdit}
            value={value}
            placeholder={t('bd.settings.empty')}
            onChange={(e) => {
              setValue(e.target.value);
              setRefusal('');
            }}
          />
        </Field>
        {canEdit && (
          <Button loading={save.isPending} onClick={() => save.mutate(value.trim() === '' ? null : Math.round(Number(value) * scale))}>
            {t('bd.common.save')}
          </Button>
        )}
      </div>
    </Card>
  );
}
function ListSetting({ item, canEdit }: { item: SettingItem; canEdit: boolean }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<{ code: string; labelAr: string }[]>(Array.isArray(item.value) ? item.value : []);
  const [refusal, setRefusal] = useState('');
  const save = useSave(item.key, setRefusal);
  const change = (i: number, k: 'code' | 'labelAr', v: string) => {
    setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
    setRefusal('');
  };
  return (
    <Card title={item.labelAr} actions={item.provisional ? <Badge tone="amber">{t('bd.settings.provisional')}</Badge> : null}>
      <p className="mb-3 text-sm text-slate-600">{item.descriptionAr}</p>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <Field label={t('bd.settings.code')}>
              <Input dir="ltr" disabled={!canEdit} value={r.code} onChange={(e) => change(i, 'code', e.target.value)} />
            </Field>
            <Field label={t('bd.settings.label')}>
              <Input disabled={!canEdit} value={r.labelAr} onChange={(e) => change(i, 'labelAr', e.target.value)} />
            </Field>
            {canEdit && (
              <Button variant="secondary" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                {t('bd.settings.remove')}
              </Button>
            )}
          </div>
        ))}
      </div>
      {canEdit && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setRows([...rows, { code: '', labelAr: '' }])}>
            {t('bd.settings.add')}
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate(rows)}>
            {t('bd.common.save')}
          </Button>
        </div>
      )}
    </Card>
  );
}
