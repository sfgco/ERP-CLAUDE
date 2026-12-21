import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Award, BarChart3, Building2, HandHeart, Handshake, Leaf, ScrollText, Trash2 } from 'lucide-react';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Card, cx, EmptyState, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { Stat, TAP, TAP_LINE } from './_ui';
import { NewRecordDialog, RecordTypesGuide, useNewRecordTypes } from './NewRecord';

interface Home {
  titleAr: string;
  options: { key: string; labelAr: string; to: string; available: boolean }[];
  counts: { openInitiatives: number; atOps: number; rejected: number; openDestruction: number; entities: number; doneThisYear: number };
  upcoming: { _id: string; number: string; nameAr: string; scheduledAt: string | null; region: string }[];
}
const ICON: Record<string, typeof Leaf> = { initiatives: Leaf, partnerships: Handshake, volunteering: HandHeart, reports: BarChart3, plans: ScrollText, certificates: Award };

/**
 * الصفحة الرئيسية للقسم [SUS §5]: the page «التنمية المستدامة والشراكات» with its six options in the spec's order and
 * wording. An option whose screens come in a later slice is shown, marked «قريباً».
 */
export function SustainabilityHomePage() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const q = useQuery({ queryKey: ['sus', 'home'], queryFn: () => get<Home>('/sustainability/home') });
  // «تسجيل جديد» asks the type (SR2, DECISIONS §43 Q6 (c)); the existing buttons on each page stay.
  const [adding, setAdding] = useState(false);
  const canAdd = useNewRecordTypes().length > 0;
  const d = q.data;
  return (
    <>
      <PageHeader
        title={t('sus.home.title')}
        subtitle={t('sus.home.subtitle')}
        actions={canAdd && <Button onClick={() => setAdding(true)}>{t('sus.newRecord.button')}</Button>}
      />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {d.options.map((o, i) => {
              const Icon = ICON[o.key] ?? Leaf;
              const body = (
                <>
                  <Icon className="size-6 shrink-0 text-brand-700" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-slate-400 tabular">{i + 1}</span>
                    <span className="block font-semibold text-slate-900">{o.labelAr}</span>
                    <span className="block text-xs text-slate-500">{t(`sus.home.hint.${o.key}`)}</span>
                  </span>
                  {!o.available && <Badge tone="slate">{t('sus.home.soon')}</Badge>}
                </>
              );
              return o.available ? (
                <Link key={o.key} to={o.to} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-brand-300">
                  {body}
                </Link>
              ) : (
                <div key={o.key} className="flex items-center gap-3 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4" aria-disabled>
                  {body}
                </div>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Link to="/sustainability/initiatives?open=true"><Stat label={t('sus.home.openInitiatives')} value={d.counts.openInitiatives} /></Link>
            <Link to="/sustainability/initiatives?open=true"><Stat label={t('sus.home.atOps')} value={d.counts.atOps} /></Link>
            <Link to="/sustainability/initiatives?state=ops_rejected"><Stat label={t('sus.home.rejected')} value={d.counts.rejected} tone={d.counts.rejected ? 'red' : undefined} /></Link>
            <Link to="/sustainability/initiatives?state=done"><Stat label={t('sus.home.doneThisYear')} value={d.counts.doneThisYear} /></Link>
            <Link to="/sustainability/destruction?open=true"><Stat label={t('sus.home.openDestruction')} value={d.counts.openDestruction} /></Link>
            <Link to="/sustainability/partners"><Stat label={t('sus.home.entities')} value={d.counts.entities} /></Link>
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card title={t('sus.home.upcoming')} actions={<Link to="/calendar" className={cx('text-sm text-brand-700 hover:underline', TAP)}>{t('nav.calendar')}</Link>}>
              {!d.upcoming.length ? (
                <EmptyState title={t('sus.home.noUpcoming')} />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {d.upcoming.map((u) => (
                    <li key={u._id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <Link to={`/sustainability/initiatives/${u._id}`} className={cx('min-w-0 truncate font-medium text-brand-700 hover:underline', TAP_LINE)}>
                        {u.nameAr}
                      </Link>
                      <span className="shrink-0 text-xs text-slate-500 tabular">{formatDateTime(u.scheduledAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title={t('sus.newRecord.guideTitle')} className="lg:col-span-2">
              <p className="mb-2 text-xs text-slate-500">{t('sus.newRecord.guideHint')}</p>
              <RecordTypesGuide />
            </Card>
            <Card title={t('sus.home.more')}>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Link to="/sustainability/destruction" className="flex items-center gap-2 rounded-lg border border-slate-200 p-3 text-sm font-medium hover:border-brand-300">
                  <Trash2 className="size-5 text-brand-700" aria-hidden />
                  {t('nav.susDestruction')}
                </Link>
                <Link to="/sustainability/partners" className="flex items-center gap-2 rounded-lg border border-slate-200 p-3 text-sm font-medium hover:border-brand-300">
                  <Building2 className="size-5 text-brand-700" aria-hidden />
                  {t('nav.susEntities')}
                </Link>
              </div>
            </Card>
          </div>
        </div>
      )}
      {adding && <NewRecordDialog onClose={() => setAdding(false)} />}
    </>
  );
}
