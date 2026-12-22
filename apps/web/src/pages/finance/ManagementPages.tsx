import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FIN_ALL_REPORT_ORDER, FIN_LEDGER_EXPORT_SHEETS } from '@eayni/shared';
import { api, get, post } from '@/lib/api';
import { riyadhToday, startOfRiyadhWeek } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, cx, DateInput, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { DashboardFreshness, KpiDelta } from '@/shared/ui/KpiDelta';
import { finError, qs, useFinMeta, type FinArchiveList, type FinDashboard, type FinDashboardCard, type FinLedgerExportRow } from './_data';
import { Money, SheetLabel, TAP, TAP_LINE, TAP_ROW } from './_ui';
import { useExportResources } from '@/lib/exportResources';
import { StaleCard } from '@/shared/ui/StaleCard';

/**
 * «لوحة التحكم المالية», «التقارير المالية», «الأرشيف الإلكتروني» and the export file for the accounting program
 * [FIN §2, §9, §13, §14.1, §14.8, §14.9; DECISIONS §29 Q1, Q16, Q18]. The server decides what each role receives.
 */
const LIMIT = 30;
const monthStart = () => `${riyadhToday().slice(0, 7)}-01`;
const yearStart = () => `${riyadhToday().slice(0, 4)}-01-01`;

function useParamsState() {
  const [sp, setSp] = useSearchParams();
  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('page' in changes)) next.delete('page');
    setSp(next, { replace: true });
  };
  return { sp, set };
}

// ---- «لوحة التحكم المالية» [FIN §2] ----------------------------------------------------------------------------
function DashCard({ card, window }: { card: FinDashboardCard; window: FinDashboard['comparison'] }) {
  const { t } = useTranslation();
  const body = (
    <>
      <div className="text-sm font-medium text-slate-700">{card.labelAr}</div>
      {card.count !== null && <div className="tabular mt-1 text-2xl font-semibold text-slate-900">{card.count}</div>}
      {card.amountHalalas !== null && (
        <div className="mt-1 text-sm">
          <Money halalas={card.amountHalalas} strong />
        </div>
      )}
      {card.count === null && card.amountHalalas === null && !card.parts && <div className="mt-1 text-sm text-slate-500">{card.code === 'reports' ? t('fin.dash.reportsHint') : t('fin.dash.noData')}</div>}
      <KpiDelta compare={card.compare} value={card.amountHalalas ?? card.count} snapshot={card.snapshot} window={window} />
    </>
  );
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      {card.link ? (
        <Link to={card.link} className="block rounded hover:bg-slate-50" aria-label={`${card.labelAr} — ${t('fin.dash.open')}`}>
          {body}
        </Link>
      ) : (
        body
      )}
      {card.parts && (
        <ul className="mt-2 space-y-1 text-sm">
          {card.parts.map((p) => {
            const line = (
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-600">
                  {p.labelAr}
                  {p.count !== null && <span className="tabular ms-1 text-slate-500">({p.count})</span>}
                </span>
                {p.amountHalalas === null && p.count === null ? <span className="text-slate-500">{t('fin.dash.noData')}</span> : <Money halalas={p.amountHalalas} />}
              </span>
            );
            return (
              <li key={p.labelAr}>
                {p.link ? (
                  <Link to={p.link} className={cx('block rounded hover:bg-slate-50', TAP_LINE)}>
                    {line}
                  </Link>
                ) : (
                  line
                )}
              </li>
            );
          })}
        </ul>
      )}
      {card.noteAr && <p className="mt-2 text-xs text-slate-500">{card.noteAr}</p>}
    </div>
  );
}

export function FinDashboardPage() {
  const { t } = useTranslation();
  const { sp, set } = useParamsState();
  const params = { from: sp.get('from'), to: sp.get('to'), department: sp.get('department') };
  const q = useQuery({ queryKey: ['finance', 'dashboard', params], queryFn: () => get<FinDashboard>(`/finance/dashboard${qs(params)}`, { cache: 'no-store' }) });
  const d = q.data;
  const quick = (from: string) => set({ from, to: riyadhToday() });
  return (
    <>
      <PageHeader
        title={t('fin.dash.title')}
        subtitle={d?.side === 'department' ? t('fin.dash.subtitleDepartment') : t('fin.dash.subtitle')}
        actions={<DashboardFreshness computedAt={d?.computedAt} fetching={q.isFetching} onRefresh={() => void q.refetch()} />}
      />
      <StaleCard department="finance" />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !d ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <Card>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
              <Field label={t('fin.dash.from')}>
                <DateInput value={d.from} onChange={(e) => set({ from: e.target.value })} />
              </Field>
              <Field label={t('fin.dash.to')}>
                <DateInput value={d.to} onChange={(e) => set({ to: e.target.value })} />
              </Field>
              {d.side === 'finance' && (
                <Field label={t('fin.fields.department')}>
                  <Select value={d.department} onChange={(e) => set({ department: e.target.value })}>
                    <option value="">{t('fin.dash.allDepartments')}</option>
                    {d.departments.map((x) => (
                      <option key={x.code} value={x.code}>
                        {x.nameAr}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <div className="col-span-2 flex flex-wrap items-end gap-2 lg:col-span-3">
                <Button variant="secondary" onClick={() => quick(riyadhToday(startOfRiyadhWeek()))}>
                  {t('fin.dash.week')}
                </Button>
                <Button variant="secondary" onClick={() => quick(monthStart())}>
                  {t('fin.dash.month')}
                </Button>
                <Button variant="secondary" onClick={() => quick(yearStart())}>
                  {t('fin.dash.year')}
                </Button>
              </div>
            </div>
            {d.side === 'finance' && <p className="mt-3 text-xs text-slate-500">{t('fin.dash.periodNote')}</p>}
            {d.side === 'department' && d.departments.length > 0 && <p className="mt-3 text-xs text-slate-500">{d.departments.map((x) => x.nameAr).join(t('common.listSeparator'))}</p>}
          </Card>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {d.cards.map((c) => (
              <DashCard key={c.code} card={c} window={d.comparison} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

// ---- «التقارير المالية» [FIN §9] on the core export builder -----------------------------------------------------
interface Preview {
  header: string[];
  columns: { key: string; labelAr: string; kind?: string }[];
  rows: unknown[][];
  total: number;
}
export function FinReportsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const meta = useFinMeta();
  const { formatDate } = usePrefs();
  const { sp, set } = useParamsState();
  const f = { from: sp.get('from') ?? monthStart(), to: sp.get('to') ?? riyadhToday(), department: sp.get('department') ?? '', project: sp.get('project') ?? '', supplier: sp.get('supplier') ?? '', customer: sp.get('customer') ?? '' };
  const resources = useExportResources<{ resource: string; labelAr: string; fields: { key: string; labelAr: string }[] }>();
  // In the order of the spec's list, whatever order the server registered them in; only those the caller may export.
  const available = useMemo(() => FIN_ALL_REPORT_ORDER.map((code) => (resources.data?.items ?? []).find((x) => x.resource === code)).filter((x) => !!x), [resources.data]);
  const code = sp.get('report') ?? available[0]?.resource;
  const current = available.find((r) => r.resource === code) ?? available[0];
  const revenueSide = !!current && (current.resource.startsWith('fin.invoices') || ['fin.report.revenue', 'fin.report.outgoing', 'fin.report.collection', 'fin.report.customers', 'fin.report.ageing'].includes(current.resource));
  const [fields, setFields] = useState<string[]>([]);
  useEffect(() => setFields(current?.fields.map((x) => x.key) ?? []), [current]);
  const body = (format: 'preview' | 'xlsx' | 'pdf') => ({ resource: current!.resource, fields, filters: Object.fromEntries(Object.entries(f).filter(([, v]) => v)), format, limit: 5000 });
  const preview = useMutation({ mutationFn: () => api<Preview>('/export', { method: 'POST', body: body('preview') }), onError: (e) => toast(finError(e), 'error') });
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
    onError: (e) => toast(finError(e), 'error'),
  });
  useEffect(() => preview.reset(), [code, sp]); // eslint-disable-line react-hooks/exhaustive-deps
  const cell = (v: unknown, kind?: string) => {
    if (v === null || v === undefined || v === '') return '—';
    if (kind === 'date') return formatDate(v as string);
    if (kind === 'money' && typeof v === 'number') return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return String(v);
  };
  const departments = meta.data?.reader ? (meta.data?.allDepartments ?? []) : (meta.data?.departments ?? []).filter((x) => x.manager);
  return (
    <>
      <PageHeader title={t('fin.reports.title')} subtitle={t('fin.reports.subtitle')} />
      {resources.isError ? (
        <QueryError error={resources.error} onRetry={() => resources.refetch()} />
      ) : !resources.data ? (
        <Spinner />
      ) : !current ? (
        <EmptyState title={t('fin.reports.none')} />
      ) : (
        <div className="space-y-4">
          <Card>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-7">
              <Field label={t('fin.reports.report')}>
                <Select value={current.resource} onChange={(e) => set({ report: e.target.value })}>
                  {available.map((r) => (
                    <option key={r!.resource} value={r!.resource}>
                      {r!.labelAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('fin.reports.from')}>
                <DateInput value={f.from} onChange={(e) => set({ from: e.target.value })} />
              </Field>
              <Field label={t('fin.reports.to')}>
                <DateInput value={f.to} onChange={(e) => set({ to: e.target.value })} />
              </Field>
              <Field label={t('fin.reports.department')}>
                <Select value={f.department} onChange={(e) => set({ department: e.target.value })}>
                  <option value="">{t('fin.reports.allDepartments')}</option>
                  {departments.map((x) => (
                    <option key={x.code} value={x.code}>
                      {x.nameAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('fin.reports.project')}>
                <Input key={f.project} defaultValue={f.project} placeholder={t('fin.reports.containsHint')} onBlur={(e) => set({ project: e.target.value.trim() })} />
              </Field>
              <Field label={t('fin.reports.supplier')}>
                <Input key={f.supplier} defaultValue={f.supplier} placeholder={t('fin.reports.containsHint')} onBlur={(e) => set({ supplier: e.target.value.trim() })} />
              </Field>
              <Field label={t('fin.reports.customer')}>
                <Input key={f.customer} defaultValue={f.customer} placeholder={t('fin.reports.containsHint')} onBlur={(e) => set({ customer: e.target.value.trim() })} />
              </Field>
            </div>
            {revenueSide && <p className="mt-2 text-xs text-slate-500">{t('fin.reports.revenueSideHint')}</p>}
            {!meta.data?.reader && !revenueSide && <p className="mt-2 text-xs text-slate-500">{t('fin.reports.ownDepartment')}</p>}
            <fieldset className="mt-3">
              <legend className="mb-1 text-xs text-slate-600">{t('fin.reports.fields')}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {current.fields.map((x) => (
                  <label key={x.key} className={`flex items-center gap-1 text-sm ${TAP_ROW}`}>
                    <input type="checkbox" checked={fields.includes(x.key)} onChange={(e) => setFields(e.target.checked ? [...fields, x.key] : fields.filter((k) => k !== x.key))} />
                    {x.labelAr}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button loading={preview.isPending} disabled={!fields.length} onClick={() => preview.mutate()}>
                {t('fin.reports.preview')}
              </Button>
              <Button variant="secondary" loading={download.isPending} disabled={!fields.length} onClick={() => download.mutate('xlsx')}>
                {t('fin.reports.excel')}
              </Button>
              <Button variant="secondary" disabled={!fields.length} onClick={() => download.mutate('pdf')}>
                {t('fin.reports.pdf')}
              </Button>
            </div>
          </Card>
          {preview.data && (
            <Card title={t('fin.reports.rows', { n: preview.data.total })}>
              {preview.data.total === 0 ? (
                <EmptyState title={t('fin.reports.empty')} />
              ) : (
                <Table head={preview.data.header}>
                  {preview.data.rows.map((r, i) => (
                    <tr key={i}>
                      {r.map((v, j) => (
                        <Td key={j} className={preview.data!.columns[j]?.kind === 'money' ? 'tabular' : undefined}>
                          {cell(v, preview.data!.columns[j]?.kind)}
                        </Td>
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

// ---- «الأرشيف الإلكتروني» [FIN §13, §14.9] ----------------------------------------------------------------------
const monthEnd = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
export function FinArchivePage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const { sp, set } = useParamsState();
  const page = Number(sp.get('page') ?? '1') || 1;
  const params = { department: sp.get('department'), kind: sp.get('kind'), from: sp.get('from'), to: sp.get('to'), q: sp.get('q'), page, limit: LIMIT };
  const q = useQuery({ queryKey: ['finance', 'archive', params], queryFn: () => get<FinArchiveList>(`/finance/archive${qs(params)}`) });
  const [term, setTerm] = useState(sp.get('q') ?? '');
  const d = q.data;
  const pages = Math.max(1, Math.ceil((d?.total ?? 0) / LIMIT));
  // The month box is filled only while the period is exactly one month.
  const month = params.from && params.to && params.from.endsWith('-01') && params.to === monthEnd(params.from.slice(0, 7)) ? params.from.slice(0, 7) : '';
  return (
    <>
      <PageHeader title={t('fin.archive.title')} subtitle={t('fin.archive.subtitle')} />
      {d && <p className="mb-3 text-xs text-slate-600">{d.retentionYears ? t('fin.archive.retention', { n: d.retentionYears }) : t('fin.archive.retentionUnset')}</p>}
      {d?.truncated && (
        <div className="mb-3">
          <Alert kind="warning">{t('fin.archive.truncated')}</Alert>
        </div>
      )}
      <Card>
        <FilterBar
          as="form"
          className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-6"
          active={activeFilterCount(sp)}
          onClear={() => {
            setTerm('');
            set({ department: '', kind: '', from: '', to: '', q: '' });
          }}
          onSubmit={(e) => {
            e.preventDefault();
            set({ q: term.trim() });
          }}
        >
          <Input className="col-span-2" placeholder={t('fin.archive.search')} value={term} onChange={(e) => setTerm(e.target.value)} />
          <Select value={sp.get('department') ?? ''} onChange={(e) => set({ department: e.target.value })} aria-label={t('fin.fields.department')}>
            <option value="">{t('fin.archive.allDepartments')}</option>
            {(d?.departments ?? []).map((x) => (
              <option key={x.code} value={x.code}>
                {x.nameAr}
              </option>
            ))}
          </Select>
          <Select value={sp.get('kind') ?? ''} onChange={(e) => set({ kind: e.target.value })} aria-label={t('fin.archive.document')}>
            <option value="">{t('fin.archive.allKinds')}</option>
            {(d?.kinds ?? []).map((x) => (
              <option key={x.code} value={x.code}>
                {x.labelAr}
              </option>
            ))}
          </Select>
          <SheetLabel label={t('fin.archive.month')}>
            <DateInput type="month" aria-label={t('fin.archive.month')} value={month} onChange={(e) => set(e.target.value ? { from: `${e.target.value}-01`, to: monthEnd(e.target.value) } : { from: '', to: '' })} />
          </SheetLabel>
          <div className="col-span-2 grid grid-cols-2 gap-2 lg:col-span-1">
            <SheetLabel label={t('fin.archive.from')}>
              <DateInput aria-label={t('fin.archive.from')} value={sp.get('from') ?? ''} onChange={(e) => set({ from: e.target.value })} />
            </SheetLabel>
            <SheetLabel label={t('fin.archive.to')}>
              <DateInput aria-label={t('fin.archive.to')} value={sp.get('to') ?? ''} onChange={(e) => set({ to: e.target.value })} />
            </SheetLabel>
          </div>
        </FilterBar>
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : !d ? (
          <Spinner />
        ) : d.items.length === 0 ? (
          <EmptyState title={t('fin.archive.empty')} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {d.items.map((x) => (
              <li key={`${x.kind}:${x.attachmentId}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={x.kind === 'payment_proof' ? 'green' : x.kind === 'statement' ? 'blue' : x.kind === 'party_document' ? 'amber' : 'slate'}>{x.kindAr}</Badge>
                    <span className="font-medium text-slate-900">{x.docAr}</span>
                    {x.number && (
                      <Link to={x.link} className={cx('tabular text-sm text-brand-700 hover:underline', TAP)} dir="ltr">
                        {x.number}
                      </Link>
                    )}
                    {!x.number && (
                      <Link to={x.link} className={cx('text-sm text-brand-700 hover:underline', TAP)}>
                        {t('fin.archive.record')}
                      </Link>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-600">
                    <span>{formatDate(x.day)}</span>
                    {x.departmentAr && <span>{x.departmentAr}</span>}
                    {x.payeeName && <span>{x.payeeName}</span>}
                    {x.supplierInvoiceNumber && <span dir="ltr">{x.supplierInvoiceNumber}</span>}
                    <span className="truncate" dir="auto">
                      {x.fileName}
                    </span>
                  </div>
                </div>
                <Button variant="secondary" onClick={() => downloadAttachment(x.attachmentId)}>
                  {t('fin.archive.open')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {pages > 1 && (
          <div className="mt-3 flex items-center justify-between text-sm">
            <Button variant="secondary" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>
              {t('common.prev')}
            </Button>
            <span>{t('common.page', { page, pages })}</span>
            <Button variant="secondary" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>
              {t('common.next')}
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}

// ---- «ملف التصدير للبرنامج المحاسبي» [DECISIONS §29 Q1] ----------------------------------------------------------
export function FinLedgerExportsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const { formatDate, formatDateTime } = usePrefs();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(riyadhToday());
  const [note, setNote] = useState('');
  const list = useQuery({ queryKey: ['finance', 'ledger-exports'], queryFn: () => get<{ items: FinLedgerExportRow[]; total: number }>(`/finance/ledger-exports${qs({ page: 1, limit: 50 })}`) });
  const pending = useQuery({
    queryKey: ['finance', 'ledger-exports', 'preview', from, to],
    queryFn: () => get<{ expenseCount: number; paymentCount: number; approvedHalalas: number; revenueCount: number; receiptCount: number }>(`/finance/ledger-exports/preview${qs({ from, to })}`),
    enabled: !!from && !!to && from <= to,
    retry: false,
  });
  const create = useMutation({
    mutationFn: () => post<FinLedgerExportRow>('/finance/ledger-exports', { from, to, ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: (e) => {
      toast(t('fin.ledgerExport.created', { number: e.number }));
      setNote('');
      void qc.invalidateQueries({ queryKey: ['finance', 'ledger-exports'] });
    },
    onError: (e) => toast(finError(e), 'error'),
  });
  const download = useMutation({
    mutationFn: async (x: { row: FinLedgerExportRow; format: 'xlsx' | 'csv'; sheet?: (typeof FIN_LEDGER_EXPORT_SHEETS)[number] }) => {
      const res = await api<Response>(`/finance/ledger-exports/${x.row._id}/file${qs({ format: x.format, sheet: x.sheet })}`, { raw: true });
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = x.format === 'xlsx' ? `${x.row.number}.xlsx` : `${x.row.number}-${x.sheet}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onError: (e) => toast(finError(e), 'error'),
  });
  const nothing = pending.data && pending.data.expenseCount === 0 && pending.data.paymentCount === 0 && pending.data.revenueCount === 0 && pending.data.receiptCount === 0;
  return (
    <>
      <PageHeader title={t('fin.ledgerExport.title')} subtitle={t('fin.ledgerExport.subtitle')} />
      <div className="space-y-4">
        <Card title={t('fin.ledgerExport.new')}>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Field label={t('fin.ledgerExport.from')}>
              <DateInput value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label={t('fin.ledgerExport.to')}>
              <DateInput value={to} max={riyadhToday()} onChange={(e) => setTo(e.target.value)} />
            </Field>
            <div className="col-span-2">
              <Field label={t('fin.ledgerExport.note')}>
                <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
              </Field>
            </div>
          </div>
          <div className="mt-3 space-y-2">
            {pending.isError ? (
              <Alert kind="error">{finError(pending.error)}</Alert>
            ) : pending.data ? (
              <p className={cx('text-sm', nothing ? 'text-slate-500' : 'text-slate-800')}>{nothing ? t('fin.ledgerExport.nothing') : t('fin.ledgerExport.pendingAll', { expenses: pending.data.expenseCount, payments: pending.data.paymentCount, revenue: pending.data.revenueCount, receipts: pending.data.receiptCount })}</p>
            ) : null}
            <Button loading={create.isPending} disabled={!pending.data || !!nothing} onClick={() => create.mutate()}>
              {t('fin.ledgerExport.create')}
            </Button>
            <p className="text-xs text-slate-500">{t('fin.ledgerExport.codesHint')}</p>
          </div>
        </Card>
        <Card>
          {list.isError ? (
            <QueryError error={list.error} onRetry={() => list.refetch()} />
          ) : !list.data ? (
            <Spinner />
          ) : list.data.items.length === 0 ? (
            <EmptyState title={t('fin.ledgerExport.empty')} />
          ) : (
            <ul className="divide-y divide-slate-100">
              {list.data.items.map((x) => (
                <li key={x._id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="tabular font-medium text-slate-900" dir="ltr">
                        {x.number}
                      </span>
                      <span className="ms-2 text-sm text-slate-600">
                        {t('fin.ledgerExport.period')}: {formatDate(x.from)} – {formatDate(x.to)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" onClick={() => download.mutate({ row: x, format: 'xlsx' })}>
                        {t('fin.ledgerExport.excel')}
                      </Button>
                      {FIN_LEDGER_EXPORT_SHEETS.map((sheet) => (
                        <Button key={sheet} variant="secondary" onClick={() => download.mutate({ row: x, format: 'csv', sheet })}>
                          {t(`fin.ledgerExport.csv.${sheet}`)}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span>
                      {t('fin.ledgerExport.expenses')}: <span className="tabular">{x.expenseCount}</span>
                    </span>
                    <span>
                      {t('fin.ledgerExport.payments')}: <span className="tabular">{x.paymentCount}</span>
                    </span>
                    <span>
                      {t('fin.ledgerExport.approved')}: <Money halalas={x.approvedHalalas} />
                    </span>
                    <span>
                      {t('fin.ledgerExport.paid')}: <Money halalas={x.paidHalalas} />
                    </span>
                    <span>
                      {t('fin.ledgerExport.revenueDocs')}: <span className="tabular">{x.revenueCount}</span>
                    </span>
                    <span>
                      {t('fin.ledgerExport.revenue')}: <Money halalas={x.revenueHalalas} />
                    </span>
                    <span>
                      {t('fin.ledgerExport.receipts')}: <span className="tabular">{x.receiptCount}</span>
                    </span>
                    <span>
                      {t('fin.ledgerExport.received')}: <Money halalas={x.receivedHalalas} />
                    </span>
                    {x.reversedHalalas > 0 && (
                      <span>
                        {t('fin.ledgerExport.reversed')}: <Money halalas={x.reversedHalalas} />
                      </span>
                    )}
                    <span>
                      {t('fin.ledgerExport.by')}: {x.byName}
                    </span>
                    <span>{formatDateTime(x.at)}</span>
                  </div>
                  {x.note && <p className="mt-1 text-sm text-slate-700">{x.note}</p>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
