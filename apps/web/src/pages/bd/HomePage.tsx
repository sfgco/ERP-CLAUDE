import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { KpiFreshness } from '@eayni/shared';
import { get } from '@/lib/api';
import { Badge, Card, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { DashboardFreshness } from '@/shared/ui/KpiDelta';
import { DashCardView, DepartmentsAchievement, OID, PeriodPicker, type DashCard, type DepartmentAchievement } from '../governance/HomePage';
import { useBdMeta, type BdTile } from './_data';
import { BdReaderOnly } from './_ui';

/**
 * «تطوير الأعمال» — the menu of [BD §1.7], drawn as the PDF draws it: twelve tiles with a title and a caption, in its order.
 * A tile whose screen is not built yet is shown and marked; «الشؤون القانونية» opens Legal's own sender screens (answer b).
 */
export function BdTiles({ tiles }: { tiles: BdTile[] }) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tiles.map((tile) => {
        const body = (
          <>
            <p className="text-lg font-semibold text-slate-900">{tile.titleAr}</p>
            <p className="mt-1 text-sm text-slate-500">{tile.captionAr}</p>
            {!tile.ready && (
              <span className="mt-2 inline-block">
                <Badge tone="slate">{t('bd.home.notReady')}</Badge>
              </span>
            )}
          </>
        );
        return tile.ready ? (
          <Link key={tile.key} to={tile.to} className="block rounded-xl border border-slate-200 bg-white p-4 text-center shadow-sm transition hover:border-brand-400 hover:shadow">
            {body}
          </Link>
        ) : (
          <div key={tile.key} className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center">
            {body}
          </div>
        );
      })}
    </div>
  );
}

interface Dashboard extends KpiFreshness {
  period: string;
  periodAr: string;
  from: string;
  to: string;
  financial: DashCard[];
  administrative: DashCard[];
  operational: DashCard[];
  targets: DashCard[];
  work: DashCard[];
  departments: DepartmentAchievement[];
}
const SECTIONS = ['work', 'financial', 'administrative', 'operational', 'targets'] as const;

/**
 * «لوحة الأداء — أداء جميع الإدارات» [BD §1.2, §1.7; plan §12.1]: the menu, then the board for a month, a quarter or a
 * year — Finance's, HR's and the operating departments' own figures, read-only, with BD's profitability, the targets by
 * status and BD's own work. Every card opens the list or the report behind it.
 */
export function BdHomePage() {
  const { t } = useTranslation();
  const meta = useBdMeta();
  const [sp, setSp] = useSearchParams();
  const period = sp.get('period') ?? '';
  const q = useQuery({ queryKey: ['bd', 'dashboard', period], queryFn: () => get<Dashboard>(`/bd/dashboard${period ? `?period=${encodeURIComponent(period)}` : ''}`, { cache: 'no-store' }), enabled: !!meta.data?.reader });
  const current = q.data?.period ?? period;
  const setPeriod = (p: string) => setSp(p ? { period: p } : {}, { replace: true });
  return (
    <BdReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('bd.home.title')} subtitle={t('bd.home.subtitle')} />
        <Card title={t('bd.home.menu')}>
          <BdTiles tiles={meta.data?.tiles ?? []} />
        </Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold">{t('bd.dash.title')}</h2>
          <DashboardFreshness computedAt={q.data?.computedAt} fetching={q.isFetching} onRefresh={() => void q.refetch()} />
        </div>
        <PeriodPicker current={current} setPeriod={setPeriod} range={q.data ? t('gov.dash.range', { period: q.data.periodAr, from: q.data.from, to: q.data.to }) : ''} />
        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : (
          q.data && (
            <>
              {SECTIONS.filter((s) => q.data[s].length).map((s) => (
                <section key={s} className="space-y-2">
                  <h3 className="text-lg font-semibold">{t(`bd.dash.sections.${s}`)}</h3>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {q.data[s].map((c) => (
                      <DashCardView key={c.key} c={c} labels="bd.dash.cards" window={q.data.comparison} />
                    ))}
                  </div>
                </section>
              ))}
              <DepartmentsAchievement rows={q.data.departments ?? []} linkOf={(d) => `/bd/analysis?period=${encodeURIComponent(q.data.period)}${OID.test(d.departmentId) ? `&departmentId=${d.departmentId}` : ''}`} />
              <p className="text-xs text-slate-500">{t('bd.dash.readOnly')}</p>
            </>
          )
        )}
      </div>
    </BdReaderOnly>
  );
}
