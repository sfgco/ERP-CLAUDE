import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Badge, Card, EmptyState, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { riyals } from '../hr/_h3a';
import { NoEmployeeFile, useHasEmployeeFile } from './employeeFile';

interface HrItem {
  _id: string;
  itemName: string;
  assetTag?: string;
  serialNumber?: string;
  issuedAt: string;
  returnedAt?: string;
  condition?: string;
  notes?: string;
}
interface FinItem {
  _id: string;
  number: string;
  departmentAr: string;
  purpose: string;
  amountHalalas: number;
  settledHalalas: number;
  returnedHalalas: number;
  balanceHalalas: number;
  state: 'open' | 'settled';
  stateAr: string;
  openedAt: string;
  dueAt: string | null;
  overdue: boolean;
}

/**
 * «العهدة» [HR §3.3; FIN §3] (DECISIONS §40 Q14): what HR handed me — devices from IT included — then the money I
 * hold as a Finance custody. Read-only: HR records a return, Finance records a settlement.
 */
export function MyCustodyTab() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const hasFile = useHasEmployeeFile(); // QA HR-5
  const q = useQuery({
    queryKey: ['me', 'custody'],
    queryFn: () => get<{ items: HrItem[]; finance: FinItem[] }>('/hr/me/custody'),
    enabled: hasFile,
  });
  if (!hasFile) return <NoEmployeeFile title={t('nav.portal.tabs.custody')} />;
  return (
    <>
      <PageHeader title={t('nav.portal.tabs.custody')} subtitle={t('profile.custody.hint')} />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={t('profile.custody.hrTitle')}>
            {!q.data.items.length ? (
              <EmptyState title={t('profile.custody.hrEmpty')} />
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {q.data.items.map((c) => (
                  <li key={c._id} className="flex items-start justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <div className="font-medium">{c.itemName}</div>
                      <div className="text-xs text-slate-500">
                        {[
                          c.assetTag && `${t('profile.custody.assetTag')} ${c.assetTag}`,
                          c.serialNumber && `${t('profile.custody.serial')} ${c.serialNumber}`,
                          t('profile.custody.issuedAt', { date: formatDate(c.issuedAt) }),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                      {c.notes && <div className="text-xs text-slate-500">{c.notes}</div>}
                    </div>
                    <div className="shrink-0 text-end text-xs">
                      {c.returnedAt ? (
                        <>
                          <Badge tone="slate">
                            {t('profile.custody.returnedAt', { date: formatDate(c.returnedAt) })}
                          </Badge>
                          {c.condition && (
                            <div className="mt-1 text-slate-500">
                              {t(`hr.custodyConditions.${c.condition}`, c.condition)}
                            </div>
                          )}
                        </>
                      ) : (
                        <Badge tone="blue">{t('hr.inCustody')}</Badge>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={t('profile.custody.finTitle')}>
            {!q.data.finance.length ? (
              <EmptyState title={t('profile.custody.finEmpty')} />
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {q.data.finance.map((c) => (
                  <li key={c._id} className="py-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-medium">{c.purpose || c.number}</div>
                        <div className="text-xs tabular text-slate-500">
                          {c.number} · {c.departmentAr} · {formatDate(c.openedAt)}
                        </div>
                      </div>
                      <div className="shrink-0 text-end">
                        <Badge tone={c.state === 'open' ? (c.overdue ? 'red' : 'amber') : 'green'}>
                          {c.overdue ? t('profile.custody.overdue') : c.stateAr}
                        </Badge>
                      </div>
                    </div>
                    <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <dt className="text-slate-500">{t('profile.custody.amount')}</dt>
                        <dd className="tabular font-medium">{riyals(c.amountHalalas)}</dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">{t('profile.custody.settled')}</dt>
                        <dd className="tabular font-medium">
                          {riyals(c.settledHalalas + c.returnedHalalas)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">{t('profile.custody.balance')}</dt>
                        <dd className="tabular font-semibold text-slate-900">{riyals(c.balanceHalalas)}</dd>
                      </div>
                    </dl>
                    {c.state === 'open' && c.dueAt && (
                      <div
                        className={c.overdue ? 'mt-1 text-xs text-red-700' : 'mt-1 text-xs text-slate-500'}
                      >
                        {t('profile.custody.dueAt', { date: formatDate(c.dueAt) })}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
