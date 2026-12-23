import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { IT_EVENT_AR, type ItActionDescriptor } from '@eayni/shared';
import { get, patch, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { Attachments, FilesInput, Row, SourceLog, type Picked } from '../procurement/_ui';
import { STATUS_TONE, query, supportPath, useItMeta, type ItFull, type ItList, type ItRow } from './_data';
import { FILTER_CARD, TAP, TAP_ROW } from './_ui';

const FILTERS = ['source', 'status', 'priority', 'type', 'assigneeUserId', 'open', 'late', 'unassigned', 'mine', 'q'] as const;

function Badges({ r }: { r: Pick<ItRow, 'status' | 'statusAr' | 'priority' | 'priorityAr' | 'late'> }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap gap-1">
      {r.priority && r.priority !== 'medium' && <Badge tone={r.priority === 'urgent' ? 'red' : r.priority === 'high' ? 'amber' : 'slate'}>{r.priorityAr}</Badge>}
      <Badge tone={STATUS_TONE[r.status]}>{r.statusAr}</Badge>
      {r.late && <Badge tone="red">{t('it.support.late')}</Badge>}
    </span>
  );
}

/**
 * «طلبات الدعم الفني» [IT §7.1; DECISIONS §32 Q1–Q4]: one inbox over the employees' tickets to IT, Customer Service's
 * transfers to IT and the IT step of an end of service — each under its own number, with IT §7.1's four words beside the
 * source's own state.
 */
export function ItSupportPage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const meta = useItMeta();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const filters = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? ''])) as Record<(typeof FILTERS)[number], string>;
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
    setPage(1);
  };
  const clearFilters = () => {
    setParams(new URLSearchParams(), { replace: true });
    setPage(1);
  };
  const q = useQuery({
    queryKey: ['it', 'support', filters, page],
    queryFn: () => get<ItList>(`/it/support${query({ ...filters, page, limit: 25 })}`),
    enabled: !!meta.data?.reader,
    refetchInterval: 60_000,
  });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  const m = meta.data!;
  if (!m.reader) return <EmptyState title={t('it.support.noReach')} />;
  return (
    <>
      <PageHeader title={t('it.support.title')} subtitle={t('it.support.subtitle')} />
      {q.data && (
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {m.statuses.map((s) => (
            <button key={s.code} type="button" onClick={() => set('status', filters.status === s.code ? '' : s.code)} className={`min-h-11 rounded-lg border px-3 py-2 text-start ${filters.status === s.code ? 'border-brand-500 bg-brand-50' : 'border-slate-200 bg-white'}`}>
              <div className="text-xs text-slate-500">{s.labelAr}</div>
              <div className="tabular text-lg font-semibold text-slate-900">{q.data.counts[s.code] ?? 0}</div>
            </button>
          ))}
          <button type="button" onClick={() => set('late', filters.late ? '' : 'true')} className={`min-h-11 rounded-lg border px-3 py-2 text-start ${filters.late ? 'border-red-500 bg-red-50' : 'border-slate-200 bg-white'}`}>
            <div className="text-xs text-slate-500">{t('it.support.late')}</div>
            <div className="tabular text-lg font-semibold text-red-700">{q.data.counts.late ?? 0}</div>
          </button>
          <button type="button" onClick={() => set('unassigned', filters.unassigned ? '' : 'true')} className={`min-h-11 rounded-lg border px-3 py-2 text-start ${filters.unassigned ? 'border-brand-500 bg-brand-50' : 'border-slate-200 bg-white'}`}>
            <div className="text-xs text-slate-500">{t('it.support.only.unassigned')}</div>
            <div className="tabular text-lg font-semibold text-slate-900">{q.data.counts.unassigned ?? 0}</div>
          </button>
        </div>
      )}
      {q.data && !q.data.targetsSet && <Alert kind="info">{t('it.support.noTargets')}</Alert>}
      {/* On a phone the filters fold behind one filter button [DECISIONS §46 M1, M2, M7]; from `md` up the card as it was. */}
      <Card className={FILTER_CARD}>
        <FilterBar active={activeFilterCount(filters)} onClear={clearFilters}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <Input placeholder={t('it.support.search')} value={filters.q} onChange={(e) => set('q', e.target.value)} />
          <Select value={filters.source} onChange={(e) => set('source', e.target.value)} aria-label={t('it.fields.source')}>
            <option value="">{t('it.support.allSources')}</option>
            {m.sources.map((s) => (
              <option key={s.code} value={s.code}>
                {s.labelAr}
              </option>
            ))}
          </Select>
          <Select value={filters.type} onChange={(e) => set('type', e.target.value)} aria-label={t('it.fields.type')}>
            <option value="">{t('it.support.allTypes')}</option>
            {m.types.map((s) => (
              <option key={s.code} value={s.code}>
                {s.labelAr}
              </option>
            ))}
          </Select>
          <Select value={filters.priority} onChange={(e) => set('priority', e.target.value)} aria-label={t('it.fields.priority')}>
            <option value="">{t('it.support.allPriorities')}</option>
            {m.priorities.map((p) => (
              <option key={p.code} value={p.code}>
                {p.labelAr}
              </option>
            ))}
          </Select>
          <Select value={filters.assigneeUserId} onChange={(e) => set('assigneeUserId', e.target.value)} aria-label={t('it.fields.assignee')}>
            <option value="">{t('it.support.anyAssignee')}</option>
            {m.people.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.fullNameAr}
              </option>
            ))}
          </Select>
        </div>
        <div className="mt-2 flex flex-wrap gap-2 text-sm">
          {(['open', 'mine'] as const).map((k) => (
            <label key={k} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3">
              <input type="checkbox" checked={filters[k] === 'true'} onChange={(e) => set(k, e.target.checked ? 'true' : '')} />
              {t(`it.support.only.${k}`)}
            </label>
          ))}
        </div>
        </FilterBar>
      </Card>
      <div className="mt-4">
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading || !q.data ? (
          <Spinner />
        ) : !q.data.items.length ? (
          <EmptyState title={t('it.support.empty')} />
        ) : (
          <>
            <p className="mb-2 text-sm text-slate-600">{t('it.support.total', { n: q.data.total })}</p>
            <ul className="space-y-2 md:hidden">
              {q.data.items.map((r) => (
                <li key={`${r.sourceType}:${r.sourceId}`}>
                  <Link to={supportPath(r)} className="block rounded-lg border border-slate-200 bg-white p-3 hover:bg-slate-50">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-sm" dir="ltr">
                        {r.number}
                      </span>
                      <Badges r={r} />
                    </div>
                    <div className="mt-1 text-sm font-medium text-slate-900">{r.title}</div>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
                      <span>{r.sourceAr}</span>
                      {r.typeAr && <span>{r.typeAr}</span>}
                      <span>{r.requesterName}</span>
                      <span>{r.assigneeName || t('it.support.unassigned')}</span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table head={[t('it.fields.number'), t('it.fields.title'), t('it.fields.type'), t('it.fields.requester'), t('it.fields.createdAt'), t('it.fields.assignee'), t('common.status')]}>
                {q.data.items.map((r) => (
                  <tr key={`${r.sourceType}:${r.sourceId}`} className="hover:bg-slate-50">
                    <Td>
                      <Link to={supportPath(r)} className="font-mono text-brand-700 hover:underline" dir="ltr">
                        {r.number}
                      </Link>
                      <div className="text-xs text-slate-500">{r.sourceAr}</div>
                    </Td>
                    <Td>{r.title}</Td>
                    <Td>{r.typeAr || '—'}</Td>
                    <Td>
                      {r.requesterName}
                      {r.departmentAr && <div className="text-xs text-slate-500">{r.departmentAr}</div>}
                    </Td>
                    <Td>{formatDateTime(r.createdAt)}</Td>
                    <Td>{r.assigneeName || '—'}</Td>
                    <Td>
                      <Badges r={r} />
                      <div className="mt-0.5 text-xs text-slate-500">{r.stateAr}</div>
                    </Td>
                  </tr>
                ))}
              </Table>
            </div>
            {q.data.total > q.data.limit && (
              <div className="mt-3 flex items-center justify-between text-sm">
                <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  {t('common.prev')}
                </Button>
                <span>{t('common.page', { page, pages: Math.ceil(q.data.total / q.data.limit) })}</span>
                <Button variant="secondary" disabled={page * q.data.limit >= q.data.total} onClick={() => setPage(page + 1)}>
                  {t('common.next')}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

/**
 * One IT request [IT §7.1]: the source read-only (its own number, facts, files and log), IT's own file (notes, the
 * closing checklist of an end of service) and IT's steps of the source's workflow, applied through its port.
 */
export function ItSupportFilePage() {
  const { type = '', id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['it', 'file', type, id], queryFn: () => get<ItFull>(`/it/support/${type}/${id}`) });
  const [action, setAction] = useState<ItActionDescriptor | null>(null);
  const [editing, setEditing] = useState(false);
  const c = q.data;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !c) return <Spinner />;
  return (
    <>
      <PageHeader
        title={`${c.number} — ${c.title}`}
        subtitle={c.sourceAr}
        actions={
          <Link to={c.sourceLink} className={`text-sm text-brand-700 hover:underline ${TAP}`}>
            {t('it.file.openSource')}
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={t('it.file.state')}>
            <div className="flex flex-wrap items-center gap-2">
              <Badges r={c} />
              <span className="text-sm text-slate-500">{t('it.file.sourceState', { state: c.stateAr })}</span>
            </div>
            {c.dueAt && <p className={`mt-2 text-sm ${c.late ? 'text-red-700' : 'text-slate-600'}`}>{t(c.late ? 'it.file.lateSince' : 'it.file.dueAt', { at: formatDateTime(c.dueAt), rule: c.dueLabelAr })}</p>}
            {c.canEdit && (
              <div className="mt-3 flex flex-wrap gap-2">
                {!c.actions.length && <span className="text-sm text-slate-500">{t('it.file.noActions')}</span>}
                {c.actions.map((a) => (
                  <Button key={a.code} variant={a.requireReason ? 'secondary' : 'primary'} onClick={() => setAction(a)}>
                    {a.labelAr}
                  </Button>
                ))}
              </div>
            )}
          </Card>
          <Card title={t('it.file.sourceData')}>
            <Row label={t('it.fields.number')}>
              <span dir="ltr" className="font-mono">
                {c.number}
              </span>
            </Row>
            {c.typeAr && <Row label={t('it.fields.type')}>{c.typeAr}</Row>}
            {c.priorityAr && <Row label={t('it.fields.priority')}>{c.priorityAr}</Row>}
            <Row label={t('it.fields.requester')}>{c.requesterName || '—'}</Row>
            {c.departmentAr && <Row label={t('it.fields.department')}>{c.departmentAr}</Row>}
            <Row label={t('it.fields.createdAt')}>{formatDateTime(c.createdAt)}</Row>
            <Row label={t('it.fields.processingStartedAt')}>{c.processingStartedAt ? formatDateTime(c.processingStartedAt) : '—'}</Row>
            {c.resolvedAt && <Row label={t('it.fields.resolvedAt')}>{formatDateTime(c.resolvedAt)}</Row>}
            <Row label={t('it.fields.assignee')}>{c.assigneeName || t('it.support.unassigned')}</Row>
            {c.rating !== null && <Row label={t('it.fields.rating')}>{t('it.file.rating', { n: c.rating })}</Row>}
            {c.facts.map((f) => (
              <Row key={f.labelAr} label={f.labelAr}>
                <span className="whitespace-pre-wrap">{f.value}</span>
              </Row>
            ))}
          </Card>
          {!!c.attachmentIds.length && (
            <Card title={t('it.file.attachments')}>
              <Attachments ids={c.attachmentIds} />
            </Card>
          )}
          <Card title={t('it.file.sourceLog')}>
            <SourceLog items={c.sourceLog} />
          </Card>
        </div>
        <div className="space-y-4">
          {c.sourceType === 'offboarding' && <Checklist c={c} />}
          <Card title={t('it.file.itFile')} actions={c.canEdit ? <Button variant="secondary" onClick={() => setEditing(true)}>{t('actions.edit')}</Button> : undefined}>
            {c.notes ? <p className="whitespace-pre-wrap text-sm text-slate-700">{c.notes}</p> : <p className="text-sm text-slate-500">{t('it.file.noNotes')}</p>}
            <div className="mt-3 text-sm">
              <span className="text-slate-500">{t('it.file.assets')}: </span>
              {c.assets.length
                ? c.assets.map((a, i) => (
                    <span key={a._id}>
                      {i > 0 && t('common.listSeparator')}
                      <Link to={`/it/assets/${a._id}`} className={`font-mono text-brand-700 hover:underline ${TAP}`} dir="ltr">
                        {a.number}
                      </Link>
                      {a.label && <span className="text-xs text-slate-500"> {a.label}</span>}
                    </span>
                  ))
                : t('it.file.noAssets')}
            </div>
            <div className="mt-2 text-sm">
              <span className="text-slate-500">{t('it.file.systems')}: </span>
              {c.systems.length
                ? c.systems.map((x, i) => (
                    <span key={x._id}>
                      {i > 0 && t('common.listSeparator')}
                      <Link to={`/it/systems/${x._id}`} className={`text-brand-700 hover:underline ${TAP}`}>
                        {x.nameAr}
                      </Link>
                    </span>
                  ))
                : '—'}
            </div>
            <div className="mt-2 text-sm">
              <span className="text-slate-500">{t('it.file.outage')}: </span>
              {c.outage ? (
                <Link to={`/it/outages/${c.outage._id}`} className={`text-brand-700 hover:underline ${TAP}`}>
                  <span className="font-mono" dir="ltr">
                    {c.outage.number}
                  </span>{' '}
                  {c.outage.title}
                </Link>
              ) : (
                '—'
              )}
            </div>
          </Card>
          <Card title={t('it.file.itLog')}>
            {!c.log.length ? (
              <p className="text-sm text-slate-500">{t('it.file.noLog')}</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {c.log.map((e, i) => (
                  <li key={i} className="border-s-2 border-slate-200 ps-3">
                    <div className="font-medium text-slate-800">
                      {e.type === 'source_action' ? e.to : (IT_EVENT_AR[e.type] ?? e.type)}
                      {e.type === 'source_action' && e.from && <span className="ms-2 text-xs font-normal text-slate-500">{t('it.file.from', { state: e.from })}</span>}
                    </div>
                    <div className="text-xs text-slate-500">
                      {e.byName} — {formatDateTime(e.at)}
                    </div>
                    {e.note && <div className="whitespace-pre-wrap text-slate-700">{e.note}</div>}
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>
      {action && <ActionDialog c={c} action={action} onClose={() => setAction(null)} />}
      {editing && <NotesDialog c={c} onClose={() => setEditing(false)} />}
    </>
  );
}

/** «قائمة إغلاق الحسابات» [HR §3.10.6; DECISIONS §32 Q31]: every account ticked, or the note says why. */
function Checklist({ c }: { c: ItFull }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const qc = useQueryClient();
  const toast = useToast();
  const [rows, setRows] = useState(c.checklist.map((x) => ({ code: x.code, done: x.done, note: x.note })));
  const editable = c.canEdit && c.status !== 'done';
  const m = useMutation({
    mutationFn: () => patch<ItFull>(`/it/support/${c.sourceType}/${c.sourceId}`, { checklist: rows.map((r) => ({ code: r.code, done: r.done, ...(r.note.trim() ? { note: r.note.trim() } : {}) })) }),
    onSuccess: (next) => {
      qc.setQueryData(['it', 'file', c.sourceType, c.sourceId], next);
      toast(t('it.file.saved'));
    },
  });
  return (
    <Card title={t('it.file.checklist')}>
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <ul className="space-y-2">
        {c.checklist.map((x, i) => (
          <li key={x.code} className="rounded-lg border border-slate-200 p-2 text-sm">
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" disabled={!editable} checked={rows[i]?.done ?? false} onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, done: e.target.checked } : r)))} />
              <span className="font-medium">{x.labelAr}</span>
            </label>
            {editable ? (
              <Input value={rows[i]?.note ?? ''} placeholder={t('it.file.itemNote')} onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, note: e.target.value } : r)))} />
            ) : (
              x.note && <p className="text-xs text-slate-600">{x.note}</p>
            )}
            {x.at && (
              <p className="mt-1 text-xs text-slate-500">
                {x.byName} — {formatDateTime(x.at)}
              </p>
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <div className="mt-3">
          <Button variant="secondary" loading={m.isPending} onClick={() => m.mutate()}>
            {t('it.file.saveChecklist')}
          </Button>
        </div>
      )}
    </Card>
  );
}

function NotesDialog({ c, onClose }: { c: ItFull; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [notes, setNotes] = useState(c.notes);
  const [assetIds, setAssetIds] = useState<string[]>(c.assets.map((a) => a._id));
  const [search, setSearch] = useState('');
  const [systemIds, setSystemIds] = useState<string[]>(c.systems.map((x) => x._id));
  const [outageId, setOutageId] = useState(c.outage?._id ?? '');
  const systems = useQuery({ queryKey: ['it', 'systems', '', ''], queryFn: () => get<{ items: { _id: string; nameAr: string }[] }>('/it/systems') });
  const outages = useQuery({ queryKey: ['it', 'outages', ''], queryFn: () => get<{ items: { _id: string; number: string; title: string; state: string }[] }>('/it/outages') });
  const assets = useQuery({
    queryKey: ['it', 'assets', 'pick', search],
    queryFn: () => get<{ items: { _id: string; number: string; typeAr: string; holderName: string }[] }>(`/it/assets${query({ q: search, limit: 20 })}`),
  });
  const m = useMutation({
    mutationFn: () => patch<ItFull>(`/it/support/${c.sourceType}/${c.sourceId}`, { notes, assetIds, systemIds, outageId: outageId || null }),
    onSuccess: (next) => {
      qc.setQueryData(['it', 'file', c.sourceType, c.sourceId], next);
      toast(t('it.file.saved'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('it.file.itFile')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Field label={t('it.file.notes')} error={errors.notes}>
          <Textarea rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field label={t('it.file.assets')} hint={t('it.file.pickAssets')} error={errors.assetIds}>
          <Input placeholder={t('it.assets.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-sm">
            {[...c.assets.filter((a) => !(assets.data?.items ?? []).some((x) => x._id === a._id)).map((a) => ({ _id: a._id, number: a.number, typeAr: a.label, holderName: '' })), ...(assets.data?.items ?? [])].map((a) => (
              <li key={a._id}>
                <label className={`inline-flex min-h-9 items-center gap-2 ${TAP_ROW}`}>
                  <input type="checkbox" checked={assetIds.includes(a._id)} onChange={(e) => setAssetIds(e.target.checked ? [...assetIds, a._id] : assetIds.filter((x) => x !== a._id))} />
                  <span className="font-mono text-xs" dir="ltr">
                    {a.number}
                  </span>
                  <span>{a.typeAr}</span>
                  {a.holderName && <span className="text-xs text-slate-500">({a.holderName})</span>}
                </label>
              </li>
            ))}
          </ul>
        </Field>
        <Field label={t('it.file.systems')} error={errors.systemIds}>
          <ul className="max-h-32 space-y-1 overflow-y-auto text-sm">
            {(systems.data?.items ?? []).map((x) => (
              <li key={x._id}>
                <label className={`inline-flex min-h-9 items-center gap-2 ${TAP_ROW}`}>
                  <input type="checkbox" checked={systemIds.includes(x._id)} onChange={(e) => setSystemIds(e.target.checked ? [...systemIds, x._id] : systemIds.filter((y) => y !== x._id))} />
                  {x.nameAr}
                </label>
              </li>
            ))}
          </ul>
        </Field>
        <Field label={t('it.file.outage')} hint={t('it.file.outageHint')} error={errors.outageId}>
          <Select value={outageId} onChange={(e) => setOutageId(e.target.value)}>
            <option value="">—</option>
            {(outages.data?.items ?? []).map((o) => (
              <option key={o._id} value={o._id}>
                {`${o.number} — ${o.title}`}
              </option>
            ))}
          </Select>
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function ActionDialog({ c, action, onClose }: { c: ItFull; action: ItActionDescriptor; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const meta = useItMeta();
  const [values, setValues] = useState<Record<string, string>>({});
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [files, setFiles] = useState<Record<string, Picked[]>>({});
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const noteField = action.fields.find((f) => f.key === 'note');
  const m = useMutation({
    mutationFn: () => {
      const out: Record<string, unknown> = {};
      for (const f of action.fields) {
        if (f.key === 'note') continue;
        if (f.kind === 'files') out[f.key] = (files[f.key] ?? []).map((x) => x.attachmentId);
        else if (f.kind === 'boolean') out[f.key] = !!flags[f.key];
        else if (values[f.key]?.trim()) out[f.key] = values[f.key].trim();
      }
      return post<ItFull>(`/it/support/${c.sourceType}/${c.sourceId}/actions`, {
        action: action.code,
        values: out,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
    },
    onSuccess: (next) => {
      qc.setQueryData(['it', 'file', c.sourceType, c.sourceId], next);
      qc.invalidateQueries({ queryKey: ['it', 'support'] });
      toast(t('it.file.done'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  const people = (meta.data?.people ?? []).filter((p) => p.fullNameAr !== c.requesterName);
  return (
    <Dialog open onClose={onClose} title={action.labelAr}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        {action.fields
          .filter((f) => f.key !== 'note')
          .map((f) => (
            <Field key={f.key} label={f.labelAr} required={f.required} error={errors[`values.${f.key}`]}>
              {f.kind === 'textarea' ? (
                <Textarea rows={3} value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              ) : f.kind === 'files' ? (
                <FilesInput files={files[f.key] ?? []} onChange={(next) => setFiles({ ...files, [f.key]: next })} />
              ) : f.kind === 'boolean' ? (
                <label className="inline-flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={!!flags[f.key]} onChange={(e) => setFlags({ ...flags, [f.key]: e.target.checked })} />
                  {f.labelAr}
                </label>
              ) : f.kind === 'user' ? (
                <Select value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                  <option value="">—</option>
                  {people.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.fullNameAr}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              )}
            </Field>
          ))}
        {action.requireReason && (
          <Field label={t('it.file.reason')} required error={errors.reason}>
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        <Field label={noteField?.labelAr ?? t('it.file.note')} error={errors.note} hint={c.sourceType === 'offboarding' ? t('it.file.confirmHint') : undefined}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {action.labelAr}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
