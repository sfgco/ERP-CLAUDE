import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Card, EmptyState, PageHeader, QueryError, Spinner, Table, Td } from '@/shared/ui';
import { sar } from '../../hr/_data';
import { useSalesAchieved, type AchievedDocument } from './_data';
import { SalesPeriodControl, periodQuery, useSalesPeriod } from './period';

const KIND_TONE: Record<AchievedDocument['kind'], 'slate' | 'red' | 'amber'> = {
  invoice: 'slate',
  credit_note: 'red',
  debit_note: 'amber',
};

/**
 * مستندات المبيعات المحققة [SAL §13 «الضغط على أي مؤشر لعرض التفاصيل»; DECISIONS §30 Q4, §42]: the invoices, credit notes
 * and debit notes one «المحقق» figure is made of — for a period, an employee and a service — with the net before VAT, which
 * is the figure itself. Read-only, from Finance; a representative sees his own documents only (the server decides). The
 * row «غير محدد» of «تقرير أداء القسم» opens it for the documents that carry no service type.
 */
export function SalesAchievedPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const [params] = useSearchParams();
  const { value: period, set: setPeriod } = useSalesPeriod();
  const serviceType = params.get('serviceType') || undefined;
  const noService = !serviceType && params.get('noService') === '1' ? '1' : undefined;
  const q = useSalesAchieved({
    ...periodQuery(period),
    userId: params.get('userId') || undefined,
    serviceType,
    noService,
  });
  const d = q.data;
  const scope = [
    d ? (d.userName ?? t('sales.kpi.wholeDepartment')) : null,
    serviceType ? t(`sales.services.${serviceType}`) : noService ? t('sales.performance.unspecified') : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <>
      <PageHeader
        title={t('sales.achieved.title')}
        subtitle={scope ? `${t('sales.achieved.subtitle')} — ${scope}` : t('sales.achieved.subtitle')}
        actions={<SalesPeriodControl value={period} onChange={setPeriod} />}
      />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {!d.financeDataAvailable && <Alert kind="info">{t('sales.kpi.noFinanceData')}</Alert>}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-xs text-slate-600">{t('sales.achieved.net')}</div>
            <div className="mt-1 text-2xl font-bold tabular">
              {d.netHalalas === null ? '—' : sar(d.netHalalas)}
            </div>
            <p className="mt-2 text-xs leading-5 text-slate-500">{t('sales.achieved.how')}</p>
          </div>
          <Card>
            {!d.items.length ? (
              <EmptyState title={t('sales.achieved.empty')} />
            ) : (
              <Table
                // A phone card: the number, the kind, the customer and the amount [DECISIONS §46 M4].
                primary={[0, 2, 3, 5]}
                head={[
                  t('sales.achieved.number'),
                  t('sales.achieved.externalNumber'),
                  t('sales.achieved.kind'),
                  t('sales.achieved.customer'),
                  t('sales.achieved.date'),
                  t('sales.achieved.beforeVat'),
                ]}
              >
                {d.items.map((r) => (
                  <tr key={r.id}>
                    <Td className="tabular text-xs">
                      <Link to={r.link} className="text-brand-700 hover:underline">
                        {r.number}
                      </Link>
                    </Td>
                    <Td className="tabular">{r.externalNumber || '—'}</Td>
                    <Td>
                      <Badge tone={KIND_TONE[r.kind]}>{r.kindAr}</Badge>
                      {r.kind !== 'invoice' && r.reference && (
                        <span className="ms-1 text-xs text-slate-500 tabular">
                          {t('sales.achieved.onInvoice', { number: r.reference })}
                        </span>
                      )}
                    </Td>
                    <Td>{r.customerName || '—'}</Td>
                    <Td className="tabular whitespace-nowrap">{formatDate(r.date)}</Td>
                    <Td
                      className={`tabular whitespace-nowrap ${r.subtotalHalalas < 0 ? 'text-red-700' : ''}`}
                    >
                      <span dir="ltr">{sar(r.subtotalHalalas)}</span>
                    </Td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-semibold">
                  <Td colSpan={5}>{t('sales.achieved.net')}</Td>
                  <Td className="tabular whitespace-nowrap">
                    <span dir="ltr">{d.netHalalas === null ? '—' : sar(d.netHalalas)}</span>
                  </Td>
                </tr>
              </Table>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
