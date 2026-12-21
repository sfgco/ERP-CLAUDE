import { createContext, useContext, type ReactNode } from 'react';
import type { KpiComparisonWindow } from '@eayni/shared';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { FileBarChart, Lock } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Alert, Badge, Card, PageHeader, QueryError, Spinner, Table, Td, cx } from '@/shared/ui';
import { DashboardFreshness, KpiDelta } from '@/shared/ui/KpiDelta';
import { sar } from '../../hr/_data';
import { days, formatKpi, kpiTone, pct, useSalesDashboard, type BoardCard, type KpiValue } from './_data';
import { SalesPeriodControl, TargetMonthsMark, periodQuery, useSalesPeriod } from './period';
import { StaleCard } from '@/shared/ui/StaleCard';
import { TAP_H } from '../_mobile';

/** The window the page's cards are compared over, for the tooltips [DECISIONS §45 Q1]. */
const CompareWindow = createContext<KpiComparisonWindow | null>(null);

/**
 * لوحة التحكم الرئيسية لقسم المبيعات [SAL §13]: five groups, contents by permission (a rep sees his own), every card
 * opens the list it was counted from. Budget figures are read-only from Finance [SAL §8.3]. One period for the page — a
 * month, a quarter, a year or a range of months — and the door to «تقرير أداء القسم» for it [DECISIONS §42 Q5, Q6].
 */
export function SalesDashboardPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { value: period, set: setPeriod } = useSalesPeriod();
  const q = useSalesDashboard(periodQuery(period));
  const d = q.data;
  const several = (d?.window.months ?? 1) > 1;
  const search = new URLSearchParams(periodQuery(period)).toString();
  const targetLabel = t(several ? 'sales.dashboard.periodTarget' : 'sales.dashboard.monthlyTarget');
  // The scope of each collection card, said on it [DECISIONS §42 Q55 (a)].
  const basis = (card: BoardCard) =>
    card.basis === 'open'
      ? t('sales.dashboard.basisOpen')
      : card.basis === 'period'
        ? t(several ? 'sales.dashboard.basisPeriod' : 'sales.dashboard.basisMonth')
        : undefined;
  return (
    <>
      <PageHeader
        title={t('sales.dashboard.title')}
        subtitle={d?.scope === 'own' ? t('sales.dashboard.subtitleOwn') : t('sales.dashboard.subtitle')}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <SalesPeriodControl value={period} onChange={setPeriod} />
            <DashboardFreshness
              computedAt={d?.computedAt}
              fetching={q.isFetching}
              onRefresh={() => void q.refetch()}
            />
            {can('sales.reports', 'view') && (
              <Link
                to={`/sales/reports?${new URLSearchParams({ report: 'performance', ...periodQuery(period) })}`}
                className={`inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 ${TAP_H}`}
              >
                <FileBarChart className="size-4" aria-hidden />
                {t('sales.dashboard.performanceReport')}
              </Link>
            )}
          </div>
        }
      />
      <StaleCard department="sales" />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d ? (
        <Spinner />
      ) : (
        <CompareWindow.Provider value={d.comparison}>
          <div className="space-y-5">
            {!d.financeDataAvailable && <Alert kind="info">{t('sales.kpi.noFinanceData')}</Alert>}
            <KpiStrip kpis={d.kpis} search={search} window={d.comparison} />

            <Group title={t('sales.dashboard.groups.sales')}>
              {d.sales.revenue && <Stat label={t('sales.dashboard.revenue')} card={d.sales.revenue} money />}
              <Stat label={t('sales.dashboard.achieved')} card={d.sales.achieved} money />
              <Stat label={targetLabel} card={d.sales.monthlyTarget} money />
              <Stat
                label={t('sales.dashboard.achievementPct')}
                card={d.sales.achievementBp}
                format={(v) => pct(v)}
              />
              <Stat label={t('sales.dashboard.remaining')} card={d.sales.remaining} money />
              <Stat label={t('sales.dashboard.openDealsValue')} card={d.sales.openDealsValue} money />
              <Stat label={t('sales.dashboard.won')} card={d.sales.won} tone="green" />
              <Stat label={t('sales.dashboard.lost')} card={d.sales.lost} tone="red" />
            </Group>

            <Group title={t('sales.dashboard.groups.customers')}>
              <Stat label={t('sales.dashboard.customersTotal')} card={d.customers.total} />
              <Stat label={t('sales.dashboard.customersNew')} card={d.customers.new} />
              <Stat label={t('sales.dashboard.customersPotential')} card={d.customers.potential} />
              <Stat label={t('sales.dashboard.customersActive')} card={d.customers.active} />
              <Stat
                label={t('sales.dashboard.customersFollowUp')}
                card={d.customers.followUpDue}
                tone="amber"
              />
              <Stat label={t('sales.dashboard.customersFromCs')} card={d.customers.referredFromCs} />
            </Group>

            <Group title={t('sales.dashboard.groups.opportunities')}>
              <Stat label={t('sales.dashboard.oppNew')} card={d.opportunities.new} />
              <Stat label={t('sales.dashboard.oppInProgress')} card={d.opportunities.inProgress} />
              <Stat label={t('sales.dashboard.quotesSent')} card={d.opportunities.quotesSent} />
              <Stat
                label={t('sales.dashboard.quotesAccepted')}
                card={d.opportunities.quotesAccepted}
                tone="green"
              />
              <Stat
                label={t('sales.dashboard.quotesRejected')}
                card={d.opportunities.quotesRejected}
                tone="red"
              />
              <Stat
                label={t('sales.dashboard.oppFollowUpOverdue')}
                card={d.opportunities.followUpOverdue}
                tone="amber"
              />
            </Group>

            {d.employees && (
              <Card title={t('sales.dashboard.groups.employees')}>
                <Table
                  // A phone card: the employee, the target, the achieved and its share [DECISIONS §46 M4].
                  primary={[0, 1, 2, 3]}
                  head={[
                    t('sales.customers.owner'),
                    targetLabel,
                    t('sales.dashboard.achieved'),
                    t('sales.dashboard.achievementPct'),
                    t('sales.dashboard.openTasks'),
                    t('sales.dashboard.scheduledMeetings'),
                  ]}
                >
                  {d.employees.map((e) => (
                    <tr key={e.userId}>
                      <Td className="font-medium">
                        <Link to={e.links.customers} className="text-brand-700 hover:underline">
                          {e.name}
                        </Link>
                      </Td>
                      <Td className="tabular">
                        {e.target === null ? '—' : sar(e.target)}
                        <TargetMonthsMark entered={e.targetMonthsEntered} months={d.window.months} />
                      </Td>
                      <Td className="tabular">
                        <Link to={e.links.achieved} className="hover:underline">
                          {e.achieved === null ? '—' : sar(e.achieved)}
                        </Link>
                      </Td>
                      <Td>
                        <Progress bp={e.achievementBp} />
                      </Td>
                      <Td className="tabular">
                        <Link to={e.links.tasks} className="hover:underline">
                          {e.openTasks}
                        </Link>
                      </Td>
                      <Td className="tabular">{e.scheduledMeetings}</Td>
                    </tr>
                  ))}
                </Table>
              </Card>
            )}

            <Group title={t('sales.dashboard.groups.collection')}>
              <Stat
                label={t('sales.dashboard.invoicesTotal')}
                caption={basis(d.collection.invoices)}
                card={d.collection.invoices}
                withAmount
              />
              <Stat
                label={t('sales.dashboard.invoicesPaid')}
                caption={basis(d.collection.paid)}
                card={d.collection.paid}
                withAmount
                tone="green"
              />
              <Stat
                label={t('sales.dashboard.invoicesUnpaid')}
                caption={basis(d.collection.unpaid)}
                card={d.collection.unpaid}
                withAmount
                tone="amber"
              />
              <Stat
                label={t('sales.dashboard.invoicesOverdue')}
                caption={basis(d.collection.overdue)}
                card={d.collection.overdue}
                withAmount
                tone="red"
              />
              <Stat
                label={t('sales.dashboard.avgCollection')}
                card={d.collection.avgCollectionDays}
                format={(v) => days(v)}
              />
            </Group>

            {d.budget && (
              <Card
                title={
                  <span className="inline-flex items-center gap-2">
                    <Lock className="size-4 text-slate-400" aria-hidden />{' '}
                    {t('sales.dashboard.groups.budget')}
                  </span>
                }
              >
                <p className="mb-3 text-xs text-slate-500">{t('sales.dashboard.budgetReadOnly')}</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <ReadOnly label={t('sales.dashboard.deptRevenue')} value={d.budget.revenueHalalas} />
                  <ReadOnly label={t('sales.dashboard.spent')} value={d.budget.spentHalalas} />
                  <ReadOnly
                    label={t('sales.dashboard.budgetRemaining')}
                    value={d.budget.remainingBudgetHalalas}
                  />
                </div>
                {!d.budget.budgetsAvailable && (
                  <p className="mt-3 text-xs text-slate-500">{t('sales.dashboard.noBudgetYet')}</p>
                )}
              </Card>
            )}
          </div>
        </CompareWindow.Provider>
      )}
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold text-slate-700">{title}</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{children}</div>
    </section>
  );
}

function Stat({
  label,
  caption,
  card,
  money,
  withAmount,
  tone,
  format,
}: {
  label: string;
  /** What the figure covers, when the cards of one group do not cover the same thing. */
  caption?: string;
  card: BoardCard;
  money?: boolean;
  withAmount?: boolean;
  tone?: 'green' | 'red' | 'amber';
  format?: (v: number | null) => string;
}) {
  const window = useContext(CompareWindow);
  const value =
    card.value === null
      ? '—'
      : format
        ? format(card.value)
        : money
          ? sar(card.value)
          : card.value.toLocaleString('ar-SA-u-nu-latn');
  const body = (
    <>
      {caption && <div className="mb-0.5 text-[11px] font-medium text-slate-500">{caption}</div>}
      <div className="text-xs text-slate-600">{label}</div>
      <div
        className={cx(
          'mt-1 text-lg font-bold tabular sm:text-xl',
          tone === 'green' && 'text-emerald-700',
          tone === 'red' && 'text-red-700',
          tone === 'amber' && 'text-amber-700',
        )}
      >
        {value}
      </div>
      {withAmount && card.amountHalalas !== undefined && (
        <div className="mt-0.5 text-xs text-slate-500 tabular">{sar(card.amountHalalas ?? undefined)}</div>
      )}
      <TargetMonthsMark entered={card.monthsEntered} months={card.months} />
      {/* The invoices' cards are compared on their amount, the others on their figure (DECISIONS §45 Q1). */}
      <KpiDelta
        compare={card.compare}
        value={withAmount ? card.amountHalalas : card.value}
        snapshot={card.snapshot}
        window={window}
      />
    </>
  );
  return card.link ? (
    <Link
      to={card.link}
      className="block rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:border-brand-300 hover:bg-brand-50/40"
    >
      {body}
    </Link>
  ) : (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">{body}</div>
  );
}

function ReadOnly({ label, value }: { label: string; value: number | null }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <div className="text-xs text-slate-600">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular text-slate-800">
        {value === null ? (
          <span className="text-sm font-normal text-slate-500">{t('sales.dashboard.noFinancialData')}</span>
        ) : (
          sar(value)
        )}
      </div>
    </div>
  );
}

export function Progress({ bp }: { bp: number | null }) {
  if (bp === null) return <span className="text-slate-400">—</span>;
  const w = Math.min(100, Math.max(0, bp / 100));
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-20 overflow-hidden rounded-full bg-slate-100" aria-hidden>
        <div
          className={cx(
            'h-full rounded-full',
            bp >= 10_000 ? 'bg-emerald-500' : bp >= 7_000 ? 'bg-amber-500' : 'bg-red-500',
          )}
          style={{ width: `${w}%` }}
        />
      </div>
      <span className="text-xs tabular">{pct(bp)}</span>
    </div>
  );
}

/** The five SAL §11 KPIs as a compact strip; the full board is on /sales/kpi. */
export function KpiStrip({
  kpis,
  search,
  window,
}: {
  kpis: KpiValue[];
  search?: string;
  window?: KpiComparisonWindow | null;
}) {
  const { t } = useTranslation();
  return (
    <div className={`grid grid-cols-2 gap-3 ${kpis.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-5'}`}>
      {kpis.map((k) => (
        <Link
          key={k.code}
          to={search ? `/sales/kpi?${search}` : '/sales/kpi'}
          className="block rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:bg-slate-50"
        >
          <div className="flex flex-wrap items-start justify-between gap-1">
            <span className="text-xs text-slate-600">{k.nameAr}</span>
            <span className="shrink-0 whitespace-nowrap">
              <Badge tone={kpiTone[k.status]}>{t(`sales.kpi.statuses.${k.status}`)}</Badge>
            </span>
          </div>
          <div className="mt-1 text-lg font-bold tabular">{formatKpi(k.unit, k.actual)}</div>
          <KpiDelta compare={k.compare} value={k.actual} window={window} />
          <div className="text-xs text-slate-500 tabular">
            {t('sales.kpi.target')}: {formatKpi(k.unit, k.target)}
            {k.direction === 'lower' && k.target !== null ? ` ${t('sales.kpi.orLess')}` : ''}
          </div>
        </Link>
      ))}
    </div>
  );
}
