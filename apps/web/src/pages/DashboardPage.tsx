import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Cake, FilePlus2, FileText, LogIn, LogOut, MapPin, Pin } from 'lucide-react';
import type { EventStatus } from '@eayni/shared';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { get, post, type Paged } from '@/lib/api';
import { addDays, isBirthdayToday, riyadhToday, sameRiyadhDay, startOfRiyadhDay } from '@/lib/dates';
import { Badge, Button, Card, cx } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { useCanOpen } from '@/shared/layout/guards';
import { NewRequestDialog } from './requests/NewRequestDialog';
import { NewReportDialog } from './reports/NewReportDialog';
import type { NewsRow } from './news/_data';
import {
  typeLabel,
  useReportRequests,
  useReportTypes,
  type ReportRequestRow,
  type ReportRow,
} from './reports/_data';
import { TONE_BADGE, taskTone, type Task, type TeamMember } from './tasks/_data';
import { eventStatusLabel } from './calendar/eventStatus';
import { clock } from './hr/_attendance';
import { readLocation, sendPunch } from './me/punch';
import { useHasEmployeeFile } from './me/employeeFile';

interface MyProfile {
  fullNameAr: string;
  birthDate?: string;
  photoAttachmentId?: string;
  labels: { position?: string; department?: string };
}
interface Meeting {
  _id: string;
  title: string;
  startAt: string;
  status: EventStatus;
  location?: string;
}
interface HomeNotification {
  _id: string;
  titleAr: string;
  link?: string;
  readAt?: string | null;
  createdAt: string;
}
interface OfficialNotice {
  _id: string;
  title: string;
  typeAr: string;
  sentAt: string;
  read?: boolean;
  readAr?: string;
}

const MEETING_TONE: Record<EventStatus, 'blue' | 'green' | 'red' | 'amber' | 'slate'> = {
  scheduled: 'blue',
  done: 'green',
  not_done: 'red',
  rescheduled: 'amber',
  cancelled: 'slate',
};
/** How far ahead «الاجتماعات» looks for the next meetings; a reading window, not a rule. */
const MEETINGS_AHEAD_DAYS = 30;
/**
 * On a phone a card's links are 44px targets [DECISIONS §46 M3]: a short link («عرض الكل») grows around its words, and
 * a list row that opens a record is at least 44px high. From the `md` width up nothing changes.
 */
const PHONE_LINK = 'max-md:inline-flex max-md:min-h-11 max-md:items-center';
const PHONE_ROW = 'max-md:min-h-11 max-md:items-center';

/**
 * «الصفحة الرئيسية» [EP §4; DECISIONS §40 «الصفحة الرئيسية», Q1, Q2, Q10, Q17, Q27, Q29]: the photo, name, weekday and
 * date; the quick actions; «مهامي», «المهام المسندة», «الاجتماعات», «التقارير الشخصية» and «الإشعارات»; the news at the
 * bottom. Each card shows only to whom its API answers, and a failed list says so instead of showing an empty one (H9).
 * Contract, financial details, attendance, payslips, performance, requests and tickets live in «الملف الشخصي» now.
 */
export function DashboardPage() {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const { formatDate } = usePrefs();
  const [requestOpen, setRequestOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  // EP4 (DECISIONS §40 Q3): answering a report the executive asked for.
  const [answering, setAnswering] = useState<ReportRequestRow | null>(null);
  // QA HR-5: an account without an employee file (the system admin) is greeted by its account name, asks nothing of
  // `/hr/me`, and has none of the quick actions that need a file (punch, «رفع طلب», «رفع تقرير»).
  const hasFile = useHasEmployeeFile();
  const me = useQuery({
    queryKey: ['me', 'profile'],
    queryFn: () => get<MyProfile>('/hr/me'),
    retry: false,
    enabled: hasFile,
  });
  const p = me.data;
  const photo = useQuery({
    queryKey: ['files', 'url', p?.photoAttachmentId],
    queryFn: () => get<{ url: string }>(`/files/${p?.photoAttachmentId}/url`),
    enabled: !!p?.photoAttachmentId,
    staleTime: 5 * 60_000,
  });
  const now = new Date();
  const name = p?.fullNameAr ?? user?.displayNameAr ?? '';
  const role = p ? [p.labels.position, p.labels.department].filter(Boolean).join(' · ') : '';
  const canPunch = hasFile && can('hr.attendance', 'create');
  const canRequest = hasFile && can('hr.requests', 'create');
  const canReport = hasFile && can('hr.reports', 'create');

  return (
    <>
      <section className="mb-4 flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-50 text-2xl font-bold text-brand-800">
          {photo.data?.url ? (
            <img src={photo.data.url} alt="" className="size-full object-cover" />
          ) : (
            name.slice(0, 1)
          )}
        </div>
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-slate-900">{t('dashboard.welcome', { name })}</h1>
          {role && <div className="truncate text-sm text-slate-600">{role}</div>}
          <div className="mt-0.5 text-sm text-slate-500">{formatDate(now, { dateStyle: 'full' })}</div>
        </div>
      </section>
      {isBirthdayToday(p?.birthDate, now) && (
        <div className="mb-4 flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
          <Cake className="size-6" aria-hidden />
          <div className="font-medium">{t('dashboard.birthday', { name: p?.fullNameAr })}</div>
        </div>
      )}
      {(canPunch || canRequest || canReport) && (
        <div role="group" aria-label={t('dashboard.quickActions')} className="mb-4 flex flex-wrap gap-2">
          {canPunch && <QuickPunch />}
          {canRequest && (
            <Button variant="secondary" className="flex-1 sm:flex-none" onClick={() => setRequestOpen(true)}>
              <FilePlus2 className="size-5" aria-hidden /> {t('requests.new')}
            </Button>
          )}
          {canReport && (
            <Button variant="secondary" className="flex-1 sm:flex-none" onClick={() => setReportOpen(true)}>
              <FileText className="size-5" aria-hidden /> {t('reports.new')}
            </Button>
          )}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <MyTasksCard />
        <AssignedCard />
        <MeetingsCard />
        <ReportsCard onNew={canReport ? () => setReportOpen(true) : undefined} />
        <TopManagementReportsCard onAnswer={canReport ? setAnswering : undefined} />
        <NotificationsCard />
      </div>
      <NewsFeed />
      <NewRequestDialog open={requestOpen} onClose={() => setRequestOpen(false)} />
      <NewReportDialog open={reportOpen} onClose={() => setReportOpen(false)} />
      <NewReportDialog open={!!answering} onClose={() => setAnswering(null)} answering={answering} />
    </>
  );
}

/** One home card: its list, or the load state, or the empty line — never a "0" for a list that failed (review H9). */
function HomeCard({
  title,
  to,
  actions,
  q,
  empty,
  children,
}: {
  title: ReactNode;
  to?: string;
  actions?: ReactNode;
  q: { isError: boolean; isLoading: boolean };
  empty?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Card
      title={title}
      actions={
        <>
          {actions}
          {to && (
            <Link to={to} className={`text-sm text-brand-700 hover:underline ${PHONE_LINK}`}>
              {t('dashboard.viewAll')}
            </Link>
          )}
        </>
      }
    >
      {q.isError ? (
        <p className="text-sm text-red-700">{t('common.loadFailed')}</p>
      ) : q.isLoading ? (
        <p className="text-sm text-slate-500">{t('common.loading')}</p>
      ) : children ? (
        children
      ) : (
        <p className="text-sm text-slate-500">{empty}</p>
      )}
    </Card>
  );
}

function TaskList({
  items,
  nameOf,
}: {
  items: Task[];
  nameOf?: (userId?: string | null) => string | undefined;
}) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  return (
    <ul className="divide-y divide-slate-100">
      {items.map((task) => {
        const to = nameOf?.(task.assigneeId);
        return (
          <li key={task._id} className="py-2">
            <Link
              to={`/tasks/${task._id}`}
              className={`flex items-start justify-between gap-3 text-sm ${PHONE_ROW}`}
            >
              <span className="min-w-0">
                <span className="block font-medium text-slate-900 hover:underline">{task.title}</span>
                <span className="block text-xs text-slate-500">
                  {to && `${t('dashboard.assignedTo', { name: to })} · `}
                  <span className="tabular">
                    {task.dueAt ? formatDateTime(task.dueAt) : t('dashboard.noDue')}
                  </span>
                </span>
              </span>
              <Badge tone={TONE_BADGE[taskTone(task)]}>{t(`tasks.status.${task.status}`)}</Badge>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** «مهامي» (Q2): my open tasks, late first, then the work other departments keep as their own records. */
function MyTasksCard() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const enabled = can('tasks', 'view');
  const q = useQuery({
    queryKey: ['tasks', 'home', 'mine'],
    queryFn: () => get<Paged<Task>>('/tasks?mine=true&open=true&sort=urgency&limit=5'),
    enabled,
  });
  const related = useQuery({
    queryKey: ['tasks', 'related'],
    queryFn: () => get<{ items: unknown[] }>('/tasks/related'),
    enabled,
    staleTime: 60_000,
  });
  if (!enabled) return null;
  const relatedCount = related.data?.items.length ?? 0;
  return (
    <HomeCard
      title={t('dashboard.cards.myTasks')}
      to="/tasks"
      q={q}
      empty={t('dashboard.noOpenTasks')}
      actions={q.data && q.data.total > 0 && <Badge tone="brand">{q.data.total}</Badge>}
    >
      {(q.data?.items.length || relatedCount > 0) && (
        <>
          {q.data?.items.length ? <TaskList items={q.data.items} /> : null}
          {relatedCount > 0 && (
            <Link to="/tasks" className="mt-2 block text-sm text-brand-700 hover:underline max-md:py-3">
              {t('dashboard.relatedWork', { count: relatedCount })}
            </Link>
          )}
        </>
      )}
    </HomeCard>
  );
}

/** «المهام المسندة» (Q1): the open tasks I gave to someone else; for whoever assigns tasks or has given one. */
function AssignedCard() {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const canAssign = can('tasks', 'create');
  const q = useQuery({
    queryKey: ['tasks', 'home', 'assigned'],
    queryFn: () => get<Paged<Task>>('/tasks?view=assigned&open=true&sort=urgency&limit=5'),
    enabled: can('tasks', 'view'),
  });
  // Names of the people I gave the tasks to, from the team list the menu already reads (§15: direct reports).
  const team = useQuery({
    queryKey: ['team'],
    queryFn: () => get<{ items: TeamMember[] }>('/hr/team'),
    enabled: !!q.data?.items.length,
    retry: false,
  });
  if (!can('tasks', 'view') || (!canAssign && !q.data?.total)) return null;
  const nameOf = (uid?: string | null) =>
    uid === user?.id ? user?.displayNameAr : team.data?.items.find((m) => m.userId === uid)?.fullNameAr;
  return (
    <HomeCard
      title={t('dashboard.cards.assigned')}
      to="/tasks/assigned"
      q={q}
      empty={t('dashboard.noAssigned')}
      actions={q.data && q.data.total > 0 && <Badge tone="brand">{q.data.total}</Badge>}
    >
      {q.data?.items.length ? <TaskList items={q.data.items} nameOf={nameOf} /> : null}
    </HomeCard>
  );
}

/** «الاجتماعات»: today's meetings and the next ones, with their status. */
function MeetingsCard() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { formatDate, formatDateTime } = usePrefs();
  const today = riyadhToday();
  const q = useQuery({
    queryKey: ['calendar', 'home', 'meetings', today],
    queryFn: () => {
      const from = startOfRiyadhDay();
      const to = addDays(from, MEETINGS_AHEAD_DAYS);
      return get<{ items: Meeting[] }>(
        `/calendar/events?type=meeting&from=${from.toISOString()}&to=${to.toISOString()}`,
      );
    },
    enabled: can('calendar', 'view'),
  });
  if (!can('calendar', 'view')) return null;
  const items = q.data?.items.slice(0, 5) ?? [];
  return (
    <HomeCard title={t('dashboard.cards.meetings')} to="/calendar" q={q} empty={t('dashboard.noMeetings')}>
      {items.length ? (
        <ul className="divide-y divide-slate-100">
          {items.map((m) => (
            <li key={m._id} className="flex items-start justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block font-medium text-slate-900">{m.title}</span>
                <span className="block text-xs text-slate-500">
                  <span className="tabular">
                    {sameRiyadhDay(m.startAt)
                      ? `${t('dashboard.today')} · ${formatDate(m.startAt, { timeStyle: 'short' })}`
                      : formatDateTime(m.startAt)}
                  </span>
                  {m.location && (
                    <>
                      {' · '}
                      <MapPin className="inline size-3" aria-hidden /> {m.location}
                    </>
                  )}
                </span>
              </span>
              <Badge tone={MEETING_TONE[m.status]}>{eventStatusLabel(m)}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </HomeCard>
  );
}

/** «التقارير الشخصية»: my last three reports with their state, and «رفع تقرير». */
function ReportsCard({ onNew }: { onNew?: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { formatDate } = usePrefs();
  const q = useQuery({
    queryKey: ['reports', { view: 'mine', limit: 3 }],
    queryFn: () => get<Paged<ReportRow>>('/hr/employee-reports?view=mine&limit=3'),
    enabled: can('hr.reports', 'view'),
  });
  if (!can('hr.reports', 'view')) return null;
  return (
    <HomeCard
      title={t('dashboard.cards.reports')}
      to="/me/reports"
      q={q}
      empty={t('dashboard.noReports')}
      actions={
        onNew && (
          <button type="button" onClick={onNew} className={`text-brand-700 hover:underline ${PHONE_LINK}`}>
            {/* The size sits on the text: the global `button { font: inherit }` outranks a button's own classes. */}
            <span className="text-sm">{t('reports.new')}</span>
          </button>
        )
      }
    >
      {q.data?.items.length ? (
        <ul className="divide-y divide-slate-100">
          {q.data.items.map((r) => (
            <li key={r._id} className="py-2">
              <Link
                to={`/reports/${r._id}`}
                className={`flex items-start justify-between gap-3 text-sm ${PHONE_ROW}`}
              >
                <span className="min-w-0">
                  <span className="block font-medium text-slate-900 hover:underline">{r.title}</span>
                  <span className="block text-xs text-slate-500">
                    <span className="font-mono" dir="ltr">
                      {r.number}
                    </span>{' '}
                    · <span className="tabular">{formatDate(r.submittedAt)}</span>
                  </span>
                </span>
                <Badge tone={r.state === 'reviewed' ? 'green' : 'blue'}>
                  {t(`reports.states.${r.state}`)}
                </Badge>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </HomeCard>
  );
}

/**
 * «التقارير المطلوبة للإدارة العليا» (EP4, DECISIONS §40 Q3): the reports the executive asked me for and I have not sent
 * yet, the nearest due date first, the late ones marked; «رفع التقرير» answers one. A manager's requests stay in
 * «تقارير مطلوبة منك» on the reports page. Shown only when there is one.
 */
function TopManagementReportsCard({ onAnswer }: { onAnswer?: (r: ReportRequestRow) => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { formatDate } = usePrefs();
  const types = useReportTypes();
  const q = useReportRequests('executive', can('hr.reports', 'view'));
  if (!q.data?.items.length) return null;
  return (
    <HomeCard title={t('dashboard.cards.topManagementReports')} to="/me/reports" q={q}>
      <ul className="divide-y divide-slate-100">
        {q.data.items.map((r) => (
          <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0">
              <span className="block font-medium text-slate-900">{typeLabel(types.data?.items, r.type)}</span>
              <span className="block text-xs text-slate-500">
                {r.managerName}
                {r.dueDate && (
                  <>
                    {' · '}
                    {t('reports.due')} <span className="tabular">{formatDate(r.dueDate)}</span>
                  </>
                )}
                {r.note && ` — ${r.note}`}
              </span>
            </span>
            <span className="flex items-center gap-2">
              {r.overdue && <Badge tone="red">{t('dashboard.lateReport')}</Badge>}
              {onAnswer && (
                <Button variant="secondary" onClick={() => onAnswer(r)}>
                  {t('reports.answer')}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </HomeCard>
  );
}

/** «الإشعارات»: the last five, then Governance's and BD's notices to me with their read state (Q27). */
function NotificationsCard() {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const qc = useQueryClient();
  // QA-c SAL-3 [EP §4, §15]: a notice whose page the reader may not open is read here, not followed to a refusal.
  const canOpen = useCanOpen();
  const q = useQuery({
    queryKey: ['notifications', 'home'],
    queryFn: () => get<{ items: HomeNotification[] }>('/notifications?limit=5'),
  });
  const gov = useQuery({
    queryKey: ['/governance', 'my-notices'],
    queryFn: () => get<{ items: OfficialNotice[] }>('/governance/my-notices'),
    retry: false,
  });
  const bd = useQuery({
    queryKey: ['/bd', 'my-notices'],
    queryFn: () => get<{ items: OfficialNotice[] }>('/bd/my-notices'),
    retry: false,
  });
  const readOne = useMutation({
    mutationFn: (id: string) => post(`/notifications/${id}/read`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const official = [
    ...(gov.data?.items ?? []).map((n) => ({ ...n, to: `/governance/my-notices/${n._id}` })),
    ...(bd.data?.items ?? []).map((n) => ({ ...n, to: `/bd/my-notices/${n._id}` })),
  ]
    .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime())
    .slice(0, 3);
  return (
    <HomeCard
      title={t('dashboard.cards.notifications')}
      to="/notifications"
      q={q}
      empty={t('notifications.empty')}
    >
      {q.data?.items.length || official.length ? (
        <>
          {q.data?.items.length ? (
            <ul className="divide-y divide-slate-100">
              {q.data.items.map((n) => (
                <li key={n._id} className="flex items-start gap-2 py-2 text-sm">
                  <span
                    className={cx(
                      'mt-1.5 size-2 shrink-0 rounded-full',
                      // Level with the first line of a link, which is taller on a phone.
                      n.link && canOpen(n.link) && 'max-md:mt-4.5',
                      n.readAt ? 'bg-transparent' : 'bg-brand-600',
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    {n.link && canOpen(n.link) ? (
                      <Link
                        to={n.link}
                        onClick={() => !n.readAt && readOne.mutate(n._id)}
                        className={cx(
                          'block hover:underline max-md:py-3',
                          n.readAt ? 'text-slate-700' : 'font-medium text-slate-900',
                        )}
                      >
                        {n.titleAr}
                      </Link>
                    ) : (
                      <span
                        className={cx('block', n.readAt ? 'text-slate-700' : 'font-medium text-slate-900')}
                      >
                        {n.titleAr}
                      </span>
                    )}
                    <span className="block text-xs text-slate-500 tabular">
                      {formatDateTime(n.createdAt)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {official.length > 0 && (
            <div className="mt-3 border-t border-slate-100 pt-3">
              <h3 className="mb-1 text-sm font-semibold text-slate-700">{t('dashboard.official')}</h3>
              <ul className="divide-y divide-slate-100">
                {official.map((n) => (
                  <li key={n.to} className="py-2">
                    <Link to={n.to} className={`flex items-start justify-between gap-3 text-sm ${PHONE_ROW}`}>
                      <span className="min-w-0">
                        <span className="block font-medium text-slate-900 hover:underline">{n.title}</span>
                        <span className="block text-xs text-slate-500">
                          {n.typeAr} · <span className="tabular">{formatDateTime(n.sentAt)}</span>
                        </span>
                      </span>
                      {n.readAr && <Badge tone={n.read ? 'slate' : 'amber'}>{n.readAr}</Badge>}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : null}
    </HomeCard>
  );
}

/** «الأخبار» at the bottom: the latest published items, pinned first; «كل الأخبار» opens the full page. */
function NewsFeed() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { formatDate } = usePrefs();
  // The news page's own query key, so the two share the cache.
  const q = useQuery({
    queryKey: ['news', { view: 'feed', kind: 'news', limit: 5 }],
    queryFn: () => get<Paged<NewsRow>>('/news?view=feed&kind=news&limit=5'),
    enabled: can('news', 'view'),
  });
  if (!can('news', 'view')) return null;
  return (
    <div className="mt-4">
      <CircularsStrip />
      <HomeCard
        title={t('dashboard.cards.news')}
        q={q}
        empty={t('news.empty')}
        actions={
          <Link to="/news" className={`text-sm text-brand-700 hover:underline ${PHONE_LINK}`}>
            {t('dashboard.allNews')}
          </Link>
        }
      >
        {q.data?.items.length ? (
          <ul className="divide-y divide-slate-100">
            {q.data.items.map((n) => (
              <li key={n._id} className="py-2.5">
                <Link
                  to={`/news/${n._id}`}
                  className="block font-medium text-slate-900 hover:underline max-md:py-2.5"
                >
                  {n.pinned && <Pin className="me-1 inline size-4 text-amber-600" aria-hidden />}
                  {n.title}
                </Link>
                <div className="mt-0.5 text-xs text-slate-500">
                  {n.departmentName ?? t(`departments.${n.departmentCode}`, n.departmentCode)} ·{' '}
                  <span className="tabular">
                    {formatDate(n.publishedAt ?? n.createdAt, { dateStyle: 'medium' })}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </HomeCard>
    </div>
  );
}

/** EP6 [DECISIONS §40 Q7]: the executive's circulars still inside their publishing window, above the news feed. */
function CircularsStrip() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({
    queryKey: ['news', { view: 'feed', kind: 'circular', limit: 5 }],
    queryFn: () => get<Paged<NewsRow>>('/news?view=feed&kind=circular&limit=5'),
  });
  if (!q.data?.items.length) return null;
  return (
    <section
      className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-3"
      aria-label={t('dashboard.circulars')}
    >
      <h2 className="mb-1 text-sm font-semibold text-blue-900">{t('dashboard.circulars')}</h2>
      <ul className="space-y-1">
        {q.data.items.map((n) => (
          <li key={n._id} className="flex flex-wrap items-baseline justify-between gap-x-3">
            <Link to={`/news/${n._id}`} className="font-medium text-blue-900 hover:underline max-md:py-2.5">
              {n.title}
            </Link>
            <span className="text-xs text-blue-800 tabular">
              {formatDate(n.publishedAt ?? n.createdAt, { dateStyle: 'medium' })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** «تسجيل الحضور / الانصراف» in one tap (Q17); the log stays in «الملف الشخصي». */
function QuickPunch() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ['attendance', 'me'],
    queryFn: () => get<{ nextPunch: 'in' | 'out' }>('/hr/attendance/me'),
    retry: false,
  });
  const [locating, setLocating] = useState(false);
  const punch = useMutation({
    mutationFn: async (type: 'in' | 'out') => {
      setLocating(true);
      const loc = await readLocation().finally(() => setLocating(false));
      return sendPunch(type, loc);
    },
    onSuccess: (r) => {
      toast(
        t('attendance.punched', {
          type: t(`attendance.punchTypes.${r.punch.type}`),
          time: clock(r.punch.at),
        }),
      );
      void qc.invalidateQueries({ queryKey: ['attendance'] });
    },
    onError: (e: unknown) => toast((e as { message?: string }).message ?? t('common.error'), 'error'),
  });
  // No attendance file (or not loaded yet): nothing to press here; the profile tab explains.
  if (!me.data) return null;
  const next = me.data.nextPunch;
  return (
    <div className="flex w-full gap-2 sm:w-auto">
      <Button className="flex-1 sm:flex-none" loading={punch.isPending} onClick={() => punch.mutate(next)}>
        {next === 'in' ? <LogIn className="size-5" aria-hidden /> : <LogOut className="size-5" aria-hidden />}
        {locating
          ? t('attendance.locating')
          : next === 'in'
            ? t('attendance.checkIn')
            : t('attendance.checkOut')}
      </Button>
      <Link
        to="/me/profile/attendance"
        className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm text-brand-700 hover:bg-brand-50"
      >
        {t('dashboard.punchLog')}
      </Link>
    </div>
  );
}
