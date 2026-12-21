import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PRIORITIES, type Priority } from '@eayni/shared';
import { post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/errors';
import { localInputToIso } from '@/lib/dates';
import { Button, cx, Dialog, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FileUploader } from '@/shared/files/FileUploader';
import { TaskDialog } from '../tasks/TaskDialog';
import { TONE_CLASS, taskTone, useTasks } from '../tasks/_data';
import { useCampaigns, useMarketingMeta, useProjects } from './_data';
import { TAP, TAP_ROW } from './_ui';
import { CalendarGrid, CalendarToolbar, useCalendarRange } from './CalendarGrid';

const LEGEND = [
  ['red', 'bg-red-500'],
  ['orange', 'bg-orange-500'],
  ['blue', 'bg-sky-500'],
  ['green', 'bg-emerald-500'],
  ['grey', 'bg-slate-300'],
] as const;

/**
 * تقويم المهام [MKT §11]: the Marketing department's tasks on a day / week / month calendar by due date, in the colours
 * of the spec (red late, orange high priority, blue in progress, green done, grey not started). The manager assigns a
 * task to an employee; an employee adds one for himself; a task links to a project, a campaign or an event. Statuses,
 * comments, attachments and the reminders before and after the due date are those of the one tasks store.
 */
export function MarketingTasksPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const meta = useMarketingMeta();
  const cal = useCalendarRange('month');
  const from = cal.view === 'month' ? new Date(cal.range.start.getTime() - 7 * 86_400_000) : cal.range.start;
  const to = cal.view === 'month' ? new Date(cal.range.end.getTime() + 7 * 86_400_000) : cal.range.end;
  const q = useTasks({ departmentId: meta.data?.departmentId, dueFrom: from.toISOString(), dueTo: to.toISOString(), limit: 500 }, !!meta.data);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(!!params.get('link'));
  return (
    <>
      <PageHeader
        title={t('mkt.tasks.title')}
        subtitle={cal.title}
        actions={
          <>
            <CalendarToolbar cal={cal} />
            <Link to="/tasks/board" className={cx('rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50', TAP, 'max-md:justify-center')}>
              {t('nav.taskBoard')}
            </Link>
            <Button onClick={() => setAdding(true)}>{t('mkt.tasks.add')}</Button>
          </>
        }
      />
      <div className="mb-3 flex flex-wrap gap-3 text-xs text-slate-600">
        {LEGEND.map(([tone, cls]) => (
          <span key={tone} className="flex items-center gap-1">
            <span className={cx('size-2.5 rounded-full', cls)} aria-hidden /> {t(`mkt.tasks.legend.${tone}`)}
          </span>
        ))}
      </div>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <CalendarGrid
          cal={cal}
          empty={t('mkt.tasks.none')}
          items={q.data.items
            .filter((x) => x.dueAt)
            .map((x) => ({
              id: x._id,
              at: x.dueAt!,
              node: (
                <button type="button" onClick={() => setOpen(x._id)} title={x.title} className={cx('block w-full truncate rounded-md border-s-4 bg-slate-50 px-1.5 py-1 text-start text-xs hover:bg-slate-100', TAP_ROW, TONE_CLASS[taskTone(x)], x.status === 'cancelled' && 'text-slate-400 line-through')}>
                  {x.title}
                </button>
              ),
            }))}
        />
      )}
      <TaskDialog id={open} onClose={() => setOpen(null)} />
      {adding && meta.data && <NewTaskDialog link={params.get('link') ?? ''} members={meta.data.members} canAssign={meta.data.can.createProject} onClose={() => setAdding(false)} />}
    </>
  );
}

function NewTaskDialog({ link, members, canAssign, onClose }: { link: string; members: { userId: string; fullNameAr: string }[]; canAssign: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const projects = useProjects();
  const campaigns = useCampaigns();
  const [f, setF] = useState({ title: '', description: '', assigneeId: user?.id ?? '', priority: 'medium' as Priority, startAt: '', dueAt: '', link });
  const [files, setFiles] = useState<string[]>([]);
  const save = useMutation({
    mutationFn: () => {
      const [type, id] = f.link ? f.link.split(':') : [];
      return post('/tasks', { title: f.title, description: f.description || undefined, assigneeId: f.assigneeId, priority: f.priority, startAt: localInputToIso(f.startAt), dueAt: localInputToIso(f.dueAt), source: type && id ? { type, id } : undefined, attachmentIds: files });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      toast(t('mkt.common.saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Dialog open onClose={onClose} title={t('mkt.tasks.add')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label={t('mkt.tasks.titleField')} required>
          <Input value={f.title} onChange={up('title')} required minLength={2} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('mkt.tasks.assignee')} required hint={canAssign ? undefined : t('mkt.tasks.selfOnly')}>
            <Select value={f.assigneeId} onChange={up('assigneeId')} disabled={!canAssign}>
              {(canAssign ? members : members.filter((m) => m.userId === user?.id)).map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.fullNameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.tasks.priority')}>
            <Select value={f.priority} onChange={up('priority')}>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {t(`tasks.priorities.${p}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('mkt.tasks.startAt')}>
            <Input type="datetime-local" dir="ltr" value={f.startAt} onChange={up('startAt')} />
          </Field>
          <Field label={t('mkt.tasks.dueAt')} required>
            <Input type="datetime-local" dir="ltr" value={f.dueAt} onChange={up('dueAt')} required />
          </Field>
        </div>
        <Field label={t('mkt.tasks.link')} hint={t('mkt.tasks.linkHint')}>
          <Select value={f.link} onChange={up('link')}>
            <option value="">—</option>
            {f.link.startsWith('calendar_event:') && <option value={f.link}>{t('mkt.tasks.linkedEvent')}</option>}
            <optgroup label={t('nav.mktProjects')}>
              {(projects.data?.items ?? [])
                .filter((p) => p.canOpen)
                .map((p) => (
                  <option key={p._id} value={`marketing_project:${p._id}`}>
                    {p.nameAr}
                  </option>
                ))}
            </optgroup>
            <optgroup label={t('nav.mktCampaigns')}>
              {(campaigns.data?.items ?? []).map((c) => (
                <option key={c._id} value={`marketing_campaign:${c._id}`}>
                  {c.nameAr}
                </option>
              ))}
            </optgroup>
          </Select>
        </Field>
        <Field label={t('mkt.tasks.description')}>
          <Textarea rows={2} value={f.description} onChange={up('description')} />
        </Field>
        <FileUploader onUploaded={(a) => setFiles((s) => [...s, a.attachmentId])} label={t('mkt.tasks.attach')} />
        {!!files.length && <p className="text-xs text-slate-500">{t('mkt.shared.attached', { n: files.length })}</p>}
        <FormActions className="pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
