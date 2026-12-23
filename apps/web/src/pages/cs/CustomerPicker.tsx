import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ApiError, get, post } from '@/lib/api';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { Alert, Badge, Button, Dialog, Field, Input, Select, Spinner, Textarea, FormActions } from '@/shared/ui';
import { query, type CustomerCard } from './_data';

/**
 * «يبحث الموظف عن العميل برقم الجوال أو رقم العميل أو اسم الجهة» [CS §6.6] and «إنشاء ملف عميل جديد عند عدم وجود سجل
 * سابق» [CS §6.4]. Used when a conversation is registered and when one is linked to its file later.
 */
export function CustomerSearch({ onPick, initial = '' }: { onPick: (c: CustomerCard) => void; initial?: string }) {
  const { t } = useTranslation();
  const [term, setTerm] = useState(initial);
  const [q, setQ] = useState(initial.trim());
  // A search asked for with fewer than two letters is answered, not ignored (QA-e CS-1): the search starts at two.
  const [asked, setAsked] = useState(!!initial.trim());
  const search = () => {
    setQ(term.trim());
    setAsked(true);
  };
  const found = useQuery({ queryKey: ['cs', 'customers', 'search', q], queryFn: () => get<{ items: CustomerCard[] }>(`/cs/customers/search${query({ q })}`), enabled: q.length >= 2 });
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), search())} placeholder={t('cs.customer.searchPlaceholder')} aria-label={t('cs.customer.search')} />
        <Button type="button" variant="secondary" onClick={search}>
          {t('actions.search')}
        </Button>
      </div>
      <p role="status" className="text-xs text-slate-500 empty:hidden">
        {asked && q.length < 2 ? t('cs.customer.minChars') : ''}
      </p>
      {found.isFetching && <Spinner />}
      {found.data && !found.data.items.length && <p className="text-xs text-slate-500">{t('cs.customer.noMatch')}</p>}
      {!!found.data?.items.length && (
        <ul className="max-h-56 space-y-1 overflow-y-auto">
          {found.data.items.map((c) => (
            <li key={c._id}>
              <button type="button" onClick={() => onPick(c)} className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-start text-sm hover:border-brand-300">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-slate-900">{c.nameAr}</span>
                  <span className="block text-xs text-slate-500 tabular">
                    {c.number}
                    {c.phone ? ` · ${c.phone}` : ''}
                    {c.city ? ` · ${c.city}` : ''}
                  </span>
                </span>
                <Badge tone={c.kind === 'individual' ? 'blue' : 'brand'}>{t(`cs.customer.kind.${c.kind}`)}</Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function NewCustomerDialog({ initial, onClose, onCreated }: { initial?: { nameAr?: string; phone?: string }; onClose: () => void; onCreated: (c: CustomerCard) => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ kind: 'individual', nameAr: initial?.nameAr ?? '', phone: initial?.phone ?? '', email: '', region: '', city: '', notes: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [matches, setMatches] = useState<CustomerCard[]>([]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const m = useMutation({
    mutationFn: (confirmDuplicate: boolean) =>
      post<CustomerCard>('/cs/customers', { kind: f.kind, nameAr: f.nameAr.trim(), phone: f.phone.trim() || undefined, email: f.email.trim() || undefined, region: f.region.trim() || undefined, city: f.city.trim() || undefined, notes: f.notes.trim() || undefined, ...(confirmDuplicate ? { confirmDuplicate: true } : {}) }),
    onSuccess: onCreated,
    onError: (e) => {
      setErrors(fieldErrorsFrom(e));
      const details = e instanceof ApiError ? (e.details as { matches?: CustomerCard[] } | undefined) : undefined;
      setMatches(details?.matches ?? []);
    },
  });
  return (
    <Dialog open onClose={onClose} title={t('cs.customer.new')}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setErrors({});
          m.mutate(false);
        }}
      >
        <Field label={t('cs.customer.kindLabel')} required>
          <Select value={f.kind} onChange={set('kind')}>
            <option value="individual">{t('cs.customer.kind.individual')}</option>
            <option value="organization">{t('cs.customer.kind.organization')}</option>
          </Select>
        </Field>
        <Field label={t('cs.customer.name')} required error={errors.nameAr}>
          <Input value={f.nameAr} onChange={set('nameAr')} required />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('cs.customer.phone')} error={errors.phone}>
            <Input value={f.phone} onChange={set('phone')} inputMode="tel" dir="ltr" />
          </Field>
          <Field label={t('cs.customer.email')} error={errors.email}>
            <Input value={f.email} onChange={set('email')} type="email" dir="ltr" />
          </Field>
          <Field label={t('cs.customer.region')}>
            <Input value={f.region} onChange={set('region')} />
          </Field>
          <Field label={t('cs.customer.city')}>
            <Input value={f.city} onChange={set('city')} />
          </Field>
        </div>
        <Field label={t('cs.common.notes')}>
          <Textarea value={f.notes} onChange={set('notes')} rows={2} />
        </Field>
        {!!matches.length && (
          <Alert kind="warning">
            <p className="mb-2 font-medium">{t('cs.customer.duplicate')}</p>
            <ul className="space-y-1">
              {matches.map((c) => (
                <li key={c._id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {c.nameAr} <span className="tabular">({c.number})</span>
                  </span>
                  <Button type="button" variant="secondary" onClick={() => onCreated(c)}>
                    {t('cs.customer.useExisting')}
                  </Button>
                </li>
              ))}
            </ul>
            <Button type="button" variant="ghost" className="mt-2" loading={m.isPending} onClick={() => m.mutate(true)}>
              {t('cs.customer.confirmDifferent')}
            </Button>
          </Alert>
        )}
        {m.isError && !matches.length && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
