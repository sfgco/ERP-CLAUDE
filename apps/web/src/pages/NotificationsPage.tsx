import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { NotificationType } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { riyadhToday } from '@/lib/dates';
import { Badge, Button, Card, EmptyState, PageHeader, QueryError, Spinner, cx } from '@/shared/ui';
import { FilterBar } from '@/shared/ui/FilterBar';
import { OPS_REFERRALS, referralLink } from '@/lib/notificationLinks';
import { useCanOpen } from '@/shared/layout/guards';

interface N {
  _id: string;
  type: NotificationType;
  titleAr: string;
  bodyAr?: string;
  link?: string;
  data?: Record<string, unknown>;
  readAt?: string;
  createdAt: string;
}

const GROUPS: Record<string, string[]> = {
  tasks: [
    'task.assigned',
    'task.due_soon',
    'task.overdue',
    'task.review_requested',
    'task.approved',
    'task.returned',
    'task.reassigned',
    'task.unassigned_reminder',
  ],
  // «محاضر الاجتماعات» [DECISIONS §47 NUM2 M9] sit with the meetings they record.
  meetings: [
    'meeting.created',
    'meeting.reminder',
    'training.added',
    'calendar.minutes.submitted',
    'calendar.minutes.returned',
    'calendar.minutes.approved',
  ],
  // Customer Service [CS §6.12]: distribution, transfers and delays.
  cs: [
    'cs.conversation.assigned',
    'cs.conversation.reassigned_away',
    'cs.conversation.response_overdue',
    'cs.conversation.resolution_overdue',
    'cs.transfer.created',
    'cs.transfer.assigned',
    'cs.transfer.updated',
    'cs.transfer.result',
    'cs.transfer.returned',
    'cs.transfer.sent_back',
    'cs.transfer.overdue',
    'cs.customer.inactive',
    'cs.reactivation.requested',
    'cs.reactivation.answered',
  ],
  ops: [
    'ops.job.assigned',
    'ops.job.late',
    'ops.visit.assigned',
    'ops.visit.rescheduled',
    'ops.visit.reminder',
    'ops.visit.completed',
    'ops.visit.not_done',
    'ops.visit.late',
    'ops.visit.moved',
    'ops.visit.cancelled',
    'ops.visit.finish_required',
    'ops.job.suspended',
    'ops.container.return_due',
    'ops.vehicle.booked',
    'ops.finance.notice',
    // SR7 [DECISIONS §43 Q22]: a document added on an initiative or a destruction request after it was sent.
    'sustainability.initiative.document_added',
    'sustainability.destruction.document_added',
  ],
  // Finance [FIN §13]: a new invoice, a statement, a delegation, the authority matrix and bank-data changes.
  finance: [
    'finance.request.received',
    'finance.request.withdrawn',
    'finance.statement.received',
    'finance.delegate.named',
    'finance.authority.changed',
    'finance.party.bank_change',
    'finance.request.needs_completion',
    'finance.request.completed',
    'finance.request.awaiting_approval',
    'finance.request.decided',
    'finance.review.late',
    'finance.request.paid',
    'finance.payable.due_soon',
    'finance.payable.overdue',
    'finance.custody.overdue',
  ],
  // Legal Affairs [LEG §1.6; DECISIONS §33]: a request received or re-sent, its reply, its state, a mail that did not leave.
  legal: [
    'legal.request.received',
    'legal.request.resent',
    'legal.reply.received',
    'legal.request.changes_requested',
    'legal.request.completed',
    'legal.reply.unmatched',
    'legal.mail.not_sent',
    'legal.request.no_reply',
    'legal.settings.changed',
  ],
  // Business Development [BD; DECISIONS §35]: its notices, projects, plans, recommendations, hand-overs and smart alerts.
  bd: [
    'bd.notice',
    'bd.project.created',
    'bd.project.obstacle',
    'bd.project.completed',
    'bd.plan.approved',
    'bd.recommendation.approved',
    'bd.improvement.decided',
    'bd.risk.recorded',
    'bd.growth.handed_over',
    'bd.saving.to_confirm',
    'bd.saving.decided',
    'bd.alert',
    'target.changed',
    'gov.target.low',
  ],
  // Procurement [PRC §2–§4; DECISIONS §31]: a request received, completion asked and answered, refused, withdrawn, assigned.
  procurement: [
    'procurement.request.received',
    'procurement.request.returned',
    'procurement.request.answered',
    'procurement.request.rejected',
    'procurement.request.withdrawn',
    'procurement.case.assigned',
    'procurement.request.sent_to_finance',
    'procurement.request.finance_decided',
    'procurement.request.finance_returned',
    'procurement.supplier.requested',
    'procurement.supplier.decided',
    'procurement.request.cancelled',
    'procurement.order.issued',
    'procurement.delivery.due_soon',
    'procurement.delivery.late',
    'procurement.receipt.recorded',
    'procurement.receipt.confirmed',
    'procurement.receipt.returned',
    'procurement.quote.expiring',
    'procurement.supplier.stop_recommended',
  ],
  // Marketing [MKT §15.2]: approvals, assignments, campaign reports and the shared calendar.
  marketing: [
    'marketing.plan.awaiting_approval',
    'marketing.plan.decided',
    'marketing.project.assigned',
    'marketing.campaign.report_due',
    'marketing.campaign.report_overdue',
    'marketing.target.changed',
    'marketing.content.awaiting_approval',
    'marketing.content.decided',
    'marketing.asset.awaiting_approval',
    'marketing.asset.decided',
    'marketing.content.publish_due',
    'marketing.content.publish_failed',
    'marketing.content.auto_published',
    'marketing.request.review',
    'marketing.expense.awaiting_finance',
    'marketing.expense.updated',
    'marketing.procurement.incoming',
    'marketing.procurement.awaiting_finance',
    'marketing.procurement.updated',
    'marketing.procurement.delivered',
    'marketing.campaign_file.shared',
    'calendar.shared_event.created',
    'calendar.shared_event.prep_due',
    'sales.marketing_notice',
  ],
  tickets: [
    'ticket.created',
    'ticket.updated',
    'ticket.assigned',
    'ticket.info_requested',
    'ticket.resolved',
    'ticket.confirm_reminder',
    'ticket.auto_closed',
    'ticket.reopened',
    'ticket.closed',
    'request.decided',
  ],
  hr: [
    'contract.expiring',
    'probation.ending',
    'employee.birthday',
    'report.requested',
    'report.request.submitted',
    'report.request.due_soon',
    'report.request.overdue',
    'secondment.report_reminder',
    'employee.manager_or_department_changed',
    'employee.promotion',
    'employee.data_updated',
    'document.expiring',
  ],
  news: ['news.published'],
  security: ['security.alert', 'auth.password_reset', 'auth.new_login'],
  // OR1 [DECISIONS §44 Q1 (b)]: what is referred to Operations, from Sales, Sustainability and Customer Service.
  opsIncoming: Object.keys(OPS_REFERRALS),
};
const PAGE = 30;

/** Notification center [EP §15]: history grouped by day, unread filter, type groups, mark one / all read, link to the record. */
export function NotificationsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { formatDate, formatDateTime } = usePrefs();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [group, setGroup] = useState<string>('');
  const [limit, setLimit] = useState(PAGE);
  const opsReader = !!useQuery({
    queryKey: ['ops', 'meta'],
    queryFn: () => get<{ reader: boolean }>('/ops/meta'),
    staleTime: 5 * 60_000,
  }).data?.reader;
  // QA-c SAL-3 [EP §15]: a notice links only to a page the reader may open; otherwise its title is read here.
  const canOpen = useCanOpen();
  const linkOf = (n: N) => {
    const to = referralLink(n, opsReader);
    return to && canOpen(to) ? to : undefined;
  };
  const types = group ? GROUPS[group].join(',') : '';
  const q = useQuery({
    queryKey: ['notifications', 'list', unreadOnly, group, limit],
    queryFn: () =>
      get<{ items: N[]; unread: number; total: number }>(
        `/notifications?limit=${limit}${unreadOnly ? '&unread=true' : ''}${types ? `&types=${encodeURIComponent(types)}` : ''}`,
      ),
  });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const readOne = useMutation({
    mutationFn: (id: string) => post(`/notifications/${id}/read`),
    onSuccess: invalidate,
  });
  const readAll = useMutation({ mutationFn: () => post('/notifications/read-all'), onSuccess: invalidate });

  const today = riyadhToday();
  const yesterday = riyadhToday(new Date(Date.now() - 86_400_000));
  const dayLabel = (iso: string) => {
    const d = riyadhToday(new Date(iso));
    return d === today
      ? t('notifications.today')
      : d === yesterday
        ? t('notifications.yesterday')
        : formatDate(iso, { dateStyle: 'full' });
  };
  const items = q.data?.items ?? [];
  const byDay: { day: string; items: N[] }[] = [];
  for (const n of items) {
    const day = dayLabel(n.createdAt);
    const last = byDay[byDay.length - 1];
    if (last && last.day === day) last.items.push(n);
    else byDay.push({ day, items: [n] });
  }

  return (
    <>
      <PageHeader
        title={t('notifications.title')}
        subtitle={q.data ? t('notifications.unreadCount', { count: q.data.unread }) : undefined}
        actions={
          <>
            <label className="flex items-center gap-2 text-sm max-md:min-h-11">
              <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />{' '}
              {t('notifications.unreadOnly')}
            </label>
            <Button variant="secondary" onClick={() => readAll.mutate()} disabled={!q.data?.unread}>
              {t('actions.markAllRead')}
            </Button>
          </>
        }
      />
      {/* The type groups: on a phone behind the filter button (DECISIONS §46 M3); unread-only stays in the header. */}
      <FilterBar className="mb-3 flex flex-wrap gap-1" active={group ? 1 : 0} onClear={() => setGroup('')}>
        {['', ...Object.keys(GROUPS)].map((g) => (
          <button
            key={g || 'all'}
            type="button"
            aria-pressed={group === g}
            onClick={() => setGroup(g)}
            className={cx(
              'rounded-full px-3 py-1 text-xs max-md:min-h-11 max-md:rounded-lg max-md:px-4 max-md:text-start',
              group === g ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200',
            )}
          >
            {g ? t(`notifications.groups.${g}`) : t('common.all')}
          </button>
        ))}
      </FilterBar>
      <Card>
        {q.isError ? (
          <QueryError error={q.error} onRetry={() => q.refetch()} />
        ) : q.isLoading ? (
          <Spinner />
        ) : !items.length ? (
          <EmptyState title={t('notifications.empty')} />
        ) : (
          <div className="space-y-4">
            {byDay.map((d) => (
              <div key={d.day}>
                <div className="mb-1 text-xs font-semibold text-slate-500">{d.day}</div>
                <ul className="divide-y divide-slate-100">
                  {d.items.map((n) => (
                    <li
                      key={n._id}
                      className={cx('flex items-start gap-3 py-3', !n.readAt && '-mx-4 bg-brand-50/40 px-4')}
                    >
                      <span
                        className={cx(
                          'mt-2 size-2 shrink-0 rounded-full',
                          // Level with the title, which is a taller link on a phone.
                          linkOf(n) && 'max-md:mt-4.5',
                          n.readAt ? 'bg-transparent' : 'bg-brand-600',
                        )}
                        aria-hidden
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
                          {linkOf(n) ? (
                            <Link
                              to={linkOf(n)!}
                              onClick={() => !n.readAt && readOne.mutate(n._id)}
                              className="hover:underline max-md:py-3"
                            >
                              {n.titleAr}
                            </Link>
                          ) : (
                            n.titleAr
                          )}
                          <Badge tone="slate">
                            {/* A type without a label shows the generic label, never its key (ERP-003). */}
                            {t(`notifications.types.${n.type}`, {
                              defaultValue: t('notifications.types.generic'),
                            })}
                          </Badge>
                          {OPS_REFERRALS[n.type] && (
                            <Badge tone="brand">
                              {t('notifications.referredBy', {
                                department: t(`departments.${OPS_REFERRALS[n.type]!.department}`),
                              })}
                            </Badge>
                          )}
                        </div>
                        {n.bodyAr && <div className="text-sm text-slate-600">{n.bodyAr}</div>}
                        <div className="mt-0.5 text-xs tabular text-slate-400">
                          {formatDateTime(n.createdAt)}
                        </div>
                      </div>
                      {!n.readAt && (
                        <button
                          type="button"
                          className="text-xs text-brand-700 hover:underline max-md:inline-flex max-md:min-h-11 max-md:shrink-0 max-md:items-center max-md:px-2"
                          onClick={() => readOne.mutate(n._id)}
                        >
                          {t('notifications.markRead')}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {q.data && q.data.total > items.length && (
              <div className="text-center">
                <Button variant="secondary" onClick={() => setLimit((l) => l + PAGE)}>
                  {t('notifications.loadMore')}
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
    </>
  );
}
