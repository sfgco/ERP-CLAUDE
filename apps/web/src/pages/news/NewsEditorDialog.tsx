import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Paperclip } from 'lucide-react';
import { patch, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { isoToLocalInput, localInputToIso } from '@/lib/dates';
import { useDepartments } from '@/lib/lookups';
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
import { usePublishableDepartments, type NewsDetail } from './_data';

interface F {
  title: string;
  body: string;
  departmentCode: string;
  kind: 'news' | 'circular';
  audience: 'all' | 'departments';
  audienceDepartmentIds: string[];
  pinned: boolean;
  publishFrom?: string;
  publishTo?: string;
}

/** Add or remove one department of the audience list, keeping the others and their order (DECISIONS §52 ب). */
export function toggleDepartment(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** Publish / edit a news item [EP §12.2]: title, body, publishing department, audience, window, pin, images and files. */
export function NewsEditorDialog({
  open,
  onClose,
  existing,
  onSaved,
  canPin = false,
}: {
  open: boolean;
  onClose: () => void;
  existing?: NewsDetail | null;
  onSaved: (id: string) => void;
  /** Pinning is for approvers (review E4); hidden otherwise. */
  canPin?: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const depts = usePublishableDepartments(open);
  const allDepts = useDepartments(true);
  const [attachments, setAttachments] = useState<{ attachmentId: string; fileName: string }[]>([]);
  const [cover, setCover] = useState<string | undefined>(existing?.coverAttachmentId ?? undefined);
  const [error, setError] = useState<string>();
  const form = useForm<F>({ defaultValues: { audience: 'all', pinned: false, audienceDepartmentIds: [] } });
  useEffect(() => {
    if (!open) return;
    if (existing) {
      form.reset({
        title: existing.title,
        body: existing.body,
        departmentCode: existing.departmentCode,
        kind: existing.kind ?? 'news',
        audience: existing.audienceAll ? 'all' : 'departments',
        audienceDepartmentIds: existing.audienceDepartmentIds,
        pinned: existing.pinned,
        publishFrom: isoToLocalInput(existing.publishFrom), // Riyadh wall time, not the UTC prefix (review H3)
        publishTo: isoToLocalInput(existing.publishTo),
      });
      setCover(existing.coverAttachmentId ?? undefined);
    } else {
      form.reset({
        audience: 'all',
        pinned: false,
        audienceDepartmentIds: [],
        kind: 'news',
        departmentCode: depts.data?.items[0]?.code,
      });
      setCover(undefined);
    }
    setAttachments([]);
  }, [open, existing, depts.data, form]);
  const audience = form.watch('audience');
  const targets = form.watch('audienceDepartmentIds') ?? [];
  const toggleTarget = (id: string) => {
    form.setValue('audienceDepartmentIds', toggleDepartment(targets, id));
    form.clearErrors('audienceDepartmentIds');
  };
  const required = t('common.requiredField');
  const submit = form.handleSubmit(async (v) => {
    setError(undefined);
    // «أقسام محددة» names at least one department; the server checks it again (DECISIONS §52 ب).
    if (v.audience === 'departments' && !v.audienceDepartmentIds.length) {
      form.setError('audienceDepartmentIds', { type: 'required', message: t('news.pickDepartment') });
      return;
    }
    const body = {
      title: v.title,
      body: v.body,
      departmentCode: v.departmentCode || undefined,
      // EP6: only the executive sends a kind; the server refuses a circular from anyone else.
      ...(depts.data?.canCircular ? { kind: v.kind } : {}),
      audienceAll: v.audience === 'all',
      audienceDepartmentIds: v.audience === 'all' ? [] : v.audienceDepartmentIds,
      pinned: v.pinned,
      publishFrom: v.publishFrom ? localInputToIso(v.publishFrom) : null,
      publishTo: v.publishTo ? localInputToIso(v.publishTo) : null,
      attachmentIds: [...(existing?.attachmentIds ?? []), ...attachments.map((a) => a.attachmentId)],
      coverAttachmentId: cover ?? null,
    };
    try {
      const r = existing
        ? await patch<{ _id: string }>(`/news/${existing._id}`, body)
        : await post<{ _id: string }>('/news', body);
      toast(t('actions.save'));
      qc.invalidateQueries({ queryKey: ['news'] });
      onSaved(r._id);
      onClose();
    } catch (e) {
      for (const [name, message] of Object.entries(fieldErrorsFrom(e)))
        form.setError(name as keyof F, { type: 'server', message });
      setError(errorMessage(e));
    }
  });
  return (
    <Dialog open={open} onClose={onClose} title={existing ? t('news.edit') : t('news.new')}>
      <form onSubmit={submit} className="space-y-3" noValidate>
        {error && <Alert kind="error">{error}</Alert>}
        {depts.isError && <QueryError error={depts.error} onRetry={() => depts.refetch()} />}
        {depts.data && !depts.data.items.length && <Alert kind="error">{t('news.noPublisher')}</Alert>}
        <Field label={t('news.titleField')} required error={form.formState.errors.title?.message}>
          <Input {...form.register('title', { required, minLength: { value: 2, message: required } })} />
        </Field>
        {depts.data?.canCircular && (
          <Field label={t('news.kind')} hint={t('news.circularHint')}>
            <Select {...form.register('kind')}>
              <option value="news">{t('news.kinds.news')}</option>
              <option value="circular">{t('news.kinds.circular')}</option>
            </Select>
          </Field>
        )}
        <Field label={t('news.publisher')} required>
          <Select {...form.register('departmentCode', { required })}>
            {depts.data?.items.map((d) => (
              <option key={d.code} value={d.code}>
                {d.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('news.body')} required error={form.formState.errors.body?.message}>
          <Textarea
            rows={8}
            {...form.register('body', { required, minLength: { value: 2, message: required } })}
          />
        </Field>
        <Field label={t('news.audience')}>
          <Select {...form.register('audience')}>
            <option value="all">{t('news.audienceAll')}</option>
            <option value="departments">{t('news.audienceDepartments')}</option>
          </Select>
        </Field>
        {audience === 'departments' && (
          // DECISIONS §52 ب «اختيار متعدد»: one item for several departments, each a checkbox (44px on a phone,
          // DECISIONS §46 M1). A fieldset, not a Field: a label around the boxes would toggle the first one.
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium text-slate-700">
              {t('news.targetDepartments')}
              <span className="ms-1 text-red-500">*</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {allDepts.data?.items.map((d) => (
                <label
                  key={d._id}
                  className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-3 py-1.5 text-sm max-md:min-h-11"
                >
                  <input
                    type="checkbox"
                    checked={targets.includes(d._id)}
                    onChange={() => toggleTarget(d._id)}
                  />
                  {d.nameAr}
                </label>
              ))}
            </div>
            {form.formState.errors.audienceDepartmentIds?.message ? (
              <span role="alert" className="block text-xs text-red-600">
                {form.formState.errors.audienceDepartmentIds.message}
              </span>
            ) : (
              <span className="block text-xs text-slate-500">{t('news.targetDepartmentsHint')}</span>
            )}
          </fieldset>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('news.publishFrom')} hint={t('news.windowHint')}>
            <DateInput type="datetime-local" {...form.register('publishFrom')} />
          </Field>
          <Field label={t('news.publishTo')}>
            <DateInput type="datetime-local" {...form.register('publishTo')} />
          </Field>
          {canPin && (
            <label className="mt-7 flex items-center gap-2 text-sm max-md:mt-0 max-md:min-h-11">
              <input type="checkbox" {...form.register('pinned')} /> {t('news.pinned')}
            </label>
          )}
        </div>
        <Field label={t('news.cover')} hint={t('news.coverHint')}>
          <FileUploader onUploaded={(a) => setCover(a.attachmentId)} />
          {cover && <div className="text-xs text-emerald-700">{t('news.coverSet')}</div>}
        </Field>
        <Field label={t('news.attachments')}>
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
          <Button
            type="submit"
            loading={form.formState.isSubmitting}
            disabled={!!depts.data && !depts.data.items.length}
          >
            {t('news.saveDraft')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
