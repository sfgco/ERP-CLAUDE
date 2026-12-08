import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { LEGAL_REPORTS, LEGAL_STATES, type LegalState } from '@eayni/shared';
import { api, get } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Td } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { STATE_TONE, useLegalMeta } from './_data';
import { Day, LegalNumber, LegalTable, When } from './_ui';

interface Summary {
  officer: boolean;
  total: number;
  states: { code: LegalState; labelAr: string; n: number }[];
  departments: { id: string; nameAr: string; byState: Record<LegalState, number> }[];
  types: { code: string; labelAr: string; n: number }[];
  urgentOpen: number;
  unmatchedWaiting: number | null;
}

/**
 * «ملخص الطلبات القانونية» [LEG §1.8; plan §7.2]: counts only — by state, by department and by type — within the
 * viewer's circle. No KPI, target or average: the spec names none (Q19).
 */
export function LegalSummaryPage() {
  const { t } = useTranslation();
  const meta = useLegalMeta();
  const q = useQuery({ queryKey: ['legal', 'summary'], queryFn: () => get<Summary>('/legal/summary'), enabled: !!meta.data?.place });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!meta.data?.place) return <Alert kind="warning">{meta.data?.noPlaceAr ?? ''}</Alert>;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Spinner />;
  const s = q.data;
  const listOf = (state?: string) => `/legal/requests${state ? `?state=${state}` : ''}`;
  return (
    <>
      <PageHeader
        title={t('legal.summary.title')}
        subtitle={t(s.officer ? 'legal.summary.subtitleLegal' : 'legal.summary.subtitleOwn')}
        actions={
          meta.data.canSend ? (
            <Link to="/legal/requests/new">
              <Button>{t('legal.requests.new')}</Button>
            </Link>
          ) : undefined
        }
      />
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label={t('legal.summary.total')} n={s.total} to={listOf()} />
          {s.states.map((x) => (
            <Tile key={x.code} label={x.labelAr} n={x.n} to={listOf(x.code)} />
          ))}
          <Tile label={t('legal.summary.urgentOpen')} n={s.urgentOpen} to="/legal/requests?priority=urgent&open=true" />
          {s.unmatchedWaiting !== null && <Tile label={t('legal.summary.unmatched')} n={s.unmatchedWaiting} to="/legal/unmatched" />}
        </div>
        <Card title={t('legal.summary.byDepartment')}>
          {!s.departments.length ? (
            <EmptyState title={t('legal.summary.empty')} />
          ) : (
            <LegalTable head={[t('legal.fields.department'), ...s.states.map((x) => x.labelAr)]}>
              {s.departments.map((d) => (
                <tr key={d.id}>
                  <Td>{d.nameAr}</Td>
                  {LEGAL_STATES.map((st) => (
                    <Td key={st}>{d.byState[st] ? <Badge tone={STATE_TONE[st]}>{d.byState[st]}</Badge> : '—'}</Td>
                  ))}
                </tr>
              ))}
            </LegalTable>
          )}
        </Card>
        <Card title={t('legal.summary.byType')}>
          <LegalTable head={[t('legal.fields.type'), t('legal.summary.count')]}>
            {s.types.map((x) => (
              <tr key={x.code}>
                <Td>{x.labelAr}</Td>
                <Td>{x.n}</Td>
              </tr>
            ))}
          </LegalTable>
        </Card>
      </div>
    </>
  );
}

function Tile({ label, n, to }: { label: string; n: number; to: string }) {
  return (
    <Link to={to} className="block rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:border-brand-300 hover:bg-brand-50/40">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{n}</div>
    </Link>
  );
}

type Preview = { header: string[]; columns: { key: string; kind?: string }[]; rows: unknown[][]; total: number };

/** The two registers [plan §7.3] on the core export builder: field picker, preview, Excel and a printable page. */
export function LegalReportsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const meta = useLegalMeta();
  const [sp, setSp] = useSearchParams();
  const f = { from: sp.get('from') ?? '', to: sp.get('to') ?? '', departmentId: sp.get('departmentId') ?? '', type: sp.get('type') ?? '', state: sp.get('state') ?? '' };
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const resources = useQuery({ queryKey: ['export', 'resources'], queryFn: () => get<{ items: { resource: string; labelAr: string; fields: { key: string; labelAr: string }[] }[] }>('/export/resources'), retry: false });
  const available = useMemo(() => (resources.data?.items ?? []).filter((r) => r.resource.startsWith('legal.report.')), [resources.data]);
  const [code, setCode] = useState<string>(LEGAL_REPORTS[0].resource);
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
        a.download = `${current!.resource}.xlsx`;
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  useEffect(() => preview.reset(), [code]); // eslint-disable-line react-hooks/exhaustive-deps
  // A request number never wraps; a date and a date-time use Legal's one format, isolated (owner's walk, points 3–4).
  const cell = (v: unknown, kind: string | undefined, key: string | undefined) =>
    v === null || v === undefined || v === '' ? '—' : key === 'number' ? <LegalNumber value={String(v)} /> : kind === 'date' ? <Day at={v as string} /> : kind === 'datetime' ? <When at={v as string} /> : String(v);
  if (meta.isLoading || resources.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!current) return <Alert kind="info">{t('legal.reports.forbidden')}</Alert>;
  const m = meta.data!;
  return (
    <>
      <PageHeader title={t('legal.reports.title')} subtitle={t('legal.reports.subtitle')} />
      <div className="space-y-4">
        <Card>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Field label={t('legal.reports.report')}>
              <Select value={current.resource} onChange={(e) => setCode(e.target.value)}>
                {available.map((r) => (
                  <option key={r.resource} value={r.resource}>
                    {r.labelAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('legal.reports.from')}>
              <Input type="date" dir="ltr" value={f.from} onChange={(e) => set('from', e.target.value)} />
            </Field>
            <Field label={t('legal.reports.to')}>
              <Input type="date" dir="ltr" value={f.to} onChange={(e) => set('to', e.target.value)} />
            </Field>
            <Field label={t('legal.fields.department')}>
              <Select value={f.departmentId} onChange={(e) => set('departmentId', e.target.value)}>
                <option value="">{t('legal.reports.all')}</option>
                {m.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('legal.fields.type')}>
              <Select value={f.type} onChange={(e) => set('type', e.target.value)}>
                <option value="">{t('legal.reports.all')}</option>
                {m.types.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.labelAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('legal.fields.state')}>
              <Select value={f.state} onChange={(e) => set('state', e.target.value)}>
                <option value="">{t('legal.reports.all')}</option>
                {m.states.map((x) => (
                  <option key={x.code} value={x.code}>
                    {x.labelAr}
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
              {t('legal.reports.preview')}
            </Button>
            <Button variant="secondary" loading={download.isPending} disabled={!fields.length} onClick={() => download.mutate('xlsx')}>
              {t('legal.reports.excel')}
            </Button>
            <Button variant="secondary" disabled={!fields.length} onClick={() => download.mutate('pdf')}>
              {t('legal.reports.pdf')}
            </Button>
          </div>
          <p className="mt-2 text-xs text-slate-500">{t('legal.reports.hint')}</p>
        </Card>
        {preview.data && (
          <Card title={t('legal.reports.rows', { n: preview.data.total })}>
            {!preview.data.rows.length ? (
              <EmptyState title={t('legal.reports.empty')} />
            ) : (
              <LegalTable head={preview.data.header}>
                {preview.data.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <Td key={j}>{cell(v, preview.data!.columns[j]?.kind, preview.data!.columns[j]?.key)}</Td>
                    ))}
                  </tr>
                ))}
              </LegalTable>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
