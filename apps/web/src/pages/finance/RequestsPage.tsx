import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FIN_PRIORITIES, FIN_REQUEST_STATES } from '@eayni/shared';
import { get } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Card, EmptyState, Input, PageHeader, QueryError, Select, Spinner, activeFilterCount } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { STATE_TONE, qs, useFinMeta, type FinRequestRow } from './_data';
import { Money } from './_ui';

const LIMIT = 20;

/**
 * «الطلبات المالية» [FIN §3, §5, §13, §14]: a department manager's own requests, and for Finance and the executive
 * everything that was sent. The same list for both — the server decides which rows each one receives.
 */
export function FinRequestsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const meta = useFinMeta();
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [term, setTerm] = useState(sp.get('q') ?? '');
  const page = Number(sp.get('page') ?? '1') || 1;
  const both = !!meta.data?.reader && !!meta.data?.canRaise;
  const params = { view: both ? (sp.get('view') ?? 'all') : undefined, state: sp.get('state'), departmentId: sp.get('departmentId'), typeCode: sp.get('typeCode'), priority: sp.get('priority'), statementId: sp.get('statementId'), partyId: sp.get('partyId'), q: sp.get('q'), page, limit: LIMIT };
  const list = useQuery({
    queryKey: ['finance', 'requests', params],
    queryFn: () => get<{ items: FinRequestRow[]; total: number }>(`/finance/requests${qs(params)}`),
    enabled: !!meta.data && (meta.data.reader || meta.data.canRaise),
  });
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(sp);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setSp(next, { replace: true });
  };
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  const m = meta.data!;
  if (!m.reader && !m.canRaise) return <EmptyState title={t('fin.requests.noReach')} hint={t('fin.requests.noReachHint')} />;
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / LIMIT));
  return (
    <>
      <PageHeader
        title={t('fin.requests.title')}
        subtitle={m.reader ? t('fin.requests.subtitleFinance') : t('fin.requests.subtitleDepartment')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/financial-requests/statements">
              <Button variant="secondary">{t('fin.statements.title')}</Button>
            </Link>
            {/* DECISIONS §43 Q18 (a): a department manager reaches his custodies and his department's reports from here. */}
            {m.canRaise && (
              <Link to="/finance/custodies">
                <Button variant="secondary">{t('nav.finCustodies')}</Button>
              </Link>
            )}
            {(can('finance.reports', 'view') || can('finance.revenueReports', 'view')) && can('exports', 'create') && (
              <Link to="/finance/reports">
                <Button variant="secondary">{t('nav.finReports')}</Button>
              </Link>
            )}
            {/* R6 (DECISIONS §42 Q26 (a), every department): the delegates page is reached from here; R8 hides its menu entry. */}
            {m.canSend && (
              <Link to="/financial-requests/delegates">
                <Button variant="secondary">{t('fin.delegates.linkFromRequests')}</Button>
              </Link>
            )}
            {m.canRaise && (
              <Link to="/financial-requests/new">
                <Button>{t('fin.requests.new')}</Button>
              </Link>
            )}
          </div>
        }
      />
      <Card>
        {/* On a phone the filters fold behind the filter button [DECISIONS §46 M9]; a statement's or a party's drill-down
            (`statementId`, `partyId`) is not counted and the sheet's "clear" keeps it, as Finance's lists do (M5). */}
        <FilterBar
          as="form"
          className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-6"
          active={activeFilterCount(sp, { ignore: ['statementId', 'partyId'], defaults: { view: 'all' } })}
          onClear={() => {
            const next = new URLSearchParams();
            for (const k of ['statementId', 'partyId']) if (sp.get(k)) next.set(k, sp.get(k)!);
            setTerm('');
            setSp(next, { replace: true });
          }}
          onSubmit={(e) => {
            e.preventDefault();
            set('q', term.trim());
          }}
        >
          <Input className="col-span-2" placeholder={t('fin.requests.search')} value={term} onChange={(e) => setTerm(e.target.value)} />
          {both && (
            <Select value={sp.get('view') ?? 'all'} onChange={(e) => set('view', e.target.value)} aria-label={t('fin.requests.view')}>
              <option value="all">{t('fin.requests.viewAll')}</option>
              <option value="department">{t('fin.requests.viewDepartment')}</option>
            </Select>
          )}
          <Select value={sp.get('state') ?? ''} onChange={(e) => set('state', e.target.value)} aria-label={t('common.status')}>
            <option value="">{t('fin.requests.allStates')}</option>
            {FIN_REQUEST_STATES.map((s) => (
              <option key={s} value={s}>
                {t(`fin.states.${s}`)}
              </option>
            ))}
          </Select>
          {m.reader && (
            <Select value={sp.get('departmentId') ?? ''} onChange={(e) => set('departmentId', e.target.value)} aria-label={t('fin.fields.department')}>
              <option value="">{t('fin.requests.allDepartments')}</option>
              {m.allDepartments.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.nameAr}
                </option>
              ))}
            </Select>
          )}
          <Select value={sp.get('typeCode') ?? ''} onChange={(e) => set('typeCode', e.target.value)} aria-label={t('fin.fields.type')}>
            <option value="">{t('fin.requests.allTypes')}</option>
            {m.requestTypes.map((x) => (
              <option key={x.code} value={x.code}>
                {x.nameAr}
              </option>
            ))}
          </Select>
          <Select value={sp.get('priority') ?? ''} onChange={(e) => set('priority', e.target.value)} aria-label={t('fin.fields.priority')}>
            <option value="">{t('fin.requests.allPriorities')}</option>
            {FIN_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {t(`fin.priorities.${p}`)}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="secondary">
            {t('actions.search')}
          </Button>
        </FilterBar>
        {list.isError ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <Spinner />
        ) : !list.data?.items.length ? (
          <EmptyState title={t('fin.requests.empty')} hint={m.canRaise ? t('fin.requests.emptyHint') : undefined} />
        ) : (
          <div className="space-y-2">
            {list.data.items.map((r) => (
              <Link key={r._id} to={`/financial-requests/${r._id}`} className="block rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-sm" dir="ltr">
                    {r.number}
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {r.priority !== 'normal' && <Badge tone={r.priority === 'very_urgent' ? 'red' : 'amber'}>{r.priorityAr}</Badge>}
                    {r.flags.includes('supplier_proposed') && m.finance && <Badge tone="amber">{t('fin.flags.supplier_proposed')}</Badge>}
                    <Badge tone={STATE_TONE[r.state]}>{r.stateAr}</Badge>
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                  <span className="min-w-0 font-medium text-slate-900">
                    {r.typeAr || t('fin.requests.noType')}
                    {(r.supplier.name || r.payee.name) && <span className="ms-2 font-normal text-slate-600">{r.supplier.name || r.payee.name}</span>}
                  </span>
                  <Money halalas={r.claimed.totalHalalas} strong />
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
                  {m.reader && <span>{r.departmentAr}</span>}
                  {r.supplierInvoiceNumber && (
                    <span>
                      {t('fin.fields.supplierInvoiceNumber')}: <span dir="ltr">{r.supplierInvoiceNumber}</span>
                    </span>
                  )}
                  {r.dueDate && (
                    <span>
                      {t('fin.fields.dueDate')}: {formatDate(r.dueDate)}
                    </span>
                  )}
                  {r.statementNumber && (
                    <span>
                      {t('fin.fields.statement')}: <span dir="ltr">{r.statementNumber}</span>
                    </span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
        {pages > 1 && (
          <div className="mt-3 flex items-center justify-between text-sm">
            <Button variant="secondary" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>
              {t('common.prev')}
            </Button>
            <span>{t('common.page', { page, pages })}</span>
            <Button variant="secondary" disabled={page >= pages} onClick={() => set('page', String(page + 1))}>
              {t('common.next')}
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
