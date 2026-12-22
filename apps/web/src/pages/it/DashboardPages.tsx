import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { IT_ASSET_STATUS_AR, IT_CONTRACT_STATE_AR, IT_KPIS, IT_PROJECT_STATE_AR, IT_REPORTS, IT_SEC_SEVERITY_AR, IT_STATUS_AR, IT_SYSTEM_STATE_AR, type KpiComparison, type KpiComparisonWindow, type KpiFreshness } from '@eayni/shared';
import { api, get, post } from '@/lib/api';
import { riyadhToday } from '@/lib/dates';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, DateInput, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { DashboardFreshness, KpiDelta } from '@/shared/ui/KpiDelta';
import { useAssetsMeta } from './AssetsPages';
import { query, useItMeta, itDuration, itKpiValue, itMoney } from './_data';
import { TAP, TAP_ROW } from './_ui';
import { useExportResources } from '@/lib/exportResources';
import { StaleCard } from '@/shared/ui/StaleCard';

/**
 * it5 [IT §7.5, §7.1, §7.2, §7.4; plan §7.1–§7.3; DECISIONS §32 Q25–Q30]: «لوحة التحكم» — a summary and the eight
 * panels, each figure opening the list it counts — and «التقارير ومؤشرات الأداء»: the sixteen KPIs with their monthly
 * targets (empty until the IT manager sets them) and the ten reports. The server decides what each role receives.
 */
interface ItCard {
  value: number | null;
  link: string;
  labelAr?: string;
  targetsSet?: boolean;
  count?: number;
  /** Against the same days of the month before (DECISIONS §45 Q1), or «لقطة حالية» for what counts now (Q2). */
  compare?: KpiComparison | null;
  snapshot?: boolean;
}
type Cards = Record<string, ItCard>;
interface SecurityPanel {
  accountFacts: Record<'failedSignIns' | 'lockedAccounts' | 'withoutSecondFactor' | 'endedServiceActive' | 'failedEvents', ItCard> | null;
  openVulnerabilities: ItCard;
  bySeverity: Cards;
  incidents: ItCard;
  backups: { systemId: string; nameAr: string; lastDay: string | null; lastSuccess: string | null; missed: boolean }[];
  missedBackups: ItCard;
  lastAccessReview: string | null;
}
interface Dashboard extends KpiFreshness {
  scope: 'it' | 'admin';
  period?: string;
  summary: Record<'openRequests' | 'lateRequests' | 'openOutages' | 'projectsInProgress' | 'devicesNeedingMaintenance' | 'openSecurityItems', ItCard>;
  support: { byStatus: Cards; byType: Cards; byPriority: Cards; unassigned: ItCard; averageHours: ItCard; averageRating: ItCard; maintenanceThisMonth: ItCard };
  assets: { byStatus: Cards; byType: Cards; held: ItCard; inStock: ItCard; warrantySoon: ItCard; warrantyExpired: ItCard; waitingRegistration: ItCard };
  systems: { byState: Cards; byKind: Cards; releasesThisMonth: ItCard; availability: ItCard };
  projects: { byState: Cards; offSchedule: ItCard; lateTasks: ItCard; missingRequirements: ItCard; waitingApproval: ItCard };
  networks: { sites: { key: string; nameAr: string; branchNameAr: string; internet: number; networkDevices: number; servers: number; openOutages: number; outagesThisMonth: number }[]; outagesThisMonth: ItCard; link: string };
  security: SecurityPanel;
  vendors: { byState: Cards; endingSoon: ItCard; activeValueHalalas: ItCard; financeApprovedThisMonthHalalas: ItCard };
  reports: { link: string; kpis: { code: string; nameAr: string; unit: string; actual: number | null; compare?: KpiComparison | null; snapshot?: boolean }[] };
}
interface KpiRow {
  compare?: KpiComparison | null;
  snapshot?: boolean;
  code: string;
  nameAr: string;
  spec: string;
  unit: 'hours' | 'percent' | 'count';
  actual: number | null;
  basis: number;
  target: number | null;
  status: string;
  note: string;
  drill?: string;
  parts?: { labelAr: string; actual: number | null; unit?: string }[];
  list?: { labelAr: string; n: number }[];
}
const STATUS_TONE: Record<string, 'slate' | 'green' | 'red'> = { achieved: 'green', exceeded: 'green', below: 'red', no_target: 'slate', no_data: 'slate' };
const nf = new Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 1 });
const fmt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : nf.format(v));
const monthOf = () => riyadhToday().slice(0, 7);

/**
 * One figure that opens the list it counts. A figure of the month carries its change under the value (DECISIONS §45 Q1);
 * the panels' figures that count now carry no line of their own — the six summary cards say «لقطة حالية».
 */
function Figure({ label, c, money, percent, hours }: { label: string; c: ItCard; money?: boolean; percent?: boolean; hours?: boolean }) {
  const { t } = useTranslation();
  const window = useContext(ItWindow);
  return (
    <Link to={c.link} className="flex items-baseline justify-between gap-2 rounded-md px-2 py-1 hover:bg-slate-50 max-md:min-h-11 max-md:items-center">
      <span className="text-sm text-slate-600">{label}</span>
      <span className="flex flex-col items-end">
        <span className="font-semibold tabular text-slate-900">{c.value === null ? '—' : money ? itMoney(c.value) : percent ? t('it.kpi.percent', { n: fmt(c.value) }) : hours ? itDuration(c.value) : fmt(c.value)}</span>
        {c.compare !== undefined && <KpiDelta compare={c.compare} value={c.value} window={window} />}
      </span>
    </Link>
  );
}
/** The dashboard's comparison window, for the tooltip of each figure's change. */
const ItWindow = createContext<KpiComparisonWindow | null>(null);
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-2">
      <div className="px-2 text-xs font-medium text-slate-500">{title}</div>
      {children}
    </div>
  );
}
function Panel({ title, link, children }: { title: string; link?: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Card
      title={title}
      actions={
        link ? (
          <Link to={link} className={`text-sm text-brand-700 hover:underline ${TAP}`}>
            {t('it.dashboard.open')}
          </Link>
        ) : undefined
      }
    >
      <div className="-mx-2">{children}</div>
    </Card>
  );
}
function Each({ cards, label }: { cards: Cards; label: (code: string, c: ItCard) => string }) {
  return (
    <>
      {Object.entries(cards).map(([code, c]) => (
        <Figure key={code} label={label(code, c)} c={c} />
      ))}
    </>
  );
}

function SecurityCard({ s }: { s: SecurityPanel }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  return (
    <Panel title={t('it.dashboard.panels.security')} link="/it/security">
      <Figure label={t('it.dashboard.security.openVulnerabilities')} c={s.openVulnerabilities} />
      <Figure label={t('it.dashboard.security.incidents')} c={s.incidents} />
      <Group title={t('it.dashboard.security.bySeverity')}>
        <Each cards={s.bySeverity} label={(code) => IT_SEC_SEVERITY_AR[code as keyof typeof IT_SEC_SEVERITY_AR] ?? code} />
      </Group>
      <Group title={t('it.dashboard.security.backups')}>
        <Figure label={t('it.dashboard.security.missedBackups')} c={s.missedBackups} />
        {s.backups.map((b) => (
          <div key={b.systemId} className="flex justify-between px-2 py-0.5 text-xs text-slate-600">
            <span>{b.nameAr}</span>
            <span className={b.missed ? 'text-red-700' : ''}>{b.lastSuccess ? formatDate(b.lastSuccess) : t('it.dashboard.security.never')}</span>
          </div>
        ))}
      </Group>
      {s.accountFacts && (
        <Group title={t('it.dashboard.security.accounts')}>
          {(Object.keys(s.accountFacts) as (keyof NonNullable<SecurityPanel['accountFacts']>)[]).map((k) => (
            <Figure key={k} label={t(`it.security.facts.${k}`)} c={s.accountFacts![k]} />
          ))}
        </Group>
      )}
      <div className="px-2 pt-1 text-xs text-slate-500">{s.lastAccessReview ? t('it.dashboard.security.lastReview', { day: formatDate(s.lastAccessReview) }) : t('it.dashboard.security.noReview')}</div>
    </Panel>
  );
}

export function ItDashboardPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['it', 'dashboard'], queryFn: () => get<Dashboard>('/it/dashboard', { cache: 'no-store' }), refetchInterval: 120_000 });
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  const d = q.data;
  const freshness = <DashboardFreshness computedAt={d.computedAt} fetching={q.isFetching} onRefresh={() => void q.refetch()} />;
  if (d.scope === 'admin')
    return (
      <>
        <PageHeader title={t('it.dashboard.title')} subtitle={t('it.dashboard.adminSubtitle')} actions={freshness} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SecurityCard s={d.security} />
        </div>
      </>
    );
  const sum = (['openRequests', 'lateRequests', 'openOutages', 'projectsInProgress', 'devicesNeedingMaintenance', 'openSecurityItems'] as const).map((k) => ({ k, c: d.summary[k] }));
  return (
    <ItWindow.Provider value={d.comparison}>
      <PageHeader title={t('it.dashboard.title')} subtitle={t('it.dashboard.subtitle')} actions={freshness} />
      <StaleCard department="it" />
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {sum.map(({ k, c }) => (
          <Link key={k} to={c.link} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:border-brand-300">
            <div className="text-xs text-slate-500">{t(`it.dashboard.summary.${k}`)}</div>
            <div className="mt-1 text-2xl font-bold tabular">{fmt(c.value)}</div>
            <KpiDelta compare={c.compare} value={c.value} snapshot={c.snapshot} />
            {k === 'lateRequests' && !c.targetsSet && <div className="text-xs text-slate-500">{t('it.dashboard.noTargets')}</div>}
          </Link>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Panel title={t('it.dashboard.panels.support')} link="/it/support">
          <Each cards={d.support.byStatus} label={(code) => IT_STATUS_AR[code as keyof typeof IT_STATUS_AR] ?? code} />
          <Figure label={t('it.dashboard.support.unassigned')} c={d.support.unassigned} />
          <Group title={t('it.dashboard.support.byType')}>
            <Each cards={d.support.byType} label={(code, c) => c.labelAr ?? code} />
          </Group>
          <Group title={t('it.dashboard.support.byPriority')}>
            <Each cards={d.support.byPriority} label={(code, c) => c.labelAr ?? code} />
          </Group>
          <Group title={t('it.dashboard.thisMonth')}>
            <Figure label={t('it.dashboard.support.averageHours')} c={d.support.averageHours} hours />
            <Figure label={t('it.dashboard.support.averageRating')} c={d.support.averageRating} />
            <Figure label={t('it.dashboard.support.maintenance')} c={d.support.maintenanceThisMonth} />
          </Group>
        </Panel>
        <Panel title={t('it.dashboard.panels.assets')} link="/it/assets">
          <Each cards={d.assets.byStatus} label={(code) => IT_ASSET_STATUS_AR[code as keyof typeof IT_ASSET_STATUS_AR] ?? code} />
          <Figure label={t('it.dashboard.assets.held')} c={d.assets.held} />
          <Figure label={t('it.dashboard.assets.inStock')} c={d.assets.inStock} />
          <Figure label={t('it.dashboard.assets.warrantySoon')} c={d.assets.warrantySoon} />
          <Figure label={t('it.dashboard.assets.warrantyExpired')} c={d.assets.warrantyExpired} />
          <Figure label={t('it.dashboard.assets.waitingRegistration')} c={d.assets.waitingRegistration} />
          <Group title={t('it.dashboard.assets.byType')}>
            <Each cards={d.assets.byType} label={(code, c) => c.labelAr ?? code} />
          </Group>
        </Panel>
        <Panel title={t('it.dashboard.panels.systems')} link="/it/systems">
          <Each cards={d.systems.byState} label={(code) => IT_SYSTEM_STATE_AR[code as keyof typeof IT_SYSTEM_STATE_AR] ?? code} />
          <Figure label={t('it.dashboard.systems.releases')} c={d.systems.releasesThisMonth} />
          <Figure label={t('it.dashboard.systems.availability')} c={d.systems.availability} percent />
          <Group title={t('it.dashboard.systems.byKind')}>
            <Each cards={d.systems.byKind} label={(code, c) => c.labelAr ?? code} />
          </Group>
        </Panel>
        <Panel title={t('it.dashboard.panels.projects')} link="/it/projects">
          <Each cards={d.projects.byState} label={(code) => IT_PROJECT_STATE_AR[code as keyof typeof IT_PROJECT_STATE_AR] ?? code} />
          <Figure label={t('it.dashboard.projects.offSchedule')} c={d.projects.offSchedule} />
          <Figure label={t('it.dashboard.projects.lateTasks')} c={d.projects.lateTasks} />
          <Figure label={t('it.dashboard.projects.missingRequirements')} c={d.projects.missingRequirements} />
          <Figure label={t('it.dashboard.projects.waitingApproval')} c={d.projects.waitingApproval} />
        </Panel>
        <Panel title={t('it.dashboard.panels.networks')} link={d.networks.link}>
          <Figure label={t('it.dashboard.networks.outagesThisMonth')} c={d.networks.outagesThisMonth} />
          {!d.networks.sites.length ? (
            <div className="px-2 text-sm text-slate-500">{t('it.dashboard.networks.noSites')}</div>
          ) : (
            d.networks.sites.map((s) => (
              <Link key={s.key} to={d.networks.link} className="block rounded-md px-2 py-1 hover:bg-slate-50">
                <div className="text-sm font-medium">{s.nameAr === s.branchNameAr ? s.nameAr : `${s.branchNameAr} — ${s.nameAr}`}</div>
                <div className="text-xs text-slate-600">{t('it.dashboard.networks.line', { internet: s.internet, devices: s.networkDevices, servers: s.servers, open: s.openOutages, month: s.outagesThisMonth })}</div>
              </Link>
            ))
          )}
        </Panel>
        <SecurityCard s={d.security} />
        <Panel title={t('it.dashboard.panels.vendors')} link="/it/contracts">
          <Each cards={d.vendors.byState} label={(code) => IT_CONTRACT_STATE_AR[code as keyof typeof IT_CONTRACT_STATE_AR] ?? code} />
          <Figure label={t('it.dashboard.vendors.endingSoon')} c={d.vendors.endingSoon} />
          <Figure label={t('it.dashboard.vendors.activeValue', { n: d.vendors.activeValueHalalas.count ?? 0 })} c={d.vendors.activeValueHalalas} money />
          <Figure label={t('it.dashboard.vendors.financeApproved')} c={d.vendors.financeApprovedThisMonthHalalas} money />
          <div className="px-2 pt-1 text-xs text-slate-500">{t('it.dashboard.vendors.hint')}</div>
        </Panel>
        <Panel title={t('it.dashboard.panels.reports')} link={d.reports.link}>
          {d.reports.kpis.map((k) => (
            <Link key={k.code} to={d.reports.link} className="flex items-baseline justify-between gap-2 rounded-md px-2 py-1 hover:bg-slate-50 max-md:min-h-11 max-md:items-center">
              <span className="text-sm text-slate-600">{k.nameAr}</span>
              <span className="flex flex-col items-end">
                <span className="font-semibold tabular">{itKpiValue(k.actual, k.unit)}</span>
                {k.compare !== undefined && <KpiDelta compare={k.compare} value={k.actual} window={d.comparison} />}
              </span>
            </Link>
          ))}
        </Panel>
      </div>
    </ItWindow.Provider>
  );
}

// ---- «التقارير ومؤشرات الأداء» ------------------------------------------------------------------------------------------
function KpiTable({ rows, window }: { rows: KpiRow[]; window?: KpiComparisonWindow | null }) {
  const { t } = useTranslation();
  const val = (v: number | null, unit: KpiRow['unit']) => itKpiValue(v, unit);
  return (
    <Table head={[t('it.kpi.name'), t('it.kpi.actual'), t('it.kpi.basis'), t('it.kpi.target'), t('it.kpi.status')]} primary={[0, 1, 3, 4]}>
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
            <div className="text-xs text-slate-500">{k.note}</div>
            {!!k.parts?.length && <div className="text-xs text-slate-500">{k.parts.map((p) => `${p.labelAr}: ${itKpiValue(p.actual, p.unit)}`).join(' · ')}</div>}
            {!!k.list?.length && <div className="text-xs text-slate-500">{k.list.map((p) => `${p.labelAr} (${fmt(p.n)})`).join(' · ')}</div>}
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

interface Preview {
  header: string[];
  columns: { key: string; kind?: 'date' | 'datetime' | 'money' }[];
  rows: unknown[][];
  total: number;
}
function Reports() {
  const { t } = useTranslation();
  const toast = useToast();
  const { formatDate, formatDateTime } = usePrefs();
  const assetsMeta = useAssetsMeta();
  const [sp, setSp] = useSearchParams();
  const f = { from: sp.get('from') ?? `${monthOf()}-01`, to: sp.get('to') ?? riyadhToday(), branchId: sp.get('branchId') ?? '' };
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const resources = useExportResources<{ resource: string; labelAr: string; fields: { key: string; labelAr: string }[] }>();
  const available = useMemo(() => (resources.data?.items ?? []).filter((r) => r.resource.startsWith('it.report.')), [resources.data]);
  const [code, setCode] = useState<string>(IT_REPORTS[0].resource);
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
  const cell = (v: unknown, k?: string) => (v === null || v === undefined || v === '' ? '—' : k === 'date' ? formatDate(v as string) : k === 'datetime' ? formatDateTime(v as string) : k === 'money' ? itMoney(v as number) : String(v));
  if (resources.isLoading) return <Spinner />;
  if (!current) return <Alert kind="info">{t('it.reports.noExport')}</Alert>;
  return (
    <div className="space-y-4">
      <Card title={t('it.reports.title')}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Field label={t('it.reports.report')}>
            <Select value={current.resource} onChange={(e) => setCode(e.target.value)}>
              {available.map((r) => (
                <option key={r.resource} value={r.resource}>
                  {r.labelAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('it.reports.from')}>
            <DateInput value={f.from} onChange={(e) => set('from', e.target.value)} />
          </Field>
          <Field label={t('it.reports.to')}>
            <DateInput value={f.to} onChange={(e) => set('to', e.target.value)} />
          </Field>
          <Field label={t('it.reports.branch')}>
            <Select value={f.branchId} onChange={(e) => set('branchId', e.target.value)}>
              <option value="">{t('it.reports.allBranches')}</option>
              {(assetsMeta.data?.branches ?? []).map((b) => (
                <option key={b._id} value={b._id}>
                  {b.nameAr}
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
            {t('it.reports.preview')}
          </Button>
          <Button variant="secondary" loading={download.isPending} disabled={!fields.length} onClick={() => download.mutate('xlsx')}>
            {t('it.reports.excel')}
          </Button>
          <Button variant="secondary" disabled={!fields.length} onClick={() => download.mutate('pdf')}>
            {t('it.reports.pdf')}
          </Button>
        </div>
      </Card>
      {preview.data && (
        <Card title={t('it.reports.rows', { n: preview.data.total })}>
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
  );
}

type TargetRow = { _id: string; kpiCode: string; period: string; value: number; version: number; previousValue: number | null; reason: string; byName: string; at: string };
export function ItReportsPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useItMeta();
  const [period, setPeriod] = useState(monthOf());
  const reader = !!meta.data?.reader;
  const kpi = useQuery({ queryKey: ['it', 'kpi', period], queryFn: () => get<{ items: KpiRow[]; canSetTargets: boolean } & KpiFreshness>(`/it/kpi${query({ period })}`, { cache: 'no-store' }), enabled: reader });
  const targets = useQuery({ queryKey: ['it', 'targets'], queryFn: () => get<{ items: TargetRow[] }>('/it/targets'), enabled: reader });
  const [f, setF] = useState({ kpiCode: IT_KPIS[0].code as string, value: '', reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => post('/it/targets', { kpiCode: f.kpiCode, period, value: Number(f.value), reason: f.reason.trim() || undefined }),
    onSuccess: () => {
      toast(t('it.kpi.saved'));
      setErrors({});
      setF((p) => ({ ...p, value: '', reason: '' }));
      void qc.invalidateQueries({ queryKey: ['it', 'kpi'] });
      void qc.invalidateQueries({ queryKey: ['it', 'targets'] });
    },
    onError: (e) => setErrors(fieldErrorsFrom(e)),
  });
  const name = new Map<string, string>(IT_KPIS.map((k) => [k.code, k.nameAr]));
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!reader) return <Alert kind="warning">{t('it.kpi.forbidden')}</Alert>;
  return (
    <>
      <PageHeader title={t('it.kpi.pageTitle')} subtitle={t('it.kpi.subtitle')} actions={<DashboardFreshness computedAt={kpi.data?.computedAt} fetching={kpi.isFetching} onRefresh={() => void kpi.refetch()} />} />
      <div className="space-y-4">
        <Card title={t('it.kpi.title')} actions={<DateInput type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} aria-label={t('it.kpi.period')} />}>
          {kpi.isError ? <QueryError error={kpi.error} onRetry={() => kpi.refetch()} /> : kpi.data ? <KpiTable rows={kpi.data.items} window={kpi.data.comparison} /> : <Spinner />}
          <p className="mt-2 text-xs text-slate-500">{t('it.kpi.hint')}</p>
        </Card>
        {kpi.data?.canSetTargets && (
          <Card title={t('it.kpi.setTarget', { period })}>
            <form
              className="grid grid-cols-1 gap-3 sm:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                setErrors({});
                save.mutate();
              }}
            >
              <Field label={t('it.kpi.name')}>
                <Select value={f.kpiCode} onChange={(e) => setF((p) => ({ ...p, kpiCode: e.target.value }))}>
                  {IT_KPIS.map((k) => (
                    <option key={k.code} value={k.code}>
                      {k.nameAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('it.kpi.target')} required error={errors.value}>
                <Input type="number" min={0} step="0.1" inputMode="decimal" value={f.value} onChange={(e) => setF((p) => ({ ...p, value: e.target.value }))} required />
              </Field>
              <Field label={t('it.kpi.reason')} error={errors.reason} hint={t('it.kpi.reasonHint')}>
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
        <Card title={t('it.kpi.versions')}>
          {!targets.data?.items.length ? (
            <EmptyState title={t('it.kpi.noTargets')} hint={t('it.kpi.noTargetsHint')} />
          ) : (
            <Table head={[t('it.kpi.name'), t('it.kpi.period'), t('it.kpi.target'), t('it.kpi.version'), t('it.kpi.reason'), t('it.kpi.by')]}>
              {targets.data.items.map((r) => (
                <tr key={r._id}>
                  <Td>{name.get(r.kpiCode) ?? r.kpiCode}</Td>
                  <Td className="tabular">{r.period}</Td>
                  <Td className="tabular">
                    {fmt(r.value)}
                    {r.previousValue !== null && <span className="ms-1 text-xs text-slate-500">{t('it.kpi.was', { v: fmt(r.previousValue) })}</span>}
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
        <Reports />
      </div>
    </>
  );
}
