import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { Card, EmptyState, Field, PageHeader, QueryError, Select, Spinner, Table, Td } from '@/shared/ui';
import { OID, PeriodPicker, cardValue } from '../governance/HomePage';
import { useBdMeta } from './_data';
import { BdReaderOnly, TAP } from './_ui';

/**
 * «التحليل والتقارير — تحليل نتائج الإدارات» [BD §1.7, §1.3; plan §12.2]: per department, its targets in the one store for
 * the period with achievement and gap (read live from the owning modules), and the trend of the average achievement over
 * the last periods. The door's reports and BD's own registers are the «التقارير».
 */
interface DeptResult {
  departmentId: string;
  departmentNameAr: string;
  targets: number;
  below: number;
  achieved: number;
  exceeded: number;
  noActual: number;
  achievementBp: number | null;
  moneyGap: number;
  /** BD-r هـ: every department of the org structure is listed; one with no target in the period says so. */
  noTargets: boolean;
}
interface TargetRow {
  _id: string;
  number: string;
  measureAr: string;
  siteNameAr: string;
  statusAr: string;
  status: string;
  achievementBp: number | null;
  gap: number | null;
  unit: string;
}
interface Analysis {
  period: string;
  periodAr: string;
  from: string;
  to: string;
  departments: DeptResult[];
  trend: { period: string; periodAr: string; achievementBp: number | null }[];
  targets: TargetRow[];
}
const nf = new Intl.NumberFormat('ar-SA');
const pct = (bp: number | null, t: (k: string) => string) => cardValue({ value: bp, unit: 'bp' }, t);

export function BdAnalysisPage() {
  const { t } = useTranslation();
  const meta = useBdMeta();
  const [sp, setSp] = useSearchParams();
  const period = sp.get('period') ?? '';
  const departmentId = sp.get('departmentId') ?? '';
  const qs = new URLSearchParams({ ...(period ? { period } : {}), ...(departmentId ? { departmentId } : {}) }).toString();
  const q = useQuery({ queryKey: ['bd', 'analysis', qs], queryFn: () => get<Analysis>(`/bd/analysis${qs ? `?${qs}` : ''}`), enabled: !!meta.data?.reader });
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  return (
    <BdReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('bd.analysis.title')} subtitle={t('bd.analysis.subtitle')} />
        <PeriodPicker current={q.data?.period ?? period} setPeriod={(p) => set('period', p)} range={q.data ? t('gov.dash.range', { period: q.data.periodAr, from: q.data.from, to: q.data.to }) : ''} />
        <Card>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('bd.door.department')}>
              <Select value={departmentId} onChange={(e) => set('departmentId', e.target.value)}>
                <option value="">{t('bd.common.all')}</option>
                {(meta.data?.departments ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nameAr}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {meta.data?.door && (
            <p className="mt-2 text-sm">
              <Link className={`text-brand-700 hover:underline ${TAP}`} to="/bd/departments">
                {t('bd.analysis.reports')}
              </Link>
            </p>
          )}
        </Card>
        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : (
          q.data && (
            <>
              {!q.data.departments.length ? (
                <EmptyState title={t('bd.analysis.empty')} />
              ) : (
                <Card title={t('bd.analysis.byDepartment')}>
                  {/* On a phone: the department, its targets, those below, the achievement and the money gap (DECISIONS §46 M8). */}
                  <Table primary={[0, 1, 2, 6, 7]} head={[t('bd.door.department'), t('bd.analysis.targets'), t('bd.analysis.below'), t('bd.analysis.achieved'), t('bd.analysis.exceeded'), t('bd.analysis.noActual'), t('bd.analysis.achievement'), t('bd.analysis.moneyGap')]}>
                    {q.data.departments.map((d) => (
                      <tr key={d.departmentId}>
                        <Td className="min-w-36">
                          {OID.test(d.departmentId) ? (
                            <button type="button" className="text-brand-700 hover:underline" onClick={() => set('departmentId', d.departmentId)}>
                              {d.departmentNameAr}
                            </button>
                          ) : (
                            d.departmentNameAr
                          )}
                        </Td>
                        {d.noTargets ? (
                          <Td colSpan={7} className="text-slate-500">
                            {t('bd.analysis.noTargets')}
                          </Td>
                        ) : (
                          <>
                            <Td>{nf.format(d.targets)}</Td>
                            <Td className={d.below ? 'font-semibold text-red-700' : ''}>{nf.format(d.below)}</Td>
                            <Td>{nf.format(d.achieved)}</Td>
                            <Td>{nf.format(d.exceeded)}</Td>
                            <Td>{nf.format(d.noActual)}</Td>
                            <Td>
                              <bdi>{pct(d.achievementBp, t)}</bdi>
                            </Td>
                            <Td>
                              <bdi>{cardValue({ value: d.moneyGap, unit: 'halalas' }, t)}</bdi>
                            </Td>
                          </>
                        )}
                      </tr>
                    ))}
                  </Table>
                </Card>
              )}
              <Card title={t('bd.analysis.trend')}>
                <Table head={[t('bd.analysis.period'), t('bd.analysis.achievement')]}>
                  {q.data.trend.map((x) => (
                    <tr key={x.period}>
                      <Td>{x.periodAr}</Td>
                      <Td>
                        <bdi>{pct(x.achievementBp, t)}</bdi>
                      </Td>
                    </tr>
                  ))}
                </Table>
              </Card>
              {q.data.targets.length > 0 && (
                <Card title={t('bd.analysis.departmentTargets')}>
                  <Table primary={[0, 1, 2, 3, 4]} head={[t('gov.targets.number'), t('gov.targets.measure'), t('gov.targets.site'), t('bd.analysis.achievement'), t('gov.targets.status')]}>
                    {q.data.targets.map((r) => (
                      <tr key={r._id}>
                        <Td>
                          <Link className="font-mono text-brand-700 hover:underline" to={`/bd/targets/${r._id}`}>
                            <bdi dir="ltr">{r.number}</bdi>
                          </Link>
                        </Td>
                        <Td>{r.measureAr}</Td>
                        <Td>{r.siteNameAr}</Td>
                        <Td>
                          <bdi>{pct(r.achievementBp, t)}</bdi>
                        </Td>
                        <Td className={r.status === 'below' ? 'font-semibold text-red-700' : ''}>{r.statusAr}</Td>
                      </tr>
                    ))}
                  </Table>
                </Card>
              )}
            </>
          )
        )}
      </div>
    </BdReaderOnly>
  );
}
