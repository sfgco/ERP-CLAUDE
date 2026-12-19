import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { post } from '@/lib/api';
import { fieldErrorsFrom } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Card, Dialog, Field, Textarea } from '@/shared/ui';
import type { JobFull } from './_data';

/**
 * R5 — a container sale on Operations' side [SAL §5.1; OPS §2.4; DECISIONS §42 Q29–Q31]: «جُدول 1 من 4» against the
 * count Sales set, and «تم التواصل مع العميل» (who, when, the outcome) recorded before the first visit date.
 */
export function JobContact({ job }: { job: JobFull }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const [open, setOpen] = useState(false);
  if (!job.visitPlan && !job.contactFirst) return null;
  const c = job.customerContacted;
  return (
    <Card title={t('ops.contact.title')}>
      {job.visitPlan && (
        <p className="text-sm">
          <Badge tone={job.visitPlan.scheduled >= job.visitPlan.count ? 'green' : 'blue'}>
            {t('ops.contact.plan', { scheduled: job.visitPlan.scheduled, count: job.visitPlan.count })}
          </Badge>{' '}
          <span className="text-xs text-slate-500">{t('ops.contact.planHint')}</span>
        </p>
      )}
      {job.contactFirst && (
        <div className="mt-2 text-sm">
          {c ? (
            <p>
              <Badge tone="green">{t('ops.contact.done')}</Badge> {c.byName} — {formatDateTime(c.at)} —{' '}
              {c.outcome}
            </p>
          ) : (
            <p className="text-amber-800">{t('ops.contact.needed')}</p>
          )}
          {job.can.act && (
            <Button variant="secondary" className="mt-2" onClick={() => setOpen(true)}>
              {t('ops.contact.record')}
            </Button>
          )}
        </div>
      )}
      {open && <ContactDialog job={job} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function ContactDialog({ job, onClose }: { job: JobFull; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [outcome, setOutcome] = useState('');
  const m = useMutation({
    mutationFn: () =>
      post<JobFull>(`/ops/requests/${job.sourceType}/${job.sourceId}/contacted`, { outcome: outcome.trim() }),
    onSuccess: (j) => {
      qc.setQueryData(['ops', 'job', job.sourceType, job.sourceId], j);
      qc.invalidateQueries({ queryKey: ['ops'] });
      onClose();
    },
  });
  const errors = fieldErrorsFrom(m.error);
  return (
    <Dialog open onClose={onClose} title={t('ops.contact.record')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <Field label={t('ops.contact.outcome')} required error={errors.outcome}>
          <Textarea rows={3} value={outcome} onChange={(e) => setOutcome(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending} disabled={!outcome.trim()}>
            {t('actions.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
