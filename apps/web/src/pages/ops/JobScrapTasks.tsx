import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { patch, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { localInputToIso } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Badge, Button, Card, Dialog, Field, Input, Select, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { useOpsMeta, type JobFull } from './_data';
import { Row } from './_ui';

/** One SAL §5.6 follow-up task as Sales' port gives it to Operations — never a price. */
interface ScrapTask {
  _id: string;
  taskNumber: string | null;
  assigneeUserId: string;
  assigneeName: string;
  taskType: string;
  customersToContact: number | null;
  assignedAt: string | null;
  visitAt: string | null;
  taskStatus: 'done' | 'not_done';
  transferStatus: 'transferred' | 'not_transferred';
  notes: string | null;
}
interface ScrapExtra {
  money?: {
    direction: string | null;
    directionAr: string | null;
    stage: 'finance' | 'closed' | null;
    stateAr: string | null;
  };
  tasks?: ScrapTask[];
}

/**
 * OR9 [SAL §5.6; OPS §2.2; DECISIONS §44 Q38 (c)]: on Operations' page of a scrap request, where the money stands (its
 * direction and, past «تم الاستلام», the state Sales and Finance give it — no amount) and the follow-up tasks, with
 * «رفع مهمة» for the desk. The task stays Sales' record: the server calls Sales' service, whose checks decide.
 */
export function JobScrapTasks({ job }: { job: JobFull }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const qc = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const scrap = (job.source.extra as { scrap?: ScrapExtra | null }).scrap;
  const mark = useMutation({
    mutationFn: (v: { taskId: string; taskStatus: 'done' | 'not_done' }) =>
      patch<JobFull>(`/ops/requests/${job.sourceType}/${job.sourceId}/tasks/${v.taskId}`, {
        taskStatus: v.taskStatus,
      }),
    onSuccess: (j) => {
      qc.setQueryData(['ops', 'job', job.sourceType, job.sourceId], j);
      toast(t('ops.job.saved'));
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (!scrap) return null;
  const tasks = scrap.tasks ?? [];
  const money = scrap.money;
  return (
    <Card
      title={t('ops.scrapTasks.title')}
      actions={
        job.can.tasks ? (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            {t('ops.scrapTasks.add')}
          </Button>
        ) : undefined
      }
    >
      <Row label={t('ops.scrapTasks.direction')}>{money?.directionAr ?? t('ops.scrapTasks.noDirection')}</Row>
      <Row label={t('ops.scrapTasks.money')}>{money?.stateAr ?? t('ops.scrapTasks.notAtFinance')}</Row>
      <p className="mt-1 text-xs text-slate-500">{t('ops.scrapTasks.noAmount')}</p>
      {!tasks.length ? (
        <p className="mt-3 text-sm text-slate-500">{t('ops.scrapTasks.none')}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {tasks.map((task) => {
            const canMark = job.can.act && (job.can.markTasks || task.assigneeUserId === job.userId);
            return (
              <li key={task._id} className="rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-900">
                    {task.taskType}
                    {task.taskNumber && (
                      <span className="ms-2 font-mono text-xs text-slate-500" dir="ltr">
                        {task.taskNumber}
                      </span>
                    )}
                  </span>
                  <span className="flex flex-wrap gap-1">
                    <Badge tone={task.taskStatus === 'done' ? 'green' : 'slate'}>
                      {t(`ops.scrapTasks.status.${task.taskStatus}`)}
                    </Badge>
                    <Badge tone={task.transferStatus === 'transferred' ? 'green' : 'amber'}>
                      {t(`ops.scrapTasks.transfer.${task.transferStatus}`)}
                    </Badge>
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-600">
                  <span>
                    {t('ops.scrapTasks.assignee')}: {task.assigneeName || '—'}
                  </span>
                  {task.customersToContact != null && (
                    <span>
                      {t('ops.scrapTasks.customersToContact')}: {task.customersToContact}
                    </span>
                  )}
                  {task.assignedAt && (
                    <span>
                      {t('ops.scrapTasks.assignedAt')}: {formatDateTime(task.assignedAt)}
                    </span>
                  )}
                  {task.visitAt && (
                    <span>
                      {t('ops.scrapTasks.visitAt')}: {formatDateTime(task.visitAt)}
                    </span>
                  )}
                </div>
                {task.notes && (
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{task.notes}</p>
                )}
                {canMark && (
                  <div className="mt-2">
                    <Button
                      variant="secondary"
                      disabled={mark.isPending}
                      onClick={() =>
                        mark.mutate({
                          taskId: task._id,
                          taskStatus: task.taskStatus === 'done' ? 'not_done' : 'done',
                        })
                      }
                    >
                      {task.taskStatus === 'done'
                        ? t('ops.scrapTasks.markNotDone')
                        : t('ops.scrapTasks.markDone')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {adding && <AddTaskDialog job={job} onClose={() => setAdding(false)} />}
    </Card>
  );
}

function AddTaskDialog({ job, onClose }: { job: JobFull; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const meta = useOpsMeta();
  const [v, setV] = useState({
    assigneeUserId: '',
    taskType: '',
    customersToContact: '',
    assignedAt: '',
    visitAt: '',
    notes: '',
  });
  const m = useMutation({
    mutationFn: () =>
      post<JobFull>(`/ops/requests/${job.sourceType}/${job.sourceId}/tasks`, {
        assigneeUserId: v.assigneeUserId,
        taskType: v.taskType.trim(),
        ...(v.customersToContact ? { customersToContact: Number(v.customersToContact) } : {}),
        ...(v.assignedAt ? { assignedAt: localInputToIso(v.assignedAt) } : {}),
        ...(v.visitAt ? { visitAt: localInputToIso(v.visitAt) } : {}),
        ...(v.notes.trim() ? { notes: v.notes.trim() } : {}),
      }),
    onSuccess: (j) => {
      qc.setQueryData(['ops', 'job', job.sourceType, job.sourceId], j);
      toast(t('ops.scrapTasks.added'));
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('ops.scrapTasks.add')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <Field label={t('ops.scrapTasks.assignee')} required error={errors.assigneeUserId}>
          <Select
            value={v.assigneeUserId}
            onChange={(e) => setV({ ...v, assigneeUserId: e.target.value })}
            required
          >
            <option value="">—</option>
            {meta.data?.people.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.fullNameAr}
                {p.desk ? '' : ` — ${t('ops.job.fieldStaff')}`}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('ops.scrapTasks.taskType')} required error={errors.taskType}>
          <Input value={v.taskType} onChange={(e) => setV({ ...v, taskType: e.target.value })} required />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('ops.scrapTasks.customersToContact')} error={errors.customersToContact}>
            <Input
              type="number"
              min={0}
              step={1}
              dir="ltr"
              inputMode="numeric"
              value={v.customersToContact}
              onChange={(e) => setV({ ...v, customersToContact: e.target.value })}
            />
          </Field>
          <Field label={t('ops.scrapTasks.assignedAt')} error={errors.assignedAt}>
            <Input
              type="datetime-local"
              value={v.assignedAt}
              onChange={(e) => setV({ ...v, assignedAt: e.target.value })}
            />
          </Field>
          <Field label={t('ops.scrapTasks.visitAt')} error={errors.visitAt}>
            <Input
              type="datetime-local"
              value={v.visitAt}
              onChange={(e) => setV({ ...v, visitAt: e.target.value })}
            />
          </Field>
        </div>
        <Field label={t('ops.job.notes')} error={errors.notes}>
          <Textarea rows={2} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
        </Field>
        <p className="text-xs text-slate-500">{t('ops.scrapTasks.priceNote')}</p>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending || !v.assigneeUserId || !v.taskType.trim()}>
            {t('ops.scrapTasks.submit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
