import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { KpiComparison, KpiComparisonWindow, KpiFreshness } from '@eayni/shared';
import { get } from '@/lib/api';
import { Card, Field, Input, PageHeader, QueryError, Select, Spinner, Table, Td } from '@/shared/ui';
import { DashboardFreshness, KpiDelta } from '@/shared/ui/KpiDelta';
import { ReaderOnly } from './_ui';
import { GovStaleCard } from './StalePage';

/** «لوحة تحكم شاملة لمتابعة الأداء المالي والإداري والتشغيلي» [GOV §1.2; plan §9.1; Q21]: every card opens the list behind it. */
export interface DashCard {
  key: string;
  value: number | null;
  unit: 'count' | 'halalas' | 'kg' | 'hours' | 'bp';
  link: string | null;
  tone?: 'red' | 'amber' | 'green' | 'slate';
  /** Against the same days of the period before (DECISIONS §45 Q1), or «لقطة حالية» for what counts now (Q2). */
  compare?: KpiComparison | null;
  snapshot?: boolean;
}
interface Dashboard extends KpiFreshness {
  period: string;
  periodAr: string;
  from: string;
  to: string;
  financial: DashCard[];
  administrative: DashCard[];
  operational: DashCard[];
  governance: DashCard[];
  targets: DashCard[];
  departments: DepartmentAchievement[];
  headcountByDepartment: { code: string; nameAr: string; headcount: number }[];
}

/** One department of the org structure and its targets of the period (BD-r هـ); `noTargets` when it has none. */
export interface DepartmentAchievement {
  departmentId: string;
  departmentCode: string;
  departmentNameAr: string;
  targets: number;
  below: number;
  achieved: number;
  exceeded: number;
  noActual: number;
  achievementBp: number | null;
  moneyGap: number;
  noTargets: boolean;
}
const SECTIONS = ['governance', 'financial', 'administrative', 'operational', 'targets'] as const;
const nf = (max = 0) => new Intl.NumberFormat('ar-SA', { maximumFractionDigits: max });

export function cardValue(c: Pick<DashCard, 'value' | 'unit'>, t: (k: string) => string): string {
  if (c.value === null) return '—';
  if (c.unit === 'halalas') return `${nf(2).format(c.value / 100)} ${t('gov.dash.units.sar')}`;
  if (c.unit === 'kg') return `${nf().format(c.value)} ${t('gov.dash.units.kg')}`;
  if (c.unit === 'hours') return `${nf(1).format(c.value)} ${t('gov.dash.units.hours')}`;
  if (c.unit === 'bp') return new Intl.NumberFormat('ar-SA', { style: 'percent', maximumFractionDigits: 1 }).format(c.value / 10_000);
  return nf().format(c.value);
}
const TONE: Record<string, string> = { red: 'border-red-300 bg-red-50', amber: 'border-amber-300 bg-amber-50', green: 'border-green-300 bg-green-50', slate: '' };

/** A card of the board; its change follows the page's Arabic-Indic digits (DECISIONS §41.4, §45). */
export function DashCardView({ c, labels = 'gov.dash.cards', window }: { c: DashCard; labels?: string; window?: KpiComparisonWindow | null }) {
  const { t } = useTranslation();
  const body = (
    <Card className={`h-full ${c.tone ? TONE[c.tone] : ''}`}>
      <p className="text-sm text-slate-600">{t(`${labels}.${c.key}`)}</p>
      <p className={`mt-1 text-2xl font-semibold ${c.tone === 'red' ? 'text-red-700' : ''}`}>
        <bdi>{cardValue(c, t)}</bdi>
      </p>
      <KpiDelta compare={c.compare} value={c.value} snapshot={c.snapshot} window={window} digits="arab" />
    </Card>
  );
  return c.link ? (
    <Link to={c.link} className="block h-full rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
      {body}
    </Link>
  ) : (
    body
  );
}

/**
 * «نسبة تحقيق الإدارات» [BD-r هـ; DECISIONS §35 «BD-r part 2»]: every department of the association with its average
 * achievement in the period; a department with no target says «لا توجد مستهدفات» instead of being left out. Also on
 * Business Development's «لوحة الأداء».
 */
export function DepartmentsAchievement({ rows, linkOf }: { rows: DepartmentAchievement[]; linkOf: (r: DepartmentAchievement) => string }) {
  const { t } = useTranslation();
  if (!rows.length) return null;
  return (
    <Card>
      <h2 className="text-lg font-semibold">{t('gov.dash.departmentsTitle')}</h2>
      <p className="mb-2 text-sm text-slate-500">{t('gov.dash.departmentsHint')}</p>
      <Table head={[t('gov.dash.department'), t('gov.dash.targetsCount'), t('gov.dash.achievement')]}>
        {rows.map((d) => (
          <tr key={d.departmentId}>
            <Td className="min-w-36">
              <Link className="text-brand-700 hover:underline" to={linkOf(d)}>
                {d.departmentNameAr}
              </Link>
            </Td>
            <Td>{nf().format(d.targets)}</Td>
            <Td className={d.noTargets ? 'text-slate-500' : d.below ? 'font-semibold text-red-700' : ''}>
              {d.noTargets ? t('gov.dash.noTargets') : <bdi>{cardValue({ value: d.achievementBp, unit: 'bp' }, t)}</bdi>}
            </Td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

/** A department of the org chart (a target of a department outside it is counted under its own name, without an id). */
export const OID = /^[a-f\d]{24}$/i;

const thisYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(new Date()));
const YEARS = [thisYear - 1, thisYear, thisYear + 1];
const kindOf = (p: string) => (/^\d{4}$/.test(p) ? 'yearly' : /-Q\d$/.test(p) ? 'quarterly' : 'monthly');

/** The period of a board — a month, a quarter or a year (also Business Development's «لوحة الأداء», bd-b2). */
export function PeriodPicker({ current, setPeriod, range }: { current: string; setPeriod: (p: string) => void; range: string }) {
  const { t } = useTranslation();
  const kind = kindOf(current || 'x-01');
  const year = current.slice(0, 4) || String(thisYear);
  return (
    <Card>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('gov.dash.periodKind')}>
          <Select value={kind} onChange={(e) => setPeriod(e.target.value === 'yearly' ? year : e.target.value === 'quarterly' ? `${year}-Q1` : `${year}-01`)}>
            {(['monthly', 'quarterly', 'yearly'] as const).map((k) => (
              <option key={k} value={k}>
                {t(`gov.targets.kinds.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        {kind === 'monthly' && (
          <Field label={t('gov.dash.month')}>
            <Input type="month" value={current} onChange={(e) => setPeriod(e.target.value)} />
          </Field>
        )}
        {kind !== 'monthly' && (
          <Field label={t('gov.targets.year')}>
            <Select value={year} onChange={(e) => setPeriod(kind === 'yearly' ? e.target.value : `${e.target.value}${current.slice(4) || '-Q1'}`)}>
              {YEARS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {kind === 'quarterly' && (
          <Field label={t('gov.dash.quarter')}>
            <Select value={current.slice(5) || 'Q1'} onChange={(e) => setPeriod(`${year}-${e.target.value}`)}>
              {['Q1', 'Q2', 'Q3', 'Q4'].map((x, i) => (
                <option key={x} value={x}>
                  {t(`gov.dash.quarters.${i + 1}`)}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      {range && <p className="mt-2 text-sm text-slate-500">{range}</p>}
    </Card>
  );
}

/** «الحوكمة والرقابة» home: the performance board for a month, a quarter or a year. */
export function GovHomePage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const period = sp.get('period') ?? '';
  const q = useQuery({ queryKey: ['governance', 'dashboard', period], queryFn: () => get<Dashboard>(`/governance/dashboard${period ? `?period=${encodeURIComponent(period)}` : ''}`, { cache: 'no-store' }) });
  const current = q.data?.period ?? period;
  const setPeriod = (p: string) => setSp(p ? { period: p } : {}, { replace: true });
  return (
    <ReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('gov.dash.title')} subtitle={t('gov.dash.subtitle')} actions={<DashboardFreshness computedAt={q.data?.computedAt} fetching={q.isFetching} onRefresh={() => void q.refetch()} />} />
        <PeriodPicker current={current} setPeriod={setPeriod} range={q.data ? t('gov.dash.range', { period: q.data.periodAr, from: q.data.from, to: q.data.to }) : ''} />
        <GovStaleCard />
        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : (
          q.data && (
            <>
              {SECTIONS.map((s) => (
                <section key={s} className="space-y-2">
                  <h2 className="text-lg font-semibold">{t(`gov.dash.sections.${s}`)}</h2>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {q.data[s].map((c) => (
                      <DashCardView key={c.key} c={c} window={q.data.comparison} />
                    ))}
                  </div>
                </section>
              ))}
              <DepartmentsAchievement rows={q.data.departments ?? []} linkOf={(d) => `/governance/targets?period=${encodeURIComponent(q.data.period)}${!d.noTargets && OID.test(d.departmentId) ? `&departmentId=${d.departmentId}` : ''}`} />
              {q.data.headcountByDepartment.length > 0 && (
                <Card>
                  <h2 className="mb-2 text-lg font-semibold">{t('gov.dash.headcountTitle')}</h2>
                  <Table head={[t('gov.hub.department'), t('gov.hub.headcount')]}>
                    {q.data.headcountByDepartment.map((d) => (
                      <tr key={d.code}>
                        <Td>
                          <Link className="text-brand-700 hover:underline" to={`/governance/departments/${d.code}`}>
                            {d.nameAr}
                          </Link>
                        </Td>
                        <Td>{nf().format(d.headcount)}</Td>
                      </tr>
                    ))}
                  </Table>
                </Card>
              )}
              <p className="text-xs text-slate-500">{t('gov.dash.readOnly')}</p>
            </>
          )
        )}
      </div>
    </ReaderOnly>
  );
}
