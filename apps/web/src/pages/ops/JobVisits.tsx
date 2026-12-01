import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { OPS_VISIT_TYPES, OPS_VISIT_TYPE_AR } from '@eayni/shared';
import { get, post, type Paged } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { localInputToIso } from '@/lib/dates';
import { usePrefs } from '@/lib/preferences';
import { Alert, Button, Card, Dialog, EmptyState, Field, Input, Select, Textarea } from '@/shared/ui';
import { useOpsMeta, type JobFull } from './_data';
import { VisitItem, type VisitCard } from './VisitsPages';

interface Schedule {
  contracts: { contractId: string; number: string; stateAr: string; schedule: { entryId: string; plannedAt: string; kindAr: string; status: string; hasVisit: boolean; invoiced: boolean }[] }[];
}

/** The visits of one request [OPS §2.4] and «زيارة جديدة» — the desk; contract dates as visits (Q13). */
export function JobVisits({ job }: { job: JobFull }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['ops', 'visits', 'job', job.sourceType, job.sourceId], queryFn: () => get<Paged<VisitCard>>(`/ops/visits?jobSourceType=${job.sourceType}&jobSourceId=${job.sourceId}&limit=100`) });
  return (
    <Card title={t('ops.visits.ofRequest')} actions={job.can.act && job.phase !== 'closed' ? <Button onClick={() => setOpen(true)}>{t('ops.visits.new')}</Button> : undefined}>
      {!q.data?.items.length ? (
        <EmptyState title={t('ops.visits.noneForRequest')} />
      ) : (
        <ul className="space-y-2">
          {q.data.items.map((v) => (
            <li key={v._id}>
              <VisitItem v={v} />
            </li>
          ))}
        </ul>
      )}
      {open && <NewVisitDialog job={job} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function NewVisitDialog({ job, onClose }: { job: JobFull; onClose: () => void }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const qc = useQueryClient();
  const meta = useOpsMeta();
  const schedule = useQuery({ queryKey: ['ops', 'schedule', job.sourceId], queryFn: () => get<Schedule>(`/ops/requests/${job.sourceType}/${job.sourceId}/schedule`), enabled: job.sourceType === 'sales_request' });
  const [type, setType] = useState<string>(job.serviceType === 'scrap' ? 'inspect' : job.serviceType === 'containerRental' ? 'deliver' : 'collect');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [people, setPeople] = useState<string[]>(job.assigneeUserId ? [job.assigneeUserId] : []);
  const [teamId, setTeamId] = useState(job.teamId ?? '');
  const [final, setFinal] = useState(false);
  const [entry, setEntry] = useState('');
  const [notes, setNotes] = useState('');
  const m = useMutation({
    mutationFn: () => {
      const [contractId, scheduleEntryId] = entry ? entry.split(':') : [];
      return post(`/ops/requests/${job.sourceType}/${job.sourceId}/visits`, {
        type,
        scheduledStart: localInputToIso(start),
        ...(end ? { scheduledEnd: localInputToIso(end) } : {}),
        assigneeUserIds: people,
        ...(teamId ? { teamId } : {}),
        final,
        ...(contractId ? { contractId, scheduleEntryId } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ops'] });
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  const planned = schedule.data?.contracts.flatMap((c) => c.schedule.filter((e) => e.status === 'planned' && !e.hasVisit && !e.invoiced).map((e) => ({ ...e, contractId: c.contractId, number: c.number }))) ?? [];
  return (
    <Dialog open onClose={onClose} title={t('ops.visits.new')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <Field label={t('ops.visits.type')} required>
          <Select value={type} onChange={(e) => setType(e.target.value)}>
            {OPS_VISIT_TYPES.map((x) => (
              <option key={x} value={x}>
                {OPS_VISIT_TYPE_AR[x]}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label={t('ops.visits.start')} required error={errors.scheduledStart}>
            <Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label={t('ops.visits.end')} error={errors.scheduledEnd}>
            <Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-slate-700">{t('ops.visits.people')}</legend>
          {meta.data?.people.map((p) => (
            <label key={p.userId} className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={people.includes(p.userId)} onChange={(e) => setPeople(e.target.checked ? [...people, p.userId] : people.filter((x) => x !== p.userId))} />
              {p.fullNameAr}
              {!p.desk && <span className="text-xs text-slate-500">— {t('ops.job.fieldStaff')}</span>}
            </label>
          ))}
          {errors.assigneeUserIds && <p className="text-xs text-red-600">{errors.assigneeUserIds}</p>}
        </fieldset>
        {!!meta.data?.teams.length && (
          <Field label={t('ops.job.team')}>
            <Select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">—</option>
              {meta.data.teams.map((tm) => (
                <option key={tm._id} value={tm._id}>
                  {tm.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {planned.length > 0 && (
          <Field label={t('ops.visits.contractDate')} error={errors.scheduleEntryId}>
            <Select value={entry} onChange={(e) => setEntry(e.target.value)}>
              <option value="">—</option>
              {planned.map((e) => (
                <option key={e.entryId} value={`${e.contractId}:${e.entryId}`}>
                  {`${e.number} — ${formatDate(e.plannedAt)} — ${e.kindAr}`}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={final} onChange={(e) => setFinal(e.target.checked)} />
          {t('ops.visits.finalHint')}
        </label>
        <Field label={t('ops.visits.notes')}>
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" disabled={m.isPending || !start}>
            {t('actions.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
