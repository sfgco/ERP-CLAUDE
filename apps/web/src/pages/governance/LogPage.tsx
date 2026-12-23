import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, get } from '@/lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useGovMeta } from './_data';
import { GovNumber, ReaderOnly, When, reason } from './_ui';
import { useExportResources } from '@/lib/exportResources';

/** «السجل» [GOV §1.11; plan §14]: every task, notice, note and corrective action — search and export (Excel, PDF). */
interface LogRow {
  type: 'task' | 'notice' | 'note' | 'action';
  typeAr: string;
  id: string;
  number: string;
  title: string;
  departmentNameAr: string;
  people: string;
  stateAr: string;
  late: boolean;
  at: string;
  due: string | null;
  byName: string;
  link: string;
  lastEventAr: string;
  lastEventAt: string | null;
}
const TYPES = ['task', 'notice', 'note', 'action'] as const;
const RESOURCE = { task: 'gov.tasks', notice: 'gov.notices', note: 'gov.notes', action: 'gov.actions', target: 'gov.targets' } as const;
type ExportKey = keyof typeof RESOURCE;

export function GovLogPage() {
  const { t } = useTranslation();
  const meta = useGovMeta();
  const [sp, setSp] = useSearchParams();
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n, { replace: true });
  };
  const [text, setText] = useState(sp.get('q') ?? '');
  const [exportKind, setExportKind] = useState<ExportKey>((sp.get('type') as ExportKey) || 'task');
  const [error, setError] = useState('');
  // A refused download's message goes once the filters or the register change (owner's walk 2026-12-09, point 4).
  useEffect(() => setError(''), [exportKind, sp]);
  const page = Number(sp.get('page') ?? 1);
  const params = new URLSearchParams(sp);
  params.set('limit', '25');
  const q = useQuery({ queryKey: ['governance', 'log', params.toString()], queryFn: () => get<{ items: LogRow[]; total: number; counts: Record<string, number> }>(`/governance/log?${params.toString()}`) });
  const resources = useExportResources<{ resource: string; fields: { key: string }[] }>();
  const download = async (format: 'xlsx' | 'pdf') => {
    const resource = RESOURCE[exportKind];
    const fields = resources.data?.items.find((r) => r.resource === resource)?.fields.map((f) => f.key) ?? [];
    const filters = Object.fromEntries(['q', 'departmentId', 'userId', 'from', 'to', 'late', 'open'].map((k) => [k, sp.get(k) ?? '']).filter(([, v]) => v));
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
    <ReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('gov.log.title')} subtitle={t('gov.log.subtitle')} />
        <Card>
          {/* On a phone the filters fold behind the filter button; the export row stays in the card (DECISIONS §46 M1, M8). */}
          <FilterBar
            className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6"
            active={activeFilterCount(sp)}
            onClear={() => {
              setText('');
              setSp({}, { replace: true });
            }}
          >
            <Field label={t('gov.hub.search')}>
              <Input value={text} placeholder={t('gov.log.searchHint')} onChange={(e) => setText(e.target.value)} onBlur={() => set('q', text.trim())} onKeyDown={(e) => e.key === 'Enter' && set('q', text.trim())} />
            </Field>
            <Field label={t('gov.log.type')}>
              <Select value={sp.get('type') ?? ''} onChange={(e) => set('type', e.target.value)}>
                <option value="">{t('gov.common.all')}</option>
                {TYPES.map((x) => (
                  <option key={x} value={x}>
                    {t(`gov.log.types.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('gov.hub.department')}>
              <Select value={sp.get('departmentId') ?? ''} onChange={(e) => set('departmentId', e.target.value)}>
                <option value="">{t('gov.common.all')}</option>
                {(meta.data?.departments ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('gov.hub.from')}>
              <Input type="date" value={sp.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} />
            </Field>
            <Field label={t('gov.hub.to')}>
              <Input type="date" value={sp.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} />
            </Field>
            <div className="flex flex-col justify-end gap-1">
              {(['open', 'late'] as const).map((k) => (
                <label key={k} className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={sp.get(k) === 'true'} onChange={(e) => set(k, e.target.checked ? 'true' : '')} />
                  {t(`gov.log.${k}`)}
                </label>
              ))}
            </div>
          </FilterBar>
          <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3 max-md:mt-0 max-md:border-t-0 max-md:pt-0">
            <Field label={t('gov.log.exportWhat')}>
              <Select value={exportKind} onChange={(e) => setExportKind(e.target.value as ExportKey)}>
                {(Object.keys(RESOURCE) as ExportKey[]).map((k) => (
                  <option key={k} value={k}>
                    {t(`gov.log.exports.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Button variant="secondary" onClick={() => void download('xlsx')} disabled={!resources.data}>
              {t('gov.hub.excel')}
            </Button>
            <Button variant="secondary" onClick={() => void download('pdf')} disabled={!resources.data}>
              {t('gov.hub.pdf')}
            </Button>
          </div>
          {error && <Alert kind="error">{error}</Alert>}
        </Card>
        {q.data && (
          <div className="flex flex-wrap gap-2">
            {TYPES.map((x) => (
              <button key={x} type="button" className="min-h-11 rounded-md border border-slate-200 bg-white px-3 text-sm" onClick={() => set('type', sp.get('type') === x ? '' : x)}>
                {t(`gov.log.types.${x}`)} <span className="ms-1 font-semibold">{q.data.counts[x] ?? 0}</span>
              </button>
            ))}
          </div>
        )}
        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data?.items.length ? (
          <EmptyState title={t('gov.log.empty')} />
        ) : (
          <Card>
            {/* On a phone: the type, the number, the title, the department and the state (DECISIONS §46 M8). */}
            <Table primary={[0, 1, 2, 3, 5]} head={[t('gov.log.type'), t('gov.log.number'), t('gov.log.titleCol'), t('gov.hub.department'), t('gov.log.people'), t('gov.log.state'), t('gov.log.at'), t('gov.log.lastEvent')]}>
              {q.data.items.map((r) => (
                <tr key={`${r.type}-${r.id}`}>
                  <Td>{r.typeAr}</Td>
                  <Td>
                    <GovNumber value={r.number} to={r.link} />
                  </Td>
                  <Td className="min-w-48">
                    <Link className="hover:underline" to={r.link}>
                      {r.title}
                    </Link>
                  </Td>
                  <Td>{r.departmentNameAr || '—'}</Td>
                  <Td>{r.people || '—'}</Td>
                  <Td>{r.late ? <Badge tone="red">{r.stateAr}</Badge> : r.stateAr}</Td>
                  <Td>
                    <When at={r.at} />
                  </Td>
                  <Td>
                    {r.lastEventAr || '—'}
                    {r.lastEventAt && (
                      <span className="block text-xs text-slate-500">
                        <When at={r.lastEventAt} />
                      </span>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
              <span>{t('gov.common.total', { n: q.data.total })}</span>
              <span className="flex gap-2">
                <Button variant="secondary" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>
                  {t('gov.log.prev')}
                </Button>
                <Button variant="secondary" disabled={page * 25 >= q.data.total} onClick={() => set('page', String(page + 1))}>
                  {t('gov.log.next')}
                </Button>
              </span>
            </div>
          </Card>
        )}
      </div>
    </ReaderOnly>
  );
}
