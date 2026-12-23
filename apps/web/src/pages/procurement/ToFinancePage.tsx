import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PRC_TO_FINANCE_VIEWS, PRC_TO_FINANCE_VIEW_AR, type PrcToFinanceView } from '@eayni/shared';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, EmptyState, PageHeader, QueryError, Spinner, Table, Td } from '@/shared/ui';
import { PHASE_TONE, casePath, query, sar, type PrcToFinanceRow } from './_data';

/**
 * «صفحة تحويل الطلبات للمالية» [PRC §4, §10.3; DECISIONS §31 Q7]: what is ready to send (a recommendation exists), what
 * waits at Finance, what Finance returned to Procurement and what it decided — over the three sources, each under its
 * own number. The hand-over itself is the file's step («تحويل إلى المالية»), with the eight PRC §4 fields.
 */
export function PrcToFinancePage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const [view, setView] = useState<PrcToFinanceView>('ready');
  const q = useQuery({ queryKey: ['procurement', 'toFinance', view], queryFn: () => get<{ items: PrcToFinanceRow[]; counts: Record<PrcToFinanceView, number> }>(`/procurement/to-finance${query({ view })}`) });
  return (
    <>
      <PageHeader title={t('prc.toFinance.title')} subtitle={t('prc.toFinance.subtitle')} />
      <div className="mb-3 flex flex-wrap gap-2">
        {PRC_TO_FINANCE_VIEWS.map((v) => (
          <Button key={v} variant={view === v ? 'primary' : 'secondary'} aria-pressed={view === v} onClick={() => setView(v)}>
            {PRC_TO_FINANCE_VIEW_AR[v]}
            {q.data ? ` (${q.data.counts[v]})` : ''}
          </Button>
        ))}
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('prc.toFinance.empty')} />
      ) : (
        <Table primary={[0, 2, 4, 5]} head={[t('prc.inbox.number'), t('prc.toFinance.beneficiary'), t('prc.inbox.need'), t('prc.toFinance.supplier'), t('prc.toFinance.amount'), t('common.status')]}>
          {q.data.items.map((c) => (
            <tr key={c._id}>
              <Td>
                <Link to={casePath(c)} className="font-mono text-brand-700 hover:underline" dir="ltr">
                  {c.number}
                </Link>
                <div className="text-xs text-slate-500">{c.sourceAr}</div>
              </Td>
              <Td>{c.departmentAr}</Td>
              <Td>{c.title}</Td>
              <Td>
                {c.recommendation?.supplierName ?? '—'}
                {c.recommendation?.proposed && (
                  <span className="ms-2">
                    <Badge tone="amber">{t('prc.quotes.proposed')}</Badge>
                  </span>
                )}
              </Td>
              <Td>{c.recommendation?.totalHalalas != null ? `${sar(c.recommendation.totalHalalas)} ${t('common.currency')}` : '—'}</Td>
              <Td>
                <Badge tone={PHASE_TONE[c.phase]}>{c.stateAr}</Badge>
                {c.recommendation?.justification && (
                  <div className="mt-1">
                    <Badge tone="amber">{t('prc.toFinance.exception')}</Badge>
                  </div>
                )}
                {c.financeAt && <div className="mt-1 text-xs text-slate-500">{formatDateTime(c.financeAt)}</div>}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
