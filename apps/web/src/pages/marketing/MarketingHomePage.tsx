import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CalendarDays, FolderKanban, Gauge, ListChecks, Megaphone, ScrollText } from 'lucide-react';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Badge, Card, cx, EmptyState, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { projectTone, type MarketingMeta, type ProjectCard } from './_data';
import { TAP, TAP_LINE } from './_ui';

interface Home {
  projects: { mine: ProjectCard[]; byState: Record<string, number> };
  campaignReportsDue: { _id: string; number: string; nameAr: string; endDate: string; dueAt: string | null; overdue: boolean }[];
  tasks: { _id: string; number: string; title: string; status: string; dueAt?: string | null; priority: string }[];
  sharedEvents: { _id: string; title: string; startAt: string; location?: string; eventKind?: string; prepStartAt?: string; prepStatus?: string }[];
  plans: { awaitingApproval: number; returned: number };
  quick: MarketingMeta['can'];
}

/**
 * الصفحة الرئيسية لقسم التسويق [MKT §17]: my projects, my tasks, the shared events ahead with their preparation, the
 * campaign reports that are due, the plans waiting for a decision, and the way into every Marketing screen.
 */
export function MarketingHomePage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({ queryKey: ['mkt', 'home'], queryFn: () => get<Home>('/marketing/home') });
  const d = q.data;
  const shortcuts = [
    { to: '/marketing/projects', label: t('nav.mktProjects'), icon: FolderKanban },
    { to: '/marketing/campaigns', label: t('nav.mktCampaigns'), icon: Megaphone },
    { to: '/marketing/plans', label: t('nav.mktPlans'), icon: ScrollText },
    { to: '/marketing/tasks', label: t('nav.mktTasks'), icon: ListChecks },
    { to: '/calendar/shared', label: t('nav.sharedCalendar'), icon: CalendarDays },
    { to: '/marketing/dashboard', label: t('nav.mktDashboard'), icon: Gauge },
  ];
  return (
    <>
      <PageHeader title={t('mkt.home.title')} subtitle={t('mkt.home.subtitle')} />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !d ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {shortcuts.map((s) => (
              <Link key={s.to} to={s.to} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm font-medium text-slate-800 shadow-sm hover:border-brand-300">
                <s.icon className="size-5 shrink-0 text-brand-700" aria-hidden />
                <span>{s.label}</span>
              </Link>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {(['planned', 'in_progress', 'paused', 'completed', 'cancelled'] as const).map((s) => (
              <Link key={s} to={`/marketing/projects?state=${s}`} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:border-brand-300">
                <div className="text-xs text-slate-500">{t(`mkt.projectStates.${s}`)}</div>
                <div className="text-2xl font-bold tabular">{d.projects.byState[s] ?? 0}</div>
              </Link>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card title={t('mkt.home.myProjects')} actions={<Link to="/marketing/projects" className={cx('text-sm text-brand-700 hover:underline', TAP)}>{t('mkt.common.all')}</Link>}>
              {!d.projects.mine.length ? (
                <EmptyState title={t('mkt.home.noProjects')} />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {d.projects.mine.map((p) => (
                    <li key={p._id} className="flex items-center justify-between gap-2 py-2">
                      <Link to={`/marketing/projects/${p._id}`} className={cx('min-w-0 truncate font-medium text-brand-700 hover:underline', TAP_LINE)}>
                        {p.nameAr}
                      </Link>
                      <Badge tone={projectTone[p.state]}>{p.stateAr}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title={t('mkt.home.myTasks')} actions={<Link to="/marketing/tasks" className={cx('text-sm text-brand-700 hover:underline', TAP)}>{t('nav.mktTasks')}</Link>}>
              {!d.tasks.length ? (
                <EmptyState title={t('mkt.home.noTasks')} />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {d.tasks.map((x) => (
                    <li key={x._id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <Link to={`/tasks/${x._id}`} className={cx('min-w-0 truncate text-brand-700 hover:underline', TAP_LINE)}>
                        {x.title}
                      </Link>
                      <span className="shrink-0 text-xs text-slate-500 tabular">{x.dueAt ? formatDate(x.dueAt) : '—'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title={t('mkt.home.sharedEvents')} actions={<Link to="/calendar/shared" className={cx('text-sm text-brand-700 hover:underline', TAP)}>{t('nav.sharedCalendar')}</Link>}>
              {!d.sharedEvents.length ? (
                <EmptyState title={t('mkt.home.noEvents')} />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {d.sharedEvents.map((e) => (
                    <li key={e._id} className="py-2 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <Link to={`/calendar/shared?event=${e._id}`} className={cx('min-w-0 truncate font-medium text-brand-700 hover:underline', TAP_LINE)}>
                          {e.title}
                        </Link>
                        {e.prepStatus && <Badge tone="amber">{e.prepStatus}</Badge>}
                      </div>
                      <div className="text-xs text-slate-500 tabular">
                        {formatDate(e.startAt)}
                        {e.prepStartAt && ` · ${t('mkt.shared.prepStart')}: ${formatDate(e.prepStartAt)}`}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title={t('mkt.home.reportsDue')} actions={<Link to="/marketing/campaigns?reportDue=true" className={cx('text-sm text-brand-700 hover:underline', TAP)}>{t('mkt.common.all')}</Link>}>
              {!d.campaignReportsDue.length ? (
                <EmptyState title={t('mkt.home.noReportsDue')} />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {d.campaignReportsDue.map((c) => (
                    <li key={c._id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <Link to={`/marketing/campaigns/${c._id}`} className={cx('min-w-0 truncate text-brand-700 hover:underline', TAP_LINE)}>
                        {c.nameAr}
                      </Link>
                      <Badge tone={c.overdue ? 'red' : 'amber'}>
                        {c.overdue ? t('mkt.campaigns.report.overdue') : `${t('mkt.campaigns.report.dueBy')} ${formatDate(c.dueAt)}`}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          <Card title={t('mkt.home.plans')}>
            <div className="flex flex-wrap gap-4 text-sm">
              <Link to="/marketing/plans?state=awaiting_executive" className={cx('text-brand-700 hover:underline', TAP)}>
                {t('mkt.home.plansAwaiting', { n: d.plans.awaitingApproval })}
              </Link>
              <Link to="/marketing/plans?state=returned" className={cx('text-brand-700 hover:underline', TAP)}>
                {t('mkt.home.plansReturned', { n: d.plans.returned })}
              </Link>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
