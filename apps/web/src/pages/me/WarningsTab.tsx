import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  FormActions,
  PageHeader,
  QueryError,
  Spinner,
  Textarea,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { disciplineTone, type DisciplinaryRow } from '../hr/_h3a';
import { TAP } from '../_phone';
import { NoEmployeeFile, useHasEmployeeFile } from './employeeFile';

/**
 * «الإنذارات» [HR §3.7; Labor Law art. 72] (DECISIONS §40 Q13): the actions delivered to me, read-only except the two
 * legal steps on a delivered action — «إقرار بالاستلام» and «تظلم» inside the appeal window. The server answers which
 * actions it shows (`GET /hr/discipline/me`) and whether a step is still allowed.
 */
export function MyWarningsTab() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const toast = useToast();
  const qc = useQueryClient();
  const hasFile = useHasEmployeeFile(); // QA HR-5
  const q = useQuery({
    queryKey: ['discipline', 'me'],
    queryFn: () => get<{ items: DisciplinaryRow[] }>('/hr/discipline/me'),
    enabled: hasFile,
  });
  const [appeal, setAppeal] = useState<{ id: string; note: string } | null>(null);
  const step = useMutation({
    mutationFn: (body: { id: string; transition: 'acknowledge' | 'appeal'; note?: string }) =>
      post(`/hr/discipline/${body.id}/transition`, { transition: body.transition, note: body.note }),
    onSuccess: () => {
      toast(t('actions.save'));
      setAppeal(null);
      qc.invalidateQueries({ queryKey: ['discipline'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (!hasFile) return <NoEmployeeFile title={t('nav.portal.tabs.warnings')} />;
  return (
    <>
      <PageHeader title={t('nav.portal.tabs.warnings')} subtitle={t('discipline.myTabHint')} />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('discipline.none')} />
      ) : (
        <div className="space-y-3">
          {q.data.items.map((a) => (
            <Card key={a._id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold">{a.kindLabelAr}</div>
                  <Link
                    to={`/hr/discipline/${a._id}`}
                    className={`text-xs tabular text-brand-700 hover:underline ${TAP}`}
                  >
                    {a.number}
                  </Link>
                </div>
                <Badge tone={disciplineTone[a.state]}>{t(`discipline.states.${a.state}`)}</Badge>
              </div>
              <p className="mt-2 text-sm text-slate-700">{a.description}</p>
              <div className="mt-1 text-xs text-slate-500">
                {t('discipline.violationDate')}: {formatDate(a.violationDate)}
                {a.deliveredAt ? ` · ${t('discipline.deliveredAt')}: ${formatDate(a.deliveredAt)}` : ''}
                {a.appealDeadline && a.state === 'delivered'
                  ? ` · ${t('discipline.appealUntil', { date: formatDate(a.appealDeadline) })}`
                  : ''}
                {a.courtObjectionDeadline && a.state === 'objection_window'
                  ? ` · ${t('discipline.courtObjectionUntil', { date: formatDate(a.courtObjectionDeadline) })}`
                  : ''}
                {a.state === 'court_objection' ? ` · ${t('discipline.courtHoldNote')}` : ''}
              </div>
              {a.state === 'delivered' && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    loading={step.isPending}
                    onClick={() => step.mutate({ id: a._id, transition: 'acknowledge' })}
                  >
                    {t('discipline.actions.acknowledge')}
                  </Button>
                  <Button variant="secondary" onClick={() => setAppeal({ id: a._id, note: '' })}>
                    {t('discipline.actions.appeal')}
                  </Button>
                </div>
              )}
              {a.appeal?.outcome && (
                <div className="mt-2">
                  <Alert kind="info">
                    {t(`discipline.appealOutcome.${a.appeal.outcome}`, a.appeal.outcome)}
                    {a.appeal.decisionNote ? ` — ${a.appeal.decisionNote}` : ''}
                  </Alert>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <Dialog open={!!appeal} onClose={() => setAppeal(null)} title={t('discipline.actions.appeal')}>
        {appeal && (
          <div className="space-y-3">
            <Field label={t('discipline.appealNote')} required>
              <Textarea
                rows={3}
                value={appeal.note}
                onChange={(e) => setAppeal({ ...appeal, note: e.target.value })}
              />
            </Field>
            <FormActions>
              <Button variant="secondary" onClick={() => setAppeal(null)}>
                {t('actions.cancel')}
              </Button>
              <Button
                onClick={() => step.mutate({ id: appeal.id, transition: 'appeal', note: appeal.note })}
                loading={step.isPending}
                disabled={appeal.note.trim().length < 3}
              >
                {t('discipline.actions.appeal')}
              </Button>
            </FormActions>
          </div>
        )}
      </Dialog>
    </>
  );
}
