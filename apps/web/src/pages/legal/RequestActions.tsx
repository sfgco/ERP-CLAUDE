import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { post } from '@/lib/api';
import { fieldErrorsFrom } from '@/lib/errors';
import { Alert, Button, Card, Field, Select, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FilesInput, type Picked } from '../procurement/_ui';
import { useLegalMeta, type LegalFull } from './_data';
import { reason } from './_ui';
import { SimulateReplyDialog } from './InboundPages';

/**
 * The actions open to the viewer on a request [LEG §3; docs/LEGAL_PLAN.md §4]; the API decides (`can`) and enforces
 * each rule — Legal starts the review, replies with documents, records «يتطلب تعديلًا» or «مكتمل», sends the mail again.
 */
export function LegalRequestActions({ r }: { r: LegalFull }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const meta = useLegalMeta();
  const [reply, setReply] = useState({ body: '', outcome: 'none' });
  const [files, setFiles] = useState<Picked[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refusal, setRefusal] = useState('');
  const [simulating, setSimulating] = useState(false);
  const done = (msg: string) => {
    qc.invalidateQueries({ queryKey: ['legal'] });
    setRefusal('');
    toast(msg);
  };
  const failed = (e: unknown) => {
    setErrors(fieldErrorsFrom(e));
    setRefusal(reason(e));
  };
  const sendAgain = useMutation({
    mutationFn: () => post<{ mail: { deliveryAr: string } }>(`/legal/requests/${r._id}/send-again`),
    onSuccess: (x) => done(t('legal.actions.sentAgain', { mail: x.mail.deliveryAr })),
    onError: failed,
  });
  const start = useMutation({ mutationFn: () => post(`/legal/requests/${r._id}/start-review`), onSuccess: () => done(t('legal.actions.started')), onError: failed });
  const answer = useMutation({
    mutationFn: () => post(`/legal/requests/${r._id}/reply`, { ...reply, attachmentIds: files.map((f) => f.attachmentId) }),
    onSuccess: () => {
      setReply({ body: '', outcome: 'none' });
      setFiles([]);
      setErrors({});
      done(t('legal.actions.replied'));
    },
    onError: failed,
  });
  const complete = useMutation({ mutationFn: () => post(`/legal/requests/${r._id}/complete`, {}), onSuccess: () => done(t('legal.actions.completed')), onError: failed });
  const devSimulate = !!meta.data?.officer && !!meta.data?.devMail && r.state !== 'completed';
  if (!Object.values(r.can).some(Boolean) && !devSimulate) return null;
  return (
    <Card title={t('legal.actions.title')}>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <div className="flex flex-col gap-2">
        {r.can.resend && (
          <Link to={`/legal/requests/${r._id}/edit`} className="flex">
            <Button className="w-full">{t('legal.actions.resend')}</Button>
          </Link>
        )}
        {r.can.startReview && (
          <Button loading={start.isPending} onClick={() => start.mutate()}>
            {t('legal.actions.startReview')}
          </Button>
        )}
        {r.can.complete && (
          <Button variant="secondary" loading={complete.isPending} onClick={() => complete.mutate()}>
            {t('legal.actions.complete')}
          </Button>
        )}
        {r.can.sendAgain && (
          <Button variant="secondary" loading={sendAgain.isPending} onClick={() => sendAgain.mutate()}>
            {t('legal.actions.sendAgain')}
          </Button>
        )}
        {devSimulate && (
          <Button variant="ghost" onClick={() => setSimulating(true)}>
            {t('legal.simulate.open')}
          </Button>
        )}
      </div>
      {r.can.reply && (
        <form
          className="mt-4 space-y-2 border-t border-slate-100 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            answer.mutate();
          }}
        >
          <div className="text-sm font-medium text-slate-800">{t('legal.actions.reply')}</div>
          <Field label={t('legal.actions.replyBody')} error={errors.body} required>
            <Textarea rows={4} value={reply.body} onChange={(e) => setReply({ ...reply, body: e.target.value })} />
          </Field>
          <Field label={t('legal.fields.attachments')} error={errors.attachmentIds}>
            <FilesInput files={files} onChange={setFiles} />
          </Field>
          <Field label={t('legal.actions.outcome')} error={errors.outcome}>
            <Select value={reply.outcome} onChange={(e) => setReply({ ...reply, outcome: e.target.value })}>
              {(['none', 'needs_changes', 'completed'] as const).map((o) => (
                <option key={o} value={o}>
                  {t(`legal.actions.outcomes.${o}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" loading={answer.isPending}>
            {t('legal.actions.sendReply')}
          </Button>
        </form>
      )}
      {simulating && <SimulateReplyDialog open onClose={() => setSimulating(false)} from={meta.data?.representatives?.[0] ?? ''} subject={`${r.number} · ${r.replyToken ?? ''} · ${r.title}`} />}
    </Card>
  );
}
