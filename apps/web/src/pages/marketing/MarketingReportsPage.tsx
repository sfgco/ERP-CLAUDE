import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { MKT_REPORTS } from '@eayni/shared';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, cx } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { currentPeriod, useCampaigns, useContent, useMarketingMeta, useProjects } from './_data';
import { useExportResources } from '@/lib/exportResources';
import { TAP_ROW } from './_ui';

interface Resource {
  resource: string;
  labelAr: string;
  fields: { key: string; labelAr: string }[];
}
interface Preview {
  header: string[];
  columns: { key: string; kind?: 'date' | 'datetime' | 'money' }[];
  rows: unknown[][];
  total: number;
}

/**
 * التقارير [MKT §5]: the reports of the spec on the export builder — choose a report, filter by project, campaign,
 * platform, period and content type, pick the fields, preview, export to Excel or a printable page (PDF).
 */
export function MarketingReportsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const { formatDate, formatDateTime } = usePrefs();
  const [params] = useSearchParams();
  const resources = useExportResources<Resource>();
  const meta = useMarketingMeta();
  const projects = useProjects();
  const types = useContent({ state: 'rejected' });
  const available = useMemo(() => (resources.data?.items ?? []).filter((r) => r.resource.startsWith('marketing.')), [resources.data]);
  const [code, setCode] = useState(params.get('report') ?? 'marketing.report.target_vs_actual');
  const current = available.find((r) => r.resource === code) ?? available[0];
  const [filters, setFilters] = useState<Record<string, string>>({ from: params.get('from') ?? currentPeriod(), to: params.get('to') ?? currentPeriod(), projectId: params.get('projectId') ?? '' });
  const campaigns = useCampaigns({ projectId: filters.projectId || undefined });
  const [fields, setFields] = useState<string[]>([]);
  useEffect(() => setFields(current?.fields.map((f) => f.key) ?? []), [current]);
  const body = (format: 'preview' | 'xlsx' | 'pdf') => ({ resource: current!.resource, fields, filters: { ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), year: Number((filters.to || currentPeriod()).slice(0, 4)) }, format, limit: 5000 });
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
        a.download = `${current!.resource}-${filters.from}-${filters.to}.xlsx`;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  useEffect(() => preview.reset(), [code]); // eslint-disable-line react-hooks/exhaustive-deps
  const cell = (v: unknown, kind?: 'date' | 'datetime' | 'money') => {
    if (v === null || v === undefined || v === '') return '—';
    if (kind === 'date') return formatDate(v as string);
    if (kind === 'datetime') return formatDateTime(v as string);
    if (typeof v === 'number') return v.toLocaleString('ar-SA-u-nu-latn', { maximumFractionDigits: 2 });
    return String(v);
  };
  const set = (k: string, v: string) => setFilters((s) => ({ ...s, [k]: v, ...(k === 'projectId' ? { campaignId: '' } : {}) }));
  const later = MKT_REPORTS.filter((r) => !available.some((a) => a.resource === r.resource));
  return (
    <>
      <PageHeader title={t('mkt.reports.title')} subtitle={t('mkt.reports.subtitle')} />
      {resources.isError ? (
        <QueryError error={resources.error} onRetry={() => resources.refetch()} />
      ) : resources.isLoading ? (
        <Spinner />
      ) : !current ? (
        <Alert kind="info">{t('mkt.reports.none')}</Alert>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          <div className="space-y-4">
            <Card title={t('mkt.reports.choose')}>
              <ul className="space-y-1">
                {available.map((r) => (
                  <li key={r.resource}>
                    <button type="button" onClick={() => setCode(r.resource)} aria-pressed={current.resource === r.resource} className={cx('w-full rounded-md px-2 py-1.5 text-start text-sm', TAP_ROW, current.resource === r.resource ? 'bg-brand-700 text-white' : 'text-slate-700 hover:bg-slate-50')}>
                      {r.labelAr}
                    </button>
                  </li>
                ))}
                {later.map((r) => (
                  <li key={r.resource} className="flex items-center justify-between gap-2 px-2 py-1.5 text-sm text-slate-400">
                    <span>{r.labelAr}</span>
                    <Badge>{t(`mkt.reports.later.${r.slice}`)}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title={t('mkt.reports.filters')}>
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <Field label={t('mkt.reports.from')}>
                    <Input type="month" dir="ltr" value={filters.from ?? ''} onChange={(e) => set('from', e.target.value)} />
                  </Field>
                  <Field label={t('mkt.reports.to')}>
                    <Input type="month" dir="ltr" value={filters.to ?? ''} onChange={(e) => set('to', e.target.value)} />
                  </Field>
                </div>
                <Field label={t('mkt.common.project')}>
                  <Select value={filters.projectId ?? ''} onChange={(e) => set('projectId', e.target.value)}>
                    <option value="">{t('mkt.dashboard.allProjects')}</option>
                    {(projects.data?.items ?? []).map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.nameAr}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('mkt.common.campaign')}>
                  <Select value={filters.campaignId ?? ''} onChange={(e) => set('campaignId', e.target.value)}>
                    <option value="">{t('mkt.analysis.allCampaigns')}</option>
                    {campaigns.data?.items.map((c) => (
                      <option key={c._id} value={c._id}>
                        {c.nameAr}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('mkt.common.platform')}>
                  <Select value={filters.platform ?? ''} onChange={(e) => set('platform', e.target.value)}>
                    <option value="">{t('mkt.analysis.allPlatforms')}</option>
                    {meta.data?.lists.platforms.values.map((p) => <option key={p}>{p}</option>)}
                  </Select>
                </Field>
                <Field label={t('mkt.content.type')}>
                  <Select value={filters.contentType ?? ''} onChange={(e) => set('contentType', e.target.value)}>
                    <option value="">{t('mkt.content.allTypes')}</option>
                    {types.data?.contentTypes.map((x) => (
                      <option key={x.code} value={x.code}>
                        {x.labelAr}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            </Card>
            <Card title={t('mkt.reports.fields')}>
              <div className="flex flex-wrap gap-2">
                {current.fields.map((f) => (
                  <label key={f.key} className={cx('flex items-center gap-1.5 text-sm', TAP_ROW)}>
                    <input type="checkbox" className="size-4" checked={fields.includes(f.key)} onChange={() => setFields((s) => (s.includes(f.key) ? s.filter((x) => x !== f.key) : [...s, f.key]))} />
                    {f.labelAr}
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
                  {t('mkt.reports.preview')}
                </Button>
                <Button variant="secondary" onClick={() => download.mutate('pdf')} disabled={!fields.length}>
                  {t('mkt.reports.pdf')}
                </Button>
                <Button onClick={() => download.mutate('xlsx')} disabled={!fields.length}>
                  {t('mkt.reports.excel')}
                </Button>
              </>
            }
          >
            {!preview.data ? (
              <EmptyState title={t('mkt.reports.previewHint')} />
            ) : !preview.data.rows.length ? (
              <EmptyState title={t('mkt.reports.noRows')} />
            ) : (
              <Table head={preview.data.header}>
                {preview.data.rows.map((row, i) => (
                  <tr key={i} className="border-t border-slate-100">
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
    </>
  );
}
