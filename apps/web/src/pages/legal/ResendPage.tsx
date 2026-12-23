import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { legalResendInputSchema } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { Alert, Button, Card, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FilesInput, type Picked } from '../procurement/_ui';
import { useLegalMeta, type LegalFull } from './_data';
import { unbrokenNumber } from './_form';
import { useLegalRefusal } from './_ui';

/**
 * «تعديل وإعادة إرسال» [LEG §1.5, §3 «التعديلات» «إعادة الإرسال»]: the whole new version, prefilled from the current
 * one, and what was changed. The current files are kept unless removed; new ones are added. The earlier version stays
 * in «سجل التعديلات» with its own files.
 */
export function LegalResendPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const meta = useLegalMeta();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['legal', 'request', id], queryFn: () => get<LegalFull>(`/legal/requests/${id}`) });
  const [form, setForm] = useState({ type: '', typeOther: '', title: '', details: '', priority: 'normal', changeNote: '' });
  const [files, setFiles] = useState<Picked[]>([]);
  const body = { ...form, typeOther: form.type === 'other' ? form.typeOther : undefined, attachmentIds: files.map((f) => f.attachmentId) };
  const { errors, refusal, refused, clearBanner } = useLegalRefusal(legalResendInputSchema, body);
  const loaded = q.data?._id;
  useEffect(() => {
    if (!q.data) return;
    setForm({ type: q.data.type, typeOther: q.data.typeOther, title: q.data.title, details: q.data.details, priority: q.data.priority, changeNote: '' });
    setFiles(q.data.attachments.map((f, i) => ({ attachmentId: f.attachmentId, fileName: f.fileName || t('legal.common.file', { n: i + 1 }) })));
    // Prefill once per request; later edits are the user's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  const send = useMutation({
    mutationFn: () => post<LegalFull & { mail: { deliveryAr: string } }>(`/legal/requests/${id}/resend`, body),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['legal'] });
      toast(t('legal.resend.sent', { version: r.version, mail: r.mail.deliveryAr }));
      navigate(`/legal/requests/${id}`);
    },
    onError: refused,
  });
  if (meta.isLoading || q.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data!;
  const m = meta.data!;
  if (!r.can.resend) return <EmptyState title={t('legal.resend.cannot')} />;
  const set = (k: keyof typeof form, v: string) => setForm({ ...form, [k]: v });
  return (
    <>
      <PageHeader title={t('legal.resend.title', { number: unbrokenNumber(r.number) })} subtitle={t('legal.resend.subtitle', { version: r.version + 1 })} />
      <Card>
        {refusal && <Alert kind="error">{refusal}</Alert>}
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            clearBanner();
            send.mutate();
          }}
        >
          <Field label={t('legal.fields.changeNote')} error={errors.changeNote} hint={t('legal.resend.changeHint')} required>
            <Textarea rows={3} value={form.changeNote} onChange={(e) => set('changeNote', e.target.value)} />
          </Field>
          <Field label={t('legal.fields.type')} error={errors.type} required>
            <Select value={form.type} onChange={(e) => set('type', e.target.value)}>
              {m.types.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.labelAr}
                </option>
              ))}
            </Select>
          </Field>
          {form.type === 'other' && (
            <Field label={t('legal.fields.typeOther')} error={errors.typeOther} required>
              <Input value={form.typeOther} onChange={(e) => set('typeOther', e.target.value)} maxLength={120} />
            </Field>
          )}
          <Field label={t('legal.fields.title')} error={errors.title} required>
            <Input value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={200} />
          </Field>
          <Field label={t('legal.fields.details')} error={errors.details} required>
            <Textarea rows={6} value={form.details} onChange={(e) => set('details', e.target.value)} />
          </Field>
          <Field label={t('legal.fields.attachments')} error={errors.attachmentIds} hint={t('legal.resend.filesHint')}>
            <FilesInput files={files} onChange={setFiles} />
          </Field>
          <Field label={t('legal.fields.priority')} error={errors.priority} required>
            <Select value={form.priority} onChange={(e) => set('priority', e.target.value)}>
              {m.priorities.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.labelAr}
                </option>
              ))}
            </Select>
          </Field>
          <FormActions className="flex-wrap md:justify-start">
            <Button type="submit" loading={send.isPending}>
              {t('legal.resend.send')}
            </Button>
            <Button type="button" variant="secondary" onClick={() => navigate(`/legal/requests/${id}`)}>
              {t('actions.cancel')}
            </Button>
          </FormActions>
        </form>
      </Card>
    </>
  );
}
