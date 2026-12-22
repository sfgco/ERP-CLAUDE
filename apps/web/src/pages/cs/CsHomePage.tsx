import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { Card, EmptyState, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { type ConversationCard } from './_data';
import { ConversationItem, Stat, TAP, TAP_H } from './_ui';
import { useCsMeta } from './_data';
import { SandboxBox } from './ManagementPages';

interface Home {
  counts: Record<'myOpen' | 'unassigned' | 'new' | 'awaitingReply' | 'transferred' | 'overdue' | 'completed', number>;
  mine: ConversationCard[];
  byChannel: { key: string; labelAr: string; open: number }[];
  byType: { key: string; labelAr: string; open: number }[];
}

/** الصفحة الرئيسية لخدمة العملاء [CS §6.13]: what waits for me and for the department; every figure opens its list. */
export function CsHomePage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['cs', 'home'], queryFn: () => get<Home>('/cs/home') });
  const meta = useCsMeta();
  const d = q.data;
  return (
    <>
      <PageHeader title={t('cs.home.title')} subtitle={t('cs.home.subtitle')} />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            <Link to="/cs/inbox?open=true&assignee=me"><Stat label={t('cs.home.myOpen')} value={d.counts.myOpen} /></Link>
            <Link to="/cs/inbox?open=true&assignee=none"><Stat label={t('cs.home.unassigned')} value={d.counts.unassigned} tone={d.counts.unassigned ? 'amber' : undefined} /></Link>
            <Link to="/cs/inbox?state=new"><Stat label={t('cs.home.new')} value={d.counts.new} /></Link>
            <Link to="/cs/inbox?state=awaiting_reply"><Stat label={t('cs.home.awaitingReply')} value={d.counts.awaitingReply} /></Link>
            <Link to="/cs/inbox?state=transferred"><Stat label={t('cs.home.transferred')} value={d.counts.transferred} /></Link>
            <Link to="/cs/inbox?overdue=any"><Stat label={t('cs.home.overdue')} value={d.counts.overdue} tone={d.counts.overdue ? 'red' : undefined} /></Link>
            <Link to="/cs/inbox?state=completed"><Stat label={t('cs.home.completed')} value={d.counts.completed} /></Link>
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card title={t('cs.home.mine')} className="lg:col-span-2" actions={<Link to="/cs/inbox?open=true&assignee=me" className={`text-sm text-brand-700 hover:underline ${TAP}`}>{t('cs.home.all')}</Link>}>
              {!d.mine.length ? (
                <EmptyState title={t('cs.home.noMine')} />
              ) : (
                <ul className="space-y-2">
                  {d.mine.map((c) => (
                    <li key={c._id}>
                      <ConversationItem c={c} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <div className="space-y-4">
              <Card title={t('cs.home.byType')}>
                <ul className="divide-y divide-slate-100 text-sm">
                  {d.byType.map((x) => (
                    <li key={x.key}>
                      <Link to={`/cs/inbox?open=true&type=${x.key}`} className={`flex items-center justify-between py-1.5 hover:text-brand-700 ${TAP_H}`}>
                        <span>{x.labelAr}</span>
                        <span className="tabular font-medium">{x.open}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
              {meta.data?.sandbox && <SandboxBox />}
              <Card title={t('cs.home.byChannel')}>
                <ul className="divide-y divide-slate-100 text-sm">
                  {d.byChannel.map((x) => (
                    <li key={x.key}>
                      <Link to={`/cs/inbox?open=true&channel=${x.key}`} className={`flex items-center justify-between py-1.5 hover:text-brand-700 ${TAP_H}`}>
                        <span>{x.labelAr}</span>
                        <span className="tabular font-medium">{x.open}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
