import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Card, EmptyState, PageHeader, QueryError, Spinner, Table, Td } from '@/shared/ui';
import { AssignTaskDialog } from './AssignTaskDialog';
import { TaskDialog } from './TaskDialog';
import { TONE_BADGE, taskTone, useTasks, useTeam } from './_data';
import { RelatedWork } from './RelatedWork';

/**
 * My tasks [EP §10]; managers also assign from here. /tasks/:id opens one task over the list (notification links).
 * `view="assigned"` is «مهامي» › «المسندة» (EP5, DECISIONS §40 Q1): the tasks I gave to someone else, open and done,
 * with whom each went to and its review step — the list the home card «المهام المسندة» opens.
 */
export function TasksPage({ view = 'mine' }: { view?: 'mine' | 'assigned' }) {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const { formatDateTime } = usePrefs();
  const nav = useNavigate();
  const { id: openId } = useParams();
  const [mine, setMine] = useState(true);
  const [assignOpen, setAssignOpen] = useState(false);
  const assigned = view === 'assigned';
  const tasks = useTasks(assigned ? { limit: 200, view: 'assigned', sort: 'urgency' } : { limit: 200, mine });
  const canAssign = can('tasks', 'create');
  const team = useTeam(assigned && !!tasks.data?.items.length);
  const nameOf = (uid?: string | null) => team.data?.items.find((m) => m.userId === uid)?.fullNameAr ?? '—';
  const base = assigned ? '/tasks/assigned' : '/tasks';
  // «المسندة إليّ» and «لوحة مهام القسم» are the section's tabs (DECISIONS §40 Q2, Q21); the board lists every task in
  // the assigner's scope. A reader with a wider scope and no board (the executive without a team) keeps the switch.
  const wideReader =
    !assigned &&
    !canAssign &&
    !!user?.permissions.some(
      (p) => p.resource === 'tasks' && p.actions.includes('view') && p.scope !== 'own',
    );

  return (
    <>
      <PageHeader
        title={assigned ? t('tasks.assignedTitle') : t('tasks.title')}
        subtitle={assigned ? t('tasks.assignedSubtitle') : undefined}
        actions={
          <>
            {wideReader && (
              <label className="flex items-center gap-2 text-sm max-md:min-h-11">
                <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />{' '}
                {t('tasks.mine')}
              </label>
            )}
            {canAssign && <Button onClick={() => setAssignOpen(true)}>{t('tasks.assign')}</Button>}
          </>
        }
      />
      {!assigned && <RelatedWork />}
      <Card>
        {tasks.isError ? (
          <QueryError error={tasks.error} onRetry={() => tasks.refetch()} />
        ) : tasks.isLoading ? (
          <Spinner />
        ) : !tasks.data?.items.length ? (
          <EmptyState title={t('common.empty')} />
        ) : (
          <Table
            head={[
              t('common.number'),
              t('tasks.taskTitle'),
              ...(assigned ? [t('tasks.assignee')] : []),
              t('tasks.priority'),
              t('tasks.dueAt'),
              t('common.status'),
            ]}
          >
            {tasks.data.items.map((task) => (
              <tr
                key={task._id}
                className="cursor-pointer hover:bg-slate-50"
                onClick={() => nav(`${base}/${task._id}`)}
              >
                <Td className="tabular text-xs text-slate-500">{task.number}</Td>
                <Td className="font-medium">
                  {task.title}
                  {!assigned &&
                    task.assigneeId &&
                    task.assigneeId !== user?.id &&
                    task.assignerId === user?.id && (
                      <span className="ms-2 text-xs text-slate-500">{t('tasks.assignedByMe')}</span>
                    )}
                </Td>
                {assigned && <Td>{nameOf(task.assigneeId)}</Td>}
                <Td>{t(`tasks.priorities.${task.priority}`)}</Td>
                <Td className="tabular">{task.dueAt ? formatDateTime(task.dueAt) : '—'}</Td>
                <Td>
                  <Badge tone={TONE_BADGE[taskTone(task)]}>{t(`tasks.status.${task.status}`)}</Badge>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <TaskDialog id={openId ?? null} onClose={() => nav(base)} />
      <AssignTaskDialog open={assignOpen} onClose={() => setAssignOpen(false)} />
    </>
  );
}
