import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Paperclip, X } from 'lucide-react';
import { EVENT_REPORT_TYPE } from '@eayni/shared';
import { post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import {
  Alert,
  Button,
  DateInput,
  Dialog,
  Field,
  FormActions,
  Input,
  QueryError,
  Select,
  Textarea,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FileUploader } from '@/shared/files/FileUploader';
import { PhotoThumbs } from '@/shared/ui/PhotoThumbs';
import { useReportTypes, type ReportRequestRow } from './_data';

interface F {
  type: string;
  title: string;
  periodFrom?: string;
  periodTo?: string;
  body: string;
  /** «حضور مؤتمر أو فعالية» (MKT-r ب). */
  eventName?: string;
  eventDate?: string;
  eventPlace?: string;
}

/**
 * "رفع تقرير" [EP §14.2]: type, title, period, details, files; the date and the manager come from the system.
 * «حضور مؤتمر أو فعالية» (MKT-r ب) asks the event's name, date and place instead of the period, and takes photos
 * shown as thumbnails.
 */
export function NewReportDialog({
  open,
  onClose,
  answering,
}: {
  open: boolean;
  onClose: () => void;
  answering?: ReportRequestRow | null;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const nav = useNavigate();
  const types = useReportTypes();
  const [attachments, setAttachments] = useState<{ attachmentId: string; fileName: string }[]>([]);
  const [photos, setPhotos] = useState<{ attachmentId: string; fileName: string }[]>([]);
  const [error, setError] = useState<string>();
  const form = useForm<F>({ defaultValues: { type: 'weekly' } });
  useEffect(() => {
    if (open) {
      form.reset({ type: answering?.type ?? 'weekly', title: answering?.note ?? '' });
      setPhotos([]);
    }
  }, [open, answering, form]);
  const isEvent = form.watch('type') === EVENT_REPORT_TYPE;
  const required = t('common.requiredField');
  const submit = form.handleSubmit(async (v) => {
    setError(undefined);
    try {
      const r = await post<{ _id: string }>('/hr/employee-reports', {
        type: v.type,
        title: v.title,
        periodFrom: isEvent ? null : v.periodFrom || null,
        periodTo: isEvent ? null : v.periodTo || null,
        body: v.body,
        attachmentIds: attachments.map((a) => a.attachmentId),
        ...(isEvent
          ? {
              event: { name: v.eventName ?? '', date: v.eventDate || null, place: v.eventPlace ?? '' },
              photoIds: photos.map((p) => p.attachmentId),
            }
          : {}),
        requestId: answering?._id,
      });
      toast(t('reports.submitted'));
      qc.invalidateQueries({ queryKey: ['reports'] });
      setAttachments([]);
      setPhotos([]);
      onClose();
      nav(`/reports/${r._id}`);
    } catch (e) {
      const byPath: Record<string, keyof F> = {
        'event.name': 'eventName',
        'event.date': 'eventDate',
        'event.place': 'eventPlace',
      };
      for (const [name, message] of Object.entries(fieldErrorsFrom(e)))
        form.setError(byPath[name] ?? (name as keyof F), { type: 'server', message });
      setError(errorMessage(e));
    }
  });
  return (
    <Dialog open={open} onClose={onClose} title={t('reports.new')}>
      <form onSubmit={submit} className="space-y-3" noValidate>
        {error && <Alert kind="error">{error}</Alert>}
        {types.isError && <QueryError error={types.error} onRetry={() => types.refetch()} />}
        {answering && (
          <Alert kind="info">{t('reports.answering', { manager: answering.managerName ?? '' })}</Alert>
        )}
        <Field label={t('reports.type')} required>
          <Select {...form.register('type', { required })}>
            {types.data?.items.map((x) => (
              <option key={x.code} value={x.code}>
                {x.labelAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('reports.reportTitle')} required error={form.formState.errors.title?.message}>
          <Input {...form.register('title', { required, minLength: { value: 2, message: required } })} />
        </Field>
        {isEvent ? (
          <>
            <Field label={t('reports.event.name')} required error={form.formState.errors.eventName?.message}>
              <Input
                {...form.register('eventName', { required, minLength: { value: 2, message: required } })}
              />
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field
                label={t('reports.event.date')}
                required
                error={form.formState.errors.eventDate?.message}
              >
                <DateInput {...form.register('eventDate', { required })} />
              </Field>
              <Field
                label={t('reports.event.place')}
                required
                error={form.formState.errors.eventPlace?.message}
              >
                <Input
                  {...form.register('eventPlace', { required, minLength: { value: 2, message: required } })}
                />
              </Field>
            </div>
          </>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('reports.periodFrom')} error={form.formState.errors.periodFrom?.message}>
              <DateInput {...form.register('periodFrom')} />
            </Field>
            <Field label={t('reports.periodTo')} error={form.formState.errors.periodTo?.message}>
              <DateInput {...form.register('periodTo')} />
            </Field>
          </div>
        )}
        <Field label={t('reports.body')} required error={form.formState.errors.body?.message}>
          <Textarea
            rows={8}
            {...form.register('body', { required, minLength: { value: 2, message: required } })}
          />
        </Field>
        {isEvent && (
          <div className="space-y-2">
            <Field label={t('reports.event.photos')} hint={t('reports.event.photosHint')}>
              <FileUploader
                imagesOnly
                multiple
                label={t('reports.event.addPhotos')}
                onUploaded={(a) => setPhotos((s) => [...s, a])}
              />
            </Field>
            {photos.length > 0 && (
              <div className="flex flex-wrap items-start gap-2" data-testid="event-photos">
                {photos.map((p) => (
                  <div key={p.attachmentId} className="relative">
                    <PhotoThumbs ids={[p.attachmentId]} />
                    <button
                      type="button"
                      onClick={() => setPhotos((s) => s.filter((x) => x.attachmentId !== p.attachmentId))}
                      aria-label={t('reports.event.removePhoto', { name: p.fileName })}
                      className="absolute -top-2 -end-2 rounded-full border border-slate-200 bg-white p-0.5 text-slate-600 hover:text-red-700 max-md:-top-3 max-md:-end-3 max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
                    >
                      <X className="size-3" aria-hidden />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <Field label={t('requests.attachments')}>
          <div className="space-y-1">
            <FileUploader onUploaded={(a) => setAttachments((s) => [...s, a])} />
            {attachments.map((a) => (
              <div key={a.attachmentId} className="flex items-center gap-1 text-xs text-slate-600">
                <Paperclip className="size-3" aria-hidden /> {a.fileName}
              </div>
            ))}
          </div>
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={form.formState.isSubmitting}>
            {t('reports.send')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
