import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { SALES_SERVICE_TYPES } from '@eayni/shared';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import {
  Alert,
  Badge,
  Card,
  EmptyState,
  PageHeader,
  QueryError,
  Select,
  Spinner,
  Table,
  Td,
} from '@/shared/ui';
import { sar } from '../../hr/_data';
import { useSalesTeam } from '../_data';
import { days, formatKpi, kpiTone, pct, tons, useSalesKpi, type BoardCard } from './_data';
import { DashboardFreshness, KpiDelta } from '@/shared/ui/KpiDelta';
import { Progress } from './SalesDashboardPage';
import { SalesPeriodControl, TargetMonthsMark, periodQuery, useSalesPeriod } from './period';
import { TAP } from '../_mobile';

/**
 * لوحة متابعة مؤشرات الأداء [SAL §11, §11.2]: the five KPIs with target, status and pace, the §11.2 board, and the
 * average price per ton against the weekly market average per material. Filters: employee, service, and the period —
 * a month, a quarter, a year or a range of months, the same choice as the dashboard's [DECISIONS §42 Q5, Q6].
 */
export function SalesKpiPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { formatDate } = usePrefs();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const { value: period, set: setPeriod } = useSalesPeriod();
  const managerView = !!user?.permissions.some(
    (p) =>
      p.resource === 'sales.kpi' && p.actions.includes('view') && p.scope !== 'own' && p.scope !== 'team',
  );
  const team = useSalesTeam(managerView);
  const q = useSalesKpi({
    ...periodQuery(period),
    userId: get('userId') || undefined,
    serviceType: get('serviceType') || undefined,
  });
  const d = q.data;
  const b = d?.board;
  return (
    <>
      <PageHeader
        title={t('sales.kpi.title')}
        subtitle={t('sales.kpi.subtitle')}
        actions={
          <DashboardFreshness
            computedAt={d?.computedAt}
            fetching={q.isFetching}
            onRefresh={() => void q.refetch()}
          />
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <SalesPeriodControl value={period} onChange={setPeriod} />
        {managerView && (
          <label className="space-y-1 text-sm text-slate-600">
            <span>{t('sales.kpi.employee')}</span>
            <Select value={get('userId')} onChange={(e) => set('userId', e.target.value)}>
              <option value="">{t('sales.kpi.wholeDepartment')}</option>
              {team.data?.items.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.fullNameAr}
                </option>
              ))}
            </Select>
          </label>
        )}
        <label className="space-y-1 text-sm text-slate-600">
          <span>{t('sales.kpi.service')}</span>
          <Select value={get('serviceType')} onChange={(e) => set('serviceType', e.target.value)}>
            <option value="">{t('sales.kpi.allServices')}</option>
            {SALES_SERVICE_TYPES.map((s) => (
              <option key={s} value={s}>
                {t(`sales.services.${s}`)}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d || !b ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          {!d.financeDataAvailable && <Alert kind="info">{t('sales.kpi.noFinanceData')}</Alert>}
          <div
            className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${d.kpis.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-5'}`}
          >
            {d.kpis.map((k) => (
              <div key={k.code} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-1">
                  <span className="text-sm font-medium text-slate-700">{k.nameAr}</span>
                  <span className="shrink-0 whitespace-nowrap">
                    <Badge tone={kpiTone[k.status]}>{t(`sales.kpi.statuses.${k.status}`)}</Badge>
                  </span>
                </div>
                <div className="mt-2 text-2xl font-bold tabular">{formatKpi(k.unit, k.actual)}</div>
                <KpiDelta compare={k.compare} value={k.actual} window={d.comparison} />
                <div className="mt-1 text-xs text-slate-500 tabular">
                  {t('sales.kpi.target')}: {formatKpi(k.unit, k.target)}
                  {k.direction === 'lower' && k.target !== null ? ` ${t('sales.kpi.orLess')}` : ''}
                </div>
                {k.pace && (
                  <div className="mt-1 text-xs tabular">
                    <span className={k.pace === 'ahead' ? 'text-emerald-700' : 'text-amber-700'}>
                      {t(`sales.kpi.pace.${k.pace}`)}
                    </span>{' '}
                    <span className="text-slate-500">
                      ({t('sales.kpi.expectedNow')}: {formatKpi(k.unit, k.expectedNow)})
                    </span>
                  </div>
                )}
                <p className="mt-2 text-[11px] leading-4 text-slate-500">
                  {t(`sales.kpi.how.${k.code.split('.')[1]}`)}
                </p>
              </div>
            ))}
          </div>

          <Card title={t('sales.kpi.board')}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Cell
                label={t(
                  d.window.months > 1 ? 'sales.dashboard.periodTarget' : 'sales.dashboard.monthlyTarget',
                )}
                c={b.monthlyTarget}
                f={(v) => sar(v)}
                mark={
                  <TargetMonthsMark entered={b.monthlyTarget.monthsEntered} months={b.monthlyTarget.months} />
                }
              />
              <Cell label={t('sales.kpi.achievedSales')} c={b.achieved} f={(v) => sar(v)} />
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-xs text-slate-600">{t('sales.dashboard.achievementPct')}</div>
                <div className="mt-2">
                  <Progress bp={b.achievementBp.value} />
                </div>
              </div>
              <Cell label={t('sales.dashboard.remaining')} c={b.remaining} f={(v) => sar(v)} />
              <Cell label={t('sales.dashboard.customersNew')} c={b.newCustomers} />
              <Cell label={t('sales.kpi.opportunities')} c={b.opportunities} />
              <Cell label={t('sales.dashboard.quotesSent')} c={b.quotesSent} />
              <div className="rounded-lg bg-slate-50 p-3">
                <div className="text-xs text-slate-600">{t('sales.kpi.acceptedRejected')}</div>
                <div className="mt-1 text-lg font-semibold tabular">
                  <LinkOr c={b.quotesAccepted} className="text-emerald-700" /> /{' '}
                  <LinkOr c={b.quotesRejected} className="text-red-700" />
                </div>
              </div>
              {b.revenue && <Cell label={t('sales.dashboard.revenue')} c={b.revenue} f={(v) => sar(v)} />}
              <Cell
                label={t('sales.kpi.unpaid')}
                caption={b.unpaidInvoices.basis === 'open' ? t('sales.dashboard.basisOpen') : undefined}
                c={b.unpaidInvoices}
                extra={
                  b.unpaidInvoices.amountHalalas != null ? sar(b.unpaidInvoices.amountHalalas) : undefined
                }
              />
              <Cell label={t('sales.dashboard.avgCollection')} c={b.avgCollectionDays} f={(v) => days(v)} />
              {b.openTasks && <Cell label={t('sales.dashboard.openTasks')} c={b.openTasks} />}
              {b.scheduledMeetings && (
                <Cell label={t('sales.dashboard.scheduledMeetings')} c={b.scheduledMeetings} />
              )}
            </div>
            {d.targetChange && (
              <p className="mt-3 text-xs text-slate-600">
                {t(d.targetChange.withdrawn ? 'sales.targets.withdrawn' : 'sales.kpi.targetLastChange')}:{' '}
                <span className="tabular">{formatDate(d.targetChange.at, { dateStyle: 'medium' })}</span>
                {d.targetChange.byName ? ` — ${t('sales.targets.by')}: ${d.targetChange.byName}` : ''}
                {d.targetChange.reason ? ` — ${t('sales.targets.reason')}: ${d.targetChange.reason}` : ''}
              </p>
            )}
            {get('serviceType') && (
              <p className="mt-3 text-xs text-slate-500">{t('sales.kpi.serviceFilterNote')}</p>
            )}
          </Card>

          <Card title={t('sales.kpi.materials')}>
            {!d.materials.length ? (
              <EmptyState title={t('sales.kpi.noMaterials')} />
            ) : (
              <Table
                // A phone card: the material, its tons, its revenue and the price against the market [DECISIONS §46 M4].
                primary={[0, 1, 2, 5]}
                head={[
                  t('sales.pricelist.item'),
                  t('sales.kpi.quantity'),
                  t('sales.kpi.revenueBeforeVat'),
                  t('sales.kpi.pricePerTon'),
                  t('sales.kpi.marketPerTon'),
                  t('sales.kpi.vsMarket'),
                ]}
              >
                {d.materials.map((m) => {
                  const diff =
                    m.pricePerTonHalalas !== null && m.marketPerTonHalalas
                      ? Math.round(
                          ((m.pricePerTonHalalas - m.marketPerTonHalalas) * 10_000) / m.marketPerTonHalalas,
                        )
                      : null;
                  return (
                    <tr key={m.itemId ?? m.nameAr}>
                      <Td className="font-medium">{m.nameAr}</Td>
                      <Td className="tabular">{tons(m.kg)}</Td>
                      <Td className="tabular">{sar(m.revenueHalalas)}</Td>
                      <Td className="tabular">
                        {m.pricePerTonHalalas === null ? '—' : sar(m.pricePerTonHalalas)}
                      </Td>
                      <Td className="tabular">
                        {m.marketPerTonHalalas === null ? (
                          <span className="text-xs text-slate-500">{t('sales.kpi.noMarketPrice')}</span>
                        ) : (
                          sar(m.marketPerTonHalalas)
                        )}
                      </Td>
                      <Td>
                        {diff === null ? (
                          '—'
                        ) : (
                          <Badge tone={diff >= 0 ? 'green' : 'red'}>
                            <span dir="ltr">
                              {diff >= 0 ? '+' : ''}
                              {pct(diff)}
                            </span>
                          </Badge>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </Table>
            )}
            {!!d.notesHalalas && (
              <p className="mt-3 text-xs text-slate-500">
                {t('sales.kpi.notesNotPlaced')}:{' '}
                <Link
                  to={b.achieved.link ?? '/sales/achieved'}
                  className={`tabular text-brand-700 hover:underline ${TAP}`}
                >
                  <span dir="ltr">{sar(d.notesHalalas)}</span>
                </Link>
              </p>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

function LinkOr({ c, className }: { c: BoardCard; className?: string }) {
  const v = c.value === null ? '—' : c.value.toLocaleString('ar-SA-u-nu-latn');
  return c.link ? (
    <Link to={c.link} className={`${className ?? ''} hover:underline ${TAP}`}>
      {v}
    </Link>
  ) : (
    <span className={className}>{v}</span>
  );
}

function Cell({
  label,
  caption,
  c,
  f,
  extra,
  mark,
}: {
  label: string;
  /** What the figure covers, when it is not the period on screen. */
  caption?: string;
  c: BoardCard;
  f?: (v: number) => string;
  extra?: string;
  mark?: ReactNode;
}) {
  const v = c.value === null ? '—' : f ? f(c.value) : c.value.toLocaleString('ar-SA-u-nu-latn');
  const inner = (
    <>
      {caption && <div className="mb-0.5 text-[11px] font-medium text-slate-500">{caption}</div>}
      <div className="text-xs text-slate-600">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular">{v}</div>
      {extra && <div className="text-xs text-slate-500 tabular">{extra}</div>}
      {mark}
      <KpiDelta compare={c.compare} value={c.value} snapshot={c.snapshot} />
    </>
  );
  return c.link ? (
    <Link to={c.link} className="block rounded-lg bg-slate-50 p-3 hover:bg-brand-50">
      {inner}
    </Link>
  ) : (
    <div className="rounded-lg bg-slate-50 p-3">{inner}</div>
  );
}
