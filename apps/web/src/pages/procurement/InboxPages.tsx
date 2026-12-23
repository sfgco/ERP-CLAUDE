import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { PrcActionDescriptor } from '@eayni/shared';
import { get, patch, post, type Paged } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, DateInput, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { useToast } from '@/shared/ui/Toast';
import { PHASE_TONE, casePath, query, sar, usePrcMeta, type PrcCaseCard, type PrcCaseFull, type PrcSupplierRefValue } from './_data';
import { Attachments, EventList, FILTER_CARD, FilesInput, ItemsList, PriorityBadge, Row, SourceLog, SupplierPicker, TAP, type Picked } from './_ui';
import { QuotesPanel, useQuotes } from './QuotesPanel';
import { IssueOrderDialog, OrderSummaryCard } from './SupplyPages';

const FILTERS = ['source', 'department', 'phase', 'phases', 'decision', 'priority', 'buyerUserId', 'open', 'late', 'unassigned', 'mine', 'q'] as const;
const DEPARTMENTS = ['ops', 'sales', 'marketing', 'cs', 'sustainability', 'finance', 'hr', 'it', 'procurement'] as const;

/**
 * «وارد المشتريات» [PRC §10.1; DECISIONS §31 Q1]: one inbox over the department purchase requests, Sales' requests and
 * Marketing's tickets — each under its own number and state, one Procurement file per source.
 */
export function PrcInboxPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const meta = usePrcMeta();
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
  const q = useQuery({
    queryKey: ['procurement', 'inbox', filters, page],
    queryFn: () => get<Paged<PrcCaseCard>>(`/procurement/inbox${query({ ...filters, page, limit: 25 })}`),
    enabled: !!meta.data?.reader,
    refetchInterval: 60_000,
  });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  const m = meta.data!;
  if (!m.reader) return <EmptyState title={t('prc.inbox.noReach')} />;
  return (
    <>
      <PageHeader title={t('prc.inbox.title')} subtitle={t('prc.inbox.subtitle')} />
      {/* On a phone the filters fold behind one filter button [DECISIONS §46 M1, M2, M7]; from `md` up the card as it was. */}
      <Card className={FILTER_CARD}>
        {(filters.phases || filters.decision) && (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Badge tone="blue">{t('prc.dashboard.filtered')}</Badge>
            <Button
              variant="secondary"
              onClick={() => {
                const next = new URLSearchParams(params);
                next.delete('phases');
                next.delete('decision');
                setParams(next, { replace: true });
                setPage(1);
              }}
            >
              {t('prc.dashboard.clearFilter')}
            </Button>
          </div>
        )}
        <FilterBar
          active={activeFilterCount(filters)}
          onClear={() => {
            setParams(new URLSearchParams(), { replace: true });
            setPage(1);
          }}
        >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Input placeholder={t('prc.inbox.search')} value={filters.q} onChange={(e) => set('q', e.target.value)} />
          <Select value={filters.source} onChange={(e) => set('source', e.target.value)} aria-label={t('prc.inbox.source')}>
            <option value="">{t('prc.inbox.allSources')}</option>
            {m.sources.map((s) => (
              <option key={s.code} value={s.code}>
                {s.labelAr}
              </option>
            ))}
          </Select>
          <Select value={filters.phase} onChange={(e) => set('phase', e.target.value)} aria-label={t('prc.inbox.phase')}>
            <option value="">{t('prc.inbox.allPhases')}</option>
            {m.phases.map((p) => (
              <option key={p.code} value={p.code}>
                {p.labelAr}
              </option>
            ))}
          </Select>
          <Select value={filters.department} onChange={(e) => set('department', e.target.value)} aria-label={t('prc.fields.department')}>
            <option value="">{t('prc.inbox.allDepartments')}</option>
            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {t(`departments.${d}`)}
              </option>
            ))}
          </Select>
          <Select value={filters.priority} onChange={(e) => set('priority', e.target.value)} aria-label={t('prc.fields.priority')}>
            <option value="">{t('prc.inbox.allPriorities')}</option>
            {m.priorities.map((p) => (
              <option key={p.code} value={p.code}>
                {p.labelAr}
              </option>
            ))}
          </Select>
          <Select value={filters.buyerUserId} onChange={(e) => set('buyerUserId', e.target.value)} aria-label={t('prc.fields.buyer')}>
            <option value="">{t('prc.inbox.anyBuyer')}</option>
            {m.people.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.fullNameAr}
              </option>
            ))}
          </Select>
        </div>
        <div className="mt-2 flex flex-wrap gap-2 text-sm">
          {(['open', 'late', 'unassigned', 'mine'] as const).map((k) => (
            <label key={k} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3">
              <input type="checkbox" checked={filters[k] === 'true'} onChange={(e) => set(k, e.target.checked ? 'true' : '')} />
              {t(`prc.inbox.only.${k}`)}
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
          <EmptyState title={t('prc.inbox.empty')} />
        ) : (
          <>
            <p className="mb-2 text-sm text-slate-600">{t('prc.inbox.total', { n: q.data.total })}</p>
            <ul className="space-y-2 md:hidden">
              {q.data.items.map((c) => (
                <li key={c._id}>
                  <Link to={casePath(c)} className="block rounded-lg border border-slate-200 bg-white p-3 hover:bg-slate-50">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-sm" dir="ltr">
                        {c.number}
                      </span>
                      <span className="flex flex-wrap gap-1">
                        <PriorityBadge priority={c.priority} label={c.priorityAr} />
                        <Badge tone={PHASE_TONE[c.phase]}>{c.stateAr}</Badge>
                        {c.late && <Badge tone="red">{t('prc.inbox.late')}</Badge>}
                      </span>
                    </div>
                    <div className="mt-1 text-sm font-medium text-slate-900">{c.title}</div>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
                      <span>{c.departmentAr}</span>
                      <span>{c.sourceAr}</span>
                      {c.neededBy && <span>{t('prc.fields.neededByShort', { date: formatDate(c.neededBy) })}</span>}
                      <span>{c.buyerName || t('prc.case.unassigned')}</span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table head={[t('prc.inbox.number'), t('prc.fields.department'), t('prc.inbox.need'), t('prc.fields.type'), t('prc.fields.neededBy'), t('prc.fields.buyer'), t('common.status')]}>
                {q.data.items.map((c) => (
                  <tr key={c._id} className="hover:bg-slate-50">
                    <Td>
                      <Link to={casePath(c)} className="font-mono text-brand-700 hover:underline" dir="ltr">
                        {c.number}
                      </Link>
                      <div className="text-xs text-slate-500">{c.sourceAr}</div>
                    </Td>
                    <Td>{c.departmentAr}</Td>
                    <Td>{c.title}</Td>
                    <Td>{c.typeAr}</Td>
                    <Td>{c.neededBy ? formatDate(c.neededBy) : '—'}</Td>
                    <Td>{c.buyerName || '—'}</Td>
                    <Td>
                      <span className="flex flex-wrap gap-1">
                        <PriorityBadge priority={c.priority} label={c.priorityAr} />
                        <Badge tone={PHASE_TONE[c.phase]}>{c.stateAr}</Badge>
                        {c.late && <Badge tone="red">{t('prc.inbox.late')}</Badge>}
                      </span>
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
 * One request in Procurement [PRC §3, §4, §10.1]: the source read-only (its own number, lines, files and log),
 * Procurement's own file (buyer, notes) and Procurement's steps of the source's workflow, applied through its port.
 */
export function PrcCasePage() {
  const { type = '', id = '' } = useParams();
  const { t } = useTranslation();
  const { formatDate, formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['procurement', 'case', type, id], queryFn: () => get<PrcCaseFull>(`/procurement/inbox/${type}/${id}`) });
  const [action, setAction] = useState<PrcActionDescriptor | null>(null);
  const [editing, setEditing] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const c = q.data;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !c) return <Spinner />;
  return (
    <>
      <PageHeader
        title={`${c.number} — ${c.title || c.typeAr}`}
        subtitle={`${c.sourceAr} — ${c.departmentAr}`}
        actions={
          <Link to={c.source.link} className={`text-sm text-brand-700 hover:underline ${TAP}`}>
            {t('prc.case.openSource')}
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={t('prc.case.state')}>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={PHASE_TONE[c.phase]}>{c.stateAr}</Badge>
              <span className="text-sm text-slate-500">{c.phaseAr}</span>
              <PriorityBadge priority={c.priority} label={c.priorityAr} />
              {c.late && <Badge tone="red">{t('prc.inbox.late')}</Badge>}
            </div>
            {c.late && <p className="mt-2 text-sm text-red-700">{c.lateReasons.join('\u060C ')}</p>}
            {c.targetDueAt && <p className="mt-2 text-sm text-slate-600">{t('prc.case.targetDue', { at: formatDateTime(c.targetDueAt) })}</p>}
            {c.can.act && (
              <div className="mt-3 flex flex-wrap gap-2">
                {!c.actions.length && <span className="text-sm text-slate-500">{t('prc.case.noActions')}</span>}
                {c.actions.map((a) => (
                  <Button key={a.code} variant={a.requireReason ? 'secondary' : 'primary'} onClick={() => setAction(a)}>
                    {a.labelAr}
                  </Button>
                ))}
              </div>
            )}
          </Card>
          <Card title={t('prc.case.sourceData')}>
            <Row label={t('prc.inbox.number')}>
              <span dir="ltr" className="font-mono">
                {c.number}
              </span>
            </Row>
            <Row label={t('prc.fields.department')}>{c.departmentAr}</Row>
            {c.arrivedAt && <Row label={t('prc.case.arrivedAt')}>{formatDateTime(c.arrivedAt)}</Row>}
            <Row label={t('prc.fields.type')}>{c.typeAr || '—'}</Row>
            <Row label={t('prc.fields.neededBy')}>{c.neededBy ? formatDate(c.neededBy) : '—'}</Row>
            {c.source.facts.map((f) => (
              <Row key={f.labelAr} label={f.labelAr}>
                {f.value}
              </Row>
            ))}
          </Card>
          <Card title={t('prc.form.sectionItems')}>
            <ItemsList items={c.source.items} />
          </Card>
          {c.order && <OrderSummaryCard order={c.order} />}
          {!c.order && c.can.issueOrder && (
            <Card title={t('prc.orders.title')}>
              <p className="mb-2 text-sm text-slate-600">{t('prc.orders.readyHint')}</p>
              <Button onClick={() => setIssuing(true)}>{t('prc.orders.issue')}</Button>
            </Card>
          )}
          {c.can.quotes && <QuotesPanel type={c.sourceType} id={c.sourceId} />}
          <Card title={t('prc.fields.attachments')}>
            <Attachments ids={c.source.attachmentIds} />
          </Card>
          <Card title={t('prc.case.sourceLog')}>
            <SourceLog items={c.source.log} />
          </Card>
        </div>
        <div className="space-y-4">
          <Card title={t('prc.case.prcFile')} actions={c.can.edit ? <Button variant="secondary" onClick={() => setEditing(true)}>{t('actions.edit')}</Button> : undefined}>
            <Row label={t('prc.fields.buyer')}>{c.buyerName || t('prc.case.unassigned')}</Row>
            {c.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{c.notes}</p>}
            {c.can.takeOver && !c.can.assign && <TakeOver c={c} />}
          </Card>
          <Card title={t('prc.case.prcLog')}>
            <EventList items={c.events} />
          </Card>
        </div>
      </div>
      {action && <ActionDialog c={c} action={action} onClose={() => setAction(null)} />}
      {editing && <EditDialog c={c} onClose={() => setEditing(false)} />}
      {issuing && <IssueOrderDialog type={c.sourceType} id={c.sourceId} onClose={() => setIssuing(false)} />}
    </>
  );
}

/** An employee of Procurement takes for himself a request nobody holds. */
function TakeOver({ c }: { c: PrcCaseFull }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const m = useMutation({
    mutationFn: () => patch<PrcCaseFull>(`/procurement/inbox/${c.sourceType}/${c.sourceId}`, { buyerUserId: user?.id }),
    onSuccess: (next) => {
      qc.setQueryData(['procurement', 'case', c.sourceType, c.sourceId], next);
      qc.invalidateQueries({ queryKey: ['procurement', 'inbox'] });
      toast(t('prc.case.taken'));
    },
  });
  return (
    <div className="mt-3">
      {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
      <Button variant="secondary" loading={m.isPending} onClick={() => m.mutate()}>
        {t('prc.case.takeOver')}
      </Button>
    </div>
  );
}

function ActionDialog({ c, action, onClose }: { c: PrcCaseFull; action: PrcActionDescriptor; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const meta = usePrcMeta();
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, Picked[]>>({});
  const [reason, setReason] = useState('');
  const tab = useQuotes(c.sourceType, c.sourceId, c.can.quotes && action.fields.some((f) => f.kind === 'quote'));
  const quotes = (tab.data?.quotes ?? []).filter((x) => x.active && !x.noAmount);
  const [party, setParty] = useState<Record<string, PrcSupplierRefValue | null>>({});
  const m = useMutation({
    mutationFn: () => {
      const out: Record<string, unknown> = {};
      for (const f of action.fields) {
        const v = values[f.key];
        if (f.kind === 'files') out[f.key] = (files[f.key] ?? []).map((x) => x.attachmentId);
        else if (f.kind === 'party') {
          const picked = party[f.key];
          if (picked && 'partyId' in picked) out[f.key] = picked.partyId;
        }
        else if (f.kind === 'file') {
          const one = files[f.key]?.[0];
          if (one) out[f.key] = one.attachmentId;
        } else if (!v) continue;
        else if (f.kind === 'number') out[f.key] = Number(v);
        else out[f.key] = v;
      }
      return post<PrcCaseFull>(`/procurement/inbox/${c.sourceType}/${c.sourceId}/actions`, { action: action.code, values: out, ...(reason.trim() ? { reason: reason.trim() } : {}) });
    },
    onSuccess: (next) => {
      qc.setQueryData(['procurement', 'case', c.sourceType, c.sourceId], next);
      qc.invalidateQueries({ queryKey: ['procurement'] });
      toast(t('prc.case.done'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={action.labelAr}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {action.handOver && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="mb-1 text-xs text-slate-500">{t('prc.toFinance.carries')}</p>
            {action.handOver.map((h) => (
              <Row key={h.labelAr} label={h.labelAr}>
                {h.value}
              </Row>
            ))}
          </div>
        )}
        {action.fields.map((f) => (
          <Field key={f.key} label={f.labelAr} required={f.required} error={errors[f.key] ?? errors[`values.${f.key}`]}>
            {f.kind === 'date' ? (
              <DateInput value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
            ) : f.kind === 'number' ? (
              <Input type="number" dir="ltr" inputMode="decimal" min="0" value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
            ) : f.kind === 'textarea' ? (
              <Textarea rows={3} value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
            ) : f.kind === 'files' || f.kind === 'file' ? (
              <FilesInput files={files[f.key] ?? []} onChange={(next) => setFiles({ ...files, [f.key]: f.kind === 'file' ? next.slice(-1) : next })} />
            ) : f.kind === 'quote' ? (
              <Select value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                <option value="">—</option>
                {quotes.map((x) => (
                  <option key={x._id} value={x._id}>
                    {x.supplierName} — {sar(x.totalHalalas)} {t('common.currency')}
                  </option>
                ))}
              </Select>
            ) : f.kind === 'party' ? (
              <SupplierPicker value={party[f.key] ?? null} onChange={(next) => setParty({ ...party, [f.key]: next && 'partyId' in next ? next : null })} />
            ) : f.kind === 'select' ? (
              <Select value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                <option value="">—</option>
                {(f.options ?? []).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.labelAr}
                  </option>
                ))}
              </Select>
            ) : f.kind === 'user' ? (
              <Select value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                <option value="">—</option>
                {meta.data?.people.map((p) => (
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
          <Field label={t('prc.case.reason')} required error={errors.reason}>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {!action.fields.length && !action.requireReason && <p className="text-sm text-slate-600">{t('prc.case.confirm', { action: action.labelAr })}</p>}
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('actions.confirm')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function EditDialog({ c, onClose }: { c: PrcCaseFull; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const meta = usePrcMeta();
  const [buyer, setBuyer] = useState(c.buyerUserId ?? '');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState(c.notes);
  const reassigning = !!c.buyerUserId && buyer !== c.buyerUserId;
  const m = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {};
      if (c.can.assign && buyer !== (c.buyerUserId ?? '')) body.buyerUserId = buyer || null;
      if (reassigning) body.reason = reason.trim();
      if (notes !== c.notes) body.notes = notes;
      return patch<PrcCaseFull>(`/procurement/inbox/${c.sourceType}/${c.sourceId}`, body);
    },
    onSuccess: (next) => {
      qc.setQueryData(['procurement', 'case', c.sourceType, c.sourceId], next);
      qc.invalidateQueries({ queryKey: ['procurement', 'inbox'] });
      toast(t('prc.case.saved'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('prc.case.prcFile')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {c.can.assign && (
          <Field label={t('prc.fields.buyer')} error={errors.buyerUserId}>
            <Select value={buyer} onChange={(e) => setBuyer(e.target.value)}>
              <option value="">{t('prc.case.unassigned')}</option>
              {meta.data?.people.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.fullNameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {c.can.assign && reassigning && (
          <Field label={t('prc.case.reassignReason')} required error={errors.reason}>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        <Field label={t('prc.case.notes')} error={errors.notes}>
          <Textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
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
