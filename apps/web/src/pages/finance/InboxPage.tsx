import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FIN_CASE_FLAGS, FIN_PRIORITIES } from '@eayni/shared';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Card, EmptyState, Input, PageHeader, QueryError, Select, Spinner, cx, DateInput, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { STATE_TONE, qs, type FinCaseRow, type FinInboxMeta } from './_data';
import { Money, SheetLabel, TAP } from './_ui';

const LIMIT = 20;
/** The queue cards above the list choose what it shows; they stay on the page, so «تصفية» neither counts nor clears them (M5). */
const INBOX_TILES = ['queue', 'mine', 'late'];

/**
 * «صفحة استقبال ومراجعة الفواتير» [FIN §14.3, §5, §11]: one list over everything that reaches Finance — the departments'
 * financial requests and the Finance stage of Sales, Marketing and HR records, each under its own number. The queue
 * cards are the FIN §5 states; every number opens the list it counts.
 */
export function FinInboxPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [sp, setSp] = useSearchParams();
  const [term, setTerm] = useState(sp.get('q') ?? '');
  const page = Number(sp.get('page') ?? '1') || 1;
  const meta = useQuery({ queryKey: ['finance', 'inbox', 'meta'], queryFn: () => get<FinInboxMeta>('/finance/inbox/meta') });
  const queue = sp.get('queue') ?? (sp.get('mine') || sp.get('late') ? 'all' : 'review');
  const params = { queue, source: sp.get('source'), department: sp.get('department'), priority: sp.get('priority'), flag: sp.get('flag'), mine: sp.get('mine'), late: sp.get('late'), from: sp.get('from'), to: sp.get('to'), q: sp.get('q'), page, limit: LIMIT };
  const list = useQuery({ queryKey: ['finance', 'inbox', params], queryFn: () => get<{ items: FinCaseRow[]; total: number }>(`/finance/inbox${qs(params)}`), enabled: meta.isSuccess });
  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('page' in changes)) next.delete('page');
    setSp(next, { replace: true });
  };
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  const m = meta.data!;
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / LIMIT));
  const tile = (key: string, label: string, count: number, active: boolean, onClick: () => void, tone?: 'red') => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx('rounded-lg border p-3 text-start transition', active ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white hover:bg-slate-50')}
    >
      <div className={cx('tabular text-2xl font-semibold', tone === 'red' && count > 0 ? 'text-red-700' : 'text-slate-900')}>{count}</div>
      <div className="text-xs text-slate-600">{label}</div>
    </button>
  );
  return (
    <>
      <PageHeader
        title={t('fin.inbox.title')}
        subtitle={t('fin.inbox.subtitle')}
        actions={
          <Link to="/financial-requests/statements">
            <Button variant="secondary">{t('fin.statements.title')}</Button>
          </Link>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {m.queues.map((x) => tile(x.queue, t(`fin.inbox.queues.${x.queue}`), x.count, queue === x.queue && !sp.get('mine') && !sp.get('late'), () => set({ queue: x.queue, mine: '', late: '' })))}
        {tile('mine', t('fin.inbox.mine'), m.mine, !!sp.get('mine'), () => set({ queue: 'all', mine: sp.get('mine') ? '' : 'true', late: '' }))}
        {tile('late', t('fin.inbox.late'), m.late, !!sp.get('late'), () => set({ queue: 'all', late: sp.get('late') ? '' : 'true', mine: '' }), 'red')}
      </div>
      {!m.reviewTargetSet && <p className="mb-3 text-xs text-slate-500">{t('fin.inbox.lateUnset')}</p>}
      {m.invoiceApprovals.length > 0 && (
        <Card title={t('fin.inbox.invoiceApprovals', { count: m.invoiceApprovals.length })} className="mb-4">
          <ul className="divide-y divide-slate-100 text-sm">
            {m.invoiceApprovals.map((x) => (
              <li key={x._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <Link className={cx('font-medium text-brand-700 hover:underline', TAP)} to={x.link}>
                    {t(`fin.inbox.approvalKinds.${x.kind}`)}
                    {x.original ? ` — ${t('fin.inbox.onInvoice', { number: x.original })}` : ''}
                  </Link>
                  <span className="ms-2 text-slate-700">{x.customerName}</span>
                  {x.reason && <span className="block text-xs text-slate-500">{x.reason}</span>}
                </div>
                <div className="text-xs text-slate-500">
                  <Money halalas={x.totalHalalas} strong /> · {x.preparedByName} · {formatDate(x.preparedAt)}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card>
        <FilterBar
          as="form"
          className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-6"
          active={activeFilterCount(sp, { ignore: INBOX_TILES })}
          onClear={() => {
            setTerm('');
            set({ source: '', department: '', flag: '', priority: '', from: '', to: '', q: '' });
          }}
          onSubmit={(e) => {
            e.preventDefault();
            set({ q: term.trim() });
          }}
        >
          <Input className="col-span-2" placeholder={t('fin.inbox.search')} value={term} onChange={(e) => setTerm(e.target.value)} />
          <Select value={sp.get('source') ?? ''} onChange={(e) => set({ source: e.target.value })} aria-label={t('fin.inbox.source')}>
            <option value="">{t('fin.inbox.allSources')}</option>
            {m.sources.map((s) => (
              <option key={s.code} value={s.code}>
                {s.labelAr}
              </option>
            ))}
          </Select>
          <Select value={sp.get('department') ?? ''} onChange={(e) => set({ department: e.target.value })} aria-label={t('fin.fields.department')}>
            <option value="">{t('fin.requests.allDepartments')}</option>
            {m.departments.map((d) => (
              <option key={d.code} value={d.code}>
                {d.nameAr}
              </option>
            ))}
          </Select>
          <Select value={sp.get('flag') ?? ''} onChange={(e) => set({ flag: e.target.value })} aria-label={t('fin.inbox.flag')}>
            <option value="">{t('fin.inbox.allFlags')}</option>
            {FIN_CASE_FLAGS.filter((f) => f !== 'review_late').map((f) => (
              <option key={f} value={f}>
                {t(`fin.flags.${f}`)}
              </option>
            ))}
          </Select>
          <Select value={sp.get('priority') ?? ''} onChange={(e) => set({ priority: e.target.value })} aria-label={t('fin.fields.priority')}>
            <option value="">{t('fin.requests.allPriorities')}</option>
            {FIN_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {t(`fin.priorities.${p}`)}
              </option>
            ))}
          </Select>
          <SheetLabel label={t('fin.inbox.from')}>
            <DateInput aria-label={t('fin.inbox.from')} title={t('fin.inbox.from')} value={sp.get('from') ?? ''} onChange={(e) => set({ from: e.target.value })} />
          </SheetLabel>
          <SheetLabel label={t('fin.inbox.to')}>
            <DateInput aria-label={t('fin.inbox.to')} title={t('fin.inbox.to')} value={sp.get('to') ?? ''} onChange={(e) => set({ to: e.target.value })} />
          </SheetLabel>
        </FilterBar>
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading || !list.data ? (
          <Spinner />
        ) : !list.data.items.length ? (
          <EmptyState title={t('fin.inbox.empty')} />
        ) : (
          <div className="space-y-2">
            {list.data.items.map((c) => (
              <Link key={c._id} to={`/finance/review/${c.sourceType}/${c.sourceId}`} className="block rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm" dir="ltr">
                      {c.number}
                    </span>
                    <span className="text-xs text-slate-500">{c.sourceTypeAr}</span>
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {c.priority !== 'normal' && <Badge tone={c.priority === 'very_urgent' ? 'red' : 'amber'}>{t(`fin.priorities.${c.priority}`)}</Badge>}
                    {c.flags.map((f) => (
                      <Badge key={f} tone={f === 'review_late' ? 'red' : 'amber'}>
                        {t(`fin.flags.${f}`)}
                      </Badge>
                    ))}
                    <Badge tone={STATE_TONE[c.finState]}>{c.finStateAr}</Badge>
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                  <span className="min-w-0 font-medium text-slate-900">
                    {c.title}
                    {c.payeeName && <span className="ms-2 font-normal text-slate-600">{c.payeeName}</span>}
                  </span>
                  <Money halalas={c.totalHalalas ?? c.sourceAmountHalalas} strong />
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
                  <span>{c.departmentAr}</span>
                  <span>{c.kindAr}</span>
                  <span>
                    {t('fin.inbox.received')}: {formatDate(c.receivedAt)}
                  </span>
                  {c.stateAr !== c.finStateAr && (
                    <span>
                      {t('fin.inbox.sourceState')}: {c.stateAr}
                    </span>
                  )}
                  {c.supplierInvoiceNumber && (
                    <span>
                      {t('fin.fields.supplierInvoiceNumber')}: <span dir="ltr">{c.supplierInvoiceNumber}</span>
                    </span>
                  )}
                  {c.dueDate && (
                    <span>
                      {t('fin.fields.dueDate')}: {formatDate(c.dueDate)}
                    </span>
                  )}
                  <span>
                    {t('fin.inbox.reviewer')}: {c.reviewerName || t('fin.inbox.noReviewer')}
                  </span>
                  {c.requiredRoleAr && (
                    <span>
                      {t('fin.inbox.approver')}: {c.requiredRoleAr}
                    </span>
                  )}
                </div>
              </Link>
            ))}
          </div>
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
